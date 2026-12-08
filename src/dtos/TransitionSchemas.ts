import { z } from 'zod'

export const TransitionActionSchema = z.enum([
  'checkout',
  'approve',
  'chef-accept',
  'start-making',
  'start-decorating',
  'ready',
  'assign-driver',
  'pick-up',
  'on-the-way',
  'deliver',
  'fail-delivery',
  'complete',
  'cancel',
  'auto-queue',
  'send-quote'
])

export const ExecuteTransitionSchema = z.object({
  action: TransitionActionSchema,
  note: z.string().optional(),
  reasonCode: z.string().optional(),
  proofUrl: z.string().url().optional(),
  discount: z.number().optional(),
  basePrice: z.number().optional()
}).superRefine((data, ctx) => {
  if (data.action === 'send-quote') {
    if (data.basePrice === undefined || !Number.isFinite(data.basePrice) || data.basePrice <= 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['basePrice'],
        message: 'basePrice must be greater than 0 for send-quote',
      })
    }
    if (data.discount !== undefined) {
      if (!Number.isFinite(data.discount) || data.discount < 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['discount'],
          message: 'discount must be greater than or equal to 0',
        })
      } else if (data.basePrice !== undefined && data.discount > data.basePrice) {
        ctx.addIssue({
          code: 'custom',
          path: ['discount'],
          message: 'discount cannot exceed basePrice',
        })
      }
    }
  } else {
    if (data.discount !== undefined && (!Number.isFinite(data.discount) || data.discount < 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['discount'],
        message: 'discount must be greater than or equal to 0',
      })
    }
    if (data.basePrice !== undefined && (!Number.isFinite(data.basePrice) || data.basePrice <= 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['basePrice'],
        message: 'basePrice must be greater than 0',
      })
    }
    if (data.basePrice !== undefined && data.discount !== undefined && data.discount > data.basePrice) {
      ctx.addIssue({
        code: 'custom',
        path: ['discount'],
        message: 'discount cannot exceed basePrice',
      })
    }
  }
})

export type ExecuteTransitionDTO = z.infer<typeof ExecuteTransitionSchema>
