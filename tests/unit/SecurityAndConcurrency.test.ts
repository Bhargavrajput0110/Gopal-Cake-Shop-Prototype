import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'crypto';

// Mock prisma cleanly before importing services
const mockPrisma = {
  order: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    update: vi.fn(),
    count: vi.fn(),
  },
  payment: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  ledgerEntry: {
    findUnique: vi.fn(),
    create: vi.fn(),
  },
  auditLog: {
    create: vi.fn(),
  },
  branch: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
  },
  product: {
    findMany: vi.fn(),
  },
  design: {
    findMany: vi.fn(),
  },
  user: {
    findMany: vi.fn(),
  },
  settings: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
  },
  $transaction: vi.fn(),
};

vi.mock('@/lib/prisma', () => ({
  prisma: mockPrisma,
  getIsolatedPrisma: () => mockPrisma,
}));

vi.mock('@/auth', () => ({
  auth: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/services/SettingsService', () => ({
  SettingsService: {
    getSettingValueByKey: vi.fn().mockImplementation(async (key: string, def: string) => {
      if (key === 'STORE_ACCEPTING_ORDERS') return 'true';
      if (key === 'DELIVERY_CHARGE') return '100';
      if (key === 'GST_RATE') return '0';
      return def;
    }),
  },
}));

