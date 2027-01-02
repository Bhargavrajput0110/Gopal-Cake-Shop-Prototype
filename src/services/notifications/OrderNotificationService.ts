import { prisma } from '@/lib/prisma'

type NotificationPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT'
import { globalEventEmitter } from '@/lib/EventEmitter'
import { LoggerService } from '@/services/LoggerService'
import { PushNotificationService } from '@/services/notifications/PushNotificationService'
import { getBranchFilterValues, toBranchId, toBranchShortName } from '@/lib/branches'
import { isHotBakesChefUser } from '@/lib/staffUtils'
import { hasPermission } from '@/lib/rbac/permissions'

type StaffUserTarget = {
  id: string
  role: string
  name: string | null
  phone: string | null
  branchId: string | null
  deliveryScope: string | null
  customPermissions: string | null
}

function isHotBakeOrderItem(item: {
  productName?: string | null
  notes?: string | null
  product?: { categoryId?: string | null; category?: { slug?: string | null } | null } | null
}): boolean {
  const nameLower = (item.productName || '').toLowerCase()
  const notesLower = (item.notes || '').toLowerCase()
  return Boolean(
    item.product?.categoryId === 'cmuts899k0000ygu3pigymkyy' ||
      item.product?.category?.slug === 'hot-bakes' ||
      nameLower.includes('puff') ||
      nameLower.includes('bake') ||
      nameLower.includes('patties') ||
      nameLower.includes('garlic bread') ||
      notesLower.includes('[hot_bake:')
  )
}

function resolvePortalLinkForUser(user: StaffUserTarget, context: 'order' | 'transfer' = 'order'): string {
  const role = (user.role || '').toUpperCase()
  if (role === 'ADMIN') {
    return context === 'transfer' ? '/admin/transfers' : '/admin/orders'
  }
  if (role === 'SALESPERSON') {
    return context === 'transfer' ? '/sales/transfers' : '/sales/orders'
  }
  if (role === 'MANAGER') {
    const canViewOrders = hasPermission('MANAGER' as any, user.branchId, 'view_orders' as any, undefined, user.customPermissions)
    if (context === 'transfer' && canViewOrders) return '/sales/transfers'
    return canViewOrders ? '/sales/orders' : '/admin/inventory'
  }
  if (role === 'CHEF') {
    return '/chef'
  }
  if (role === 'DELIVERY') {
    return '/driver'
  }
  if (role.startsWith('VENDOR_')) {
    return '/vendor'
  }
  return '/'
}

function driverCoversBranches(driver: StaffUserTarget, canonicalBranches: Set<string>): boolean {
  if (canonicalBranches.size === 0) return true
  const scope = (driver.deliveryScope || '').trim()
  const scopeUpper = scope.toUpperCase()
  if (scopeUpper === 'ALL_BRANCHES' || scopeUpper === 'GLOBAL' || (!driver.branchId && !scope)) {
    return true
  }
  if (scopeUpper === 'UMA_WARASHIYA_PLUS_ASSIGNED') {
    if (canonicalBranches.has('uma') || canonicalBranches.has('varasiya')) return true
  }
  if (scopeUpper === 'WARASHIYA_PLUS_ASSIGNED' || scopeUpper === 'WARASHIYA') {
    if (canonicalBranches.has('varasiya')) return true
  }
  if (scope.includes(',')) {
    for (const part of scope.split(',')) {
      if (part.trim() && canonicalBranches.has(toBranchId(part.trim()))) return true
    }
  } else if (scope) {
    if (canonicalBranches.has(toBranchId(scope))) return true
  }
  if (driver.branchId && canonicalBranches.has(toBranchId(driver.branchId))) {
    return true
  }
  return false
}

/**
 * Maps order lifecycle actions to the right active staff members (In-App Bell + SSE + Web Push).
 * Never throws so notification errors can never block order workflows.
 */
export class OrderNotificationService {
  static async notify(params: {
    action: string
    orderId: string
    orderNumber: string
    branchId: string | null
    driverId?: string | null
    actorId?: string | null
  }) {
    const { action, orderId, orderNumber, branchId, driverId, actorId } = params

    try {
      await OrderNotificationService._dispatch(action, orderId, orderNumber, branchId, driverId, actorId)
    } catch (err) {
      LoggerService.error(`[OrderNotificationService] Failed for action=${action} order=${orderId}`, err)
    }
  }

