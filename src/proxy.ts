/**
 * src/proxy.ts  —  Next.js Proxy (renamed from middleware.ts in v16)
 * ─────────────────────────────────────────────────────────────────────────────
 * Runs on the server before any page or API route is rendered.
 *
 * Responsibilities (in order):
 *   1. Route protection  — redirect unauthenticated users to /login
 *   2. Authenticated redirect — send logged-in users away from /login to role home
 *   3. Correlation ID  — inject x-correlation-id for request tracing
 *   4. Security headers  — HSTS, CSP, X-Frame-Options, etc.
 *   5. Tiered rate limiting  — per-IP limits by route class
 *
 * IMPORTANT — module boundary:
 *   This file imports ONLY from 'next-auth' and '@/auth.config'.
 *   It MUST NOT import '@/auth', '@/lib/prisma', or any module that transitively
 *   imports those, because that would pull the Prisma client + env.ts validation
 *   into the proxy bundle and crash on startup if any env vars are absent.
 *
 *   Auth.js v5 explicitly supports this split:
 *     auth.config.ts  → Edge-safe (no Prisma, used here in proxy)
 *     auth.ts         → Node-only (has Prisma adapter, used by API routes & pages)
 *
 * NOTE: This is a perimeter gate, not a data-access gate.
 * API routes additionally verify auth inside withApiHandler().
 * Server components additionally verify auth before rendering privileged UI.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
import NextAuth from 'next-auth';
import { authConfig } from '@/auth.config';

// ─────────────────────────────────────────────────────────────────────────────
// Lightweight auth wrapper — uses only authConfig (no Prisma, Edge-safe)
// ─────────────────────────────────────────────────────────────────────────────
const { auth } = NextAuth(authConfig);

// ─────────────────────────────────────────────────────────────────────────────
// Route Classification
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Paths that are fully public — no session required.
 * Matched by prefix (startsWith).
 */
const PUBLIC_PREFIXES = [
  '/',
  '/login',
  '/forgot-password',
  '/menu',
  '/product',
  '/about',
  '/track',
  '/custom',
  '/cart',
  '/checkout',
  '/contact',
  '/customer/login',
  '/customer/register',
  // Public API routes (unauthenticated reads, checkout, order tracking)
  '/api/v1/public',
  '/api/auth',       // NextAuth's own endpoints — must never be blocked
  '/api/health',
  // Next.js / Sentry internals
  '/_next',
  '/favicon.ico',
  '/sw.js',
  '/workbox-',
  '/manifest.json',
  '/icons',
];

/**
 * Paths that require an authenticated session.
 * Matched by prefix (startsWith). Sub-routes are automatically covered.
 */
const PROTECTED_PREFIXES = [
  '/admin',
  '/chef',
  '/manager',
  '/sales',
  '/driver',
  '/delivery',
  '/vendor',
  '/supplier',
  '/api/v1/chef',
  '/api/v1/admin',
  '/api/v1/orders',
  '/api/v1/customers',
  '/api/v1/debug',
  '/api/v1/test',
  '/api/v1/jobs',
  '/api/admin',
  '/api/branches',
  '/api/categories',
  '/api/coupons',
  '/api/customers',
  '/api/deliveries',
  '/api/messages',
  '/api/notifications',
  '/api/orders',
  '/api/products',
  '/api/reviews',
  '/api/settings',
  '/api/test',
];

function isPublicPath(pathname: string): boolean {
  if (pathname === '/' || pathname === '') return true;
  return PUBLIC_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(p + '/') || pathname.startsWith(p + '?')
  );
}

function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(p + '/') || pathname.startsWith(p + '?')
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Rate limit memory store
// Note: In multi-instance production, replace with Redis / Vercel KV.
// ─────────────────────────────────────────────────────────────────────────────
const rateLimit = new Map<string, { count: number; expires: number }>();

