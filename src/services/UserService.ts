import { prisma } from '@/lib/prisma'
import bcrypt from 'bcryptjs'
// Removed unused supabase import
import { InviteUserDTO, UpdateUserRoleDTO, UpdateUserStatusDTO, UserResponseDTO } from '@/dtos/UserSchemas'
import { Role, AccountStatus } from '@prisma/client'
import { hasPermission, PERMISSIONS } from '@/lib/rbac/permissions'
import { toBranchId } from '@/lib/branches'

export class UserService {
  static async listUsers(): Promise<UserResponseDTO[]> {
    const users = await prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
    })

    return users.map(u => ({
      id: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone,
      role: u.role,
      status: u.status,
      branchId: u.branchId,
      deliveryScope: u.deliveryScope,
      customPermissions: u.customPermissions,
      createdAt: u.createdAt.toISOString(),
      lastLoginAt: (u.lastLoginAt || u.lastActivityAt)?.toISOString() || null,
    }))
  }

  private static async resolveBranchId(rawBranchId?: string | null): Promise<string | null> {
    const trimmed = rawBranchId?.trim() || null
    if (!trimmed) return null

    const exact = await prisma.branch.findUnique({ where: { id: trimmed }, select: { id: true } })
    if (exact) return exact.id

    const canonical = toBranchId(trimmed)
    const allBranches = await prisma.branch.findMany({ select: { id: true, code: true, name: true } })
    const matched = allBranches.find(
      (b) =>
        b.id === canonical ||
        toBranchId(b.id) === canonical ||
        (b.code && toBranchId(b.code) === canonical) ||
        toBranchId(b.name) === canonical
    )
    if (matched) return matched.id

    throw this.httpError(`Invalid branch selected (${trimmed}).`, 400, 'VALIDATION_ERROR')
  }

  static async inviteUser(dto: InviteUserDTO, actorId: string): Promise<UserResponseDTO> {
    const cleanName = dto.name.trim()
    const cleanEmail = dto.email?.trim() ? dto.email.trim().toLowerCase() : null
    const cleanPhone = dto.phone?.trim() ? dto.phone.trim() : null
    const cleanPermissions = dto.customPermissions?.trim() ? dto.customPermissions.trim() : null
    const cleanBranchId = dto.role === 'ADMIN' ? null : await this.resolveBranchId(dto.branchId)
    const cleanPin = dto.pin?.trim() ? dto.pin.trim() : null

    if (cleanEmail) {
      const existingEmail = await prisma.user.findUnique({ where: { email: cleanEmail }, select: { id: true } })
      if (existingEmail) {
        throw this.httpError('A user with this email address already exists.', 409, 'CONFLICT')
      }
    }

    if (cleanPhone) {
      const existingPhone = await prisma.user.findUnique({ where: { phone: cleanPhone }, select: { id: true } })
      if (existingPhone) {
        throw this.httpError('A user with this phone number already exists.', 409, 'CONFLICT')
      }
    }

    if (cleanPin && !/^\d{4}$/.test(cleanPin)) {
      throw this.httpError('Login PIN must be exactly 4 digits (0-9).', 400, 'VALIDATION_ERROR')
    }

    const passwordHash = cleanPin ? await bcrypt.hash(cleanPin, 10) : 'INVITE_PENDING'
    const initialStatus: AccountStatus = cleanPin ? 'ACTIVE' : 'INVITED'

    const authUserId = `usr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`

    // 2. Create in Prisma
    const user = await prisma.user.create({
      data: {
        id: authUserId,
        name: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
        role: dto.role,
        branchId: cleanBranchId,
        deliveryScope: dto.deliveryScope?.trim() || null,
        customPermissions: cleanPermissions,
        status: initialStatus,
        passwordHash,
        invitedAt: new Date(),
        ...(initialStatus === 'ACTIVE' ? { activatedAt: new Date() } : {}),
      }
    })

    // 3. Write Audit Log
    await prisma.auditLog.create({
      data: {
        action: 'INVITE_USER',
        tableName: 'USER',
        recordId: user.id,
        actorId: actorId.startsWith('usr_dummy') || actorId.startsWith('usr_mock') ? null : actorId,
        newValue: { role: dto.role, email: cleanEmail, phone: cleanPhone, activeWithPin: !!cleanPin },
      }
    })

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      status: user.status,
      branchId: user.branchId,
      deliveryScope: user.deliveryScope,
      customPermissions: user.customPermissions,
      createdAt: user.createdAt.toISOString(),
      lastLoginAt: (user.lastLoginAt || user.lastActivityAt)?.toISOString() || null,
    }
  }

  private static httpError(message: string, status: number, code: string): Error {
    const err: any = new Error(message)
    err.status = status
    err.code = code
    return err
  }

  static async updateRole(userId: string, dto: UpdateUserRoleDTO, actorId: string): Promise<UserResponseDTO> {
    if (userId === actorId) {
      throw this.httpError("You cannot change your own role.", 403, 'FORBIDDEN')
    }

    // Protect last MANAGE_USERS capability
    const targetUser = await prisma.user.findUnique({ where: { id: userId } })
    if (!targetUser) throw this.httpError("User not found", 404, 'NOT_FOUND')
    
    if (hasPermission(targetUser.role, null, PERMISSIONS.MANAGE_USERS) && !hasPermission(dto.role, null, PERMISSIONS.MANAGE_USERS)) {
      const activeAdmins = await prisma.user.count({
        where: { role: 'ADMIN', status: 'ACTIVE', id: { not: userId } }
      })
      if (activeAdmins === 0) {
        throw this.httpError("Cannot remove the last user with manage_users capability.", 400, 'BAD_REQUEST')
      }
    }

    const resolvedBranchId = dto.role === 'ADMIN' ? null : await this.resolveBranchId(dto.branchId)

    // 1. Commit DB transaction
    const user = await prisma.user.update({
      where: { id: userId },
      data: {
        role: dto.role,
        branchId: resolvedBranchId,
        deliveryScope: dto.deliveryScope !== undefined ? (dto.deliveryScope?.trim() || null) : undefined,
        customPermissions: dto.customPermissions !== undefined ? (dto.customPermissions?.trim() || null) : undefined,
      }
    })

    // 2. Invalidate Sessions
    // Supabase doesn't have a direct "signOut(userId)" for another user in the standard JS client easily
    // without the Admin API. Since we use NextAuth now, session invalidation would require a separate mechanism
    // (e.g., storing a session valid-after timestamp in the DB). For now, we update the DB.

    // 3. Write Audit Log
    await prisma.auditLog.create({
      data: {
        action: 'UPDATE_USER_ROLE',
        tableName: 'USER',
        recordId: user.id,
        actorId: actorId.startsWith('usr_dummy') || actorId.startsWith('usr_mock') ? null : actorId,
        oldValue: { role: targetUser.role, branch: targetUser.branchId },
        newValue: { role: dto.role, branch: dto.branchId },
      }
    })

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      status: user.status,
      branchId: user.branchId,
      deliveryScope: user.deliveryScope,
      customPermissions: user.customPermissions,
      createdAt: user.createdAt.toISOString(),
      lastLoginAt: (user.lastLoginAt || user.lastActivityAt)?.toISOString() || null,
    }
  }

  static async updatePermissions(
    userId: string,
    dto: {
      customPermissions: string | null
      branchId?: string | null
      deliveryScope?: string | null
    },
    actorId: string
  ): Promise<UserResponseDTO> {
    const targetUser = await prisma.user.findUnique({ where: { id: userId } })
    if (!targetUser) throw this.httpError("User not found", 404, 'NOT_FOUND')

    // Parse proposed customPermissions safely to guard against self-lockout or removing the sole MANAGE_USERS admin
    let parsedPerms: Record<string, boolean> = {}
    if (dto.customPermissions) {
      try {
        const parsed = JSON.parse(dto.customPermissions)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          parsedPerms = parsed
        }
      } catch {
        throw this.httpError('customPermissions must be a valid JSON object', 400, 'VALIDATION_ERROR')
      }
    }

    const revokesUserMgmt =
      parsedPerms['settings_users'] === false || parsedPerms['manage_users'] === false

    if (revokesUserMgmt) {
      if (userId === actorId) {
        throw this.httpError(
          'You cannot revoke your own user management permission.',
          403,
          'FORBIDDEN'
        )
      }
      if (targetUser.role === 'ADMIN' && targetUser.status === 'ACTIVE') {
        const otherActiveAdmins = await prisma.user.count({
          where: { role: 'ADMIN', status: 'ACTIVE', id: { not: userId } },
        })
        if (otherActiveAdmins === 0) {
          throw this.httpError(
            'Cannot revoke user management permission from the last active admin.',
            400,
            'BAD_REQUEST'
          )
        }
      }
    }

    const user = await prisma.user.update({
      where: { id: userId },
      data: {
        customPermissions: dto.customPermissions,
        ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
        ...(dto.deliveryScope !== undefined ? { deliveryScope: dto.deliveryScope } : {}),
      }
    })

    await prisma.auditLog.create({
      data: {
        action: 'UPDATE_USER_PERMISSIONS',
        tableName: 'USER',
        recordId: user.id,
        actorId: actorId.startsWith('usr_dummy') || actorId.startsWith('usr_mock') ? null : actorId,
        oldValue: { customPermissions: targetUser.customPermissions },
        newValue: { customPermissions: dto.customPermissions },
      }
    })

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      status: user.status,
      branchId: user.branchId,
      deliveryScope: user.deliveryScope,
      customPermissions: user.customPermissions,
      createdAt: user.createdAt.toISOString(),
      lastLoginAt: (user.lastLoginAt || user.lastActivityAt)?.toISOString() || null,
    }
  }

  static async updateStatus(userId: string, dto: UpdateUserStatusDTO, actorId: string): Promise<UserResponseDTO> {
    if (userId === actorId) {
      throw this.httpError("You cannot change your own status.", 403, 'FORBIDDEN')
    }

    const targetUser = await prisma.user.findUnique({ where: { id: userId } })
    if (!targetUser) throw this.httpError("User not found", 404, 'NOT_FOUND')

    // Protect last MANAGE_USERS capability from being deactivated/suspended
    if (hasPermission(targetUser.role, null, PERMISSIONS.MANAGE_USERS) && dto.status !== 'ACTIVE') {
      const activeAdmins = await prisma.user.count({
        where: { role: 'ADMIN', status: 'ACTIVE', id: { not: userId } }
      })
      if (activeAdmins === 0) {
        throw this.httpError("Cannot deactivate/suspend the last user with manage_users capability.", 400, 'BAD_REQUEST')
      }
    }

    const timestamps: any = {}
    if (dto.status === 'SUSPENDED') timestamps.suspendedAt = new Date()
    if (dto.status === 'DEACTIVATED') timestamps.deactivatedAt = new Date()
    if (dto.status === 'ACTIVE' && targetUser.status !== 'ACTIVE') timestamps.activatedAt = new Date()

    // 1. Commit DB transaction
    const user = await prisma.user.update({
      where: { id: userId },
      data: {
        status: dto.status,
        ...timestamps
      }
    })

    // 2. Invalidate Sessions if denying access
    if (dto.status !== 'ACTIVE' && dto.status !== 'INVITED') {
      // Invalidate via Supabase admin client here
    }

    // 3. Write Audit Log
    await prisma.auditLog.create({
      data: {
        action: 'UPDATE_USER_STATUS',
        tableName: 'USER',
        recordId: user.id,
        actorId: actorId.startsWith('usr_dummy') || actorId.startsWith('usr_mock') ? null : actorId,
        oldValue: { status: targetUser.status },
        newValue: { status: dto.status },
      }
    })

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      status: user.status,
      branchId: user.branchId,
      deliveryScope: user.deliveryScope,
      customPermissions: user.customPermissions,
      createdAt: user.createdAt.toISOString(),
      lastLoginAt: (user.lastLoginAt || user.lastActivityAt)?.toISOString() || null,
    }
  }

  static async resetPin(userId: string, newPin: string, actorId: string): Promise<{ success: boolean; userId: string }> {
    const cleanPin = String(newPin || '').trim()
    if (!/^\d{4}$/.test(cleanPin)) {
      throw this.httpError('PIN must be exactly 4 digits (0-9).', 400, 'BAD_REQUEST')
    }

    const targetUser = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true } })
    if (!targetUser) {
      throw this.httpError('User not found', 404, 'NOT_FOUND')
    }

    const passwordHash = await bcrypt.hash(cleanPin, 10)

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash },
      })
      await tx.auditLog.create({
        data: {
          action: 'RESET_USER_PIN',
          tableName: 'USER',
          recordId: userId,
          actorId: actorId.startsWith('usr_dummy') || actorId.startsWith('usr_mock') ? null : actorId,
          oldValue: { pinChanged: true },
          newValue: { pinChanged: true, targetName: targetUser.name },
        },
      })
    })

    return { success: true, userId }
  }
}
