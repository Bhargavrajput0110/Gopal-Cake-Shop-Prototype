import { NextResponse } from 'next/server'
import { withApiHandler } from '@/lib/withApiHandler'
import { CouponService } from '@/services/CouponService'
import { UpdateCouponSchema } from '@/dtos/CouponSchemas'
import { successResponse, errorResponse } from '@/lib/apiUtils'

export const PATCH = withApiHandler(async ({ req, params, appRole, requestId }) => {
  if (!appRole || !['ADMIN', 'MANAGER'].includes(appRole)) {
    return NextResponse.json({ error: 'Forbidden. Only Admin or Manager can update coupons.' }, { status: 403 })
  }

  const id = params?.id
  if (!id) {
    return errorResponse('Coupon ID is required', 'VALIDATION_ERROR', 400, [], requestId)
  }

  let body: any
  try {
    body = await req.json()
  } catch {
    return errorResponse('Invalid JSON request body', 'VALIDATION_ERROR', 400, [], requestId)
  }

  const payload = UpdateCouponSchema.parse(body)

  try {
    const updated = await CouponService.updateCoupon(id, payload)
    return successResponse(updated, 'Coupon updated successfully', requestId)
  } catch (err: any) {
    if (err?.status === 404 || err?.code === 'NOT_FOUND' || err?.code === 'P2025') {
      return errorResponse('Coupon not found', 'NOT_FOUND', 404, [], requestId)
    }
    if (err?.code === 'P2002') {
      return errorResponse('A coupon with this code already exists', 'CONFLICT', 400, [], requestId)
    }
    throw err
  }
})

export const DELETE = withApiHandler(async ({ params, appRole, requestId }) => {
  if (!appRole || !['ADMIN', 'MANAGER'].includes(appRole)) {
    return NextResponse.json({ error: 'Forbidden. Only Admin or Manager can delete coupons.' }, { status: 403 })
  }

  const id = params?.id
  if (!id) {
    return errorResponse('Coupon ID is required', 'VALIDATION_ERROR', 400, [], requestId)
  }

  try {
    await CouponService.deleteCoupon(id)
    return successResponse({ id }, 'Coupon deleted successfully', requestId)
  } catch (err: any) {
    if (err?.status === 404 || err?.code === 'NOT_FOUND' || err?.code === 'P2025') {
      return errorResponse('Coupon not found', 'NOT_FOUND', 404, [], requestId)
    }
    throw err
  }
})

