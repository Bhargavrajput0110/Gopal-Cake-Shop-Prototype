import { NextResponse } from 'next/server'
import { withApiHandler } from '@/lib/withApiHandler'
import { OrderService } from '@/services/OrderService'
import { CreateDraftOrderSchema } from '@/dtos/OrderSchemas'
import { successResponse, createdResponse, paginatedResponse } from '@/lib/apiUtils'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * @swagger
 * /api/v1/orders:
 *   get:
 *     summary: List draft orders
 *     description: Returns a paginated list of orders, isolated by branch for branch staff.
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 */
export const GET = withApiHandler(async ({ req, user, appRole, branchId, rawBranchId, requestId }) => {
  if (appRole && String(appRole).toUpperCase().startsWith('VENDOR_')) {
    return NextResponse.json({ success: false, error: 'Forbidden', message: 'Forbidden', code: 'FORBIDDEN' }, { status: 403 })
  }
  try {
    const searchParams = req.nextUrl.searchParams
    const page = parseInt(searchParams.get('page') || '1', 10)
    const limit = parseInt(searchParams.get('limit') || '20', 10)
    const status = searchParams.get('status') || undefined
    const branch = searchParams.get('branch') || undefined
    const search = searchParams.get('search') || undefined
    const startDate = searchParams.get('startDate') || undefined
    const endDate = searchParams.get('endDate') || undefined
    const sortField = searchParams.get('sortField') || undefined
    const sortOrder = searchParams.get('sortOrder') || undefined
    const dueSoon = searchParams.get('dueSoon') === 'true'
    const hasIssues = searchParams.get('hasIssues') === 'true'
    const driverId = searchParams.get('driverId') || undefined
    const liveOnly = searchParams.get('liveOnly') === 'true'
    const pendingPayment = searchParams.get('pendingPayment') === 'true'

    const { data, total } = await OrderService.listOrders(rawBranchId || branchId, appRole, page, limit, { status, branch, driverId, search, startDate, endDate, sortField, sortOrder, dueSoon, hasIssues, user, liveOnly, pendingPayment })
    return paginatedResponse(data, page, limit, total, 'Orders fetched successfully', requestId)
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || String(err) }, { status: 500 })
  }
})

/**
 * @swagger
 * /api/v1/orders:
 *   post:
 *     summary: Create a draft order
 */
export const POST = withApiHandler(async ({ req, appRole, branchId, rawBranchId, requestId }) => {
  const normalizedRole = appRole ? String(appRole).toUpperCase() : ''
  if (!['ADMIN', 'MANAGER', 'SALESPERSON'].includes(normalizedRole)) {
    return NextResponse.json({ success: false, error: 'Forbidden', message: 'Forbidden', code: 'FORBIDDEN' }, { status: 403 })
  }
  const body = await req.json()
  const payload = CreateDraftOrderSchema.parse(body)

  if (normalizedRole !== 'ADMIN') {
    const effectiveBranchId = rawBranchId || branchId
    if (!effectiveBranchId) {
      return NextResponse.json({ success: false, error: 'Forbidden: No branch assigned', message: 'Forbidden: No branch assigned', code: 'FORBIDDEN' }, { status: 403 })
    }
    payload.branchId = effectiveBranchId
  }

  const order = await OrderService.createDraftOrder(payload, rawBranchId || branchId, appRole)
  return createdResponse(order, 'Draft order created successfully', requestId)
})
