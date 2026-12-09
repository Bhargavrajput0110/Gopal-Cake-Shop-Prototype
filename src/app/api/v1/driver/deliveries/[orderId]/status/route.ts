import { NextResponse } from 'next/server'
import { prisma as db } from '@/lib/prisma'
import { withApiHandler } from '@/lib/withApiHandler'
import { TimelineService } from '@/services/TimelineService'
import { NotificationService } from '@/services/notifications/NotificationService'
import { toBranchId } from '@/lib/branches'

export const PATCH = withApiHandler(async (ctx) => {
  const { appRole, user, params } = ctx
  if (appRole !== 'DELIVERY' && appRole !== 'ADMIN' && appRole !== 'MANAGER') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { action, failureReason, cashCollected, paymentMethod, notes } = await ctx.req.json()
  const resolvedPaymentMethod = paymentMethod === 'UPI' ? 'UPI' : 'CASH'
  const orderId = params.orderId

  const order = await db.order.findUnique({ where: { id: orderId } })
  if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 })

  if (appRole === 'MANAGER' && ctx.branchId && toBranchId(order.branchId) !== toBranchId(ctx.branchId)) {
    return NextResponse.json({ error: 'Forbidden: Order belongs to another branch' }, { status: 403 })
  }

  if (appRole === 'DELIVERY') {
    if (order.driverId && order.driverId !== user.id) {
      return NextResponse.json({ error: 'Order assigned to another driver' }, { status: 403 })
    }

    // Fetch driver's deliveryScope & branchId from DB if not already in session/ctx
    let driverScope: string | null = (user as any).deliveryScope ?? null
    let driverBranchId: string | null = ctx.branchId ?? (user as any).branchId ?? null
    if (!driverScope || !driverBranchId) {
      const dbUser = await db.user.findUnique({
        where: { id: user.id },
        select: { deliveryScope: true, branchId: true }
      })
      if (dbUser) {
        driverScope = driverScope ?? dbUser.deliveryScope
        driverBranchId = driverBranchId ?? dbUser.branchId
      }
    }

    const orderBranch = toBranchId(order.branchId)
    const driverBranch = driverBranchId ? toBranchId(driverBranchId) : null
    const scope = (driverScope || (driverBranch ? 'BRANCH_ONLY' : 'ALL_BRANCHES')).toUpperCase()

    let scopeAllowed = false
    if (order.driverId === user.id) {
      // Drivers are always allowed to update orders explicitly assigned to them
      scopeAllowed = true
    } else if (scope === 'ALL_BRANCHES' || scope === 'GLOBAL') {
      scopeAllowed = true
    } else if (scope === 'UMA_PLUS_ASSIGNED') {
      scopeAllowed = orderBranch === 'uma'
    } else if (scope === 'UMA_WARASHIYA_PLUS_ASSIGNED') {
      scopeAllowed = orderBranch === 'uma' || orderBranch === 'varasiya'
    } else if (scope === 'WARASHIYA_PLUS_ASSIGNED' || scope === 'WARASHIYA') {
      scopeAllowed = orderBranch === 'varasiya'
    } else if (driverScope && driverScope.includes(',')) {
      const allowedBranches = driverScope.split(',').map((s: string) => toBranchId(s.trim()))
      scopeAllowed = allowedBranches.includes(orderBranch)
    } else if (driverScope && scope !== 'BRANCH_ONLY') {
      scopeAllowed = orderBranch === toBranchId(driverScope)
    } else {
      // BRANCH_ONLY
      scopeAllowed = Boolean(driverBranch && orderBranch === driverBranch)
    }

    if (!scopeAllowed) {
      return NextResponse.json({ error: 'Forbidden: Order outside driver delivery scope' }, { status: 403 })
    }
  }

  if (order.deliveryType !== 'DELIVERY') {
    return NextResponse.json(
      { error: 'Driver delivery updates are only allowed for DELIVERY orders' },
      { status: 400 }
    )
  }

  // Validate cashCollected if supplied
  let parsedCashCollected: number | undefined = undefined
  if (cashCollected !== undefined && cashCollected !== null) {
    if (typeof cashCollected === 'boolean' || (typeof cashCollected === 'string' && cashCollected.trim() === '')) {
      return NextResponse.json({ error: 'Invalid cashCollected amount: must be a non-negative number' }, { status: 400 })
    }
    const numericCash = typeof cashCollected === 'number' ? cashCollected : Number(cashCollected)
    if (!Number.isFinite(numericCash) || numericCash < 0) {
      return NextResponse.json({ error: 'Invalid cashCollected amount: must be a non-negative number' }, { status: 400 })
    }
    parsedCashCollected = numericCash
  }

  let newStatus = order.status
  let extraData: any = {}
  let newDriverId = order.driverId
  let allowedSourceStates: string[] = []

  switch (action) {
    case 'ACCEPTED':
      newStatus = 'ASSIGNED_TO_DRIVER'
      allowedSourceStates = ['READY_FOR_PICKUP', 'PENDING_ASSIGNMENT', 'FAILED_DELIVERY']
      if (!newDriverId) newDriverId = user.id
      break
    case 'START_TRIP':
    case 'PICKED_UP':
      newStatus = 'OUT_FOR_DELIVERY'
      allowedSourceStates = ['ASSIGNED_TO_DRIVER', 'READY_FOR_PICKUP', 'PENDING_ASSIGNMENT']
      if (!newDriverId && appRole === 'DELIVERY') newDriverId = user.id
      break
    case 'DELIVERED':
      newStatus = 'DELIVERED'
      allowedSourceStates = ['OUT_FOR_DELIVERY', 'ON_THE_WAY', 'PICKED_UP', 'ASSIGNED_TO_DRIVER']
      if (parsedCashCollected !== undefined) extraData.cashCollectedAmount = parsedCashCollected
      break
    case 'FAILED_DELIVERY':
      newStatus = 'FAILED_DELIVERY'
      allowedSourceStates = ['OUT_FOR_DELIVERY', 'ON_THE_WAY', 'PICKED_UP', 'ASSIGNED_TO_DRIVER']
      if (typeof failureReason !== 'string' || failureReason.trim() === '') {
        return NextResponse.json({ error: 'failureReason required for FAILED status' }, { status: 400 })
      }
      extraData.deliveryFailureReason = failureReason.trim()
      break
    default:
      return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
  }

  // Idempotency check: if status hasn't changed and no other state changes, return success early
  if (order.status === newStatus && order.driverId === newDriverId) {
    return NextResponse.json({ success: true, status: newStatus, message: 'Already in this state' })
  }

  if (!allowedSourceStates.includes(order.status)) {
    return NextResponse.json(
      { error: `Invalid state transition: cannot perform ${action} from status ${order.status}` },
      { status: 409 }
    )
  }

  const committed = await db.$transaction(async (tx) => {
    if (action === 'ACCEPTED') {
      const updated = await tx.order.updateMany({
        where: {
          id: orderId,
          status: order.status,
          OR: [{ driverId: null }, { driverId: user.id }]
        },
        data: {
          status: newStatus as any,
          driverId: user.id
        }
      })
      if (updated.count === 0) {
        return false
      }
    } else {
      const updated = await tx.order.updateMany({
        where: {
          id: orderId,
          status: order.status,
          ...(appRole === 'DELIVERY' ? { OR: [{ driverId: null }, { driverId: user.id }] } : {})
        },
        data: {
          status: newStatus as any,
          driverId: newDriverId,
          ...extraData
        }
      })
      if (updated.count === 0) {
        return false
      }
    }

    if (action === 'DELIVERED' && parsedCashCollected !== undefined && parsedCashCollected > 0) {
      const refId = `driver-cod-${orderId}`
      const existingLedger = await tx.ledgerEntry.findUnique({ where: { referenceId: refId } })
      if (!existingLedger) {
        await tx.ledgerEntry.create({
          data: {
            orderId,
            type: 'PAYMENT',
            amount: parsedCashCollected,
            method: resolvedPaymentMethod as any,
            status: 'SUCCESS',
            referenceId: refId,
            actorId: user.id,
            branchId: order.branchId,
            notes: `Doorstep ${resolvedPaymentMethod} collected by driver${notes ? ` — ${notes}` : ''}`,
          }
        })
      }
    }

    await TimelineService.create({
      orderId,
      actorId: user.id,
      action: action === 'FAILED_DELIVERY' ? 'MARK_FAILED' : (action === 'DELIVERED' ? 'DELIVERED' : 'DRIVER_UPDATE'),
      eventType: action === 'FAILED_DELIVERY' ? 'FAILED_DELIVERY' : 'STATE_TRANSITION',
      status: newStatus as any,
      nextState: newStatus as any,
      note: [notes, parsedCashCollected !== undefined && parsedCashCollected > 0 ? `Collected: ₹${parsedCashCollected} (${resolvedPaymentMethod})` : ''].filter(Boolean).join(' | '),
      reasonCode: typeof failureReason === 'string' && failureReason.trim() ? failureReason.trim() : null
    }, tx as any)

    return true
  })

  if (!committed) {
    return NextResponse.json(
      { error: 'Conflict: Order was already claimed or updated by another user' },
      { status: 409 }
    )
  }

  if (action === 'DELIVERED' || action === 'PICKED_UP' || action === 'START_TRIP') {
    NotificationService.handleTimelineEvent({
      action: action === 'DELIVERED' ? 'deliver' : 'out-for-delivery',
      orderId,
      actorId: user.id,
      branchId: order.branchId,
      nextState: newStatus,
      orderNumber: order.orderNumber,
      driverId: newDriverId,
      createdAt: new Date().toISOString(),
    }, `driver-${action}-${orderId}-${Date.now()}`).catch(err =>
      console.error(`[DriverStatus] WhatsApp notification failed for ${orderId}:`, err)
    )
  }

  return NextResponse.json({ success: true, status: newStatus })
})
