import { PaymentProvider } from './PaymentProvider';
import { PaymentRepository } from './PaymentRepository';
import { RefundService } from './RefundService';
import { WebhookProcessor } from './WebhookProcessor';
import { LedgerAdapter } from './adapters/LedgerAdapter';
import { TimelineAdapter } from './adapters/TimelineAdapter';
import { NotificationAdapter } from './adapters/NotificationAdapter';
import { prisma } from '../../lib/prisma';
import { PaymentStatus } from '@prisma/client';

export interface ReconciliationSummary {
  scanned: number;
  recovered: number;
  failed: number;
  skipped: number;
  alreadyProcessed: number;
  durationMs: number;
}

export class PaymentService {
  private refundService: RefundService;
  private webhookProcessor: WebhookProcessor;

  constructor(
    private provider: PaymentProvider,
    private repo: PaymentRepository
  ) {
    this.refundService = new RefundService(provider, repo);
    this.webhookProcessor = new WebhookProcessor(provider, repo);
  }

  async createPaymentOrder(orderId: string, amount: number, method: any) {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      throw new Error('Invalid payment amount.');
    }

    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new Error('Order not found');
    if (order.status === 'CANCELLED') {
      throw new Error('Cannot accept payment for a cancelled order.');
    }

    const orderTotal = Number(order.totalAmount);
    if (!Number.isFinite(orderTotal) || orderTotal <= 0) {
      throw new Error('Order total must be greater than zero before collecting online payment.');
    }

    const successfulPayments = await prisma.payment.findMany({
      where: { orderId, status: PaymentStatus.SUCCESS },
      select: { amount: true },
    });
    const alreadyPaid = successfulPayments.reduce((sum, p) => sum + Number(p.amount), 0);
    const remainingBalance = Math.max(0, orderTotal - alreadyPaid);

    if (remainingBalance <= 0.01) {
      throw new Error('Order has already been paid in full.');
    }

    // Business Rule & Anti-Tampering:
    // Online customer orders require a minimum 50% advance on the first payment,
    // and payments can never exceed the remaining unpaid balance.
    if (order.source === 'WEBSITE' || !method || method === 'RAZORPAY') {
      if (alreadyPaid <= 0.01) {
        const minAdvance = Math.ceil(orderTotal * 0.50);
        if (amount < minAdvance - 1) { // 1 rupee rounding buffer
          throw new Error(`Minimum 50% advance payment (₹${minAdvance}) is required for online orders.`);
        }
      }
      if (amount > remainingBalance + 0.05) {
        throw new Error(`Payment amount (₹${amount}) cannot exceed the remaining balance (₹${remainingBalance}).`);
      }
    }

    const gatewayOrder = await this.provider.createOrder({
      amount: Math.round(amount * 100), // Converting to paise
      currency: 'INR',
      receipt: order.orderNumber
    });

    const isAdvance = amount < Number(order.totalAmount) - 0.01;
    const paymentType = isAdvance ? ('ADVANCE' as const) : ('FULL' as const);

    const existingPending = await prisma.payment.findFirst({
      where: { orderId, status: PaymentStatus.PENDING }
    });

    let payment;
    if (existingPending) {
      payment = await this.repo.updatePayment(existingPending.id, {
        amount,
        type: paymentType as any,
        provider: 'RAZORPAY',
        gatewayOrderId: gatewayOrder.id
      });
    } else {
      payment = await this.repo.createPayment({
        orderId,
        amount,
        method: method || 'RAZORPAY',
        type: paymentType as any,
        status: PaymentStatus.PENDING,
        provider: 'RAZORPAY',
        gatewayOrderId: gatewayOrder.id
      });
    }

    await TimelineAdapter.recordEvent(orderId, 'PAYMENT_PENDING', order.status, order.status, 'Razorpay Order Created');

