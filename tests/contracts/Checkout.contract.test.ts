import { describe, it, expect, vi, beforeEach } from 'vitest'
import { testApi } from '../utils/api-tester'
import { POST as checkoutHandler } from '@/app/api/v1/public/checkout/route'
import { CustomerSearchService } from '@/lib/customers/CustomerSearchService'
import { StorefrontEngine } from '@/lib/orders/StorefrontEngine'

vi.mock('@/lib/prisma', () => ({
  prisma: {},
  getIsolatedPrisma: () => ({}),
}))

vi.mock('@/lib/customers/CustomerSearchService', () => ({
  CustomerSearchService: {
    resolveCustomer: vi.fn(),
  },
}))

vi.mock('@/lib/orders/StorefrontEngine', () => ({
  StorefrontEngine: {
    processCheckout: vi.fn(),
  },
}))

describe('Phase 2.3: API Contracts - Public Checkout', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should maintain strict backward compatibility on the Checkout Response DTO shape', async () => {
    vi.mocked(CustomerSearchService.resolveCustomer).mockResolvedValue({
      id: 'cust-1',
      name: 'Test User',
      phone: '1234567890',
    } as any)

    vi.mocked(StorefrontEngine.processCheckout).mockResolvedValue({
      id: 'order-1',
      trackingId: 'track-uuid',
    } as any)

    const api = testApi(checkoutHandler)
    const validPayload = {
      idempotencyKey: 'IDEM-KEY-1234',
      customer: { name: 'Test User', phone: '1234567890' },
      address: { house: '123', street: 'Main', area: 'Downtown', city: 'Vadodara', pin: '390001' },
      items: [{ productId: 'prod-1', quantity: 2, weight: 1 }],
      paymentMethod: 'RAZORPAY',
      deliveryType: 'PICKUP',
      branchId: 'uma',
      deliveryDate: new Date().toISOString()
    }
    const res = await api.post('/api/v1/public/checkout', validPayload)

    expect(res.status).toBe(200)

    const body = res.body

    // 1. Required Fields & Types
    expect(typeof body.success).toBe('boolean')
    expect(body.success).toBe(true)
    expect(typeof body.trackingId).toBe('string')
    expect(typeof body.orderId).toBe('string')

    // 2. Exact keys that frontend clients depend on
    expect(body).toHaveProperty('success')
    expect(body).toHaveProperty('trackingId')
    expect(body).toHaveProperty('orderId')

    // 3. Forbid leak of internal data
    expect(body).not.toHaveProperty('customerId')
    expect(body).not.toHaveProperty('paymentStatus')
    expect(body).not.toHaveProperty('internalNotes')
  })

  it('rejects non-Razorpay public checkout orders cleanly', async () => {
    const api = testApi(checkoutHandler)
    const bypassPayload = {
      idempotencyKey: 'IDEM-KEY-1235',
      customer: { name: 'Test User', phone: '1234567890' },
      address: { house: '123', street: 'Main', area: 'Downtown', city: 'Vadodara', pin: '390001' },
      items: [{ productId: 'prod-1', quantity: 1, weight: 1 }],
      paymentMethod: 'CASH',
      deliveryType: 'PICKUP',
      branchId: 'uma',
      deliveryDate: new Date().toISOString()
    }
    const res = await api.post('/api/v1/public/checkout', bypassPayload)
    expect(res.status).toBe(400)
    expect(res.body.success).toBe(false)
  })
})
