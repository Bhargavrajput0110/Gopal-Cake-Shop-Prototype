import { describe, it, expect, vi, beforeEach } from 'vitest'
import { testApi } from '../utils/api-tester'
import { GET as productsHandler } from '@/app/api/v1/public/products/route'

const mockPrisma = vi.hoisted(() => ({
  product: {
    findMany: vi.fn(),
    count: vi.fn(),
  },
}))

vi.mock('@/lib/prisma', () => ({
  prisma: mockPrisma,
  getIsolatedPrisma: () => mockPrisma,
}))

describe('Phase 2.3: API Contracts - Public Products', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should maintain strict backward compatibility on the Product DTO shape', async () => {
    const fixture = [{
      id: 'prod-123',
      name: 'Test Cake',
      description: 'A delicious test cake',
      basePrice: 15.00,
      currency: 'INR',
      categoryId: 'cat-456',
      availableForSale: true,
      imageUrl: 'https://example.com/cake.jpg',
      createdAt: new Date('2026-07-01T00:00:00Z'),
      updatedAt: new Date('2026-07-01T00:00:00Z'),
      category: {
        id: 'cat-456',
        name: 'Cakes'
      }
    }]

    mockPrisma.product.findMany.mockResolvedValue(fixture)
    mockPrisma.product.count.mockResolvedValue(1)

    const api = testApi(productsHandler)
    const res = await api.get('/api/v1/public/products')

    expect(res.status).toBe(200)

    const body = res.body
    expect(Array.isArray(body.data)).toBe(true)
    expect(body.data.length).toBe(1)
    expect(body.meta).toEqual({
      total: 1,
      page: 1,
      limit: 50,
      totalPages: 1,
    })

    const product = body.data[0]

    // 1. Required Fields & Types
    expect(typeof product.id).toBe('string')
    expect(typeof product.name).toBe('string')
    expect(typeof product.basePrice).toBe('number')
    expect(typeof product.availableForSale).toBe('boolean')

    // 2. Exact keys that frontend clients depend on
    expect(product).toHaveProperty('id')
    expect(product).toHaveProperty('name')
    expect(product).toHaveProperty('description')
    expect(product).toHaveProperty('basePrice')
    expect(product).toHaveProperty('imageUrl')
    expect(product).toHaveProperty('categoryId')
    expect(product).toHaveProperty('category')

    // 3. Forbid leak of internal data
    expect(product).not.toHaveProperty('tenant_id')
    expect(product).not.toHaveProperty('_internal_version')
  })
})
