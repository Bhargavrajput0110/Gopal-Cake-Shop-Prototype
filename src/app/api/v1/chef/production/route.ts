import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { ChefProductionItemDTO } from '@/dtos/OrderSchemas'
import { toBranchId, BRANCHES } from '@/lib/branches'

const BRANCH_CUID_MAP: Record<string, string> = {
  elora: 'cmswuiiun00031su3vfrn9eq5',
  khanderao: 'khanderao',
  varasiya: 'cmswuiiu000021su3kv1mr41f',
  uma: 'uma',
}

function getBranchAliases(rawId: string): string[] {
  const canonical = toBranchId(rawId)
  const branchObj = BRANCHES.find(b => b.id === canonical)
  const aliases = branchObj ? branchObj.aliases : []
  const cuid = BRANCH_CUID_MAP[canonical] || rawId
  return Array.from(new Set([canonical, rawId, cuid, ...aliases]))
}

export async function GET(req: Request) {
  try {
    const session = await auth()
    const role = (session?.user as any)?.role?.toUpperCase()
    if (!session || !session.user || !['ADMIN', 'MANAGER', 'CHEF'].includes(role)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Parse query params for filtering & pagination
    const { searchParams } = new URL(req.url)
    const filter = searchParams.get('filter') || 'ALL'
    const branchParam = searchParams.get('branch')
    const rawLimit = parseInt(searchParams.get('limit') || '150', 10)
    const takeLimit = Math.min(Math.max(Number.isFinite(rawLimit) ? rawLimit : 150, 1), 300)

    const userBranchId = (session.user as any)?.branchId as string | undefined
    const isHotBakesChef =
      role === 'CHEF' &&
      Boolean(
        (session.user as any).phone === '9054090380' ||
          session.user.name?.toLowerCase().includes('santosh') ||
          session.user.name?.toLowerCase().includes('hot bake') ||
          session.user.name?.toLowerCase().includes('hotbake')
      )

    // Base Where
    const whereClause: any = {
      order: {
        status: { notIn: ['DRAFT', 'QUOTE_DRAFT', 'CANCELLED'] } // Only active operational orders
      },
      status: { notIn: ['DELIVERED', 'CANCELLED'] } // Ignore fully completed
    }

    // Branch isolation (Admins/Managers can request ?branch=all or specific branch; non-HotBakes Chefs are scoped to their branch)
    if (isHotBakesChef) {
      whereClause.OR = [
        { product: { categoryId: 'cmuts899k0000ygu3pigymkyy' } },
        { product: { category: { slug: 'hot-bakes' } } },
        { productName: { contains: 'puff', mode: 'insensitive' } },
        { productName: { contains: 'bake', mode: 'insensitive' } },
        { productName: { contains: 'patties', mode: 'insensitive' } },
      ]
    } else if (role === 'CHEF' && userBranchId) {
      whereClause.order.branchId = { in: getBranchAliases(userBranchId) }
    } else if (branchParam && branchParam !== 'all') {
      whereClause.order.branchId = { in: getBranchAliases(branchParam) }
    }

    // Apply Quick Filters
    if (filter === 'TODAY') {
      const startOfDay = new Date()
      startOfDay.setHours(0, 0, 0, 0)
      const endOfDay = new Date()
      endOfDay.setHours(23, 59, 59, 999)
      whereClause.order.targetDate = { gte: startOfDay, lte: endOfDay }
    } else if (filter === 'ASSIGNED_TO_ME') {
      whereClause.assignedChefId = session.user.id
    }

    const items = await prisma.orderItem.findMany({
      where: whereClause,
      take: takeLimit,
      include: {
        order: {
          select: {
            id: true,
            orderNumber: true,
            isPriority: true,
            targetDate: true,
            branchId: true,
            customer: { select: { id: true, totalOrders: true } }
          }
        },
        assignedChef: { select: { id: true, name: true } },
        media: { select: { type: true, url: true } },
        kitchenNotes: {
          orderBy: { createdAt: 'desc' }
        },
        childItems: {
          select: { id: true, productName: true, status: true, assignedVendorId: true }
        }
      },
      orderBy: [
        { order: { isPriority: 'desc' } },
        { order: { targetDate: 'asc' } }
      ]
    })

    const response: ChefProductionItemDTO[] = items.map((item: any) => {
      const isVIP = item.order.customer?.totalOrders > 10 // Arbitrary VIP rule for now

      let priority = 3 // 1=Late, 2=Urgent, 3=Priority/VIP, 4=Normal
      const minsUntilDue = Math.floor((new Date(item.order.targetDate).getTime() - new Date().getTime()) / 60000)
      
      if (minsUntilDue < 0) priority = 1
      else if (minsUntilDue < 120) priority = 2
      else if (item.order.isPriority || isVIP) priority = 3
      else priority = 4

      return {
        id: item.id,
        orderId: item.orderId,
        orderNumber: item.order.orderNumber,
        sequenceNumber: item.sequenceNumber,
        status: item.status,
        priority,
        
        productName: item.productName,
        quantity: item.quantity,
        weight: item.weight,
        flavor: item.flavor,
        messageOnCake: item.messageOnCake,
        shape: item.shape,
        notes: item.notes,
        boxCount: item.boxCount,
        
        designId: item.designId,
        designName: item.designName,
        designCode: item.designCode,
        designImageUrl: item.designImageUrl,
        referenceImages: item.media.filter((m: any) => m.type === 'REFERENCE').map((m: any) => m.url),
        
        assignedChefId: item.assignedChefId,
        assignedChefName: item.assignedChef?.name || null,
        
        pauseReason: item.pauseReason,
        pausedAt: item.pausedAt,

        childItems: item.childItems || [],
        
        
        estimatedPrepMinutes: item.estimatedPrepMinutes,
        targetDate: item.order.targetDate,
        createdAt: item.createdAt,
        startedAt: item.startedAt
      }
    })

    // Smart Sorting: Late > Urgent > Earliest Pickup > Remaining
    response.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority
      return new Date(a.targetDate).getTime() - new Date(b.targetDate).getTime()
    })

    return NextResponse.json(response)
  } catch (error: any) {
    console.error('Fetch Chef Production Items Error:', error)
    return NextResponse.json({ error: error.message }, { status: 400 })
  }
}
