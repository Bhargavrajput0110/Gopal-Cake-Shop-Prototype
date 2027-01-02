import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { OrderNotificationService } from '@/services/notifications/OrderNotificationService';
import { scheduleOutboxDrain } from '@/services/event-bus/scheduleOutboxDrain';

function verifyPaymentLinkSignature(params: {
  paymentLinkId: string;
  referenceId: string;
  status: string;
  paymentId: string;
  signature: string;
  secret: string;
}): boolean {
  const payload = `${params.paymentLinkId}|${params.referenceId}|${params.status}|${params.paymentId}`;
  const expected = crypto.createHmac('sha256', params.secret).update(payload).digest('hex');
  if (expected.length !== params.signature.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(params.signature, 'utf8'));
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const trackingId = searchParams.get('trackingId');
  const orderId = searchParams.get('orderId');
  const razorpayPaymentId = searchParams.get('razorpay_payment_id');
  const razorpayPaymentLinkId = searchParams.get('razorpay_payment_link_id') || '';
  const razorpayRefId = searchParams.get('razorpay_payment_link_reference_id') || '';
  const razorpayStatus = searchParams.get('razorpay_payment_link_status');
  const razorpaySignature = searchParams.get('razorpay_signature') || '';

  console.log('[PaymentLinkCallback]', { trackingId, orderId, razorpayPaymentId, razorpayPaymentLinkId, razorpayStatus });

  const baseUrl = new URL(req.url).origin;

  // ✅ Attempt verification ONLY when Razorpay signals paid with required IDs + signature
  if (razorpayStatus === 'paid' && orderId && razorpayPaymentId && razorpayPaymentLinkId && razorpaySignature) {
    try {
      const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
      const keySecret = process.env.RAZORPAY_KEY_SECRET;

      if (!keyId || !keySecret) {
        console.error('[PaymentLinkCallback] Missing Razorpay API credentials');
        return NextResponse.redirect(new URL(`/checkout?payment_failed=1&orderId=${orderId}&reason=config`, baseUrl));
      }

      // 1. Cryptographic HMAC signature verification on Razorpay query callback
      const sigValid = verifyPaymentLinkSignature({
        paymentLinkId: razorpayPaymentLinkId,
        referenceId: razorpayRefId,
        status: razorpayStatus,
        paymentId: razorpayPaymentId,
        signature: razorpaySignature,
        secret: keySecret,
      });

      if (!sigValid) {
        console.warn('[PaymentLinkCallback] Rejected forged/invalid signature', { orderId, razorpayPaymentId });
        return NextResponse.redirect(new URL(`/checkout?payment_failed=1&orderId=${orderId}&reason=invalid_signature`, baseUrl));
      }

      // 2. Server-to-server Razorpay API verification (payment link + captured payment amount)
      const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
      const [linkRes, payRes] = await Promise.all([
        fetch(`https://api.razorpay.com/v1/payment_links/${encodeURIComponent(razorpayPaymentLinkId)}`, {
          headers: { Authorization: `Basic ${authHeader}` },
        }),
        fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpayPaymentId)}`, {
          headers: { Authorization: `Basic ${authHeader}` },
        }),
      ]);

      if (!linkRes.ok || !payRes.ok) {
        console.error('[PaymentLinkCallback] Razorpay API verification failed', {
          linkStatus: linkRes.status,
          payStatus: payRes.status,
        });
        return NextResponse.redirect(new URL(`/checkout?payment_failed=1&orderId=${orderId}&reason=gateway_check_failed`, baseUrl));
      }

      const [linkData, payData] = await Promise.all([linkRes.json(), payRes.json()]);

      if (linkData.status !== 'paid' || (payData.status !== 'captured' && payData.status !== 'authorized')) {
        console.warn('[PaymentLinkCallback] Payment not captured in Razorpay', {
          linkStatus: linkData.status,
          payStatus: payData.status,
        });
        return NextResponse.redirect(new URL(`/checkout?payment_failed=1&orderId=${orderId}&reason=not_paid`, baseUrl));
      }

      // Ensure payment link genuinely belongs to this order
      if (linkData.notes?.orderId && linkData.notes.orderId !== orderId) {
        console.warn('[PaymentLinkCallback] Order ID mismatch on payment link notes', {
          expected: linkData.notes.orderId,
          got: orderId,
        });
        return NextResponse.redirect(new URL(`/checkout?payment_failed=1&orderId=${orderId}&reason=order_mismatch`, baseUrl));
      }

      const verifiedAmountRupees = Number(payData.amount || linkData.amount_paid || 0) / 100;

      // 3. Find matching payment record & enforce amount integrity
      const payment = await prisma.payment.findFirst({
        where: {
          orderId,
          provider: 'RAZORPAY',
          OR: [{ gatewayOrderId: razorpayPaymentLinkId }, { status: 'PENDING' }],
        },
        include: { order: true },
        orderBy: { createdAt: 'desc' },
      });

      if (!payment) {
        console.warn('[PaymentLinkCallback] Payment record not found for verified gateway link', { orderId, razorpayPaymentLinkId });
        return NextResponse.redirect(new URL(`/checkout?payment_failed=1&orderId=${orderId}&reason=not_found`, baseUrl));
      }

      const expectedAmount = Number(payment.amount);
      if (verifiedAmountRupees < expectedAmount - 1) {
        console.warn('[PaymentLinkCallback] Underpaid gateway amount', {
          verifiedAmountRupees,
          expectedAmount,
        });
        return NextResponse.redirect(new URL(`/checkout?payment_failed=1&orderId=${orderId}&reason=amount_mismatch`, baseUrl));
      }

      // 4. Atomic idempotent update when not yet marked SUCCESS
      if (payment.status !== 'SUCCESS') {
        const currentStatus = payment.order.status;
        const isQuote = currentStatus === 'QUOTE_SENT' || currentStatus === 'QUOTE_DRAFT' || payment.order.type === 'QUOTE';

        await prisma.$transaction(async (tx) => {
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              gatewayOrderId: razorpayPaymentLinkId,
              gatewayPaymentId: razorpayPaymentId,
              status: 'SUCCESS',
              verifiedAt: new Date(),
            },
          });

          const existingLedger = await tx.ledgerEntry.findUnique({
            where: { referenceId: razorpayPaymentId },
          });
          if (!existingLedger) {
            await tx.ledgerEntry.create({
              data: {
                orderId,
                type: 'PAYMENT',
                amount: verifiedAmountRupees,
                method: 'RAZORPAY',
                status: 'SUCCESS',
                referenceId: razorpayPaymentId,
                notes: `Verified online payment via Razorpay (${razorpayPaymentId})`,
                actorId: payment.order.customerId || 'SYSTEM',
                branchId: payment.order.branchId,
              },
            });
          }

          let targetStatus = currentStatus;
          if (currentStatus === 'DRAFT') {
            targetStatus = 'NEW';
          } else if (currentStatus === 'QUOTE_SENT' || currentStatus === 'QUOTE_DRAFT') {
            targetStatus = 'WAITING_FOR_CHEF';
          }

          await tx.order.update({
            where: { id: orderId },
            data: {
              status: targetStatus as any,
              type: 'ORDER',
            },
          });

          if (isQuote && targetStatus === 'WAITING_FOR_CHEF') {
            await tx.orderItem.updateMany({
              where: { orderId },
              data: { status: 'WAITING_FOR_CHEF' },
            });

            const parentItems = await tx.orderItem.findMany({ where: { orderId }, select: { id: true } });
            const parentIds = parentItems.map((p) => p.id);
            if (parentIds.length > 0) {
              await tx.orderItem.updateMany({
                where: { parentItemId: { in: parentIds } },
                data: { status: 'WAITING_FOR_CHEF' },
              });
            }
          }

          const timelineRow = await tx.timeline.create({
            data: {
              orderId,
              action: isQuote ? 'QUOTE_CONVERTED' : 'PAYMENT_RECEIVED',
              status: targetStatus as any,
              nextState: targetStatus as any,
              note: `Verified payment of ₹${verifiedAmountRupees} received via Razorpay (${razorpayPaymentId}).`,
            },
          });

          await tx.outbox.create({
            data: {
              eventId: timelineRow.id,
              eventType: 'TIMELINE_CREATED',
              eventVersion: '1.0',
              aggregateId: orderId,
              payload: {
                ...timelineRow,
                orderId,
                orderNumber: payment.order.orderNumber,
                branchId: payment.order.branchId,
              } as any,
              status: 'PENDING',
            },
          });
        });

        scheduleOutboxDrain();

        const io = (global as any).io;
        if (io) {
          io.to(`branch_${payment.order.branchId}`).emit('order_created');
          io.to('admin_global').emit('order_created');
        }

        await OrderNotificationService.notify({
          action: isQuote ? 'approve' : 'order-created',
          orderId,
          orderNumber: payment.order.orderNumber,
          branchId: payment.order.branchId,
        });
      }

      const safeTrackingId = payment.order.trackingId || trackingId || payment.order.orderNumber;
      return NextResponse.redirect(new URL(`/track/${encodeURIComponent(safeTrackingId)}`, baseUrl));
    } catch (err) {
      console.error('[PaymentLinkCallback] Verification error:', err);
      return NextResponse.redirect(new URL(`/checkout?payment_failed=1&orderId=${orderId || ''}`, baseUrl));
    }
  }

  // ❌ FAILED / CANCELLED / UNVERIFIED — send customer back to checkout without altering DB
  if (trackingId || orderId) {
    return NextResponse.redirect(new URL(`/checkout?payment_failed=1&orderId=${orderId || ''}`, baseUrl));
  }

  return NextResponse.redirect(new URL('/', baseUrl));
}
