import { NextResponse } from 'next/server'
import { prisma as db } from '@/lib/prisma'
import { withApiHandler } from '@/lib/withApiHandler'

export const POST = withApiHandler(async (ctx) => {
  const { appRole, user } = ctx
  if (appRole !== 'DELIVERY' && appRole !== 'ADMIN' && appRole !== 'MANAGER') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { actions } = await ctx.req.json()
  if (!Array.isArray(actions)) {
    return NextResponse.json({ error: 'actions must be an array' }, { status: 400 })
  }

  const results = []

  for (const actionData of actions) {
    const { orderId, action, failureReason, cashCollected, paymentMethod, notes, timestamp } = actionData
    try {
      const order = await db.order.findUnique({ where: { id: orderId } })
      if (!order) throw new Error('Order not found')
      
      if (appRole === 'DELIVERY' && order.driverId && order.driverId !== user.id) {
        throw new Error('Assigned to another driver')
      }

      let newStatus = order.status
      let extraData: any = {}

      switch (action) {
        case 'ACCEPTED':
          newStatus = 'ASSIGNED_TO_DRIVER' as any
          if (!order.driverId) extraData.driverId = user.id
          break
        case 'START_TRIP':
        case 'PICKED_UP':
          newStatus = 'OUT_FOR_DELIVERY' as any
          if (!order.driverId && appRole === 'DELIVERY') extraData.driverId = user.id
          break
        case 'DELIVERED':
          newStatus = 'DELIVERED' as any
          if (cashCollected !== undefined && Number(cashCollected) >= 0) {
            extraData.cashCollectedAmount = Number(cashCollected)
          }
          break
        case 'FAILED_DELIVERY':
          newStatus = 'FAILED_DELIVERY' as any
          if (failureReason) extraData.deliveryFailureReason = failureReason
          break
        default:
          throw new Error('Invalid action')
      }

      await db.$transaction(async (tx) => {
        await tx.order.update({
          where: { id: orderId },
          data: {
            status: newStatus,
            ...extraData
          }
        })

        const numericCash = cashCollected !== undefined ? Number(cashCollected) : 0
        if (action === 'DELIVERED' && Number.isFinite(numericCash) && numericCash > 0) {
          const refId = `driver-cod-${orderId}`
          const existingLedger = await tx.ledgerEntry.findUnique({ where: { referenceId: refId } })
          if (!existingLedger) {
            const method = paymentMethod === 'UPI' ? 'UPI' : 'CASH'
            await tx.ledgerEntry.create({
              data: {
                orderId,
                type: 'PAYMENT',
                amount: numericCash,
                method: method as any,
                status: 'SUCCESS',
                referenceId: refId,
                actorId: user.id,
                branchId: order.branchId,
                notes: `Doorstep ${method} collected by driver (offline sync)${notes ? ` — ${notes}` : ''}`,
              }
            })
          }
        }

        await tx.timeline.create({
          data: {
            orderId,
            actorId: user.id,
            action: action === 'FAILED_DELIVERY' ? 'MARK_FAILED' : 'DRIVER_UPDATE',
            eventType: action === 'FAILED_DELIVERY' ? 'FAILED_DELIVERY' : 'STATE_TRANSITION',
            status: newStatus as any,
            nextState: newStatus as any,
            note: [notes, numericCash > 0 ? `Collected: ₹${numericCash} (${paymentMethod || 'CASH'})` : '', `Synced: ${timestamp}`].filter(Boolean).join(' | '),
            reasonCode: failureReason || null
          }
        })
      })

      results.push({ orderId, action, success: true })
    } catch (err: any) {
      results.push({ orderId, action, success: false, error: err.message })
    }
  }

  return NextResponse.json({ synced: results })
})
