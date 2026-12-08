import { getIsolatedPrisma, prisma } from '@/lib/prisma'
import { CreateCouponDTO, UpdateCouponDTO, CouponResponseDTO } from '@/dtos/CouponSchemas'
import { Prisma } from '@prisma/client'

function mapCoupon(c: any): CouponResponseDTO {
  return {
    id: c.id,
    code: c.code,
    discountType: c.discountType,
    discountValue: Number(c.discountValue),
    minOrderValue: c.minOrderValue !== null && c.minOrderValue !== undefined ? Number(c.minOrderValue) : null,
    maxDiscount: c.maxDiscount !== null && c.maxDiscount !== undefined ? Number(c.maxDiscount) : null,
    usageLimit: c.usageLimit ?? null,
    usedCount: c.usedCount ?? 0,
    validFrom: c.validFrom ? new Date(c.validFrom).toISOString() : null,
    validUntil: c.validUntil ? new Date(c.validUntil).toISOString() : null,
    isActive: c.isActive,
    applicableBranchId: c.applicableBranchId ?? null,
    applicableCategoryId: c.applicableCategoryId ?? null,
    createdAt: c.createdAt ? new Date(c.createdAt).toISOString() : new Date().toISOString(),
  }
}

export class CouponService {
  static async listCoupons(
    branchId: string | null,
    role: string | null,
    page: number = 1,
    limit: number = 20
  ): Promise<{ data: CouponResponseDTO[], total: number }> {
    const db = getIsolatedPrisma(branchId, role)
    const skip = (page - 1) * limit

    const [coupons, total] = await Promise.all([
      db.coupon.findMany({
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      db.coupon.count(),
    ])

    return {
      data: coupons.map(mapCoupon),
      total,
    }
  }

  static async createCoupon(
    data: CreateCouponDTO,
    branchId: string | null,
    role: string | null
  ): Promise<CouponResponseDTO> {
    const db = getIsolatedPrisma(branchId, role)
    const normalizedCode = data.code.trim().toUpperCase()

    const c = await db.coupon.create({
      data: {
        code: normalizedCode,
        discountType: data.discountType,
        discountValue: new Prisma.Decimal(data.discountValue),
        minOrderValue: data.minOrderValue !== null && data.minOrderValue !== undefined ? new Prisma.Decimal(data.minOrderValue) : null,
        maxDiscount: data.maxDiscount !== null && data.maxDiscount !== undefined ? new Prisma.Decimal(data.maxDiscount) : null,
        usageLimit: data.usageLimit ?? null,
        validFrom: data.validFrom ? new Date(data.validFrom) : null,
        validUntil: data.validUntil ? new Date(data.validUntil) : null,
        isActive: data.isActive ?? true,
        applicableBranchId: data.applicableBranchId || null,
        applicableCategoryId: data.applicableCategoryId || null,
      },
    })

    return mapCoupon(c)
  }

  static async updateCoupon(
    id: string,
    data: UpdateCouponDTO
  ): Promise<CouponResponseDTO> {
    const existing = await prisma.coupon.findUnique({ where: { id } })
    if (!existing) {
      const error = new Error('Coupon not found')
      ;(error as any).status = 404
      ;(error as any).code = 'NOT_FOUND'
      throw error
    }

    const updateData: Prisma.CouponUpdateInput = {}
    if (data.code !== undefined) updateData.code = data.code.trim().toUpperCase()
    if (data.discountType !== undefined) updateData.discountType = data.discountType
    if (data.discountValue !== undefined) updateData.discountValue = new Prisma.Decimal(data.discountValue)
    if (data.minOrderValue !== undefined) {
      updateData.minOrderValue = data.minOrderValue !== null ? new Prisma.Decimal(data.minOrderValue) : null
    }
    if (data.maxDiscount !== undefined) {
      updateData.maxDiscount = data.maxDiscount !== null ? new Prisma.Decimal(data.maxDiscount) : null
    }
    if (data.usageLimit !== undefined) updateData.usageLimit = data.usageLimit ?? null
    if (data.validFrom !== undefined) updateData.validFrom = data.validFrom ? new Date(data.validFrom) : null
    if (data.validUntil !== undefined) updateData.validUntil = data.validUntil ? new Date(data.validUntil) : null
    if (data.isActive !== undefined) updateData.isActive = data.isActive
    if (data.applicableBranchId !== undefined) updateData.applicableBranchId = data.applicableBranchId || null
    if (data.applicableCategoryId !== undefined) updateData.applicableCategoryId = data.applicableCategoryId || null

    const updated = await prisma.coupon.update({
      where: { id },
      data: updateData,
    })

    return mapCoupon(updated)
  }

  static async deleteCoupon(id: string): Promise<void> {
    const existing = await prisma.coupon.findUnique({ where: { id }, select: { id: true } })
    if (!existing) {
      const error = new Error('Coupon not found')
      ;(error as any).status = 404
      ;(error as any).code = 'NOT_FOUND'
      throw error
    }
    await prisma.coupon.delete({ where: { id } })
  }
}
