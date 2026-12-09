import NextAuth from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { prisma } from "./lib/prisma";
import { authConfig } from "./auth.config";
import bcrypt from "bcryptjs";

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
            select: { name: true, role: true, branchId: true, deliveryScope: true, customPermissions: true, status: true },
          });
          if (fresh && (fresh.status === 'ACTIVE' || fresh.status === 'INVITED')) {
            token.name = fresh.name ?? token.name;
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

        const user = await prisma.user.findUnique({
          where: { id: credentials.id as string }
        });

        // Block SUSPENDED, DEACTIVATED, and LOCKED accounts from signing in
        if (!user || !user.passwordHash || (user.status !== 'ACTIVE' && user.status !== 'INVITED')) return null;

        let isValid = await bcrypt.compare(credentials.pin as string, user.passwordHash);
        
        // SECURITY: Privileged roles (ADMIN / MANAGER) MUST authenticate strictly with their private bcrypt PIN — never phone last-4 fallback.
        const isPrivilegedRole = user.role === 'ADMIN' || user.role === 'MANAGER';
        if (!isValid && !isPrivilegedRole && user.phone) {
          const digitsOnly = user.phone.replace(/\D/g, '');
          if (digitsOnly.length >= 4) {
            const last4 = digitsOnly.slice(-4);
            if (last4 === credentials.pin) {
              isValid = true;
            }
          }
        }
        
        if (isValid) {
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
            role: user.role,
            branchId: user.branchId,
            deliveryScope: user.deliveryScope,
            customPermissions: user.customPermissions,
          } as any;
        }

        return null;
      },
    }),
  ],
});
