import { prisma } from '@/lib/prisma';
import { TimelineService } from './TimelineService';
import { LedgerEntryType, PaymentMethod, PaymentStatus, Role, LedgerEntry } from '@prisma/client';

export interface FinancialSummary {
  totalAmount: number;
  paidAmount: number;
  outstandingAmount: number;
  refundedAmount: number;
  waivedAmount: number;
  writeOffAmount: number;
  paymentStatus: 'PAID' | 'PARTIALLY_PAID' | 'UNPAID';
}

export class FinancialService {
  /**
   * Records a ledger entry and creates corresponding audit logs and timeline events.
   * This guarantees that finances and events are updated transactionally.
   */
  static async recordLedgerEntry(params: {
    orderId: string;
    type: LedgerEntryType;
    amount: number;
    method?: PaymentMethod;
    referenceId?: string; // Idempotency key (e.g. gateway txn ID)
    notes?: string;
    actorId: string;
    role: Role;
    capToOutstanding?: boolean;
  }) {
    const { orderId, type, amount, method, referenceId, notes, actorId, role, capToOutstanding = false } = params;

    // INVARIANTS
    if (!Number.isFinite(amount) || (amount <= 0 && type !== 'WRITE_OFF')) {
      const err: any = new Error('Ledger entry amount must be greater than 0');
      err.status = 400;
      throw err;
    }
    if (!actorId) {
      const err: any = new Error('Manual financial actions require an actorId');
      err.status = 400;
      throw err;
    }

    return await prisma.$transaction(async (tx) => {
      // 0. Serialize concurrent ledger writes for this order via schema-independent Postgres advisory xact lock
      if (typeof (tx as any).$executeRaw === 'function') {
        await (tx as any).$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pay:${orderId}`}))`;
      }

      // 1. Check idempotency if referenceId is provided
      if (referenceId) {
        const existing = await tx.ledgerEntry.findUnique({
          where: { referenceId }
        });
        if (existing) {
          if (existing.orderId !== orderId) {
            const err: any = new Error('Conflict: Transaction referenceId belongs to a different record');
            err.status = 409;
            throw err;
          }
          return existing; // Return existing successfully (idempotent skip)
        }
      }

      // 2. Fetch fresh order & ledger inside lock to eliminate overpayment races
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { ledgerEntries: true, payments: true }
      });

      if (!order) {
        const err: any = new Error(`Order ${orderId} not found`);
        err.status = 404;
        throw err;
      }

      const summary = await FinancialService.calculateFinancialSummary(order);
      let effectiveAmount = amount;

      // Prevent overpayment atomically inside locked transaction
      if (type === 'PAYMENT') {
        if (summary.outstandingAmount <= 0) {
          const err: any = new Error('This order has already been fully paid and has no outstanding balance.');
          err.status = 409;
          throw err;
        }
        if (capToOutstanding) {
          effectiveAmount = Math.min(amount, summary.outstandingAmount);
          effectiveAmount = Math.round(effectiveAmount * 100) / 100;
          if (effectiveAmount <= 0) {
            const err: any = new Error('This order has already been fully paid and has no outstanding balance.');
            err.status = 409;
            throw err;
          }
        } else if (amount > summary.outstandingAmount) {
          const err: any = new Error(`Amount ₹${amount} exceeds the outstanding balance of ₹${summary.outstandingAmount}`);
          err.status = 400;
          throw err;
        }
      }

      // 3. Create Ledger Entry
      const entry = await tx.ledgerEntry.create({
        data: {
          orderId,
          type,
          amount: effectiveAmount,
          method,
          status: 'SUCCESS', // Assuming synchronous success for now
          referenceId,
          notes,
          actorId,
          branchId: order.branchId
        }
      });

      // 4. Create Timeline (which emits TIMELINE_CREATED -> Notification Matrix)
      await TimelineService.create({
        orderId,
        actorId,
        role: role as any,
        action: 'PAYMENT_RECORDED',
        eventType: 'SYSTEM_ACTION',
        status: order.status,
        nextState: order.status,
        note: `Recorded ${type} of ₹${effectiveAmount} via ${method || 'INTERNAL'}. ${notes || ''}`,
        reasonCode: referenceId || null
      }, tx as any);

      // 5. Create Audit Log for deep financial transparency
      await tx.auditLog.create({
        data: {
          actorId,
          action: 'LEDGER_ENTRY_CREATED',
          tableName: 'LedgerEntry',
          recordId: entry.id,
          newValue: entry as any,
          reason: notes || `Created ${type} entry`
        }
      });

      return entry;
    });
  }

  /**
   * Centralized source of truth for all order financial states.
   * Calculates net payments, refunds, and determines the current status from the Ledger.
   */
  static async calculateFinancialSummary(orderOrId: string | (any & { ledgerEntries: LedgerEntry[] })): Promise<FinancialSummary> {
    let order;
    if (typeof orderOrId === 'string') {
      order = await prisma.order.findUnique({
        where: { id: orderOrId },
        include: { ledgerEntries: true, payments: true }
      });
      if (!order) {
        throw new Error(`Order ${orderOrId} not found`);
      }
    } else {
      order = orderOrId;
      if (!order.ledgerEntries) {
        throw new Error('calculateFinancialSummary requires ledgerEntries to be included on the order object');
      }
    }

    const totalAmount = Number(order.totalAmount);
    
    let paidAmount = 0;
    let refundedAmount = 0;
    let waivedAmount = 0;
    let writeOffAmount = 0;

    if (order.ledgerEntries && Array.isArray(order.ledgerEntries)) {
      order.ledgerEntries.forEach((entry: LedgerEntry) => {
        if (entry.status === 'SUCCESS') {
          const amount = Number(entry.amount);
          switch (entry.type) {
            case 'PAYMENT':
              paidAmount += amount;
              break;
            case 'REFUND':
              refundedAmount += amount;
              // A refund conceptually lowers the net paid amount, 
              // so we subtract it from paidAmount to represent "net cash currently held"
              paidAmount -= amount; 
              break;
            case 'WAIVER':
              waivedAmount += amount;
              break;
            case 'WRITE_OFF':
              writeOffAmount += amount;
              break;
          }
        }
      });
    }

    if (order.payments && Array.isArray(order.payments)) {
      order.payments.forEach((p: any) => {
        if (p.status === 'SUCCESS') {
          const inLedger = order.ledgerEntries?.some((l: any) => l.referenceId === p.id || l.referenceId === p.gatewayPaymentId);
          if (!inLedger) {
            paidAmount += Number(p.amount);
          }
        }
      });
    }

    // Ensure we don't have a negative paid amount theoretically
    if (paidAmount < 0) paidAmount = 0;

    // The amount actually owed left to pay
    // Adjust total to account for waivers and write-offs
    const effectiveTotal = Math.max(0, totalAmount - waivedAmount - writeOffAmount);
    let outstandingAmount = Math.round((effectiveTotal - paidAmount) * 100) / 100;
    if (outstandingAmount <= 0) outstandingAmount = 0; // Overpayments shouldn't show as negative due in normal flow, though they are prevented.

    let paymentStatus: FinancialSummary['paymentStatus'] = 'UNPAID';
    if (paidAmount >= effectiveTotal && effectiveTotal > 0) {
      paymentStatus = 'PAID';
    } else if (paidAmount > 0 && paidAmount < effectiveTotal) {
      paymentStatus = 'PARTIALLY_PAID';
    } else if (effectiveTotal === 0 && (waivedAmount > 0 || writeOffAmount > 0)) {
      paymentStatus = 'PAID';
    }

    return {
      totalAmount,
      paidAmount,
      outstandingAmount,
      refundedAmount,
      waivedAmount,
      writeOffAmount,
      paymentStatus
    };
  }
}
