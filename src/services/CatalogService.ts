import { prisma } from '@/lib/prisma'
import { Prisma } from '@prisma/client'

const normalizeCategoryBase = (raw: string) =>
  raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(cakes?|theme)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()

const hasWholePhrase = (haystack: string, needle: string) => {
  if (!needle || needle.length < 3) return false
  const paddedHaystack = ` ${haystack} `
  return paddedHaystack.includes(` ${needle} `)
}

export function hasUnsafeHtmlTags(value: string): boolean {
  return /<[^>]*>|<\/?[a-z]/i.test(value)
}

export function isSafeCategoryImageUrl(url: string | null | undefined): boolean {
  if (url === null || url === undefined) return true
  const trimmed = url.trim()
  if (trimmed === '') return true
  const lower = trimmed.toLowerCase()
  if (/^(javascript|data|vbscript):/i.test(lower)) return false
  if (lower.startsWith('https://') || lower.startsWith('http://')) {
    try {
      const parsed = new URL(trimmed)
      return parsed.protocol === 'https:' || parsed.protocol === 'http:'
    } catch {
      return false
    }
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return !/[\r\n]/.test(trimmed)
  }
  return false
}

export class CatalogService {
  /**
   * Fetch all categories with automatic fallback cover thumbnails from linked
   * Designs, Products, or matching design library tags/names.
   */
  static async listCategories() {
    const [categories, activeDesigns, activeProducts] = await Promise.all([
      prisma.category.findMany({
        orderBy: { name: 'asc' },
        include: {
          designs: {
            take: 1,
            where: { design: { status: 'ACTIVE' } },
            select: { design: { select: { imageUrl: true } } },
          },
          products: {
            take: 1,
            where: { isArchived: false, thumbnail: { not: null } },
            select: { thumbnail: true },
          },
          _count: {
            select: { designs: true, products: true },
          },
        },
      }),
      prisma.design.findMany({
        where: { status: 'ACTIVE' },
        select: {
          name: true,
          imageUrl: true,
          tags: true,
          themes: true,
          occasions: true,
          characters: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.product.findMany({
        where: { isArchived: false, thumbnail: { not: null } },
        select: { name: true, thumbnail: true },
        orderBy: { createdAt: 'desc' },
      }),
    ])

    const preparedDesigns = activeDesigns.map((d) => ({
      imageUrl: d.imageUrl,
      normName: normalizeCategoryBase(d.name),
      normTerms: [
        ...(d.tags || []),
        ...(d.themes || []),
        ...(d.occasions || []),
        ...(d.characters || []),
      ]
        .map(normalizeCategoryBase)
        .filter(Boolean),
    }))

    const preparedProducts = activeProducts
      .filter((p) => Boolean(p.thumbnail))
      .map((p) => ({
        thumbnail: p.thumbnail as string,
        normName: normalizeCategoryBase(p.name),
      }))

    return categories.map(({ designs, products, _count, ...cat }) => {
      const directDesignImg = designs[0]?.design?.imageUrl || null
      const directProdImg = products[0]?.thumbnail || null

      let fallbackMatchImg: string | null = null
      if (!cat.imageUrl && !directDesignImg && !directProdImg) {
        const catBase = normalizeCategoryBase(cat.name)
        const slugBase = normalizeCategoryBase(cat.slug)

        const matchedDesign = preparedDesigns.find(
          (d) =>
            hasWholePhrase(d.normName, catBase) ||
            hasWholePhrase(d.normName, slugBase) ||
            d.normTerms.some((t) => t === catBase || t === slugBase)
        )
        if (matchedDesign) {
          fallbackMatchImg = matchedDesign.imageUrl
        } else {
          const matchedProd = preparedProducts.find(
            (p) => hasWholePhrase(p.normName, catBase) || hasWholePhrase(p.normName, slugBase)
          )
          if (matchedProd) fallbackMatchImg = matchedProd.thumbnail
        }
      }

      const resolvedImageUrl =
        cat.imageUrl || directDesignImg || directProdImg || fallbackMatchImg || null

      return {
        ...cat,
        imageUrl: resolvedImageUrl,
        customImageUrl: cat.imageUrl,
        designCount: _count.designs,
        productCount: _count.products,
      }
    })
  }

  static async createCategory(data: {
    name: string
    slug: string
    description?: string
    imageUrl?: string | null
    displayOrder?: number
    isActive?: boolean
  }) {
    if (!data.name?.trim() || hasUnsafeHtmlTags(data.name)) {
      const error = new Error('Category name is invalid or contains HTML/script tags')
      ;(error as any).status = 400
      ;(error as any).code = 'VALIDATION_ERROR'
      throw error
    }
    if (!isSafeCategoryImageUrl(data.imageUrl)) {
      const error = new Error('Invalid or unsafe image URL')
      ;(error as any).status = 400
      ;(error as any).code = 'VALIDATION_ERROR'
      throw error
    }
    const created = await prisma.category.create({
      data: {
        ...data,
        name: data.name.trim(),
        imageUrl: data.imageUrl?.trim() || null,
      },
    })
    ;(globalThis as typeof globalThis & { categoriesCache?: unknown }).categoriesCache = null
    return created
  }

  static async updateCategory(
    slugOrId: string,
    data: {
      name?: string
      slug?: string
      description?: string
      imageUrl?: string | null
      displayOrder?: number
      isActive?: boolean
      currentUpdatedAt?: Date
    }
  ) {
    if (data.name !== undefined && (!data.name.trim() || hasUnsafeHtmlTags(data.name))) {
      const error = new Error('Category name is invalid or contains HTML/script tags')
      ;(error as any).status = 400
      ;(error as any).code = 'VALIDATION_ERROR'
      throw error
    }
    if (data.imageUrl !== undefined && !isSafeCategoryImageUrl(data.imageUrl)) {
      const error = new Error('Invalid or unsafe image URL')
      ;(error as any).status = 400
      ;(error as any).code = 'VALIDATION_ERROR'
      throw error
    }

    const existing = await prisma.category.findFirst({
      where: {
        OR: [{ id: slugOrId }, { slug: slugOrId }],
      },
    })

    if (!existing) {
      const error = new Error('Category not found')
      ;(error as any).status = 404
      ;(error as any).code = 'NOT_FOUND'
      throw error
    }

    if (data.currentUpdatedAt) {
      if (existing.updatedAt.getTime() !== new Date(data.currentUpdatedAt).getTime()) {
        const error = new Error('CONCURRENCY_CONFLICT')
        ;(error as any).code = 'CONCURRENCY_CONFLICT'
        throw error
      }
    }

    // Remove currentUpdatedAt so it doesn't get passed to Prisma data
    const { currentUpdatedAt, ...updateData } = data
    if (updateData.name !== undefined) {
      updateData.name = updateData.name.trim()
    }
    if (updateData.imageUrl !== undefined) {
      updateData.imageUrl = updateData.imageUrl?.trim() || null
    }

    const updated = await prisma.category.update({
      where: { id: existing.id },
      data: updateData,
    })
    ;(globalThis as typeof globalThis & { categoriesCache?: unknown }).categoriesCache = null
    return updated
  }

  static async deleteCategory(slugOrId: string) {
    const category = await prisma.category.findFirst({
      where: {
        OR: [{ id: slugOrId }, { slug: slugOrId }],
      },
      select: { id: true },
    })
    if (!category) {
      const error = new Error('Category not found')
      ;(error as any).status = 404
      ;(error as any).code = 'NOT_FOUND'
      throw error
    }

    const productsCount = await prisma.product.count({
      where: { categoryId: category.id },
    })

    if (productsCount > 0) {
      const error = new Error('CATEGORY_HAS_PRODUCTS')
      ;(error as any).code = 'CATEGORY_HAS_PRODUCTS'
      throw error
    }

    const deleted = await prisma.category.delete({ where: { id: category.id } })
    ;(globalThis as typeof globalThis & { categoriesCache?: unknown }).categoriesCache = null
    return deleted
  }

  /**
   * Fetch products with server-side pagination, search, and category filtering.
   */
  static async listProducts(params: {
    search?: string
    categoryId?: string
    isArchived?: boolean
    page?: number
    limit?: number
  }) {
    const { search, categoryId, isArchived = false, page = 1, limit = 50 } = params
    const skip = (page - 1) * limit

    const where: Prisma.ProductWhereInput = {
      isArchived
    }

    if (categoryId && categoryId !== 'all') {
      const cat = await prisma.category.findFirst({
        where: {
          OR: [{ id: categoryId }, { slug: categoryId }]
        },
        select: { id: true }
      });
      where.categoryId = cat ? cat.id : categoryId;
    }

    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } }
      ]
    }