  private static async _dispatch(
    rawAction: string,
    orderId: string,
    orderNumber: string,
    branchId: string | null,
    driverId?: string | null,
    actorId?: string | null
  ) {
    const action = (rawAction || '').toLowerCase().trim()
    const eventBaseId = `notif_${action}_${orderId}_${Date.now()}`

    const orderInfo = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: {
          where: { parentItemId: null },
          include: { product: { include: { category: true } } },
        },
        transfers: {
          where: { status: { in: ['PENDING', 'ACCEPTED', 'IN_TRANSIT'] } },
          select: { id: true, fromBranchId: true, toBranchId: true, status: true },
        },
      },
    })

    const effectiveBranchId = branchId || orderInfo?.branchId || null
    const branchLabel = effectiveBranchId ? toBranchShortName(effectiveBranchId) : 'Store'
    const items = orderInfo?.items || []
    const hasHotBakes = items.some((i) => isHotBakeOrderItem(i))
    const hasNonHotBakes = items.length === 0 || items.some((i) => !isHotBakeOrderItem(i))

    // Fetch active staff once per event to accurately resolve branch aliases, Hot Bakes Chefs, and multi-branch drivers
    const activeStaff: StaffUserTarget[] = await prisma.user.findMany({
      where: { status: 'ACTIVE' },
      select: {
        id: true,
        role: true,
        name: true,
        phone: true,
        branchId: true,
        deliveryScope: true,
        customPermissions: true,
      },
    })

    const branchMatches = (userBranchId: string | null, targetBranches: (string | null | undefined)[]) => {
      const validTargets = targetBranches.filter(Boolean).map((b) => toBranchId(b!))
      if (validTargets.length === 0) return true
      if (!userBranchId) return false
      const userCanon = toBranchId(userBranchId)
      return validTargets.includes(userCanon)
    }

    const getAdmins = () => activeStaff.filter((u) => u.role === 'ADMIN')
    const getBranchSalesAndManagers = (targets: (string | null | undefined)[]) =>
      activeStaff.filter(
        (u) => (u.role === 'SALESPERSON' || u.role === 'MANAGER') && branchMatches(u.branchId, targets)
      )
    const getKitchenChefsForOrder = () => {
      const recipients: StaffUserTarget[] = []
      for (const u of activeStaff) {
        if (u.role !== 'CHEF') continue
        const isHotChef = isHotBakesChefUser(u)
        if (hasHotBakes && isHotChef) {
          recipients.push(u)
        } else if (hasNonHotBakes && !isHotChef && branchMatches(u.branchId, [effectiveBranchId])) {
          recipients.push(u)
        }
      }
      return recipients
    }
    const getDriversForBranches = (targets: (string | null | undefined)[]) => {
      const canonSet = new Set(targets.filter(Boolean).map((b) => toBranchId(b!)))
      return activeStaff.filter((u) => u.role === 'DELIVERY' && driverCoversBranches(u, canonSet))
    }

    const dispatchToTargets = async (
      targets: StaffUserTarget[],
      title: string,
      message: string,
      options: { priority?: NotificationPriority; context?: 'order' | 'transfer' } = {}
    ) => {
      const uniqueMap = new Map<string, StaffUserTarget>()
      for (const t of targets) {
        if (!t?.id) continue
        // Never send a notification back to the same staff member who triggered the action
        if (actorId && t.id === actorId) continue
        uniqueMap.set(t.id, t)
      }
      const uniqueTargets = Array.from(uniqueMap.values())
      if (uniqueTargets.length === 0) return

      const priority = options.priority || 'NORMAL'
      const linkContext = options.context || 'order'

      const createdRows = await Promise.all(
        uniqueTargets.map(async (target) => {
          const linkUrl = resolvePortalLinkForUser(target, linkContext)
          try {
            const notification = await prisma.inAppNotification.create({
              data: {
                eventId: `${eventBaseId}_${target.id}`,
                userId: target.id,
                title,
                message,
                priority,
                linkUrl,
              },
            })
            globalEventEmitter.emit('notification', { userId: target.id, notification })
            return { target, linkUrl }
          } catch (err: any) {
            if (err?.code !== 'P2002') {
              LoggerService.error(`[OrderNotificationService] InApp create failed for user=${target.id}`, err)
            }
            return null
          }
        })
      )

      // Group push deliveries by portal URL so each role lands on their own dashboard when tapping the push alert
      const byUrl = new Map<string, string[]>()
      for (const entry of createdRows) {
        if (!entry) continue
        const list = byUrl.get(entry.linkUrl) || []
        list.push(entry.target.id)
        byUrl.set(entry.linkUrl, list)
      }

      await Promise.allSettled(
        Array.from(byUrl.entries()).map(([url, userIds]) =>
          PushNotificationService.sendToUsers(userIds, {
            title,
            body: message,
            url,
            tag: `order-${orderNumber}-${action}`,
          })
        )
      )
    }

    switch (action) {
      case 'order-created': {
        const recipients = [...getBranchSalesAndManagers([effectiveBranchId]), ...getAdmins()]
        await dispatchToTargets(
          recipients,
          `New Online Order #${orderNumber}`,
          `New customer order received for ${branchLabel}. Verify and approve to kitchen.`,
          { priority: 'HIGH' }
        )
        break
      }

      case 'quote-requested': {
        const recipients = [...getBranchSalesAndManagers([effectiveBranchId]), ...getAdmins()]
        await dispatchToTargets(
          recipients,
          `New Custom Quote #${orderNumber}`,
          `A customer submitted a custom cake inquiry for ${branchLabel}. Set quote price to respond.`,
          { priority: 'HIGH' }
        )
        break
      }

      case 'pos-kitchen-created':
      case 'approve':
      case 'accept':
      case 'assign-chef': {
        const chefs = getKitchenChefsForOrder()
        const extras = action === 'approve' ? getAdmins() : []
        const itemSummary =
          items.length > 0
            ? items.map((i) => `${i.quantity}x ${i.productName}`).slice(0, 2).join(', ')
            : 'Kitchen ticket'
        await dispatchToTargets(
          [...chefs, ...extras],
          `${hasHotBakes && !hasNonHotBakes ? '🔥 Hot Bakes Ticket' : '🎂 Kitchen Ticket'} #${orderNumber}`,
          `${itemSummary} (${branchLabel}) is ready for production.`,
          { priority: orderInfo?.isPriority ? 'URGENT' : 'HIGH' }
        )
        break
      }

      case 'chef-accept':
      case 'start-making':
      case 'start-production': {
        if (action === 'chef-accept') {
          const sales = getBranchSalesAndManagers([effectiveBranchId])
          await dispatchToTargets(
            sales,
            `Kitchen Accepted — #${orderNumber}`,
            `Chef accepted order #${orderNumber} (${branchLabel}) and started preparation.`,
            { priority: 'NORMAL' }
          )
        }
        break
      }

      case 'ready':
      case 'mark-ready': {
        const isInterBranchHotBake =
          hasHotBakes && Boolean(effectiveBranchId) && toBranchId(effectiveBranchId!) !== 'varasiya'
        const targetBranches: (string | null | undefined)[] = [effectiveBranchId]
        if (isInterBranchHotBake) {
          targetBranches.push('varasiya')
        }
        const salesAndManagers = getBranchSalesAndManagers(targetBranches)
        const hasActiveTransfer = Boolean(orderInfo?.transfers && orderInfo.transfers.length > 0)
        const needsDriver = orderInfo?.deliveryType === 'DELIVERY' || hasActiveTransfer
        const assignedDriverId = driverId || orderInfo?.driverId
        const drivers = needsDriver
          ? assignedDriverId
            ? activeStaff.filter((u) => u.id === assignedDriverId)
            : getDriversForBranches(targetBranches)
          : []

        await dispatchToTargets(
          [...salesAndManagers, ...drivers],
          hasActiveTransfer ? `Transfer Ready — #${orderNumber}` : `Order Ready — #${orderNumber}`,
          hasActiveTransfer
            ? `Order #${orderNumber} is ready for inter-branch pickup to ${branchLabel}.`
            : `Order #${orderNumber} (${branchLabel}) is ready for ${orderInfo?.deliveryType === 'DELIVERY' ? 'delivery dispatch' : 'customer pickup'}.`,
          { priority: 'HIGH', context: hasActiveTransfer ? 'transfer' : 'order' }
        )
        break
      }

      case 'assign-driver': {
        const targetDriverId = driverId || orderInfo?.driverId
        if (targetDriverId) {
          const driverUser = activeStaff.find((u) => u.id === targetDriverId) || {
            id: targetDriverId,
            role: 'DELIVERY',
            name: null,
            phone: null,
            branchId: effectiveBranchId,
            deliveryScope: null,
            customPermissions: null,
          }
          await dispatchToTargets(
            [driverUser],
            `🚚 Delivery Assigned — #${orderNumber}`,
            `Order #${orderNumber} (${branchLabel}) has been assigned to you.`,
            { priority: 'HIGH' }
          )
        }
        break
      }

      case 'pick-up':
      case 'on-the-way':
      case 'start-delivery': {
        const salesAndManagers = getBranchSalesAndManagers([effectiveBranchId])
        await dispatchToTargets(
          salesAndManagers,
          `Out for Delivery — #${orderNumber}`,
          `Driver picked up order #${orderNumber} (${branchLabel}) and is on the way.`,
          { priority: 'NORMAL' }
        )
        break
      }

      case 'deliver':
      case 'delivered': {
        const recipients = [...getBranchSalesAndManagers([effectiveBranchId]), ...getAdmins()]
        await dispatchToTargets(
          recipients,
          `Order Delivered — #${orderNumber}`,
          `Order #${orderNumber} (${branchLabel}) was delivered successfully.`,
          { priority: 'NORMAL' }
        )
        break
      }

      case 'fail-delivery': {
        const recipients = [...getBranchSalesAndManagers([effectiveBranchId]), ...getAdmins()]
        await dispatchToTargets(
          recipients,
          `⚠️ Delivery Failed — #${orderNumber}`,
          `Delivery attempt failed for #${orderNumber} (${branchLabel}). Immediate follow-up required.`,
          { priority: 'URGENT' }
        )
        break
      }

      case 'payment-received': {
        const recipients = [...getBranchSalesAndManagers([effectiveBranchId]), ...getAdmins()]
        await dispatchToTargets(
          recipients,
          `Payment Received — #${orderNumber}`,
          `Online payment confirmed for order #${orderNumber} (${branchLabel}).`,
          { priority: 'NORMAL' }
        )
        break
      }

      case 'payment-failed': {
        const recipients = getBranchSalesAndManagers([effectiveBranchId])
        await dispatchToTargets(
          recipients,
          `Payment Failed — #${orderNumber}`,
          `Online payment failed for order #${orderNumber}. Customer follow-up may be needed.`,
          { priority: 'HIGH' }
        )
        break
      }

      case 'transfer-request':
      case 'transfer-requested': {
        // Direct swap: immediately notify receiving branch's Sales/Managers AND Kitchen Chefs
        const recipients = [
          ...getBranchSalesAndManagers([effectiveBranchId]),
          ...getKitchenChefsForOrder(),
          ...getAdmins(),
        ]
        await dispatchToTargets(
          recipients,
          `🔄 Incoming Swapped Order #${orderNumber}`,
          `Order #${orderNumber} has been swapped directly to ${branchLabel} (Sales + Kitchen).`,
          { priority: 'HIGH', context: 'transfer' }
        )
        break
      }

      case 'cancel': {
        const assignedChefId = orderInfo?.chefId
        const chefs = assignedChefId
          ? activeStaff.filter((u) => u.id === assignedChefId)
          : getKitchenChefsForOrder()
        const salesAndManagers = getBranchSalesAndManagers([effectiveBranchId])
        const driverTargets =
          driverId || orderInfo?.driverId
            ? activeStaff.filter((u) => u.id === (driverId || orderInfo?.driverId))
            : []
        await dispatchToTargets(
          [...chefs, ...salesAndManagers, ...driverTargets],
          `Order Cancelled — #${orderNumber}`,
          `Order #${orderNumber} (${branchLabel}) has been cancelled. Stop preparation/dispatch.`,
          { priority: 'HIGH' }
        )
        break
      }

      default:
        break
    }
  }
}
