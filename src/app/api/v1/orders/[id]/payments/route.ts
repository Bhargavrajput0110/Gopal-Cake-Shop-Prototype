import { NextResponse } from 'next/server'
import { withApiHandler } from '@/lib/withApiHandler'
import { prisma as db } from '@/lib/prisma'
import { FinancialService } from '@/services/FinancialService'
import { PaymentMethod, Role } from '@prisma/client'
import { OrderTransitionService } from '@/services/OrderTransitionService'
import { toBranchId } from '@/lib/branches'

export const POST = withApiHandler(async (ctx) => {
  if (!ctx.appRole || !['ADMIN', 'MANAGER', 'SALESPERSON', 'DELIVERY'].includes(ctx.appRole)) {
    return NextResponse.json({ success: false, error: 'Forbidden: role not authorized to collect payments' }, { status: 403 })
  }
  const { id } = ctx.params

  // Parse body safely — always cast amount to Number so '2' === 2
  let body: any = {};
  try { body = await ctx.req.json(); } catch { /* empty body */ }
  const { method } = body;
  const amount = Number(body.amount);

  if (!Number.isFinite(amount) || amount <= 0 || !method || !Object.values(PaymentMethod).includes(method)) {
    return NextResponse.json({ success: false, error: 'amount (positive number) and valid payment method are required' }, { status: 400 })
  }

  const order = await db.order.findUnique({
    where: { id },
    select: { id: true, branchId: true, deliveryType: true, status: true }
  })

  if (!order) {
    return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 })
  }

  // Branch isolation: non-ADMIN users can only record payments on their own branch's orders
  if (ctx.appRole !== 'ADMIN') {
    if (!ctx.branchId || toBranchId(order.branchId) !== toBranchId(ctx.branchId)) {
      return NextResponse.json({ success: false, error: 'Access denied: order belongs to a different branch' }, { status: 403 })
    }
  }

  // Idempotency: client can pass x-transaction-id header to prevent duplicates
  const referenceId = ctx.req.headers.get('x-transaction-id') || undefined

  // Balance check, cap-to-outstanding, and overpayment prevention execute atomically inside FinancialService lock
  let payment;
  try {
    payment = await FinancialService.recordLedgerEntry({
      orderId: id,
      type: 'PAYMENT',
      amount,
      method,
      referenceId,
      actorId: ctx.user?.id || 'SYSTEM',
      role: ctx.appRole as Role,
      capToOutstanding: true,
    });
  } catch (err: any) {
    console.error('[Payments] recordLedgerEntry failed:', err.message, err.stack);
    if (err.status === 409 || err.status === 404 || err.status === 400) {
      return NextResponse.json({ success: false, error: err.message || 'Payment rejected' }, { status: err.status });
    }
    return NextResponse.json({ success: false, error: 'Failed to record payment' }, { status: 500 });
  }

  // Auto-handover: re-fetch fresh summary AFTER payment is recorded
  let handedOver = false;
  if (order.deliveryType === 'PICKUP' && order.status === 'READY_FOR_PICKUP') {
    try {
      const newSummary = await FinancialService.calculateFinancialSummary(id);
      if (newSummary.outstandingAmount <= 0) {
        await OrderTransitionService.transitionState({
          orderId: id,
          action: 'complete',
          actorId: ctx.user?.id || 'SYSTEM',
          appRole: ctx.appRole as any,
          branchId: ctx.branchId,
        });
        handedOver = true;
      }
    } catch (err: any) {
      console.error('[Payments] Auto-handover failed:', err.message);
      // Non-fatal — payment was still recorded successfully
    }
  }

  return NextResponse.json({ success: true, data: payment, handedOver })
})
