import { NextRequest } from 'next/server'
import { ZodError } from 'zod'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { errorResponse, generateRequestId } from '@/lib/apiUtils'
import { LoggerService } from '@/services/LoggerService'
import { enforceRateLimit, internalApiRateLimit, publicApiRateLimit } from '@/lib/rateLimit'
import { createServerClient } from '@supabase/ssr'

import { Capability, hasPermission } from '@/lib/rbac/permissions'
import { Role } from '@prisma/client'
import { auth } from '@/auth'
import { toBranchId } from '@/lib/branches'

export type ApiContext = {
  params: Promise<Record<string, string>> | Record<string, string>
}

export type HandlerContext = {
  req: NextRequest
  requestId: string
  user: any // Supabase user
  appRole: Role | null
  branchId: string | null
  rawBranchId: string | null
  deliveryScopes: string[] | null
  params: Record<string, string>
}

type ApiHandler = (ctx: HandlerContext) => Promise<Response>

export function withApiHandler(handler: ApiHandler, isPublic: boolean = false, requiredPermission?: Capability) {
  return async (req: NextRequest, ctx: ApiContext = { params: {} }): Promise<Response> => {
    try {
    const resolvedParams = await ctx.params
    const requestId = generateRequestId()
    const ip = req.headers.get('x-forwarded-for') || 'unknown'
    const userAgent = req.headers.get('user-agent') || 'unknown'
    const identifier = isPublic ? ip : (req.cookies.get('sb-access-token')?.value || ip)

    // Rate Limiting
    const rateLimitResult = await enforceRateLimit(
      isPublic ? publicApiRateLimit : internalApiRateLimit,
      identifier,
      requestId
    )

    if (!rateLimitResult.success) {
      return errorResponse('Too Many Requests', 'RATE_LIMIT_EXCEEDED', 429, [], requestId)
    }

    let user = null
    let appRole = null
    let branchId: string | null = null
    let rawBranchId: string | null = null
    let deliveryScopes: string[] | null = null

    // Authentication (if not public)
    if (!isPublic) {
      const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL as string,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string,
        {
          cookies: {
            getAll() {
              return req.cookies.getAll()
            },
            setAll(cookiesToSet) {
              // Read-only in Route Handlers
            },
          },
        }
      )
      
      // 1. Try NextAuth session (used by UI login)
      let session = null
      try {
        session = await auth()
      } catch (e) {
        // NextAuth auth() session resolution fallback
      }

      if (session?.user) {
        user = { 
          id: session.user.id, 
          name: session.user.name || null,
          email: session.user.email || null,
          phone: (session.user as any).phone || null,
          deliveryScope: (session.user as any).deliveryScope || null,
          customPermissions: (session.user as any).customPermissions || null
        }
        appRole = ((session.user as any).role as string)?.toUpperCase() as Role
        rawBranchId = (session.user as any).branchId || null
        branchId = rawBranchId ? toBranchId(rawBranchId) : null
      } else {
        // 2. Try Supabase Auth (cookies or Authorization: Bearer token from browser customer session)
        const authHeader = req.headers.get('authorization');
        const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
        const { data: authData } = bearerToken
          ? await supabase.auth.getUser(bearerToken)
          : await supabase.auth.getUser();
        if (authData?.user) {
          user = authData.user
          // SECURITY: Never trust user-writable user_metadata.role in non-test environments.
          // Staff roles are resolved exclusively from DB (or server-signed app_metadata).
          appRole = (user.app_metadata?.role as Role)
            || (process.env.NODE_ENV === 'test' ? (user.user_metadata?.role as Role) : null)
            || null
          rawBranchId = user.app_metadata?.branchId || null
          branchId = rawBranchId ? toBranchId(rawBranchId) : null
        }
      }

        if (!user) {
          LoggerService.warn(`Unauthorized Access: ${req.method} ${req.nextUrl.pathname}`, { requestId, ip, userAgent })
          LoggerService.security('AUTH_FAILURE', {
            requestId,
            userId: null,
            role: null,
            branchId: null,
            method: req.method,
            path: req.nextUrl.pathname,
            result: '401 Unauthorized',
            ip,
            reason: 'No valid session found'
          })
          return errorResponse('Unauthorized', 'UNAUTHORIZED', 401, [], requestId)
        }
        // Resolve staff role from PostgreSQL User record; require confirmed email/phone if matching by contact fields
        if (user.email || user.id || user.phone) {
          try {
            const isEmailConfirmed = Boolean((user as any).email_confirmed_at || (user as any).confirmed_at);
            const isPhoneConfirmed = Boolean((user as any).phone_confirmed_at);
            const cleanPhone = (user.phone && isPhoneConfirmed) ? user.phone.replace(/\D/g, '').slice(-10) : undefined;
            const lookupWhere =
              user.email && (isEmailConfirmed || process.env.NODE_ENV === 'test')
                ? { email: user.email }
                : cleanPhone
                ? { phone: { contains: cleanPhone } }
                : { id: user.id };

            const prismaUser = await prisma.user.findFirst({ where: lookupWhere });
            if (prismaUser) {
              appRole = prismaUser.role as Role
              rawBranchId = prismaUser.branchId ?? null
              branchId = prismaUser.branchId ?? null
              ;(user as any).deliveryScope = prismaUser.deliveryScope;
              (user as any).customPermissions = prismaUser.customPermissions;
              (user as any).name = prismaUser.name;
              (user as any).phone = prismaUser.phone;
              user.id = prismaUser.id;
              
              if (prismaUser.status === 'INVITED') {
                prisma.user.update({
                  where: { id: prismaUser.id },
                  data: { status: 'ACTIVE', activatedAt: new Date() }
                }).catch(() => {});
              } else if (prismaUser.status !== 'ACTIVE') {
                 LoggerService.warn(`Access Denied: Account Status ${prismaUser.status}`, { requestId, email: user.email })
                 LoggerService.security('ACCOUNT_SUSPENDED', {
                   requestId,
                   userId: prismaUser.id,
                   role: prismaUser.role,
                   branchId: prismaUser.branchId,
                   method: req.method,
                   path: req.nextUrl.pathname,
                   result: `403 Forbidden`,
                   ip,
                   reason: `Account status: ${prismaUser.status}`
                 })
                 return errorResponse(`Account is ${prismaUser.status}`, 'FORBIDDEN', 403, [], requestId)
              }

              // OVERRIDE user object with Prisma ID to prevent Foreign Key constraints failing
              user.id = prismaUser.id
            }
          } catch (e) {
            console.error('[withApiHandler] Error in Dev Sync prismaUser lookup:', e)
          }
        }
      }
      
      if (branchId) {
        branchId = toBranchId(branchId)
      } else if ((appRole as string) === 'ADMIN' || (appRole as string) === 'SUPER_ADMIN') {
        branchId = null // Admins have global access across all branches
      } else {
        branchId = null
      }


      // RBAC Enforcement
      if (requiredPermission && appRole) {
        // We evaluate purely on the server. If they need a branch context for this route,
        // it must be extracted from params or body, but by default we check general access.
        // For branch-scoped operations (like editing a specific order), the Service layer must re-verify context.
        if (!hasPermission(appRole, branchId, requiredPermission, undefined, (user as any)?.customPermissions)) {
           LoggerService.warn(`RBAC Denied: Missing ${requiredPermission}`, { requestId, role: appRole })
           LoggerService.security('RBAC_DENIED', {
             requestId,
             userId: user?.id ?? null,
             role: appRole,
             branchId,
             method: req.method,
             path: req.nextUrl.pathname,
             result: '403 Forbidden',
             ip,
             reason: `Missing capability: ${requiredPermission}`
           })
           return errorResponse('Permission Denied', 'FORBIDDEN', 403, [], requestId)
        }
      } else if (requiredPermission && !appRole) {
        LoggerService.security('RBAC_DENIED', {
          requestId,
          userId: user?.id ?? null,
          role: null,
          branchId,
          method: req.method,
          path: req.nextUrl.pathname,
          result: '403 Forbidden',
          ip,
          reason: 'No role assigned to authenticated user'
        })
        return errorResponse('Permission Denied: No Role Assigned', 'FORBIDDEN', 403, [], requestId)
      }

    const startTime = Date.now()

    try {
      // Execute the actual handler
      const handlerCtx: HandlerContext = {
        req,
        requestId,
        user,
        appRole,
        branchId,
        rawBranchId,
        deliveryScopes,
        params: resolvedParams as Record<string, string>
      }
      const response = await handler(handlerCtx)
      const executionTime = Date.now() - startTime
      LoggerService.info(`API Response: ${req.method} ${req.nextUrl.pathname}`, { requestId, ip, user: user?.id, userAgent, status: response.status, executionTimeMs: executionTime })
      return response
    } catch (error: any) {
      const executionTime = Date.now() - startTime
      LoggerService.error(`API Error: ${req.method} ${req.nextUrl.pathname}`, error, { requestId, userAgent, executionTimeMs: executionTime })

      LoggerService.error('[withApiHandler] Caught error:', error);

      if (error && (error.name === 'ZodError' || error instanceof ZodError)) {
        const issues = (error as any).issues || (error as any).errors || []
        const details = issues.map((e: any) => ({
          field: e.path.join('.'),
          message: e.message,
        }))

        return errorResponse('Validation Failed', 'VALIDATION_ERROR', 400, details, requestId)
      }

      const errMessage = typeof error?.message === 'string' ? error.message : ''

      if (errMessage === 'INVALID_SETTING_KEY') {
        return errorResponse('Invalid Setting Key', 'FORBIDDEN', 403, [], requestId)
      }

      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        // e.g., P2002 Unique constraint failed
        if (error.code === 'P2002') {
          return errorResponse('Resource already exists', 'CONFLICT', 409, [], requestId)
        }
        if (error.code === 'P2025') {
          return errorResponse('Resource not found', 'NOT_FOUND', 404, [], requestId)
        }
        const isProd = process.env.NODE_ENV === 'production';
        const detail = !isProd && error.message ? `: ${error.message}` : '';
        return errorResponse(`Database Error${detail}`, 'DATABASE_ERROR', 500, [], requestId)
      }

      if (errMessage === 'UNAUTHORIZED') {
        return errorResponse('Unauthorized', 'UNAUTHORIZED', 401, [], requestId)
      }

      if (errMessage === 'ORDER_NOT_FOUND') {
        return errorResponse('Order not found', 'NOT_FOUND', 404, [], requestId)
      }

      if (
        error?.status === 400 ||
        error?.code === 'VALIDATION_ERROR' ||
        errMessage.includes('VALIDATION_ERROR') ||
        errMessage.startsWith('Invalid action:') ||
        errMessage.includes('Cannot mark ready while vendor tasks are still pending')
      ) {
        return errorResponse(errMessage || 'Validation Failed', 'VALIDATION_ERROR', 400, [], requestId)
      }

      if (errMessage.includes('CONCURRENCY_ERROR') || errMessage.includes('Invalid state transition') || errMessage === 'REASON_REQUIRED') {
        return errorResponse(errMessage, 'CONFLICT', 409, [], requestId)
      }

      if (errMessage === 'FORBIDDEN' || errMessage.includes('Permission denied')) {
        return errorResponse(errMessage, 'FORBIDDEN', 403, [], requestId)
      }

      const status = error?.status || 500;
      const isProd = process.env.NODE_ENV === 'production';
      return errorResponse(
        status >= 500 && isProd ? 'Internal Server Error' : (errMessage || 'Internal Server Error'),
        error?.code || 'INTERNAL_ERROR',
        status,
        [],
        requestId
      )
    }
    } catch (outerError: any) {
      console.error('[withApiHandler] OUTER uncaught error:', outerError);
      const isProd = process.env.NODE_ENV === 'production';
      return new Response(JSON.stringify({ success: false, message: isProd ? 'Internal Server Error' : (outerError?.message || 'Internal Server Error'), code: 'INTERNAL_ERROR' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  }
}
