import { z } from 'zod'

export const CreateCouponSchema = z.object({
  code: z.string().trim().min(3),
  discountType: z.enum(['FLAT', 'PERCENTAGE']),
  discountValue: z.number().positive(),
  minOrderValue: z.number().positive().nullish(),
  maxDiscount: z.number().positive().nullish(),
  usageLimit: z.number().int().positive().nullish(),
  validFrom: z.string().datetime().nullish(),
  validUntil: z.string().datetime().nullish(),
  isActive: z.boolean().optional(),
  applicableBranchId: z.string().nullish(),
  applicableCategoryId: z.string().nullish(),
})

export type CreateCouponDTO = z.infer<typeof CreateCouponSchema>

export const UpdateCouponSchema = CreateCouponSchema.partial()
export type UpdateCouponDTO = z.infer<typeof UpdateCouponSchema>

export type CouponResponseDTO = {
  id: string
  code: string
  discountType: string
  discountValue: number
  minOrderValue: number | null
  maxDiscount: number | null
  usageLimit: number | null
  usedCount: number
  validFrom: string | null
  validUntil: string | null
  isActive: boolean
  applicableBranchId: string | null
  applicableCategoryId: string | null
  createdAt: string
}
