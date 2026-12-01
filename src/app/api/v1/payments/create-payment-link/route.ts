import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function POST(req: Request) {
  try {
    const { orderId, amount, paymentType, trackingId, customerName, customerPhone, customerEmail } = await req.json();

    const parsedAmount = typeof amount === 'string' ? parseFloat(amount) : Number(amount);
    if (!orderId || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return NextResponse.json({ error: 'Missing or invalid orderId or amount' }, { status: 400 });
    }

    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;

    if (!keyId || !keySecret) {
      return NextResponse.json({ error: 'Razorpay keys not configured on server.' }, { status: 500 });
    }

    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }
    if (order.status === 'CANCELLED') {
      return NextResponse.json({ error: 'Order has been cancelled' }, { status: 400 });
    }

    const orderTotal = Number(order.totalAmount);
    if (!Number.isFinite(orderTotal) || orderTotal <= 0) {
      return NextResponse.json({ error: 'Order total must be finalized above ₹0 before creating a payment link' }, { status: 400 });
    }

    // Calculate paid balance and enforce 50% minimum advance & balance ceiling
    const successfulPayments = await prisma.payment.findMany({
      where: { orderId, status: 'SUCCESS' },
      select: { amount: true },
    });
    const alreadyPaid = successfulPayments.reduce((sum, p) => sum + Number(p.amount), 0);
    const remainingBalance = Math.max(0, orderTotal - alreadyPaid);

    if (remainingBalance <= 0.01) {
      return NextResponse.json({ error: 'Order has already been paid in full' }, { status: 400 });
    }

    const minAdvance = Math.ceil(orderTotal * 0.50);
    if (alreadyPaid <= 0.01 && parsedAmount < minAdvance - 1) {
      return NextResponse.json(
        { error: `Minimum 50% advance payment (₹${minAdvance}) is required.` },
        { status: 400 }
      );
    }
    if (parsedAmount > remainingBalance + 0.05) {
      return NextResponse.json(
        { error: `Payment amount (₹${parsedAmount}) cannot exceed remaining balance (₹${remainingBalance}).` },
        { status: 400 }
      );
    }

    // Server-derived payment type and authoritative trackingId
    const calculatedType = parsedAmount < remainingBalance - 0.01 ? 'ADVANCE' : 'FULL';
    const effectiveType = paymentType === 'ADVANCE' && calculatedType === 'ADVANCE' ? 'ADVANCE' : calculatedType;
    const authoritativeTrackingId = order.trackingId || trackingId || order.orderNumber;

    // Build the base URL from the actual incoming request — this is ALWAYS correct
    // regardless of NEXTAUTH_URL value. Ensures Razorpay sends customer back to this server.
    const reqUrl = new URL(req.url);
    const baseUrl = `${reqUrl.protocol}//${reqUrl.host}`;
    const callbackUrl = `${baseUrl}/api/v1/payments/payment-link-callback?trackingId=${encodeURIComponent(authoritativeTrackingId)}&orderId=${encodeURIComponent(orderId)}`;

    // Create Razorpay Payment Link via REST API (no SDK script needed in browser)
    const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const response = await fetch('https://api.razorpay.com/v1/payment_links', {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${authHeader}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: Math.round(parsedAmount * 100), // paise
        currency: 'INR',
        accept_partial: false,
        description: `Order #${order.orderNumber} - Gopal Cake Shop`,
        customer: {
          name: customerName || 'Customer',
          contact: customerPhone ? `+91${customerPhone.replace(/^\+91/, '')}` : undefined,
          email: customerEmail || undefined,
        },
        notify: {
          sms: !!customerPhone,
          email: !!customerEmail,
        },
        reminder_enable: false,
        callback_url: callbackUrl,
        callback_method: 'get',
        notes: {
          orderId,
          orderNumber: order.orderNumber,
          trackingId: authoritativeTrackingId,
        },
      }),
    });

    if (!response.ok) {
      const errData = await response.json();
      console.error('[PaymentLink] Razorpay error:', errData);
      return NextResponse.json(
        { error: errData?.error?.description || 'Failed to create payment link' },
        { status: 500 }
      );
    }

    const paymentLink = await response.json();

    // Reuse existing PENDING payment if present to avoid duplicate pending rows
    const existingPending = await prisma.payment.findFirst({
      where: { orderId, status: 'PENDING' }
    });

    if (existingPending) {
      await prisma.payment.update({
        where: { id: existingPending.id },
        data: {
          amount: parsedAmount,
          method: 'RAZORPAY',
          type: effectiveType,
          status: 'PENDING',
          provider: 'RAZORPAY',
          gatewayOrderId: paymentLink.id,
          metadata: { paymentLinkId: paymentLink.id, paymentLinkUrl: paymentLink.short_url },
        }
      });
    } else {
      await prisma.payment.create({
        data: {
          orderId,
          amount: parsedAmount,
          method: 'RAZORPAY',
          type: effectiveType,
          status: 'PENDING',
          provider: 'RAZORPAY',
          gatewayOrderId: paymentLink.id,
          metadata: { paymentLinkId: paymentLink.id, paymentLinkUrl: paymentLink.short_url },
        },
      });
    }

    return NextResponse.json({
      success: true,
      paymentUrl: paymentLink.short_url,
    });
  } catch (error: any) {
    console.error('[PaymentLink] Error:', error);
    return NextResponse.json({ error: error?.message || 'Internal Server Error' }, { status: 500 });
  }
}
