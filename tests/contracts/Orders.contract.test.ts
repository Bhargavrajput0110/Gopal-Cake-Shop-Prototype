import { describe, it, expect, vi, beforeEach } from 'vitest'
import { testApi } from '../utils/api-tester'
import { GET as ordersHandler } from '@/app/api/v1/public/orders/[trackingId]/route'

const mockPrisma = vi.hoisted(() => ({
  order: {
    findFirst: vi.fn(),
  },
}))

vi.mock('@/lib/prisma', () => ({
  prisma: mockPrisma,
  getIsolatedPrisma: () => mockPrisma,
}))

describe('Phase 2.3: API Contracts - Public Orders', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should maintain strict backward compatibility on the Order Tracking DTO shape', async () => {
    const mockOrder = {
      orderNumber: 'ORD-001',
      status: 'MAKING',
      targetDate: new Date('2026-07-15T12:00:00Z'),
      deliveryType: 'PICKUP',
      subtotal: 15.00,
      deliveryCharge: 0,
      discount: 0,
      totalAmount: 15.00,
      payments: [],
      items: [{
        productName: 'Cake',
        quantity: 1,
        variant: '1kg',
        flavor: 'Pineapple',
        price: 15.00,
        image: null,
        messageOnCake: null
      }],
      timeline: [{
        nextState: 'MAKING',
        createdAt: new Date('2026-07-01T12:00:00Z')
      }]
    }

    mockPrisma.order.findFirst.mockResolvedValue(mockOrder)

    const api = testApi(ordersHandler)
    const res = await api.get('/api/v1/public/orders/TRK123', {}, { trackingId: 'TRK123' })

    expect(res.status).toBe(200)

    const body = res.body

    // 1. Required Fields & Types
    expect(typeof body.orderNumber).toBe('string')
    expect(typeof body.status).toBe('string')
    expect(typeof body.totalAmount).toBe('number')
    expect(typeof body.totalPaid).toBe('number')
    expect(typeof body.balanceDue).toBe('number')

    // 2. Exact keys that frontend clients depend on
    expect(body).toHaveProperty('orderNumber')
    expect(body).toHaveProperty('status')
    expect(body).toHaveProperty('targetDate')
    expect(body).toHaveProperty('totalAmount')
    expect(body).toHaveProperty('items')
    expect(body).toHaveProperty('timeline')

    expect(Array.isArray(body.items)).toBe(true)
    expect(body.items[0]).toHaveProperty('productName')
    expect(body.items[0]).toHaveProperty('quantity')

    // 3. Forbid leak of internal data
    expect(body).not.toHaveProperty('id')
    expect(body).not.toHaveProperty('customerId')
    expect(body).not.toHaveProperty('userId')
    expect(body).not.toHaveProperty('internalNotes')
    expect(body).not.toHaveProperty('internalStatus')

    // 4. Verify Terminology Mapping logic (Contract)
    expect(body.status).toBe("We're preparing your cake")
  })
})
