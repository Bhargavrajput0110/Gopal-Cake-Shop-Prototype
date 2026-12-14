import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { withApiHandler, HandlerContext } from '@/lib/withApiHandler'
import { toBranchId } from '@/lib/branches'

const handler = async (ctx: HandlerContext) => {
  const { id } = ctx.params

  if (!id) {
    return NextResponse.json({ error: 'Order ID is required' }, { status: 400 })
  }

  const normalizedRole = ctx.appRole ? String(ctx.appRole).toUpperCase() : ''
  if (!normalizedRole || normalizedRole.startsWith('VENDOR_')) {
    return NextResponse.json({ error: 'Access denied' }, { status: 403 })
  }

  const isAdmin = normalizedRole === 'ADMIN' || normalizedRole === 'SUPER_ADMIN'
  const isDelivery = normalizedRole === 'DELIVERY'
  const isHotBakesChef =
    normalizedRole === 'CHEF' &&
    Boolean(
      ctx.user &&
        (ctx.user.phone === '9054090380' ||
          ctx.user.name?.toLowerCase().includes('santosh') ||
          ctx.user.name?.toLowerCase().includes('hot bake') ||
          ctx.user.name?.toLowerCase().includes('hotbake'))
    )

  if (!isAdmin && !isDelivery && !isHotBakesChef && !ctx.branchId) {
    return NextResponse.json({ error: 'Access denied: No branch assigned' }, { status: 403 })
  }

  const order = await prisma.order.findFirst({
    where: {
      OR: [
        { id },
        { orderNumber: id }
      ]
    },
    select: {
      id: true,
      branchId: true,
      driverId: true,
      createdBy: {
        select: { id: true, name: true, role: true }
      },
      items: {
        select: {
          productName: true,
          product: {
            select: {
              name: true,
              categoryId: true,
              category: { select: { slug: true } }
            }
          }
        }
      }
    }
  })

  if (!order) {
    return NextResponse.json({ error: 'Order not found' }, { status: 404 })
  }

  if (!isAdmin) {
    if (isDelivery) {
      const deliveryScope = (ctx.user as any)?.deliveryScope
      const isGlobalDriver =
        deliveryScope === 'ALL' ||
        deliveryScope === 'INTER_BRANCH' ||
        (!deliveryScope && !ctx.branchId)
      const isAssignedDriver = Boolean(order.driverId && order.driverId === ctx.user?.id)
      const isSameBranch = Boolean(ctx.branchId && toBranchId(order.branchId) === toBranchId(ctx.branchId))
      if (!isAssignedDriver && !isSameBranch && !isGlobalDriver) {
        return NextResponse.json({ error: 'Access denied' }, { status: 403 })
      }
    } else if (isHotBakesChef) {
      const hasHotBakesItem = order.items.some((item: any) => {
        const name = (item.productName || item.product?.name || '').toLowerCase()
        return (
          item.product?.categoryId === 'cmuts899k0000ygu3pigymkyy' ||
          item.product?.category?.slug === 'hot-bakes' ||
          name.includes('puff') ||
          name.includes('bake') ||
          name.includes('hot bake') ||
          name.includes('patties') ||
          name.includes('garlic bread')
        )
      })
      const isSameBranch = Boolean(ctx.branchId && toBranchId(order.branchId) === toBranchId(ctx.branchId))
      if (!hasHotBakesItem && !isSameBranch) {
        return NextResponse.json({ error: 'Access denied' }, { status: 403 })
      }
    } else if (!ctx.branchId || toBranchId(order.branchId) !== toBranchId(ctx.branchId)) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 })
    }
  }

  const timelineEvents = await prisma.timeline.findMany({
    where: { orderId: order.id },
    orderBy: { createdAt: 'asc' }, // Oldest first to build the timeline
    include: {
      actor: {
        select: { id: true, name: true, role: true }
      }
    }
  })

  const enrichedTimeline = timelineEvents.map((ev) => {
    if (!ev.actor && !ev.systemGenerated && order.createdBy) {
      return {
        ...ev,
        actor: order.createdBy,
      }
    }
    return ev
  })

  return NextResponse.json({ success: true, data: enrichedTimeline })
}

export const GET = withApiHandler(handler, false)
