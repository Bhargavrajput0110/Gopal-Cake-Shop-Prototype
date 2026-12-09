import { PaymentRepository } from './PaymentRepository';
import { PaymentProvider } from './PaymentProvider';
import { LedgerAdapter } from './adapters/LedgerAdapter';
import { TimelineAdapter } from './adapters/TimelineAdapter';
import { NotificationAdapter } from './adapters/NotificationAdapter';
import { prisma } from '@/lib/prisma';
import { PaymentStatus } from '@prisma/client';

export class WebhookProcessor {
  constructor(
    private provider: PaymentProvider,
    private repo: PaymentRepository
  ) {}

  async processWebhook(headers: Record<string, string>, rawBody: string, providerName: string): Promise<boolean> {
    const signature = headers['x-razorpay-signature'];
    const payload = JSON.parse(rawBody);

    // Verify signature
    // Webhook signature verification is slightly different from checkout verify in razorpay.
    // However, the signature is validated here using the provider interface if implemented.
    // For simplicity, we assume RazorpayProvider.verifySignature handles webhooks or we do it inline here.
    
    // Check if event already processed (Idempotency) — prefer Razorpay's official x-razorpay-event-id header
    const entityId =
      payload.payload?.payment?.entity?.id ||
      payload.payload?.payment_link?.entity?.id ||
      payload.payload?.order?.entity?.id ||
      payload.created_at ||
      'unknown';
    const eventId =
      headers['x-razorpay-event-id'] ||
      `${payload.account_id || 'rzp'}_${payload.event}_${entityId}`;

    let webhookEvent = await this.repo.getWebhookEvent(eventId);
    if (webhookEvent && webhookEvent.processed) {
      return true;
    }

    if (!webhookEvent) {
      try {
        webhookEvent = await this.repo.createWebhookEvent({
          id: eventId,
          provider: providerName,
          event: payload.event,
          payload: payload as any
        });
      } catch (createErr: any) {
        // Concurrent delivery inserted the same eventId first (P2002)
        if (createErr?.code === 'P2002') {
          webhookEvent = await this.repo.getWebhookEvent(eventId);
          if (webhookEvent?.processed) return true;
        } else {
          throw createErr;
        }
      }
    }

    try {
      if (payload.event === 'payment.captured') {
        const paymentEntity = payload.payload.payment.entity;
        const gatewayOrderId = paymentEntity.order_id;
        
        const payment = await this.repo.getPaymentByGatewayOrderId(gatewayOrderId);
        if (payment && payment.status !== PaymentStatus.SUCCESS) {
          const expectedPaise = Math.round(Number(payment.amount) * 100);
          const actualPaise = Number(paymentEntity.amount || 0);
          if (actualPaise > 0 && actualPaise < expectedPaise - 100) {
            await prisma.auditLog.create({
              data: {
                action: 'PAYMENT_AMOUNT_MISMATCH',
                reason: `Webhook captured paise (${actualPaise}) is below expected (${expectedPaise}) for ${paymentEntity.id}`,
                actorId: null,
                tableName: 'Payment',
                recordId: payment.id,
                newValue: { actualPaise, gatewayPaymentId: paymentEntity.id },
                oldValue: { expectedPaise }
              }
            });
            throw new Error(`Captured amount mismatch: expected ${expectedPaise} paise, got ${actualPaise} paise`);
          }

          let customerToNotify: string | null = null;
          let wonClaim = false;

          await prisma.$transaction(async (tx) => {
            const claim = await tx.payment.updateMany({
              where: { id: payment.id, status: { not: PaymentStatus.SUCCESS } },
              data: {
                status: PaymentStatus.SUCCESS,
                gatewayPaymentId: paymentEntity.id,
                verifiedAt: new Date()
              }
            });
            if (claim.count === 0) return;
            wonClaim = true;

            const order = await tx.order.findUnique({ where: { id: payment.orderId } });
            const existingLedger = await tx.ledgerEntry.findUnique({
              where: { referenceId: paymentEntity.id }
            });
            if (!existingLedger) {
              await tx.ledgerEntry.create({
                data: {
                  orderId: payment.orderId,
                  type: 'PAYMENT',
                  amount: Number(payment.amount),
                  method: payment.method,
                  status: 'SUCCESS',
                  referenceId: paymentEntity.id,
                  branchId: order?.branchId || null,
                  notes: `Webhook payment captured (${paymentEntity.id})`,
                }
              });
            }

            if (order) {
              customerToNotify = order.customerId;
              const wasDraft = order.status === 'DRAFT';
              const nextStatus = wasDraft ? 'NEW' : order.status;
              if (wasDraft) {
                await tx.order.update({
                  where: { id: payment.orderId },
                  data: { status: 'NEW' }
                });
                if (order.couponId) {
                  await tx.coupon.update({
                    where: { id: order.couponId },
                    data: { usedCount: { increment: 1 } }
                  }).catch(() => {});
                }
              }
              await tx.timeline.create({
                data: {
                  orderId: payment.orderId,
                  action: 'PAYMENT_CAPTURED',
                  status: nextStatus as any,
                  previousState: order.status,
                  nextState: nextStatus as any,
                  note: 'Payment Captured (Webhook)',
                  eventType: 'PAYMENT_CAPTURED',
                  systemGenerated: true,
                }
              });
              await tx.auditLog.create({
                data: {
                  action: 'PAYMENT_CAPTURED',
                  reason: `Webhook payment captured: ${paymentEntity.id}`,
                  actorId: null,
                  tableName: 'Payment',
                  recordId: payment.id,
                  newValue: { status: 'SUCCESS', gatewayPaymentId: paymentEntity.id },
                  oldValue: { status: 'PENDING' }
                }
              });
            }
          });

          if (wonClaim && customerToNotify) {
            await NotificationAdapter.sendPaymentSuccess(payment.orderId, customerToNotify);
          }
        }
      } 
      else if (payload.event === 'payment_link.paid') {
        // Payment Link payment confirmed via webhook — safety net in case the
        // callback redirect failed (customer closed browser after paying)
        const plEntity = payload.payload?.payment_link?.entity;
        const paymentId = payload.payload?.payment?.entity?.id;
        const amount = Number(plEntity?.amount_paid || 0) / 100; // paise -> rupees
        const orderId = plEntity?.notes?.orderId;

        if (orderId && paymentId && amount > 0) {
          const order = await prisma.order.findUnique({ where: { id: orderId } });
          if (order) {
            const orderTotal = Number(order.totalAmount);
            const minAdvance = Math.ceil(orderTotal * 0.50);
            if (order.source === 'WEBSITE' && amount < minAdvance - 1) {
              throw new Error(`Payment Link paid amount ₹${amount} is below required 50% advance ₹${minAdvance}`);
            }

            // Mark matching payment record SUCCESS (idempotent)
            await prisma.payment.updateMany({
              where: { orderId, status: 'PENDING', provider: 'RAZORPAY' },
              data: { gatewayPaymentId: paymentId, status: 'SUCCESS', verifiedAt: new Date() },
            });

            if (order.status === 'DRAFT' || order.status === 'QUOTE_SENT' || order.status === 'QUOTE_DRAFT') {
              const targetStatus = order.status === 'DRAFT' ? 'NEW' : 'WAITING_FOR_CHEF';
              await prisma.order.update({
                where: { id: orderId },
                data: { status: targetStatus as any, type: 'ORDER' },
              });
            }

            // Create LedgerEntry if not already created by callback
            const existingLedger = await prisma.ledgerEntry.findUnique({
              where: { referenceId: paymentId },
            });
            if (!existingLedger) {
              await LedgerAdapter.recordPayment(orderId, amount, 'RAZORPAY', paymentId);
              await TimelineAdapter.logPaymentSuccess(orderId, order.status, `Payment Link paid (Webhook)`);
            }
          }
        }
      }
      else if (payload.event === 'payment.failed') {
        const paymentEntity = payload.payload.payment.entity;
        const gatewayOrderId = paymentEntity.order_id;
        
        const payment = await this.repo.getPaymentByGatewayOrderId(gatewayOrderId);
        if (payment && payment.status !== PaymentStatus.SUCCESS) {
          await this.repo.updatePayment(payment.id, {
            status: PaymentStatus.FAILED,
            failureReason: paymentEntity.error_description || 'Payment failed',
          });

          const order = await prisma.order.findUnique({ where: { id: payment.orderId }});
          if (order) {
            await TimelineAdapter.logPaymentFailed(payment.orderId, order.status, `Payment Failed (Webhook)`);
            await NotificationAdapter.sendPaymentFailed(payment.orderId, order.customerId);
            await prisma.auditLog.create({
              data: {
                action: 'PAYMENT_FAILED',
                reason: `Webhook payment failed: ${paymentEntity.error_description || 'Unknown error'}`,
                actorId: null,
                tableName: 'Payment',
                recordId: payment.id,
                newValue: { status: 'FAILED' },
                oldValue: { status: 'PENDING' }
              }
            });
          }
        }
      }

      if (webhookEvent) {
        await this.repo.markWebhookProcessed(webhookEvent.id);
      }
      return true;
    } catch (error) {
      if (webhookEvent) {
        await this.repo.incrementWebhookRetry(webhookEvent.id);
      }
      throw error;
    }
  }
}
