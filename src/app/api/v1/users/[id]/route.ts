import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withApiHandler } from '@/lib/withApiHandler'
import { UserService } from '@/services/UserService'
import { UpdateUserRoleSchema, UpdateUserStatusSchema } from '@/dtos/UserSchemas'
import { PERMISSIONS } from '@/lib/rbac/permissions'

const CustomPermissionsValueSchema = z
  .union([z.string(), z.record(z.string(), z.boolean()), z.null()])
  .transform((val) => {
    if (val === null) return null
    if (typeof val === 'string') {
      const trimmed = val.trim()
      if (!trimmed) return null
      return trimmed
    }
    return JSON.stringify(val)
  })
  .refine((val) => {
    if (val === null) return true
    try {
      const parsed = JSON.parse(val)
      return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
    } catch {
      return false
    }
  }, 'customPermissions must be a valid JSON object or null')

const UpdateUserPermissionsSchema = z.object({
  customPermissions: CustomPermissionsValueSchema,
  branchId: z.string().nullable().optional(),
  deliveryScope: z.string().nullable().optional(),
})

export const PATCH = withApiHandler(async (ctx) => {
  let body: any
  try {
    body = await ctx.req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })
  }

  const id = ctx.params.id

  // Normalize object customPermissions to JSON string if role is also present
  const normalizedBody = {
    ...body,
    ...(body.customPermissions && typeof body.customPermissions === 'object' && !Array.isArray(body.customPermissions)
      ? { customPermissions: JSON.stringify(body.customPermissions) }
      : {}),
  }

  // Reset 4-digit private login PIN (strictly Admin / MANAGE_USERS)
  if (typeof normalizedBody.pin === 'string') {
    const result = await UserService.resetPin(id, normalizedBody.pin, ctx.user.id)
    return NextResponse.json(result)
  }

  // Determine which schema matches the payload
  if (normalizedBody.role !== undefined) {
    if ('customPermissions' in body) {
      normalizedBody.customPermissions = CustomPermissionsValueSchema.parse(body.customPermissions)
    }
    const data = UpdateUserRoleSchema.parse(normalizedBody)
    const user = await UserService.updateRole(id, data, ctx.user.id)
    return NextResponse.json(user)
  }

  if (normalizedBody.status !== undefined) {
    const data = UpdateUserStatusSchema.parse(normalizedBody)
    const user = await UserService.updateStatus(id, data, ctx.user.id)
    return NextResponse.json(user)
  }

  if ('customPermissions' in body) {
    const data = UpdateUserPermissionsSchema.parse(body)
    const user = await UserService.updatePermissions(id, data, ctx.user.id)
    return NextResponse.json(user)
  }

  return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })
}, false, PERMISSIONS.MANAGE_USERS)
