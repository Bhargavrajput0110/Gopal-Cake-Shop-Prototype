import { prisma } from '@/lib/prisma'
import { toBranchId, toBranchShortName } from '@/lib/branches'
import { OrderStateMachine, TransitionAction, AppRole, OrderStatus, STATE_MACHINE } from '@/lib/OrderStateMachine'
import { TimelineService } from '@/services/TimelineService'
import { OrderNotificationService } from '@/services/notifications/OrderNotificationService'
import { NotificationService } from '@/services/notifications/NotificationService'
import { scheduleOutboxDrain } from '@/services/event-bus/scheduleOutboxDrain'
import { isHotBakesChefUser } from '@/lib/staffUtils'
import { restoreOrderHotBakesStockInTx } from '@/lib/inventory/hotBakesInventorySync'
import { SettingsService } from '@/services/SettingsService'
import { runAfterResponse } from '@/lib/backgroundTask'

export class OrderTransitionService {
  static async transitionState(params: {
    orderId: string,
    action: TransitionAction,
    actorId: string,
    appRole: AppRole,
    branchId: string | null,
    note?: string,
    reasonCode?: string,
    basePrice?: number,
    discount?: number
  }): Promise<void> {
    const { orderId, action, actorId, appRole, branchId, note, reasonCode, basePrice, discount } = params
    const role = appRole

    // Read the current order to get its state and delivery type
    // We do this outside the transaction to validate first, 
    // but we will still conditionally update inside the transaction to prevent races.
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { branch: true, items: { include: { product: { include: { category: true } } } } }
    })

    if (!order) {
      throw new Error('ORDER_NOT_FOUND')
    }

    // Allow cross-branch overrides for drivers if assigned, OR staff at destination/source branch of an inter-branch transfer,
    // OR Hot Bakes Chef (Santosh) who handles hot bakes from ALL branches.
    const normOrderBranch = toBranchId(order.branchId)
    const normUserBranch = branchId ? toBranchId(branchId) : null

    if (normUserBranch && role !== 'ADMIN' && normOrderBranch !== normUserBranch) {
      let isAllowed = false
      if (role === 'DELIVERY' && order.driverId === actorId) {
        isAllowed = true
      } else if (role === 'CHEF') {
        const isHotBakeOrder = order.items?.some((i: any) => 
          i.product?.categoryId === 'cmuts899k0000ygu3pigymkyy' ||
          i.product?.category?.slug === 'hot-bakes' ||
          i.productName?.toLowerCase().includes('puff') ||
          i.productName?.toLowerCase().includes('bake') ||
          i.productName?.toLowerCase().includes('patties') ||
          i.productName?.toLowerCase().includes('garlic bread') ||
          i.notes?.toLowerCase().includes('[hot_bake:')
        );
        if (isHotBakeOrder) {
          isAllowed = true;
        } else {
          const actor = await prisma.user.findUnique({
            where: { id: actorId },
            select: { phone: true, name: true, role: true, customPermissions: true }
          });
          if (isHotBakesChefUser(actor)) {
            isAllowed = true;
          }
        }
      } else {
        const transfer = await prisma.branchTransfer.findFirst({
          where: {
            OR: [
              { orderId: order.id },
              { orderId: order.orderNumber }
            ]
          }
        })
        if (transfer) {
          const normFrom = toBranchId(transfer.fromBranchId)
          const normTo = toBranchId(transfer.toBranchId)
          if (normUserBranch === normFrom || normUserBranch === normTo) {
            isAllowed = true
          }
        }
      }

      if (!isAllowed) {
        console.log(`[FORBIDDEN] order.branchId: ${order.branchId}, user.branchId: ${branchId}, role: ${role}`)
        throw new Error('FORBIDDEN')
      }
    }

    const currentState = order.status as OrderStatus
    const isDriverClaimAction = action === 'assign-driver' || action === 'pick-up' || action === 'on-the-way'
    const isDriverAction = ['assign-driver', 'pick-up', 'on-the-way', 'deliver', 'fail-delivery'].includes(action)

    // Enforce driver ownership across ALL driver actions (never let Driver B mutate Driver A's order)
    if (role === 'DELIVERY' && isDriverAction && order.driverId && order.driverId !== actorId) {
      throw new Error('FORBIDDEN')
    }

    // Validate quote pricing fields on send-quote (and whenever basePrice/discount are passed)
    if (action === 'send-quote') {
      if (basePrice === undefined || !Number.isFinite(basePrice) || basePrice <= 0) {
        const err: any = new Error('VALIDATION_ERROR: basePrice must be greater than 0 for send-quote')
        err.status = 400
        err.code = 'VALIDATION_ERROR'
        throw err
      }
      const effectiveDiscount = discount ?? 0
      if (!Number.isFinite(effectiveDiscount) || effectiveDiscount < 0) {
        const err: any = new Error('VALIDATION_ERROR: discount must be greater than or equal to 0')
        err.status = 400
        err.code = 'VALIDATION_ERROR'
        throw err
      }
      if (effectiveDiscount > basePrice) {
        const err: any = new Error('VALIDATION_ERROR: discount cannot exceed basePrice')
        err.status = 400
        err.code = 'VALIDATION_ERROR'
        throw err
      }
    }

    // Special case: PICKUP order already in READY_FOR_PICKUP + action = 'ready'
    // This happens when a salesperson clicks "Notify Customer" after an inter-branch
    // transfer delivery. The order stays in READY_FOR_PICKUP — we must NOT idempotency-skip
    // because the customer WhatsApp notification needs to be fired NOW.
    const isPickupReNotification =
      action === 'ready' &&
      currentState === 'READY_FOR_PICKUP' &&
      (order.deliveryType?.toUpperCase() === 'PICKUP')

    let effectiveRole: AppRole = appRole;
    if (['chef-accept', 'start-making', 'start-decorating', 'ready'].includes(action) && appRole !== 'CHEF' && appRole !== 'ADMIN') {
      try {
        const actor = await prisma.user.findUnique({
          where: { id: actorId },
          select: { customPermissions: true }
        });
        if (actor?.customPermissions) {
          const perms = JSON.parse(actor.customPermissions);
          if (perms.kds_screen || perms.cake_prep_stages) {
            effectiveRole = 'CHEF';
          }
        }
      } catch (e) {
        // Fallback to appRole
      }
    }

    // Check role authorization BEFORE idempotency early-return so unauthorized roles never get a 200 state oracle
    const targetConfig = STATE_MACHINE.find((t: any) => t.action === action)
    const isAlreadyReadyForDelivery = action === 'ready' && currentState === 'PENDING_ASSIGNMENT'
    if (
      !isPickupReNotification &&
      action !== 'send-quote' &&
      targetConfig &&
      (currentState === targetConfig.next || isAlreadyReadyForDelivery)
    ) {
      const roleAuthorized = effectiveRole === 'ADMIN' || targetConfig.roles.includes(effectiveRole)
      if (!roleAuthorized) {
        throw new Error(`Permission denied: Role '${effectiveRole}' is not allowed to perform action '${action}'`)
      }
      if (isDriverAction) {
        if (order.driverId === actorId) {
          console.log(`[Idempotent] Order ${orderId} is already in state ${currentState} for driver ${actorId}`)
          return
        }
        if (order.driverId && order.driverId !== actorId && role !== 'ADMIN') {
          throw new Error('CONCURRENCY_ERROR: Order is already assigned to another driver.')
        }
        if (role === 'ADMIN') {
          return
        }
      } else if (action === 'chef-accept') {
        if (order.chefId === actorId) {
          console.log(`[Idempotent] Order ${orderId} is already in state ${currentState} for chef ${actorId}`)
          return
        }
        if (order.chefId && order.chefId !== actorId && role !== 'ADMIN') {
          throw new Error('CONCURRENCY_ERROR: Order is already accepted by another chef.')
        }
        if (role === 'ADMIN') {
          return
        }
      } else {
        console.log(`[Idempotent] Order ${orderId} is already in state ${currentState} for action ${action}`)
        return
      }
    }

    const config = OrderStateMachine.validate(action, currentState, effectiveRole, order.deliveryType as any)

    // Prevent another chef from working on or marking ready an order already accepted by a different chef
    if (
      role === 'CHEF' &&
      ['start-making', 'start-decorating', 'ready'].includes(action) &&
      order.chefId &&
      order.chefId !== actorId
    ) {
      throw new Error('CONCURRENCY_ERROR: This order is already accepted by another chef.')
    }

    if (config.requireReason && !note) {
      throw new Error('REASON_REQUIRED')
    }

    // Block marking order ready while any linked VendorTask is still unfinished (unless PICKUP re-notification or ADMIN override)
    if (action === 'ready' && !isPickupReNotification && appRole !== 'ADMIN') {
      const pendingVendorTasks = await prisma.vendorTask.count({
        where: {
          orderId,
          status: {
            notIn: [
              'READY', 'ready',
              'READY_FOR_PICKUP', 'ready_for_pickup',
              'DELIVERED', 'delivered',
              'COMPLETED', 'completed',
              'CANCELLED', 'cancelled',
            ]
          }
        }
      })
      if (pendingVendorTasks > 0) {
        const err: any = new Error('Cannot mark ready while vendor tasks are still pending')
        err.status = 400
        err.code = 'VALIDATION_ERROR'
        throw err
      }
    }

    // Determine final next state
    // If the transition is to READY_FOR_PICKUP and it's a DELIVERY order, it auto-queues.
    // However, the rule says "Auto-Queued Transitions: The transition READY_FOR_PICKUP -> PENDING_ASSIGNMENT is automatic for delivery orders inside the OrderTransitionService."
    let nextState = config.next
    const extraTimelineEvents: any[] = []

    let eventType: 'STATE_TRANSITION' | 'ADMIN_OVERRIDE' | 'CANCELLATION' | 'FAILED_DELIVERY' = 'STATE_TRANSITION'
    if (action === 'cancel') eventType = 'CANCELLATION'
    else if (action === 'fail-delivery') eventType = 'FAILED_DELIVERY'
    else if (role === 'ADMIN') eventType = 'ADMIN_OVERRIDE'

    if (nextState === 'READY_FOR_PICKUP' && order.deliveryType === 'DELIVERY' && order.branch.deliveryEnabled) {
      nextState = 'PENDING_ASSIGNMENT'
      // We will create two timeline events to reflect the rapid automated state change
      extraTimelineEvents.push({
        id: `evt_${Date.now()}_auto`,
        actorId: null,
        role: 'SYSTEM',
        previousState: 'READY_FOR_PICKUP',
        nextState: 'PENDING_ASSIGNMENT',
        status: 'PENDING_ASSIGNMENT',
        action: 'auto-queue',
        eventType: 'SYSTEM_ACTION',
        systemGenerated: true,
        note: 'System auto-queued for delivery',
        branchId: order.branchId
      })
    }

    const eventId = `evt_${Date.now()}_${Math.floor(Math.random() * 1000)}`

    const timelineData = {
      id: eventId,
      actorId,
      role: appRole,
      previousState: currentState,
      nextState: config.next, // Log the original target before auto-queue
      status: config.next,
      action,
      eventType,
      systemGenerated: false,
      reasonCode,
      note,
      branchId: order.branchId
    }

    // Notifications and Event Bus are now handled via TimelineService and OutboxProcessor.

    // Interactive Transaction
    let skippedAsIdempotent = false
    await prisma.$transaction(async (tx) => {
      // 1. Update Order Status Conditionally
      // For PICKUP re-notification (READY_FOR_PICKUP → READY_FOR_PICKUP), skip the status update
      // because the order is already in the right state — we just need to fire the notification.
      if (!isPickupReNotification && (currentState !== nextState || action === 'send-quote' || (isDriverClaimAction && !order.driverId))) {
        const updateData: any = {
          status: nextState
        }

        if (action === 'chef-accept') {
          updateData.chefId = actorId
        }

        if (isDriverClaimAction) {
          updateData.driverId = actorId
        }

        // If this action carries pricing details (like send-quote or approve), update the amounts
        if (basePrice !== undefined) {
          updateData.subtotal = basePrice
          updateData.discount = discount ?? 0
          updateData.totalAmount = Math.max(0, basePrice - (discount || 0)) + Number(order.deliveryCharge || 0)
        }

        if (order.type === 'QUOTE' && nextState === 'WAITING_FOR_CHEF') {
          updateData.type = 'ORDER'
        }

        const updateWhere: any = {
          id: orderId,
          status: currentState // Concurrency check
        }

        if (isDriverAction && role === 'DELIVERY') {
          updateWhere.OR = [{ driverId: null }, { driverId: actorId }]
        } else if (action === 'chef-accept') {
          updateWhere.OR = [{ chefId: null }, { chefId: actorId }]
        }

        const updatedOrder = await tx.order.updateMany({
          where: updateWhere,
          data: updateData
        })

        if (updatedOrder.count === 0) {
          // Check if DB is already at target nextState concurrently for the SAME actor (e.g. double-click)
          const reCheckOrder = await tx.order.findUnique({
            where: { id: orderId },
            select: { status: true, driverId: true, chefId: true }
          })
          const isSameActorIdempotent =
            Boolean(reCheckOrder) &&
            reCheckOrder!.status === nextState &&
            (isDriverAction ? reCheckOrder!.driverId === actorId : true) &&
            (action === 'chef-accept' ? reCheckOrder!.chefId === actorId : true)

          if (isSameActorIdempotent) {
            console.log(`[Idempotent/Concurrency] Order ${orderId} is already at status ${nextState} for actor ${actorId}. Skipping duplicate side effects.`)
            skippedAsIdempotent = true
            return
          } else {
            throw new Error('CONCURRENCY_ERROR: Order status was updated by another team member.')
          }
        }

        if (basePrice !== undefined) {
          await tx.orderItem.updateMany({
            where: { orderId },
            data: { price: basePrice }
          })
        }

        if (['WAITING_FOR_CHEF', 'CHEF_ACCEPTED', 'MAKING', 'DECORATING', 'READY_FOR_PICKUP'].includes(nextState)) {
          await tx.orderItem.updateMany({
            where: { orderId, parentItemId: null, assignedVendorId: null },
            data: {
              status: nextState as any,
              ...(action === 'chef-accept' ? { assignedChefId: actorId } : {})
            }
          })
        }

        // Restore previously deducted counter Hot Bakes batch stock if an order that deducted stock is cancelled
        if (nextState === 'CANCELLED') {
          await restoreOrderHotBakesStockInTx(tx, orderId, order.internalNotes)
        }

        // HOT BAKES AUTOMATIC INTER-BRANCH TRANSFER
        // If order contains Hot Bakes items and destination branch is NOT Warasiya,
        // it was baked at Warasiya Factory and must be transferred to the ordering branch (e.g. Uma).
        if ((nextState === 'READY_FOR_PICKUP' || action === 'ready') && normOrderBranch !== 'varasiya') {
          const isHotBakeOrder = order.items?.some((i: any) => 
            i.product?.categoryId === 'cmuts899k0000ygu3pigymkyy' ||
            i.product?.category?.slug === 'hot-bakes' ||
            i.productName?.toLowerCase().includes('puff') ||
            i.productName?.toLowerCase().includes('bake') ||
            i.productName?.toLowerCase().includes('patties') ||
            i.productName?.toLowerCase().includes('garlic bread') ||
            i.notes?.toLowerCase().includes('[hot_bake:')
          );

          if (isHotBakeOrder) {
            const warasiyaDbBranch = await tx.branch.findFirst({
              where: {
                OR: [
                  { id: 'cmswuiiu000021su3kv1mr41f' },
                  { name: { contains: 'warasiya', mode: 'insensitive' } },
                  { name: { contains: 'warashiya', mode: 'insensitive' } },
                  { name: { contains: 'varasiya', mode: 'insensitive' } }
                ]
              }
            });
            const warasiyaDbBranchId = warasiyaDbBranch ? warasiyaDbBranch.id : 'cmswuiiu000021su3kv1mr41f';

            const existingTransfer = await tx.branchTransfer.findFirst({
              where: {
                orderId,
                status: { in: ['PENDING', 'ACCEPTED', 'IN_TRANSIT'] }
              }
            });

            if (!existingTransfer) {
              await tx.branchTransfer.create({
                data: {
                  orderId,
                  fromBranchId: warasiyaDbBranchId,
                  toBranchId: order.branchId,
                  status: 'ACCEPTED', // Pre-accepted so driver immediately sees it in available queue
                  requestedBy: actorId || 'system-user',
                  transferReason: 'HOT_BAKES_INTER_BRANCH',
                  notes: `Hot Bakes order #${order.orderNumber} baked at Warasiya Factory. Ready for driver transfer to ${toBranchShortName(order.branchId)} Branch.`
                }
              });

              extraTimelineEvents.push({
                id: `evt_${Date.now()}_transfer_auto`,
                actorId: actorId || null,
                role: 'SYSTEM',
                previousState: currentState,
                nextState: 'READY_FOR_PICKUP',
                status: 'READY_FOR_PICKUP',
                action: 'transfer-requested',
                eventType: 'STATE_TRANSITION',
                systemGenerated: true,
                note: `Hot Bakes transfer dispatched to driver pool: Warasiya Factory ➔ ${toBranchShortName(order.branchId)} Branch`,
                branchId: warasiyaDbBranchId
              });
            }
          }
        }
      }

      // 2. Insert Timeline (which atomically creates an Outbox TIMELINE_CREATED event)
      const tData = isPickupReNotification
        ? { ...timelineData, action: 'ready', note: note || 'Salesperson confirmed cake arrived at branch — customer notified for pickup.' }
        : timelineData

      await TimelineService.create({
        orderId,
        ...tData
      }, tx as any)

      for (const extraEvt of extraTimelineEvents) {
        await TimelineService.create({
          orderId,
          ...extraEvt
        }, tx as any)
      }

      // 3. Insert Audit Log (All Roles)
      await tx.auditLog.create({
        data: {
          action: isPickupReNotification ? 'PICKUP_CUSTOMER_NOTIFIED' : `Transition: ${action}`,
          reason: note || (isPickupReNotification ? `Salesperson confirmed cake ready for pickup at branch — customer WhatsApp sent` : `Transitioned ${orderId} from ${currentState} to ${nextState}`),
          actorId,
          tableName: 'Order',
          recordId: orderId,
          newValue: { status: nextState },
          oldValue: { status: currentState }
        }
      })
    })

    if (skippedAsIdempotent) {
      return
    }

    const io = (global as any).io;
    if (io) {
      io.to(`branch_${order.branchId}`).emit('order_updated');
      io.to('admin_global').emit('order_updated');
    }

    let effectiveDriverId = isDriverClaimAction ? actorId : ((order as any).driverId ?? null)

    // Auto-Assign Driver when `auto_assign_drivers` setting is enabled and a DELIVERY order becomes Ready
    if (
      (nextState === 'READY_FOR_PICKUP' || action === 'ready') &&
      order.deliveryType?.toUpperCase() === 'DELIVERY' &&
      !effectiveDriverId
    ) {
      try {
        const autoAssignSetting = await SettingsService.getSettingValueByKey('auto_assign_drivers', 'false')
        if (autoAssignSetting === 'true') {
          const activeDrivers = await prisma.user.findMany({
            where: { role: 'DELIVERY', status: 'ACTIVE' },
            select: { id: true, branchId: true, deliveryScope: true },
          })
          const targetCanon = toBranchId(order.branchId)
          const eligibleDrivers = activeDrivers.filter((d) => {
            const scope = (d.deliveryScope || '').trim()
            const scopeUpper = scope.toUpperCase()
            if (scopeUpper === 'ALL_BRANCHES' || scopeUpper === 'GLOBAL' || (!d.branchId && !scope)) return true
            if (scope.includes(',')) {
              return scope.split(',').some((s) => s.trim() && toBranchId(s.trim()) === targetCanon)
            }
            if (scope && toBranchId(scope) === targetCanon) return true
            return Boolean(d.branchId && toBranchId(d.branchId) === targetCanon)
          })
          if (eligibleDrivers.length > 0) {
            const activeCounts = await prisma.order.groupBy({
              by: ['driverId'],
              where: {
                driverId: { in: eligibleDrivers.map((d) => d.id) },
                status: { in: ['ASSIGNED_TO_DRIVER', 'PICKED_UP', 'ON_THE_WAY'] },
              },
              _count: { id: true },
            })
            const loadMap = new Map(activeCounts.map((c) => [c.driverId, c._count.id]))
            eligibleDrivers.sort((a, b) => (loadMap.get(a.id) || 0) - (loadMap.get(b.id) || 0))
            const chosen = eligibleDrivers[0]
            await prisma.order.updateMany({
              where: { id: orderId, driverId: null },
              data: { driverId: chosen.id },
            })
            effectiveDriverId = chosen.id
          }
        }
      } catch (autoErr) {
        console.error('[OrderTransitionService] Auto-assign driver failed (non-fatal):', autoErr)
      }
    }

    // Run staff in-app + web-push notifications in Next.js `after()` so staff buttons respond instantly (<150ms)
    // while Vercel still guarantees completion before freezing the serverless function.
    runAfterResponse(
      () =>
        OrderNotificationService.notify({
          action,
          orderId,
          orderNumber: order.orderNumber,
          branchId: order.branchId,
          driverId: effectiveDriverId,
          actorId,
        }),
      `transition-${action}-${orderId}`
    )

    // Check if customer WhatsApp ORDER_READY notification should be suppressed due to active Inter-Branch Transfer
    let shouldSendCustomerWhatsApp = true;
    const isReadyAction = (typeof action === 'string' && action.toLowerCase().includes('ready')) || nextState === 'READY_FOR_PICKUP';
    if (isReadyAction && (order.deliveryType?.toUpperCase() === 'PICKUP')) {
      const activeTransfer = await prisma.branchTransfer.findFirst({
        where: {
          OR: [
            { orderId: order.id },
            { orderId: order.orderNumber }
          ],
          status: { in: ['PENDING', 'ACCEPTED', 'IN_TRANSIT'] }
        }
      });
      // Suppress customer WhatsApp ORDER_READY while an active inter-branch transfer is still open
      // and the actor is at the originating transfer branch (e.g. Warasiya factory), unless this is an explicit store re-notification.
      const isOriginTransferBranch = activeTransfer
        ? toBranchId(activeTransfer.fromBranchId) === normUserBranch
        : false;
      const isDestinationStoreStaff = activeTransfer
        ? toBranchId(activeTransfer.toBranchId) === normUserBranch && !isOriginTransferBranch
        : false;
      if (activeTransfer && !isPickupReNotification && !isDestinationStoreStaff) {
        shouldSendCustomerWhatsApp = false;
        console.log(`[OrderTransitionService] Suppressed customer WhatsApp ORDER_READY for order ${orderId} — activeTransfer: ${activeTransfer.id}`);
      }
    }

    if (shouldSendCustomerWhatsApp) {
      NotificationService.handleTimelineEvent({
        action,
        orderId,
        actorId,
        branchId: order.branchId,
        nextState,
        orderNumber: order.orderNumber,
        driverId: effectiveDriverId,
        createdAt: new Date().toISOString(),
      }, eventId).catch(err => console.error(`[OrderTransitionService] WhatsApp notification failed for ${orderId}:`, err))
    }

    scheduleOutboxDrain()
  }
}
