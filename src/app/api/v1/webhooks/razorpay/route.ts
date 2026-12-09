import { NextResponse } from 'next/server';
import { PaymentService } from '@/services/payment/PaymentService';
import { RazorpayProvider } from '@/services/payment/providers/RazorpayProvider';
import { PaymentRepository } from '@/services/payment/PaymentRepository';
import crypto from 'crypto';

export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get('x-razorpay-signature');

    if (!signature) {
      return NextResponse.json({ error: 'Missing signature' }, { status: 400 });
    }

    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!webhookSecret) {
      console.error('❌ [Webhook] RAZORPAY_WEBHOOK_SECRET is not configured.');
      return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
    }

    // Verify webhook signature (using the webhook secret from dashboard, not the api secret)
    const expectedSignature = crypto
      .createHmac('sha256', webhookSecret)
      .update(rawBody)
      .digest('hex');

    const sigBuffer = Buffer.from(signature, 'utf8');
    const expBuffer = Buffer.from(expectedSignature, 'utf8');
    if (sigBuffer.length !== expBuffer.length || !crypto.timingSafeEqual(sigBuffer, expBuffer)) {
      return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 400 });
    }

    // Validate JSON payload before processing so malformed requests return 400 instead of 500 retry storms
    try {
      JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    // Pass headers safely (including x-razorpay-event-id for idempotent deduplication)
    const headersRecord: Record<string, string> = {
      'x-razorpay-signature': signature
    };
    const eventIdHeader = req.headers.get('x-razorpay-event-id');
    if (eventIdHeader) {
      headersRecord['x-razorpay-event-id'] = eventIdHeader;
    }

    const provider = new RazorpayProvider();
    const repo = new PaymentRepository();
    const paymentService = new PaymentService(provider, repo);

    // This will idempotently process the event and return true if handled correctly
    await paymentService.processWebhook(headersRecord, rawBody, 'RAZORPAY');

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Webhook Error:', error);
    // Return 500 so Razorpay retries
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
