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

  // Parse body safely — always cast amount & discount to Number so '2' === 2
  let body: any = {};
  try { body = await ctx.req.json(); } catch { /* empty body */ }
  const { method } = body;
  const amount = Number(body.amount || 0);
  const discount = Number(body.discount || 0);
  const discountNote = typeof body.discountNote === 'string' ? body.discountNote.trim() : '';

  if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(discount) || discount < 0) {
    return NextResponse.json({ success: false, error: 'Invalid payment or discount amount' }, { status: 400 })
  }
  if (amount <= 0 && discount <= 0) {
    return NextResponse.json({ success: false, error: 'Enter a payment amount or discount greater than 0' }, { status: 400 })
  }
  if (amount > 0 && (!method || !Object.values(PaymentMethod).includes(method))) {
    return NextResponse.json({ success: false, error: 'Valid payment method (CASH, UPI, CARD) is required' }, { status: 400 })
  }

  const order = await db.order.findUnique({
    where: { id },
    select: {
      id: true,
      branchId: true,
      createdById: true,
      deliveryType: true,
      status: true,
      subtotal: true,
      totalAmount: true,
      discount: true,
      transfers: { select: { fromBranchId: true, toBranchId: true } },
    }
  })

  if (!order) {
    return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 })
  }

  // Branch isolation: allow current branch, originating swapped branch, or order creator (ADMIN can always collect)
  if (ctx.appRole !== 'ADMIN') {
    const userBranchCanon = ctx.branchId ? toBranchId(ctx.branchId) : null
    const matchesCurrentBranch = Boolean(userBranchCanon && toBranchId(order.branchId) === userBranchCanon)
    const matchesCreator = Boolean(ctx.user?.id && order.createdById === ctx.user.id)
    const matchesTransferBranch = Boolean(
      userBranchCanon &&
      order.transfers?.some(
        (t) => toBranchId(t.fromBranchId) === userBranchCanon || toBranchId(t.toBranchId) === userBranchCanon
      )
    )
    if (!matchesCurrentBranch && !matchesCreator && !matchesTransferBranch) {
      return NextResponse.json({ success: false, error: 'Access denied: order belongs to a different branch' }, { status: 403 })
    }
  }

  // Idempotency: client can pass x-transaction-id header to prevent duplicates
  const referenceId = ctx.req.headers.get('x-transaction-id') || undefined

  let discountEntry: any = null;
  let payment: any = null;

  try {
    // 1. Apply optional counter discount as a WAIVER ledger entry (reduces remaining balance cleanly)
    if (discount > 0) {
      const currentSummary = await FinancialService.calculateFinancialSummary(id);
      if (currentSummary.outstandingAmount <= 0) {
        return NextResponse.json({ success: false, error: 'This order is already fully paid.' }, { status: 409 });
      }
      if (discount > currentSummary.outstandingAmount + 0.01) {
        return NextResponse.json(
          { success: false, error: `Discount ₹${discount} cannot exceed pending balance ₹${currentSummary.outstandingAmount}` },
          { status: 400 }
        );
      }

      // Salesperson discount cap: total discount (existing + waived + new) max 25% of order value
      if (ctx.appRole === 'SALESPERSON') {
        const baseValue = Math.max(Number(order.subtotal || 0), Number(order.totalAmount || 0));
        const existingTotalDiscount = Number(order.discount || 0) + Number(currentSummary.waivedAmount || 0);
        const maxAllowed = baseValue * 0.25;
        if (baseValue > 0 && existingTotalDiscount + discount > maxAllowed + 0.05) {
          return NextResponse.json(
            { success: false, error: `Salesperson discount is capped at 25% max (₹${Math.floor(maxAllowed)}). Ask Admin (Rishi Bhai) for a higher discount.` },
            { status: 400 }
          );
        }
      }

      discountEntry = await FinancialService.recordLedgerEntry({
        orderId: id,
        type: 'WAIVER',
        amount: Math.min(discount, currentSummary.outstandingAmount),
        method: PaymentMethod.MANUAL,
        notes: discountNote ? `Discount: ${discountNote}` : 'Counter discount applied',
        actorId: ctx.user?.id || 'SYSTEM',
        role: ctx.appRole as Role,
      });
    }

    // 2. Record payment if amount > 0 (capped atomically to remaining outstanding balance)
    if (amount > 0) {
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
    }
  } catch (err: any) {
    console.error('[Payments] recordLedgerEntry failed:', err.message, err.stack);
    if (err.status === 409 || err.status === 404 || err.status === 400) {
      return NextResponse.json({ success: false, error: err.message || 'Payment rejected' }, { status: err.status });
    }
    return NextResponse.json({ success: false, error: 'Failed to record payment' }, { status: 500 });
  }

  // Auto-handover: re-fetch fresh summary AFTER discount/payment is recorded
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

  return NextResponse.json({ success: true, data: payment || discountEntry, discountEntry, payment, handedOver })
})
