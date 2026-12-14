import { z } from 'zod'
import { Role, AccountStatus } from '@prisma/client'

export const InviteUserSchema = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  email: z.string().trim().email('Invalid email').nullable().optional().or(z.literal('')),
  phone: z.string().trim().nullable().optional().or(z.literal('')),
  pin: z.string().trim().regex(/^\d{4}$/, 'Login PIN must be exactly 4 digits').nullable().optional().or(z.literal('')),
  role: z.nativeEnum(Role),
  branchId: z.string().nullable().optional(),
  deliveryScope: z.string().nullable().optional(),
  customPermissions: z.string().nullable().optional(),
})

export const UpdateUserRoleSchema = z.object({
  role: z.nativeEnum(Role),
  branchId: z.string().nullable().optional(),
  deliveryScope: z.string().nullable().optional(),
  customPermissions: z.string().nullable().optional(),
})

export const UpdateUserStatusSchema = z.object({
  status: z.nativeEnum(AccountStatus),
})

export type InviteUserDTO = z.infer<typeof InviteUserSchema>
export type UpdateUserRoleDTO = z.infer<typeof UpdateUserRoleSchema>
export type UpdateUserStatusDTO = z.infer<typeof UpdateUserStatusSchema>

export type UserResponseDTO = {
  id: string
  name: string
  email: string | null
  phone: string | null
  role: Role
  status: AccountStatus
  branchId: string | null
  deliveryScope?: string | null
  customPermissions?: string | null
  createdAt: string
  lastLoginAt: string | null
}
