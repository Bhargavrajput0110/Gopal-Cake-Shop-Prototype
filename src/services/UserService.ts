import { prisma } from '@/lib/prisma'
import bcrypt from 'bcryptjs'
// Removed unused supabase import
import { InviteUserDTO, UpdateUserRoleDTO, UpdateUserStatusDTO, UserResponseDTO } from '@/dtos/UserSchemas'
import { Role, AccountStatus } from '@prisma/client'
import { hasPermission, PERMISSIONS } from '@/lib/rbac/permissions'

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

  static async inviteUser(dto: InviteUserDTO, actorId: string): Promise<UserResponseDTO> {
    // Since migration to NextAuth (auth.ts) with Prisma, we no longer need to sync with Supabase Auth.
    // We just generate a standard CUID for the new user ID.
    const authUserId = `usr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`

    // 2. Create in Prisma
    const user = await prisma.user.create({
      data: {
        id: authUserId,
        name: dto.name,
        email: dto.email,
        phone: dto.phone,
        role: dto.role,
        branchId: dto.branchId,
        deliveryScope: dto.deliveryScope || null,
        customPermissions: dto.customPermissions || null,
        status: 'INVITED',
        passwordHash: 'INVITE_PENDING',
        invitedAt: new Date(),
      }
    })

    // 3. Write Audit Log
    await prisma.auditLog.create({
      data: {
        action: 'INVITE_USER',
        tableName: 'USER',
        recordId: user.id,
        actorId: actorId.startsWith('usr_dummy') || actorId.startsWith('usr_mock') ? null : actorId,
        newValue: { role: dto.role, email: dto.email },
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

    // 1. Commit DB transaction
    const user = await prisma.user.update({
      where: { id: userId },
      data: {
        role: dto.role,
        branchId: dto.branchId,
        deliveryScope: dto.deliveryScope !== undefined ? dto.deliveryScope : undefined,
        customPermissions: dto.customPermissions !== undefined ? dto.customPermissions : undefined,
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