vi.mock('@/lib/events/OutboxService', () => ({
  OutboxService: {
    publish: vi.fn().mockResolvedValue(undefined),
    publishInTx: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('@/services/payment/adapters/LedgerAdapter', () => ({
  LedgerAdapter: { recordPayment: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('@/services/payment/adapters/TimelineAdapter', () => ({
  TimelineAdapter: {
    recordEvent: vi.fn().mockResolvedValue(undefined),
    logPaymentSuccess: vi.fn().mockResolvedValue(undefined),
    logPaymentFailed: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('@/services/payment/adapters/NotificationAdapter', () => ({
  NotificationAdapter: {
    sendPaymentSuccess: vi.fn().mockResolvedValue(undefined),
    sendPaymentFailed: vi.fn().mockResolvedValue(undefined),
  },
}));

describe('Security & Concurrency Hardening (@unit)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('RazorpayProvider rejects simulated_signature_bypass in production and requires real KEY_SECRET', async () => {
    (process.env as any).NODE_ENV = 'production';
    process.env.RAZORPAY_KEY_ID = 'rzp_live_123';
    delete process.env.RAZORPAY_KEY_SECRET;

    const { RazorpayProvider } = await import('@/services/payment/providers/RazorpayProvider');
    const provider = new RazorpayProvider();

    expect(
      provider.verifySignature({
        razorpayOrderId: 'sim_order_123',
        razorpayPaymentId: 'pay_123',
        razorpaySignature: 'simulated_signature_bypass',
      })
    ).toBe(false);

    // Real HMAC with KEY_SECRET passes
    process.env.RAZORPAY_KEY_SECRET = 'live_secret_xyz';
    const provider2 = new RazorpayProvider();
    const validSig = crypto
      .createHmac('sha256', 'live_secret_xyz')
      .update('order_abc|pay_xyz')
      .digest('hex');

    expect(
      provider2.verifySignature({
        razorpayOrderId: 'order_abc',
        razorpayPaymentId: 'pay_xyz',
        razorpaySignature: validSig,
      })
    ).toBe(true);
  });

  it('PaymentService blocks gatewayOrderId replay swap and enforces 50% advance + remaining balance', async () => {
    const { PaymentService } = await import('@/services/payment/PaymentService');
    const mockProvider: any = {
      createOrder: vi.fn().mockResolvedValue({ id: 'order_rzp_1', amount: 100000, currency: 'INR' }),
      verifySignature: vi.fn().mockReturnValue(true),
      fetchPayment: vi.fn(),
    };
    const mockRepo: any = {
      getPaymentById: vi.fn(),
      updatePayment: vi.fn(),
      createPayment: vi.fn(),
    };
    const svc = new PaymentService(mockProvider, mockRepo);

    mockPrisma.order.findUnique.mockResolvedValue({
      id: 'ord_1',
      orderNumber: 'UMA-0001',
      totalAmount: 1000,
      source: 'WEBSITE',
      status: 'NEW',
    });
    mockPrisma.payment.findMany.mockResolvedValue([]);

    await expect(svc.createPaymentOrder('ord_1', 100, 'RAZORPAY')).rejects.toThrow('Minimum 50% advance payment');
    await expect(svc.createPaymentOrder('ord_1', 1200, 'RAZORPAY')).rejects.toThrow('cannot exceed the remaining balance');

    // Replay swap check: pay_real belongs to order_1000, attacker sends order_10
    mockRepo.getPaymentById.mockResolvedValue({
      id: 'pay_1',
      orderId: 'ord_1',
      gatewayOrderId: 'order_1000',
      amount: 1000,
      status: 'PENDING',
      method: 'RAZORPAY',
    });

    await expect(
      svc.verifyPayment('pay_1', 'order_10', 'pay_cheap', 'sig')
    ).rejects.toThrow('Invalid gateway order reference');
  });

  it('Webhook endpoint fails closed when RAZORPAY_WEBHOOK_SECRET is missing', async () => {
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    const { POST } = await import('@/app/api/v1/webhooks/razorpay/route');
    const req = new Request('http://localhost/api/v1/webhooks/razorpay', {
      method: 'POST',
      headers: { 'x-razorpay-signature': 'anything' },
      body: JSON.stringify({ event: 'payment.captured' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(500);
  });

  it('WebhookProcessor rejects payment.captured when captured paise is below expected payment amount', async () => {
    const { WebhookProcessor } = await import('@/services/payment/WebhookProcessor');
    const mockRepo: any = {
      getWebhookEvent: vi.fn().mockResolvedValue(null),
      createWebhookEvent: vi.fn().mockResolvedValue({ id: 'evt_1', processed: false }),
      getPaymentByGatewayOrderId: vi.fn().mockResolvedValue({
        id: 'pay_1',
        orderId: 'ord_1',
        amount: 1000,
        status: 'PENDING',
        method: 'RAZORPAY',
      }),
      incrementWebhookRetry: vi.fn(),
    };
    const processor = new WebhookProcessor({} as any, mockRepo);

    const payload = {
      account_id: 'acc_1',
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_rzp_1',
            order_id: 'order_rzp_1',
            amount: 100, // ₹1 instead of ₹1000
          },
        },
      },
    };

    await expect(
      processor.processWebhook({ 'x-razorpay-signature': 'sig' }, JSON.stringify(payload), 'RAZORPAY')
    ).rejects.toThrow('Captured amount mismatch');
  });

  it('create-payment-link rejects ₹1 underpayment on ₹1000 order', async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_1';
    process.env.RAZORPAY_KEY_SECRET = 'sec_1';
    mockPrisma.order.findUnique.mockResolvedValue({
      id: 'ord_1',
      orderNumber: 'UMA-0001',
      trackingId: 'GCS-1',
      totalAmount: 1000,
      status: 'NEW',
    });
    mockPrisma.payment.findMany.mockResolvedValue([]);

    const { POST } = await import('@/app/api/v1/payments/create-payment-link/route');
    const req = new Request('http://localhost/api/v1/payments/create-payment-link', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orderId: 'ord_1', amount: 1 }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain('Minimum 50% advance');
  });

  it('payment-link-callback rejects forged URL without signature and leaves DB untouched', async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_1';
    process.env.RAZORPAY_KEY_SECRET = 'sec_1';
    const { GET } = await import('@/app/api/v1/payments/payment-link-callback/route');
    const req = new Request(
      'http://localhost/api/v1/payments/payment-link-callback?orderId=ord_1&trackingId=GCS-1&razorpay_payment_link_status=paid&razorpay_payment_id=pay_fake123'
    );
    const res = await GET(req);
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/checkout?payment_failed=1');
    expect(mockPrisma.payment.update).not.toHaveBeenCalled();
    expect(mockPrisma.payment.updateMany).not.toHaveBeenCalled();
  });

  it('Legacy POST /api/orders and PATCH /api/orders/[id]/status reject unauthenticated callers', async () => {
    const { POST: legacyCreate } = await import('@/app/api/orders/route');
    const { PATCH: legacyStatus } = await import('@/app/api/orders/[orderId]/status/route');

    const res1 = await legacyCreate(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        body: JSON.stringify({ subtotal: 1, grandTotal: 1, items: [] }),
      })
    );
    expect(res1.status).toBe(401);

    const res2 = await legacyStatus(
      new Request('http://localhost/api/orders/ord_1/status', {
        method: 'PATCH',
        body: JSON.stringify({ status: 'WAITING_FOR_CHEF', advancePaid: 500 }),
      }),
      { params: { orderId: 'ord_1' } }
    );
    expect(res2.status).toBe(401);
  });

  it('StorefrontEngine rejects invalid cake weight (0.01), unbacked custom ORDER, and clamps spoofed deliveryDistanceKm=0', async () => {
    const { StorefrontEngine } = await import('@/lib/orders/StorefrontEngine');
    mockPrisma.branch.findFirst.mockResolvedValue({
      id: 'uma',
      isActive: true,
      address: 'Uma Char Rasta, Vadodara',
    });
    mockPrisma.product.findMany.mockResolvedValue([
      {
        id: 'cake_1',
        name: 'Chocolate Truffle Cake',
        basePrice: 600,
        availableForSale: true,
        isArchived: false,
      },
    ]);
    mockPrisma.design.findMany.mockResolvedValue([]);
    mockPrisma.user.findMany.mockResolvedValue([]);

    // 1. Weight tampering (0.01 kg)
    await expect(
      StorefrontEngine.processCheckout(
        { source: 'WEBSITE' as any },
        {
          customerId: 'c1',
          branchId: 'uma',
          items: [{ productId: 'cake_1', quantity: 1, weight: 0.01 }],
          deliveryType: 'PICKUP' as any,
          targetDate: new Date().toISOString(),
          paymentMethod: 'RAZORPAY' as any,
          paymentType: 'FULL' as any,
          type: 'ORDER',
        }
      )
    ).rejects.toThrow('Invalid cake weight');

    // 2. Weight=0 downgrade attempt on weight-based cake
    await expect(
      StorefrontEngine.processCheckout(
        { source: 'WEBSITE' as any },
        {
          customerId: 'c1',
          branchId: 'uma',
          items: [{ productId: 'cake_1', quantity: 1, weight: 0 }],
          deliveryType: 'PICKUP' as any,
          targetDate: new Date().toISOString(),
          paymentMethod: 'RAZORPAY' as any,
          paymentType: 'FULL' as any,
          type: 'ORDER',
        }
      )
    ).rejects.toThrow('Invalid cake weight');

    // 3. Unbacked custom cake sent as ORDER instead of QUOTE
    await expect(
      StorefrontEngine.processCheckout(
        { source: 'WEBSITE' as any },
        {
          customerId: 'c1',
          branchId: 'uma',
          items: [{ productId: 'custom-cake-studio', quantity: 1, weight: 1, frontendPrice: 1 } as any],
          deliveryType: 'PICKUP' as any,
          targetDate: new Date().toISOString(),
          paymentMethod: 'RAZORPAY' as any,
          paymentType: 'FULL' as any,
          type: 'ORDER',
        }
      )
    ).rejects.toThrow('cannot be ordered directly online');

    // 4. Spoofed deliveryDistanceKm: 0 with coordinates >10 km away from Uma branch (Gotri / Bhayli ~9-12km away)
    // Uma branch is [22.3025, 73.2185]. Point [22.3025, 73.1100] is ~11.1 km straight -> ~14.5 km road > 10 km!
    let capturedOrderData: any = null;
    mockPrisma.$transaction.mockImplementation(async (cb: any) => {
      const tx = {
        order: {
          count: vi.fn().mockResolvedValue(4),
          create: vi.fn().mockImplementation(async ({ data }: any) => {
            capturedOrderData = data;
            return { id: 'ord_99', trackingId: data.trackingId, ...data };
          }),
        },
        timeline: { create: vi.fn().mockResolvedValue({ id: 'tl_1' }) },
        outbox: { create: vi.fn().mockResolvedValue({}) },
        auditLog: { create: vi.fn().mockResolvedValue({}) },
        orderItem: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
      };
      return cb(tx);
    });

    await StorefrontEngine.processCheckout(
      { source: 'WEBSITE' as any },
      {
        customerId: 'c1',
        branchId: 'uma',
        items: [{ productId: 'cake_1', quantity: 1, weight: 0.5 }],
        deliveryType: 'DELIVERY' as any,
        deliveryAddress: 'Bhayli, Vadodara',
        deliveryLatitude: 22.3025,
        deliveryLongitude: 73.11,
        deliveryDistanceKm: 0, // attacker spoofed 0 km!
        targetDate: new Date().toISOString(),
        paymentMethod: 'RAZORPAY' as any,
        paymentType: 'FULL' as any,
        type: 'ORDER',
      }
    );

    expect(capturedOrderData).not.toBeNull();
    expect(capturedOrderData.deliveryDistanceKm).toBeGreaterThan(10);
    expect(capturedOrderData.deliveryCharge).toBeGreaterThan(150); // Not ₹100!
  });

  it('generateSequentialOrderNumber uses pg_advisory_xact_lock when tx.$executeRaw is available', async () => {
    const { generateSequentialOrderNumber } = await import('@/lib/branches');
    const mockTx = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      $queryRaw: vi.fn().mockResolvedValue([{ max_seq: 518 }]),
      order: { count: vi.fn() },
    };

    const orderNum = await generateSequentialOrderNumber(mockTx, 'uma');
    expect(orderNum).toBe('UMA-0519');
    expect(mockTx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(mockTx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(mockTx.order.count).not.toHaveBeenCalled();
  });

  it('Debug, WhatsApp test, and reconcile-payments cron fail closed in production or without secret', async () => {
    (process.env as any).NODE_ENV = 'production';
    delete process.env.CRON_SECRET;

    const { GET: debugSim } = await import('@/app/api/v1/debug-simulate/route');
    const { GET: debugLogs } = await import('@/app/api/v1/debug-logs/route');
    const { GET: whatsappTest } = await import('@/app/api/v1/test/whatsapp/route');
    const { GET: reconcileJob } = await import('@/app/api/v1/jobs/reconcile-payments/route');

    expect((await debugSim(new Request('http://localhost/api/v1/debug-simulate'))).status).toBe(403);
    expect((await debugLogs()).status).toBe(404);
    expect((await whatsappTest(new Request('http://localhost/api/v1/test/whatsapp'))).status).toBe(404);

    // Hardcoded 'dev_cron_secret' must never work
    const recRes = await reconcileJob(
      new Request('http://localhost/api/v1/jobs/reconcile-payments', {
        headers: { authorization: 'Bearer dev_cron_secret' },
      })
    );
    expect(recRes.status).toBe(500);
  });

  it('Pen-test regression: blocks expired/exhausted coupons, non-quote checkout IDOR, and invalid geocode coordinates', async () => {
    const { StorefrontEngine } = await import('@/lib/orders/StorefrontEngine');
    const { POST: quoteCheckout } = await import('@/app/api/v1/public/quotes/[id]/checkout/route');
    const { GET: geocodeGet } = await import('@/app/api/geocode/route');

    // 1. Expired & exhausted coupon enforcement
    mockPrisma.branch.findFirst.mockResolvedValue({
      id: 'uma',
      isActive: true,
      address: 'Uma Char Rasta, Vadodara',
    });
    mockPrisma.product.findMany.mockResolvedValue([
      { id: 'cake_1', name: 'Chocolate Cake', basePrice: 600, availableForSale: true, isArchived: false },
    ]);
    mockPrisma.design.findMany.mockResolvedValue([]);
    mockPrisma.user.findMany.mockResolvedValue([]);
    (mockPrisma as any).coupon = {
      findUnique: vi.fn().mockResolvedValue({
        id: 'cp_1',
        code: 'EXPIRED50',
        isActive: true,
        discountType: 'PERCENTAGE',
        discountValue: 50,
        validUntil: new Date(Date.now() - 86_400_000).toISOString(),
        usageLimit: 10,
        usedCount: 0,
      }),
    };

    await expect(
      StorefrontEngine.processCheckout(
        { source: 'WEBSITE' as any },
        {
          customerId: 'c1',
          branchId: 'uma',
          items: [{ productId: 'cake_1', quantity: 1, weight: 0.5 }],
          deliveryType: 'PICKUP' as any,
          couponCode: 'EXPIRED50',
          targetDate: new Date().toISOString(),
          paymentMethod: 'RAZORPAY' as any,
          paymentType: 'FULL' as any,
          type: 'ORDER',
        }
      )
    ).rejects.toThrow('expired');

    // 2. Non-quote order cannot be overwritten via /public/quotes/[id]/checkout
    mockPrisma.order.findUnique.mockResolvedValue({
      id: 'ord_regular',
      orderNumber: 'UMA-0001',
      type: 'ORDER',
      status: 'NEW',
      totalAmount: 1000,
    });
    const qRes = await quoteCheckout(
      new Request('http://localhost/api/v1/public/quotes/UMA-0001/checkout', {
        method: 'POST',
        body: JSON.stringify({ deliveryAddress: 'Hijacked Address' }),
      }),
      { params: Promise.resolve({ id: 'UMA-0001' }) }
    );
    expect(qRes.status).toBe(400);

    // 3. Geocode rejects parameter injection / invalid lat-lng
    const geoRes = await geocodeGet(
      new Request('http://localhost/api/geocode?lat=22.3%26evil=1&lng=73.1')
    );
    expect(geoRes.status).toBe(400);
  });
});
