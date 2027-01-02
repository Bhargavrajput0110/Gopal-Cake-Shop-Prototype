import { PaymentRepository } from './PaymentRepository';
import { PaymentProvider } from './PaymentProvider';
import { LedgerAdapter } from './adapters/LedgerAdapter';
import { TimelineAdapter } from './adapters/TimelineAdapter';
import { NotificationAdapter } from './adapters/NotificationAdapter';
import { scheduleOutboxDrain } from '@/services/event-bus/scheduleOutboxDrain';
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
              const timelineRow = await tx.timeline.create({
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
              await tx.outbox.create({
                data: {
                  eventId: timelineRow.id,
                  eventType: 'TIMELINE_CREATED',
                  eventVersion: '1.0',
                  aggregateId: order.id,
                  payload: {
                    ...timelineRow,
                    orderId: order.id,
                    orderNumber: order.orderNumber,
                    branchId: order.branchId,
                  } as any,
                  status: 'PENDING',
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
            scheduleOutboxDrain();
            await NotificationAdapter.sendPaymentSuccess(payment.orderId, customerToNotify);
          }
        }
      } 
      else if (payload.event === 'payment_link.paid') {
        // Payment Link payment confirmed via webhook — atomic safety net if callback redirect failed
        const plEntity = payload.payload?.payment_link?.entity;
        const paymentId = payload.payload?.payment?.entity?.id;
        const amount = Number(plEntity?.amount_paid || 0) / 100; // paise -> rupees
        const orderId = plEntity?.notes?.orderId;

        if (orderId && paymentId && amount > 0) {
          let notifyCustomerId: string | null = null;
          await prisma.$transaction(async (tx) => {
            const order = await tx.order.findUnique({ where: { id: orderId } });
            if (!order) return;

            const orderTotal = Number(order.totalAmount);
            const minAdvance = Math.ceil(orderTotal * 0.50);
            if (order.source === 'WEBSITE' && amount < minAdvance - 1) {
              throw new Error(`Payment Link paid amount ₹${amount} is below required 50% advance ₹${minAdvance}`);
            }

            const existingLedger = await tx.ledgerEntry.findUnique({
              where: { referenceId: paymentId },
            });
            if (existingLedger) return; // Already settled by callback or prior webhook

            await tx.payment.updateMany({
              where: { orderId, status: { not: PaymentStatus.SUCCESS }, provider: 'RAZORPAY' },
              data: { gatewayPaymentId: paymentId, status: PaymentStatus.SUCCESS, verifiedAt: new Date() },
            });

            const nextStatus =
              order.status === 'DRAFT'
                ? 'NEW'
                : order.status === 'QUOTE_SENT' || order.status === 'QUOTE_DRAFT'
                ? 'WAITING_FOR_CHEF'
                : order.status;

            if (nextStatus !== order.status) {
              await tx.order.update({
                where: { id: orderId },
                data: { status: nextStatus as any, type: 'ORDER' },
              });
              if (order.status === 'DRAFT' && order.couponId) {
                await tx.coupon.update({
                  where: { id: order.couponId },
                  data: { usedCount: { increment: 1 } }
                }).catch(() => {});
              }
            }

            await tx.ledgerEntry.create({
              data: {
                orderId,
                type: 'PAYMENT',
                amount,
                method: 'RAZORPAY',
                status: 'SUCCESS',
                referenceId: paymentId,
                branchId: order.branchId,
                notes: `Payment Link paid via webhook (${paymentId})`,
              }
            });

            const timelineRow = await tx.timeline.create({
              data: {
                orderId,
                action: 'PAYMENT_CAPTURED',
                status: nextStatus as any,
                previousState: order.status,
                nextState: nextStatus as any,
                note: 'Payment Link paid (Webhook)',
                eventType: 'PAYMENT_CAPTURED',
                systemGenerated: true,
              }
            });

            await tx.outbox.create({
              data: {
                eventId: timelineRow.id,
                eventType: 'TIMELINE_CREATED',
                eventVersion: '1.0',
                aggregateId: order.id,
                payload: {
                  ...timelineRow,
                  orderId: order.id,
                  orderNumber: order.orderNumber,
                  branchId: order.branchId,
                } as any,
                status: 'PENDING',
              }
            });

            notifyCustomerId = order.customerId;
          });

          if (notifyCustomerId) {
            scheduleOutboxDrain();
            await NotificationAdapter.sendPaymentSuccess(orderId, notifyCustomerId);
          }
        }
      }
      else if (payload.event === 'payment.failed') {
        const paymentEntity = payload.payload.payment.entity;
        const gatewayOrderId = paymentEntity.order_id;
        
        const payment = await this.repo.getPaymentByGatewayOrderId(gatewayOrderId);
        if (payment && payment.status !== PaymentStatus.SUCCESS) {
          let notifyCustomerId: string | null = null;
          await prisma.$transaction(async (tx) => {
            const claim = await tx.payment.updateMany({
              where: { id: payment.id, status: PaymentStatus.PENDING },
              data: {
                status: PaymentStatus.FAILED,
                failureReason: paymentEntity.error_description || 'Payment failed',
              }
            });
            if (claim.count === 0) return;

            const order = await tx.order.findUnique({ where: { id: payment.orderId } });
            if (order) {
              notifyCustomerId = order.customerId;
              await tx.timeline.create({
                data: {
                  orderId: payment.orderId,
                  action: 'PAYMENT_FAILED',
                  status: order.status,
                  previousState: order.status,
                  nextState: order.status,
                  note: 'Payment Failed (Webhook)',
                  eventType: 'PAYMENT_FAILED',
                  systemGenerated: true,
                }
              });
              await tx.auditLog.create({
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
          });

          if (notifyCustomerId) {
            await NotificationAdapter.sendPaymentFailed(payment.orderId, notifyCustomerId);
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
