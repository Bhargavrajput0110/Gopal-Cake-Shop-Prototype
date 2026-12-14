import NextAuth from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { prisma } from "./lib/prisma";
import { authConfig } from "./auth.config";
import bcrypt from "bcryptjs";

// Per-account PIN brute-force lockout: 5 failed tries -> 15 minute cooldown
const PIN_LOCKOUT_MAX_ATTEMPTS = 5;
const PIN_LOCKOUT_MS = 15 * 60 * 1000;
const pinAttemptTracker = new Map<string, { failures: number; lockedUntil: number }>();

export const {
  handlers: { GET, POST },
  auth,
  signIn,
  signOut,
} = NextAuth({
  ...authConfig,
  callbacks: {
    ...authConfig.callbacks,
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.name = user.name;
        token.phone = (user as any).phone ?? token.phone;
        token.role = (user as any).role ? String((user as any).role).toUpperCase() : token.role;
        token.branchId = (user as any).branchId ?? token.branchId;
        token.deliveryScope = (user as any).deliveryScope ?? token.deliveryScope;
        token.customPermissions = (user as any).customPermissions ?? token.customPermissions;
      }

      // Re-read live permissions from DB in Node runtime only when refreshing (skip redundant call on initial login)
      if (!user && token.id) {
        try {
          const fresh = await prisma.user.findUnique({
            where: { id: token.id as string },
            select: { name: true, phone: true, role: true, branchId: true, deliveryScope: true, customPermissions: true, status: true },
          });
          if (fresh && (fresh.status === 'ACTIVE' || fresh.status === 'INVITED')) {
            token.name = fresh.name ?? token.name;
            token.phone = fresh.phone ?? token.phone;
            token.role = fresh.role ? String(fresh.role).toUpperCase() : token.role;
            token.branchId = fresh.branchId;
            token.deliveryScope = fresh.deliveryScope;
            token.customPermissions = fresh.customPermissions;
            (token as any).revoked = false;
          } else {
            // Account was deleted, suspended, deactivated, or locked — revoke JWT immediately
            (token as any).revoked = true;
            token.role = undefined;
            token.branchId = null;
            token.deliveryScope = null;
            token.customPermissions = null;
          }
        } catch {
          // DB unreachable — keep existing token values, don't break auth
        }
      }

      return token;
    },
    async session({ session, token }) {
      if ((token as any)?.revoked) {
        return { ...session, user: undefined } as any;
      }
      if (token) {
        if (!session.user) {
          session.user = {} as any;
        }
        session.user.id = token.id as string;
        session.user.name = (token.name as string) || session.user.name;
        (session.user as any).phone = token.phone || null;
        (session.user as any).role = token.role ? String(token.role).toUpperCase() : undefined;
        (session.user as any).branchId = token.branchId;
        (session.user as any).deliveryScope = token.deliveryScope;
        (session.user as any).customPermissions = token.customPermissions;
      }
      return session;
    },
  },
  providers: [
    CredentialsProvider({
      name: "PIN",
      credentials: {
        id: { label: "User ID", type: "text" },
        pin: { label: "PIN", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.id || !credentials?.pin) return null;

        const userId = String(credentials.id);
        const now = Date.now();
        const tracked = pinAttemptTracker.get(userId);
        if (tracked && tracked.lockedUntil > now) {
          console.warn(`[Auth] PIN login temporarily locked for user ${userId} after ${PIN_LOCKOUT_MAX_ATTEMPTS} failed attempts.`);
          return null;
        }

        const user = await prisma.user.findUnique({
          where: { id: userId }
        });

        // Block SUSPENDED, DEACTIVATED, and LOCKED accounts from signing in
        if (!user || !user.passwordHash || (user.status !== 'ACTIVE' && user.status !== 'INVITED')) return null;

        // SECURITY: Strictly verify every account against its private bcrypt passwordHash (no phone last-4 fallback).
        const isValid = await bcrypt.compare(credentials.pin as string, user.passwordHash);
        
        if (isValid) {
          pinAttemptTracker.delete(userId);
          // Record successful login timestamp in DB asynchronously (non-blocking for instant login response)
          prisma.user.update({
            where: { id: user.id },
            data: {
              lastLoginAt: new Date(),
              lastActivityAt: new Date(),
              ...(user.status === 'INVITED' ? { status: 'ACTIVE', activatedAt: new Date() } : {})
            }
          }).catch((err) => {
            console.error('[Auth] Failed to update lastLoginAt:', err);
          });

          return {
            id: user.id,
            name: user.name,
            phone: user.phone,
            role: user.role,
            branchId: user.branchId,
            deliveryScope: user.deliveryScope,
            customPermissions: user.customPermissions,
          } as any;
        }

        const nextFailures = (tracked?.failures || 0) + 1;
        pinAttemptTracker.set(userId, {
          failures: nextFailures,
          lockedUntil: nextFailures >= PIN_LOCKOUT_MAX_ATTEMPTS ? now + PIN_LOCKOUT_MS : 0,
        });

        return null;
      },
    }),
  ],
});
