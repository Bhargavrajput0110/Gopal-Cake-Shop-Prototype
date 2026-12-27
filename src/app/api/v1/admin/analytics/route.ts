import { NextResponse } from 'next/server';
import { withApiHandler } from '@/lib/withApiHandler';
import { prisma } from '@/lib/prisma';
import { startOfDay, endOfDay, subDays, format } from 'date-fns';
import { toBranchId, BRANCHES } from '@/lib/branches';
import { getISTDateKey, getISTDayBounds, shiftISTDateKey } from '@/lib/formatTime';
import { FinancialService } from '@/services/FinancialService';

export const GET = withApiHandler(async (ctx) => {
  const { appRole, req, branchId: userBranchId } = ctx;

  // Require ADMIN or MANAGER authorization
  if (appRole !== 'ADMIN' && appRole !== 'MANAGER') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let rawBranchParam = req.nextUrl.searchParams.get('branchId');
  const dateParam = req.nextUrl.searchParams.get('date');

  // Non-ADMIN (MANAGER) is strictly locked to their assigned branch; ignore ?branchId= overrides
  if (appRole !== 'ADMIN') {
    if (!userBranchId) {
      return NextResponse.json({ error: 'Forbidden: No branch assigned' }, { status: 403 });
    }
    rawBranchParam = userBranchId;
  }

  // Unified branch filter resolution across all aliases & CUIDs
  let branchCondition: any = null;
  if (rawBranchParam && rawBranchParam.toLowerCase() !== 'all') {
    const BRANCH_CUID_MAP: Record<string, string[]> = {
      'elora': ['elora', 'cmswuiiun00031su3vfrn9eq5', 'Ellora Park', 'Ellora Park Branch', 'Elora Park Branch'],
      'khanderao': ['khanderao', 'cmswuiita00011su3977ajl1z', 'Khanderao Market', 'Khanderao Branch', 'Market Branch', 'KHD'],
      'varasiya': ['varasiya', 'warasiya', 'cmswuiiu000021su3kv1mr41f', 'Factory Warasiya', 'Varasiya Factory Outlet', 'WARASIYA'],
      'uma': ['uma', 'Uma Branch', 'Uma Char Rasta', 'UMA'],
    };

    const canonical = toBranchId(rawBranchParam);
    const targetBranchObj = BRANCHES.find(b => b.id === canonical || b.shortName.toLowerCase() === rawBranchParam.toLowerCase());
    const idsToMatch = Array.from(new Set([
      canonical,
      rawBranchParam,
      ...(BRANCH_CUID_MAP[canonical] || []),
      ...(targetBranchObj ? [targetBranchObj.id, targetBranchObj.displayName, ...targetBranchObj.aliases] : [])
    ]));

    branchCondition = {
      OR: [
        { branchId: { in: idsToMatch } },
        { branchId: { contains: rawBranchParam, mode: 'insensitive' } },
        { branch: { name: { contains: rawBranchParam, mode: 'insensitive' } } },
        { branch: { code: { contains: rawBranchParam, mode: 'insensitive' } } }
      ]
    };
  }

  // Date filter condition (optional) — filter strictly by targetDate (delivery/pickup day) so advance orders are never double-counted
  let dateCondition: any = null;
  let targetDate: Date | null = null;
  let targetDateKey: string | null = null;
  if (dateParam && dateParam.trim() !== '') {
    const cleanDate = dateParam.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      const { start: todayStart, end: todayEnd } = getISTDayBounds(cleanDate);
      targetDate = todayStart;
      targetDateKey = cleanDate;
      dateCondition = {
        targetDate: { gte: todayStart, lte: todayEnd }
      };
    } else {
      targetDate = new Date(cleanDate);
      if (isNaN(targetDate.getTime())) {
        return NextResponse.json({ success: false, error: 'Invalid date parameter' }, { status: 400 });
      }
      const key = getISTDateKey(targetDate);
      const { start: todayStart, end: todayEnd } = getISTDayBounds(key);
      targetDateKey = key;
      dateCondition = {
        targetDate: { gte: todayStart, lte: todayEnd }
      };
    }
  }

  const baseWhereConditions: any[] = [
    { status: { notIn: ['CANCELLED', 'DRAFT', 'QUOTE_DRAFT', 'QUOTE_SENT'] as any } }
  ];

  if (branchCondition) {
    baseWhereConditions.push(branchCondition);
  }

  if (dateCondition) {
    baseWhereConditions.push(dateCondition);
  }

  const baseOrderWhere = {
    AND: baseWhereConditions
  };

  try {
    // 1. Fetch ALL matching orders under the exact same scope/filter
    const ordersList = await prisma.order.findMany({
      where: baseOrderWhere,
      include: {
        customer: { select: { name: true, phone: true } },
        branch: { select: { name: true } },
        items: {
          include: {
            media: { select: { url: true, type: true } },
            product: { select: { thumbnail: true } },
          },
        },
        ledgerEntries: true,
        payments: true
      }
    });

    const totalOrders = ordersList.length;
    const totalSales = ordersList.reduce((sum, o) => sum + Number(o.totalAmount || 0), 0);
    const averageOrderValue = totalOrders > 0 ? totalSales / totalOrders : 0;

    const ordersByStatus: Record<string, number> = {
      NEW: 0,
      WAITING_FOR_CHEF: 0,
      CHEF_ACCEPTED: 0,
      MAKING: 0,
      DECORATING: 0,
      READY_FOR_PICKUP: 0,
      PENDING_ASSIGNMENT: 0,
      ASSIGNED_TO_DRIVER: 0,
      PICKED_UP: 0,
      ON_THE_WAY: 0,
      OUT_FOR_DELIVERY: 0,
      DELIVERED: 0,
      COMPLETED: 0,
      CANCELLED: 0
    };

    ordersList.forEach(o => {
      if (ordersByStatus[o.status] !== undefined) {
        ordersByStatus[o.status]++;
      } else {
        ordersByStatus[o.status] = 1;
      }
    });

    const completedOrders = (ordersByStatus.COMPLETED || 0) + (ordersByStatus.DELIVERED || 0);

    // "Pending" = orders being actively worked on in the kitchen pipeline.
    // Excludes READY_FOR_PICKUP (counted as readyOrders),
    // PENDING_ASSIGNMENT / ASSIGNED_TO_DRIVER (counted as pendingDelivery),
    // and PICKED_UP / ON_THE_WAY / OUT_FOR_DELIVERY (counted as activeDeliveries)
    // so that all KPI cards are mutually exclusive and add up to totalOrders correctly.
    const pendingOrders = (ordersByStatus.NEW || 0) +
                          (ordersByStatus.WAITING_FOR_CHEF || 0) +
                          (ordersByStatus.CHEF_ACCEPTED || 0) +
                          (ordersByStatus.MAKING || 0) +
                          (ordersByStatus.DECORATING || 0);

    const readyOrders = (ordersByStatus.READY_FOR_PICKUP || 0);
    const pendingDelivery = (ordersByStatus.PENDING_ASSIGNMENT || 0) + (ordersByStatus.ASSIGNED_TO_DRIVER || 0);
    const activeDeliveries = (ordersByStatus.PICKED_UP || 0) + (ordersByStatus.ON_THE_WAY || 0) + (ordersByStatus.OUT_FOR_DELIVERY || 0);
    const averageQueueLength = (ordersByStatus.WAITING_FOR_CHEF || 0) + 
                               (ordersByStatus.CHEF_ACCEPTED || 0) + 
                               (ordersByStatus.MAKING || 0) + 
                               (ordersByStatus.DECORATING || 0);

    const nowMs = Date.now();
    const lateOrdersCount = ordersList.filter((o) => {
      if (['COMPLETED', 'DELIVERED', 'CANCELLED'].includes(o.status)) return false;
      const due = o.targetDate ? new Date(o.targetDate).getTime() : NaN;
      return !Number.isNaN(due) && due < nowMs;
    }).length;

    // 2. Compute Balance Due & Outstanding Orders List under exact same scope (including COMPLETED orders with unpaid dues)
    let balanceDue = 0;
    const pendingBalancesList: any[] = [];

    for (const o of ordersList) {
      if (o.status !== 'CANCELLED') {
        const finSummary = await FinancialService.calculateFinancialSummary(o);
        if (finSummary.outstandingAmount > 0) {
          balanceDue += finSummary.outstandingAmount;
          const orderImages = Array.from(
            new Set(
              ((o as any).items || [])
                .flatMap((i: any) => [
                  ...(i.media || []).map((m: any) => m.url),
                  i.designImageUrl,
                  i.image,
                  i.product?.thumbnail,
                ])
                .filter(Boolean)
            )
          );
          pendingBalancesList.push({
            orderId: o.id,
            orderNumber: o.orderNumber || o.id.slice(0, 8),
            status: o.status,
            targetDate: o.targetDate,
            customerName: o.customer?.name || 'Customer',
            customerPhone: o.customer?.phone || 'N/A',
            branchName: o.branch?.name || o.branchId || 'Store',
            images: orderImages,
            totalAmount: finSummary.totalAmount,
            paidAmount: finSummary.paidAmount,
            discount: Number((o as any).discount || 0) + Number(finSummary.waivedAmount || 0),
            balanceDue: finSummary.outstandingAmount
          });
        }
      }
    }

    // 3. 7-Day Revenue Trend (IST-aligned, excludes unconfirmed quotes & avoids double-counting)
    const anchorKey = targetDateKey || getISTDateKey(new Date());
    const revenueTrend: { date: string; revenue: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const dayKey = shiftISTDateKey(anchorKey, -i);
      const { start: dStart, end: dEnd } = getISTDayBounds(dayKey);
      
      const dayWhereConditions: any[] = [
        { status: { notIn: ['CANCELLED', 'DRAFT', 'QUOTE_DRAFT', 'QUOTE_SENT'] as any } },
        { targetDate: { gte: dStart, lte: dEnd } }
      ];
      if (branchCondition) dayWhereConditions.push(branchCondition);

      const dayAgg = await prisma.order.aggregate({
        where: { AND: dayWhereConditions },
        _sum: { totalAmount: true }
      });
      
      revenueTrend.push({
        date: dayKey,
        revenue: Number(dayAgg._sum.totalAmount || 0)
      });
    }

    // 4. Sales by Product & Category
    const orderItems = await prisma.orderItem.findMany({
      where: { order: baseOrderWhere },
      select: {
        productName: true,
        quantity: true,
        price: true,
        product: { select: { category: { select: { name: true } } } }
      }
    });

    const productMap: Record<string, { count: number; revenue: number }> = {};
    const categoryMap: Record<string, { count: number; revenue: number }> = {};

    for (const item of orderItems) {
      const rev = Number(item.price) * item.quantity;
      if (!productMap[item.productName]) productMap[item.productName] = { count: 0, revenue: 0 };
      productMap[item.productName].count += item.quantity;
      productMap[item.productName].revenue += rev;

      const catName = item.product?.category?.name || 'General';
      if (!categoryMap[catName]) categoryMap[catName] = { count: 0, revenue: 0 };
      categoryMap[catName].count += item.quantity;
      categoryMap[catName].revenue += rev;
    }

    const salesByProduct = Object.entries(productMap)
      .map(([productName, data]) => ({ productName, ...data }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 10);

    const salesByCategory = Object.entries(categoryMap)
      .map(([categoryName, data]) => ({ categoryName, ...data }))
      .sort((a, b) => b.revenue - a.revenue);

    const responsePayload = {
      todaysSales: totalSales,
      totalSales,
      ordersToday: totalOrders,
      totalOrders,
      completedOrders,
      pendingOrders,
      readyOrders,
      pendingDelivery,
      activeDeliveries,
      ordersByStatus,
      averageQueueLength,
      lateOrdersCount,
      balanceDue,
      pendingBalances: pendingBalancesList,
      revenueTrend,
      salesByProduct,
      salesByCategory,

      summary: {
        todaysSales: totalSales,
        ordersToday: totalOrders,
        pendingOrders,
        averageOrderValue,
        totalBalanceDue: balanceDue
      },
      kpis: {
        todaysSales: totalSales,
        ordersToday: totalOrders,
        pendingOrders,
        averageOrderValue,
        topProducts: salesByProduct,
      }
    };

    return NextResponse.json({
      success: true,
      data: responsePayload,
      meta: {
        dateFiltered: dateParam || 'ALL_TIME'
      }
    });

  } catch (err: any) {
    console.error('[Admin Analytics] Error:', err);
    return NextResponse.json({ success: false, error: err.message || String(err) }, { status: 500 });
  }
});