    const [items, total] = await Promise.all([
      prisma.product.findMany({
        where,
        skip,
        take: limit,
        include: { category: true },
        orderBy: { createdAt: 'desc' }
      }),
      prisma.product.count({ where })
    ])

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit)
    }
  }

  static async createProduct(data: Prisma.ProductUncheckedCreateInput, adminId?: string) {
    try {
      let resolvedData = { ...data };
      if (resolvedData.categoryId) {
        const cat = await prisma.category.findFirst({
          where: {
            OR: [{ id: resolvedData.categoryId }, { slug: resolvedData.categoryId }]
          },
          select: { id: true }
        });
        if (cat) {
          resolvedData.categoryId = cat.id;
        }
      }

      const product = await prisma.product.create({ data: resolvedData, include: { category: true } })
      
      await prisma.productHistory.create({
        data: {
          productId: product.id,
          changedBy: adminId || 'SYSTEM',
          changeType: 'CREATE',
          oldData: {},
          newData: JSON.parse(JSON.stringify(product))
        }
      })

      return product
    } catch (e: any) {
      if (e.code === 'P2002' && (e.meta?.target?.includes('sku') || JSON.stringify(e.meta?.target || '').includes('sku'))) {
        const error = new Error(`A product with SKU "${data.sku}" already exists.`);
        (error as any).code = 'DUPLICATE_SKU';
        throw error;
      }
      throw e;
    }
  }

  static async updateProduct(id: string, data: Prisma.ProductUncheckedUpdateInput & { currentUpdatedAt?: Date | string }, adminId?: string) {
    const { currentUpdatedAt, ...updateData } = data;
    const oldProduct = await prisma.product.findUnique({ where: { id } })
    
    if (!oldProduct) throw new Error("Product not found");

    if (currentUpdatedAt) {
      const oldTime = new Date(oldProduct.updatedAt).getTime();
      const newTime = new Date(currentUpdatedAt).getTime();
      if (oldTime !== newTime) {
        const error = new Error("Product was modified by another user.");
        (error as any).code = 'CONCURRENCY_CONFLICT';
        throw error;
      }
    }

    try {
      let resolvedUpdate = { ...updateData };
      if (resolvedUpdate.categoryId) {
        const cat = await prisma.category.findFirst({
          where: {
            OR: [{ id: resolvedUpdate.categoryId as string }, { slug: resolvedUpdate.categoryId as string }]
          },
          select: { id: true }
        });
        if (cat) {
          resolvedUpdate.categoryId = cat.id;
        }
      }

      const updatedProduct = await prisma.product.update({ where: { id }, data: resolvedUpdate, include: { category: true } })

      if (oldProduct) {
        await prisma.productHistory.create({
          data: {
            productId: id,
            changedBy: adminId || 'SYSTEM',
            changeType: 'UPDATE',
            oldData: JSON.parse(JSON.stringify(oldProduct)),
            newData: JSON.parse(JSON.stringify(updatedProduct))
          }
        })
      }

      return updatedProduct
    } catch (e: any) {
      if (e.code === 'P2002' && e.meta?.target?.includes('sku')) {
        const error = new Error("A product with this SKU already exists.");
        (error as any).code = 'DUPLICATE_SKU';
        throw error;
      }
      throw e;
    }
  }

  static async cloneProduct(id: string) {
    const existing = await prisma.product.findUnique({ where: { id } })
    if (!existing) throw new Error("Product not found")

    // Remove immutable fields to create a clone
    const { id: _, createdAt, updatedAt, name, ...rest } = existing

    const cloned = await prisma.product.create({
      data: {
        ...rest,
        weightVariants: rest.weightVariants === null ? undefined : rest.weightVariants,
        name: `${name} (Copy)`,
        availableForSale: false // safety net
      },
      include: { category: true }
    })

    await prisma.productHistory.create({
      data: {
        productId: cloned.id,
        changedBy: 'SYSTEM',
        changeType: 'CLONE',
        oldData: {},
        newData: JSON.parse(JSON.stringify(cloned))
      }
    })

    return cloned
  }

  static async bulkUpdatePrices(updates: { id: string; newPrice: number }[], adminId?: string) {
    // We update one by one to capture history properly
    const results = []
    for (const u of updates) {
      const oldProduct = await prisma.product.findUnique({ where: { id: u.id } })
      if (!oldProduct) continue

      const updated = await prisma.product.update({
        where: { id: u.id },
        data: { basePrice: u.newPrice }
      })

      await prisma.productHistory.create({
        data: {
          productId: u.id,
          changedBy: adminId || 'SYSTEM',
          changeType: 'PRICE_CHANGE',
          oldData: JSON.parse(JSON.stringify(oldProduct)),
          newData: JSON.parse(JSON.stringify(updated))
        }
      })
      results.push(updated)
    }
    return results
  }
}