    return { payment, gatewayOrder };
  }

  async verifyPayment(paymentId: string, gatewayOrderId: string, gatewayPaymentId: string, signature: string) {
    const payment = await this.repo.getPaymentById(paymentId);
    if (!payment) throw new Error('Payment not found');
    if (payment.status === PaymentStatus.SUCCESS) return payment; // Already verified by webhook

    // Prevent cross-order payment replay (e.g. paying a ₹10 Razorpay order and submitting its signature for a ₹5000 order)
    if (payment.gatewayOrderId && payment.gatewayOrderId !== gatewayOrderId) {
      await this.repo.updatePayment(paymentId, {
        status: PaymentStatus.FAILED,
        failureReason: `Gateway order mismatch (expected ${payment.gatewayOrderId}, got ${gatewayOrderId})`
      });
      throw new Error('Invalid gateway order reference');
    }

    const isValid = this.provider.verifySignature({
      razorpayOrderId: gatewayOrderId,
      razorpayPaymentId: gatewayPaymentId,
      razorpaySignature: signature
    });

    if (!isValid) {
      await this.repo.updatePayment(paymentId, {
        status: PaymentStatus.FAILED,
        failureReason: 'Signature mismatch on client verification'
      });
      throw new Error('Invalid signature');
    }

    // Defense-in-depth: if gateway supports live payment lookup, confirm captured amount matches DB expectation
    if (typeof this.provider.fetchPayment === 'function' && !gatewayOrderId.startsWith('sim_order_')) {
      const rpPayment = await Promise.resolve(this.provider.fetchPayment(gatewayPaymentId)).catch(() => null);
      if (rpPayment) {
        const expectedPaise = Math.round(Number(payment.amount) * 100);
        const actualPaise = Number(rpPayment.amount || 0);
        if (actualPaise < expectedPaise - 100) {
          throw new Error(`Payment amount mismatch: expected ₹${Number(payment.amount)}, gateway reported ₹${actualPaise / 100}`);
        }
        if (rpPayment.order_id && rpPayment.order_id !== gatewayOrderId) {
          throw new Error('Gateway payment does not belong to this order');
        }
      }
    }

    // Only update if it wasn't already updated by webhook in a race condition
    const updatedPayment = await this.repo.updatePayment(paymentId, {
      status: PaymentStatus.SUCCESS,
      gatewayPaymentId: gatewayPaymentId,
      verifiedAt: new Date()
    });

    // We let the webhook handle the Ledger and Notification, or we can handle it here conditionally.
    // For safety, we check if the webhook already did it by checking the payment status above.
    await LedgerAdapter.recordPayment(payment.orderId, Number(payment.amount), payment.method, gatewayPaymentId);
    
    const order = await prisma.order.findUnique({ where: { id: payment.orderId }});
    if (order) {
      if (order.status === 'DRAFT') {
        await prisma.order.update({
          where: { id: payment.orderId },
          data: { status: 'NEW' }
        });
        await TimelineAdapter.logPaymentSuccess(payment.orderId, 'NEW', `Payment Verified by Client`);
        
        const io = (global as any).io;
        if (io) {
          io.to(`branch_${order.branchId}`).emit('order_created');
          io.to('admin_global').emit('order_created');
        }
      } else {
        await TimelineAdapter.logPaymentSuccess(payment.orderId, order.status, `Payment Verified by Client`);
      }
      await NotificationAdapter.sendPaymentSuccess(payment.orderId, order.customerId);
    }

    return updatedPayment;
  }

  async processRefund(paymentId: string, amount?: number, reason?: string) {
    return this.refundService.processRefund(paymentId, amount, reason);
  }

  async processWebhook(headers: Record<string, string>, rawBody: string, providerName: string) {
    return this.webhookProcessor.processWebhook(headers, rawBody, providerName);
  }

  async reconcilePendingPayments(): Promise<ReconciliationSummary> {
    const lockKey = 94827361; // Arbitrary 32-bit int for advisory lock
    const lockResult = await prisma.$queryRaw<Array<{ pg_try_advisory_lock: boolean }>>`SELECT pg_try_advisory_lock(${lockKey})`;
    const lockAcquired = lockResult[0]?.pg_try_advisory_lock;

    if (!lockAcquired) {
      console.log('Reconciliation job is already running (lock not acquired).');
      return { scanned: 0, recovered: 0, failed: 0, skipped: 0, alreadyProcessed: 0, durationMs: 0 };
    }

    const startTime = Date.now();
    const summary: ReconciliationSummary = {
      scanned: 0,
      recovered: 0,
      failed: 0,
      skipped: 0,
      alreadyProcessed: 0,
      durationMs: 0
    };

    try {
      // Find payments PENDING and older than 15 minutes
      const pendingPayments = await prisma.payment.findMany({
        where: {
          status: PaymentStatus.PENDING,
          provider: 'RAZORPAY',
          gatewayOrderId: { not: null },
          createdAt: {
            lt: new Date(Date.now() - 15 * 60 * 1000) // Older than 15 mins
          }
        },
        include: { order: true }
      });

      summary.scanned = pendingPayments.length;
      
      const timeoutMinutes = Number(process.env.PAYMENT_PENDING_TIMEOUT_MINUTES) || 30;
      const timeoutThreshold = new Date(Date.now() - timeoutMinutes * 60 * 1000);

      for (const payment of pendingPayments) {
        // Double check status to ensure no race conditions occurred between query and processing
        const currentPayment = await prisma.payment.findUnique({ where: { id: payment.id }});
        if (currentPayment?.status !== PaymentStatus.PENDING) {
          summary.alreadyProcessed++;
          continue;
        }

        const gatewayOrderId = payment.gatewayOrderId as string;
        const attempts = await this.provider.fetchOrderPayments(gatewayOrderId);

        const successfulAttempt = attempts.find((a: any) => a.status === 'captured' || a.status === 'authorized');
        
        if (successfulAttempt) {
          // Recover the payment
          await this.repo.updatePayment(payment.id, {
            status: PaymentStatus.SUCCESS,
            gatewayPaymentId: successfulAttempt.id,
            verifiedAt: new Date()
          });

          await LedgerAdapter.recordPayment(payment.orderId, Number(payment.amount), payment.method, successfulAttempt.id);
          
          let nextOrderStatus = payment.order.status;
          if (payment.order.status === 'DRAFT') {
            await prisma.order.update({
              where: { id: payment.orderId },
              data: { status: 'NEW' }
            });
            nextOrderStatus = 'NEW';
            
            const io = (global as any).io;
            if (io) {
              io.to(`branch_${payment.order.branchId}`).emit('order_created');
              io.to('admin_global').emit('order_created');
            }
          }

          await TimelineAdapter.recordEvent(
            payment.orderId,
            'PAYMENT_CAPTURED',
            payment.order.status,
            nextOrderStatus,
            `Payment automatically recovered by reconciliation job`
          );

          await prisma.auditLog.create({
            data: {
              action: 'AUTO_RECONCILE',
              tableName: 'Payment',
              recordId: payment.id,
              newValue: { gatewayPaymentId: successfulAttempt.id },
              createdAt: new Date()
            }
          });

          if (payment.order.branchId) {
            await NotificationAdapter.notifyBranchManagers(
              payment.order.branchId,
              'PAYMENT_RECOVERED',
              { paymentId: payment.id, orderId: payment.orderId }
            );
          }

          summary.recovered++;
        } else {
          // If no successful attempt, check if timeout expired
          const allFailed = attempts.every((a: any) => a.status === 'failed');
          const hasExpired = payment.createdAt < timeoutThreshold;

          if (hasExpired && (attempts.length === 0 || allFailed)) {
            await this.repo.updatePayment(payment.id, {
              status: PaymentStatus.FAILED,
              failureReason: 'Reconciliation timeout expired with no successful payments'
            });

            // Check if order has ANY successful payment or ledger entry before cancelling!
            const hasSuccessfulPayment = await prisma.payment.findFirst({
              where: { orderId: payment.orderId, status: PaymentStatus.SUCCESS }
            });
            const hasSuccessfulLedger = await prisma.ledgerEntry.findFirst({
              where: { orderId: payment.orderId, status: 'SUCCESS' }
            });

            if (!hasSuccessfulPayment && !hasSuccessfulLedger && payment.order.status !== 'CANCELLED') {
              // Also cancel the order since the online payment failed and timed out with no payments received
              await prisma.order.update({
                where: { id: payment.orderId },
                data: {
                  status: 'CANCELLED',
                  internalNotes: 'Auto-cancelled due to payment timeout'
                }
              });

              await TimelineAdapter.recordEvent(
                payment.orderId,
                'PAYMENT_FAILED',
                payment.order.status,
                'CANCELLED',
                `Payment failed after retry window expired. Order auto-cancelled.`
              );
            }
            
            summary.failed++;
          } else {
            summary.skipped++; // Still in retry window
          }
        }
      }
    } finally {
      await prisma.$executeRaw`SELECT pg_advisory_unlock(${lockKey})`;
      summary.durationMs = Date.now() - startTime;
    }

    return summary;
  }
}