function checkRateLimit(ip: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  // Prevent unbounded growth on long-running processes
  if (rateLimit.size > 5000) {
    for (const [key, val] of rateLimit.entries()) {
      if (val.expires < now) rateLimit.delete(key);
    }
  }
  const record = rateLimit.get(ip);
  if (!record || record.expires < now) {
    rateLimit.set(ip, { count: 1, expires: now + windowMs });
    return true;
  }
  if (record.count >= limit) return false;
  record.count += 1;
  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// Role → Home path mapping
// ─────────────────────────────────────────────────────────────────────────────
function roleHomePath(role?: string): string {
  if (role?.toUpperCase().startsWith('VENDOR')) return '/vendor';
  switch (role?.toUpperCase()) {
    case 'ADMIN':       return '/admin';
    case 'MANAGER':     return '/admin/inventory';
    case 'CHEF':        return '/chef';
    case 'SALESPERSON': return '/sales';
    case 'DELIVERY':    return '/driver';
    default:            return '/';
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Proxy — wrapped with auth() for automatic session decoding (Edge-safe)
// ─────────────────────────────────────────────────────────────────────────────
export default auth(function proxy(req: NextRequest) {
  const { nextUrl } = req;
  const pathname = nextUrl.pathname;
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';
  
  // ── 0. Canonical Domain Redirect (*.vercel.app → gopalcakeshop.com) ──────
  const host = req.headers.get('host') || '';
  if (host.includes('vercel.app')) {
    const canonicalUrl = new URL(pathname + nextUrl.search, 'https://gopalcakeshop.com');
    return NextResponse.redirect(canonicalUrl, 301);
  }

  // ── 0. Inject Correlation ID ────────────────────────────────────────────────
  const requestHeaders = new Headers(req.headers);
  let correlationId = requestHeaders.get('x-request-id');
  if (!correlationId) {
    correlationId = uuidv4();
    requestHeaders.set('x-request-id', correlationId);
  }

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
  response.headers.set('x-request-id', correlationId);

  // auth() injects req.auth with the decoded JWT payload
  const session = (req as any).auth;

  // ── 1. Route Protection ────────────────────────────────────────────────────
  const baseOrigin = req.nextUrl.origin;

  const isPublicApiException =
    (req.method === 'GET' && (
      pathname === '/api/products' ||
      pathname === '/api/reviews' ||
      pathname === '/api/notifications/vapid-public-key' ||
      /^\/api\/orders\/[^/]+$/.test(pathname)
    )) ||
    (req.method === 'POST' && (
      pathname === '/api/reviews' ||
      pathname === '/api/notifications/subscribe'
    )) ||
    pathname === '/api/v1/customers/me' ||
    pathname.startsWith('/api/v1/customers/me/');

  if (isPublicPath(pathname) || isPublicApiException) {
    // Anti-loop: authenticated users landing on /login → redirect to role home
    if ((pathname === '/login' || pathname.startsWith('/login?')) && session?.user) {
      const role = (session.user as any)?.role;
      return NextResponse.redirect(new URL(roleHomePath(role), baseOrigin));
    }
    // Public path or route-handler-authenticated customer endpoint — fall through to security headers & rate limiting
  } else if (isProtectedPath(pathname)) {
    if (!session?.user) {
      if (pathname.startsWith('/api/')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      const loginUrl = new URL('/login', baseOrigin);
      loginUrl.searchParams.set('callbackUrl', `${baseOrigin}${pathname}`);
      return NextResponse.redirect(loginUrl);
    }
    
    // STRICT ROLE-BASED ACCESS CONTROL (RBAC) WITH ADMIN CUSTOM PERMISSIONS OVERRIDES
    const role = (session.user as any)?.role?.toUpperCase();
    const rawPerms = (session.user as any)?.customPermissions;
    let customPerms: Record<string, boolean> = {};
    if (rawPerms) {
      try {
        customPerms = typeof rawPerms === 'string' ? JSON.parse(rawPerms) : rawPerms;
      } catch (e) {}
    }
    
    // Inventory access: Allowed if ADMIN, MANAGER, or explicitly granted any inventory capability
    const hasInventoryAccess = role === 'ADMIN' || 
      role === 'MANAGER' || 
      customPerms['inventory_management'] === true ||
      customPerms['inv_view'] === true ||
      customPerms['inv_inward'] === true ||
      customPerms['inv_hot_bakes'] === true ||
      customPerms['inv_brownie_trays'] === true ||
      customPerms['inv_kitchen_prep'] === true ||
      customPerms['inv_raw_ingredients'] === true ||
      customPerms['inv_eod_closing'] === true ||
      customPerms['inv_spoilage_damage'] === true ||
      customPerms['inv_dead_stock'] === true ||
      customPerms['inv_financials'] === true ||
      customPerms['inv_ca_monthly_report'] === true ||
      customPerms['inv_edit_delete'] === true;
    if (pathname.startsWith('/admin/inventory') || pathname.startsWith('/api/v1/admin/inventory')) {
      if (!hasInventoryAccess) {
        return pathname.startsWith('/api/')
          ? NextResponse.json({ error: 'Forbidden' }, { status: 403 })
          : NextResponse.redirect(new URL(roleHomePath(role), baseOrigin));
      }
    } else if (pathname.startsWith('/api/admin') || pathname.startsWith('/api/v1/admin')) {
      const hasManagerAdminApi = role === 'MANAGER' && (
        pathname.startsWith('/api/admin/employees') ||
        pathname.startsWith('/api/v1/admin/drivers') ||
        pathname.startsWith('/api/v1/admin/reconciliation/health') ||
        pathname.startsWith('/api/v1/admin/accounts') ||
        pathname.startsWith('/api/v1/admin/reviews') ||
        pathname.startsWith('/api/v1/admin/analytics') ||
        pathname.startsWith('/api/v1/admin/export-report')
      );
      if (role !== 'ADMIN' && !hasManagerAdminApi) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
    } else if (pathname.startsWith('/admin') && role !== 'ADMIN' && !customPerms['settings_users']) {
      return NextResponse.redirect(new URL(roleHomePath(role), baseOrigin));
    }
    
    // Check Chef portal access: Allowed if CHEF, ADMIN, or explicitly granted kds_screen or cake_prep_stages
    const hasChefAccess = role === 'CHEF' || role === 'ADMIN' || customPerms['kds_screen'] === true || customPerms['cake_prep_stages'] === true;
    if (pathname.startsWith('/chef') && !hasChefAccess) {
      return NextResponse.redirect(new URL(roleHomePath(role), baseOrigin));
    }
    
    // Check Sales portal access: Allowed if SALESPERSON, MANAGER, ADMIN, or granted POS/orders access
    const hasSalesAccess = role === 'SALESPERSON' || role === 'MANAGER' || role === 'ADMIN' || customPerms['pos_orders'] === true || customPerms['view_orders'] === true;
    if (pathname.startsWith('/sales') && !hasSalesAccess) {
      return NextResponse.redirect(new URL(roleHomePath(role), baseOrigin));
    }
    
    // Check Driver portal access: Allowed if DELIVERY, ADMIN, or granted driver dispatch
    const hasDriverAccess = role === 'DELIVERY' || role === 'ADMIN' || customPerms['driver_dispatch'] === true;
    if ((pathname.startsWith('/driver') || pathname.startsWith('/delivery')) && !hasDriverAccess) {
      return NextResponse.redirect(new URL(roleHomePath(role), baseOrigin));
    }
    
    if (pathname.startsWith('/manager') && role !== 'MANAGER' && role !== 'ADMIN') {
      return NextResponse.redirect(new URL(roleHomePath(role), baseOrigin));
    }
    
    // Check Vendor portal access
    const hasVendorAccess = role?.startsWith('VENDOR') || role === 'ADMIN' || customPerms['vendor_florist'] === true || customPerms['vendor_photo'] === true || customPerms['vendor_acrylic'] === true;
    if (pathname.startsWith('/vendor') && !hasVendorAccess) {
      return NextResponse.redirect(new URL(roleHomePath(role), baseOrigin));
    }
    // Authenticated and authorized — fall through
  }

  // ── 2. Security Headers ────────────────────────────────────────────────────
  response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');

  // Protect internal admin/staff dashboards against clickjacking while allowing
  // public storefront pages to load inside Google Search App, Instagram, WhatsApp, etc.
  const isProtected = isProtectedPath(pathname);
  const isPaymentFlowPage = pathname.startsWith('/checkout') || pathname.startsWith('/quote') || pathname.startsWith('/order');
  if (isProtected || isPaymentFlowPage) {
    response.headers.set('X-Frame-Options', 'SAMEORIGIN');
  }
  // Prevent stale mobile PWA / bfcache snapshots on staff portals when switching apps
  if (isProtected && !pathname.startsWith('/api/')) {
    response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  }

  const csp = isProtected
    ? `
      default-src 'self';
      script-src 'self' 'unsafe-eval' 'unsafe-inline' https://vercel.live https://www.googletagmanager.com https://*.google.com https://*.googleapis.com https://*.gstatic.com https://*.google-analytics.com;
      style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
      img-src 'self' blob: data: https://res.cloudinary.com https://images.unsplash.com https:;
      font-src 'self' https://fonts.gstatic.com data:;
      connect-src 'self' https://vercel.live wss://ws-us3.pusher.com https://*.supabase.co wss://*.supabase.co https://router.project-osrm.org https://nominatim.openstreetmap.org https://images.unsplash.com https://api.cloudinary.com https://www.googletagmanager.com https://analytics.google.com https://*.google.com https://*.googleapis.com https://*.gstatic.com https://*.google-analytics.com;
      media-src 'self' https://res.cloudinary.com;
      frame-src 'self' https://vercel.live;
      object-src 'none';
      base-uri 'self';
      frame-ancestors 'self';
    `.replace(/\s{2,}/g, ' ').trim()
    : `
      default-src 'self';
      script-src 'self' 'unsafe-eval' 'unsafe-inline' https://vercel.live https://checkout.razorpay.com https://www.googletagmanager.com https://*.google.com https://*.googleapis.com https://*.gstatic.com https://*.google-analytics.com;
      style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
      img-src 'self' blob: data: https://res.cloudinary.com https://images.unsplash.com https:;
      font-src 'self' https://fonts.gstatic.com data:;
      connect-src 'self' https://vercel.live wss://ws-us3.pusher.com https://*.supabase.co wss://*.supabase.co https://api.razorpay.com https://checkout.razorpay.com https://lumberjack-cx.razorpay.com https://router.project-osrm.org https://nominatim.openstreetmap.org https://images.unsplash.com https://api.cloudinary.com https://www.googletagmanager.com https://analytics.google.com https://*.google.com https://*.googleapis.com https://*.gstatic.com https://*.google-analytics.com;
      media-src 'self' https://res.cloudinary.com;
      frame-src 'self' https://vercel.live https://api.razorpay.com https://checkout.razorpay.com;
      object-src 'none';
      base-uri 'self';
      frame-ancestors ${isPaymentFlowPage ? "'self'" : "*"};
    `.replace(/\s{2,}/g, ' ').trim();
  response.headers.set('Content-Security-Policy', csp);

  // ── 4. Tiered Rate Limiting ────────────────────────────────────────────────
  if (process.env.IS_PLAYWRIGHT !== 'true' && process.env.NODE_ENV !== 'development') {
    if (pathname.startsWith('/api/')) {
      const isReadOnlyAuthEndpoint =
        req.method === 'GET' &&
        (pathname === '/api/auth/session' || pathname === '/api/auth/providers');

      if (pathname.startsWith('/api/auth') && !isReadOnlyAuthEndpoint) {
        // Auth mutation/login endpoints — tighten per-IP limit (15 req/min) to slow brute force
        if (!checkRateLimit(`auth:${ip}`, 15, 60_000)) {
          return NextResponse.json({ error: 'Too Many Requests' }, { status: 429 });
        }
      } else if (isReadOnlyAuthEndpoint) {
        // Read-only session/provider checks — use generous internal limit so navigating /admin/* never hits 429
        const userKey = session?.user?.id ? `u:${session.user.id}` : `ip:${ip}`;
        const sessionLimit = session?.user?.id ? 300 : 120;
        if (!checkRateLimit(`internal:${userKey}`, sessionLimit, 60_000)) {
          return NextResponse.json({ error: 'Too Many Requests' }, { status: 429 });
        }
      } else if (pathname.startsWith('/api/v1/public/orders/by-phone')) {
        // Customer phone lookup — strict per-IP limit (15 req/min) to prevent phone enumeration
        if (!checkRateLimit(`phone:${ip}`, 15, 60_000)) {
          return NextResponse.json({ error: 'Too Many Requests' }, { status: 429 });
        }
      } else if (
        pathname.startsWith('/api/v1/public/checkout') ||
        pathname.startsWith('/api/v1/payments/create-')
      ) {
        // Public checkout & payment link creation — anti-abuse per-IP limit (25 req/min)
        if (!checkRateLimit(`pay:${ip}`, 25, 60_000)) {
          return NextResponse.json({ error: 'Too Many Requests' }, { status: 429 });
        }
      } else if (pathname.startsWith('/api/v1/public/coupons')) {
        // Coupon validation — moderate per-IP limit (30 req/min) to prevent code brute-forcing
        if (!checkRateLimit(`coupon:${ip}`, 30, 60_000)) {
          return NextResponse.json({ error: 'Too Many Requests' }, { status: 429 });
        }
      } else if (pathname.startsWith('/api/v1/public/')) {
        // Public catalog & tracking APIs — 60 req/min per IP
        if (!checkRateLimit(`public:${ip}`, 60, 60_000)) {
          return NextResponse.json({ error: 'Too Many Requests' }, { status: 429 });
        }
      } else if (!pathname.startsWith('/api/v1/webhooks/')) {
        // Internal authenticated APIs — key by user ID so staff sharing branch Wi-Fi don't collide at 100/min
        const userKey = session?.user?.id ? `u:${session.user.id}` : `ip:${ip}`;
        const internalLimit = session?.user?.id ? 300 : 120;
        if (!checkRateLimit(`internal:${userKey}`, internalLimit, 60_000)) {
          return NextResponse.json({ error: 'Too Many Requests' }, { status: 429 });
        }
      }
    } else if (pathname.startsWith('/login') && req.method === 'POST') {
      // Login form POSTs — keep strict 15 req/min per-IP limit
      if (!checkRateLimit(`auth:${ip}`, 15, 60_000)) {
        return NextResponse.json({ error: 'Too Many Requests' }, { status: 429 });
      }
    }
  }

  return response;
});

// ─────────────────────────────────────────────────────────────────────────────
// Matcher — control which requests invoke this proxy
// ─────────────────────────────────────────────────────────────────────────────
export const config = {
  matcher: [
    /*
     * Match every request EXCEPT:
     *  - _next/static  (static files)
     *  - _next/image   (image optimisation)
     *  - favicon.ico
     *  - sw.js / workbox (PWA service worker)
     *  - files with a dot extension (images, fonts, etc.)
     */
    '/((?!_next/static|_next/image|favicon\\.ico|sw\\.js|workbox-.*|.*\\.(?:png|jpg|jpeg|gif|webp|svg|ico|woff|woff2|ttf|otf|eot|mp4|webm|css|js\\.map)$).*)',
  ],
};
