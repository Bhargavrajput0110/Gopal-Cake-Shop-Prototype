import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { withApiHandler, HandlerContext } from '@/lib/withApiHandler'
import { FinancialService } from '@/services/FinancialService'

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
    include: {
      customer: true,
      branch: true,
      createdBy: { select: { id: true, name: true } },
      chef: { select: { id: true, name: true } },
      driver: { select: { id: true, name: true } },
      payments: true,
      ledgerEntries: {
        include: { actor: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'desc' },
      },
      deliveryAssignments: {
        where: { status: 'ACTIVE' },
        orderBy: { assignedAt: 'desc' },
        take: 1,
        include: {
          deliveryPerson: { select: { id: true, name: true } },
          assignedBy: { select: { id: true, name: true } },
        },
      },
      items: {
        include: {
          media: true,
          assignedChef: { select: { id: true, name: true } },
          product: { include: { category: true } }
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
          name.includes('garlic bread') ||
          (item.notes || '').toLowerCase().includes('[hot_bake:')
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

  const summary = await FinancialService.calculateFinancialSummary(order);
  const activeAssignment = (order as any).deliveryAssignments?.[0];
  
  const enrichedOrder = {
    ...order,
    createdByName: (order as any).createdBy?.name || undefined,
    assignedChefName:
      (order as any).chef?.name ||
      order.items.find((i: any) => i.assignedChef?.name)?.assignedChef?.name ||
      undefined,
    assignedDriverName:
      (order as any).driver?.name ||
      activeAssignment?.deliveryPerson?.name ||
      undefined,
    deliveryAssignedByName: activeAssignment?.assignedBy?.name || undefined,
    totalAmount: summary.totalAmount,
    paidAmount: summary.paidAmount,
    pendingBalance: summary.outstandingAmount,
    financialStatus: summary.paymentStatus,
    payments: undefined, // ensure backwards compatibility or just remove it if frontend does not rely on raw payments
  }

  return NextResponse.json({ success: true, data: enrichedOrder })
}

export const GET = withApiHandler(handler, false)
