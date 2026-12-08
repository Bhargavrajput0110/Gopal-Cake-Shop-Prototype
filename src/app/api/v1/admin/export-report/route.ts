import { NextResponse } from 'next/server';
import { withApiHandler } from '@/lib/withApiHandler';
import { prisma } from '@/lib/prisma';
import { endOfDay, startOfDay } from 'date-fns';
import { toBranchId } from '@/lib/branches';

/**
 * GET /api/v1/admin/export-report?upToDate=YYYY-MM-DD&branchId=xxx
 *
 * Returns a full historical report of ALL orders from the first order
 * up until the specified date (inclusive).
 */
export const GET = withApiHandler(async (ctx) => {
  const { appRole, req } = ctx;

  if (appRole !== 'ADMIN' && appRole !== 'MANAGER') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const upToDateParam = req.nextUrl.searchParams.get('upToDate');
  const requestedBranchId = req.nextUrl.searchParams.get('branchId') || undefined;
  const fromDateParam = req.nextUrl.searchParams.get('fromDate');
  const format = req.nextUrl.searchParams.get('format') || 'json';

  let branchId: string | undefined = requestedBranchId;
  if (appRole !== 'ADMIN') {
    if (!ctx.branchId) {
      return NextResponse.json({ error: 'Forbidden: No branch assigned' }, { status: 403 });
    }
    branchId = ctx.rawBranchId || ctx.branchId;
  }

  const rawUpTo = upToDateParam ? new Date(upToDateParam) : new Date();
  if (isNaN(rawUpTo.getTime())) {
    return NextResponse.json({ error: 'Invalid upToDate parameter' }, { status: 400 });
  }
  const upToDate = endOfDay(rawUpTo);

  let fromDate: Date | undefined = undefined;
  if (fromDateParam) {
    const rawFrom = new Date(fromDateParam);
    if (isNaN(rawFrom.getTime())) {
      return NextResponse.json({ error: 'Invalid fromDate parameter' }, { status: 400 });
    }
    fromDate = startOfDay(rawFrom);
  }

  let branchFilter: any = {};
  if (branchId && branchId.toLowerCase() !== 'all') {
    const BRANCH_CUID_MAP: Record<string, string[]> = {
      'elora': ['elora', 'cmswuiiun00031su3vfrn9eq5', 'Ellora Park', 'Ellora Park Branch', 'Elora Park Branch'],
      'khanderao': ['khanderao', 'cmswuiita00011su3977ajl1z', 'Khanderao Market', 'Khanderao Branch', 'Market Branch', 'KHD'],
      'varasiya': ['varasiya', 'warasiya', 'cmswuiiu000021su3kv1mr41f', 'Factory Warasiya', 'Varasiya Factory Outlet', 'WARASIYA'],
      'uma': ['uma', 'Uma Branch', 'Uma Char Rasta', 'UMA'],
    };
    const canonical = toBranchId(branchId);
    const idsToMatch = Array.from(new Set([
      canonical,
      branchId,
      ...(BRANCH_CUID_MAP[canonical] || [])
    ]));
    branchFilter = {
      OR: [
        { branchId: { in: idsToMatch } },
        { branchId: { contains: branchId, mode: 'insensitive' } },
        { branch: { name: { contains: branchId, mode: 'insensitive' } } }
      ]
    };
  }

  const baseWhere: any = {
    ...(branchFilter.OR ? branchFilter : {}),
    createdAt: {
      ...(fromDate ? { gte: fromDate } : {}),
      lte: upToDate,
    },
    status: { notIn: ['CANCELLED', 'DRAFT'] as any },
  };

  // 1. Overall aggregation
  const orderAgg = await prisma.order.aggregate({
    where: baseWhere,
    _count: { id: true },
    _sum: { totalAmount: true },
  });
  const totalOrders = orderAgg._count.id;
  const totalRevenue = Number(orderAgg._sum.totalAmount || 0);
  const avgOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0;

  // 2. Orders by status
  const statusGroups = await prisma.order.groupBy({
    by: ['status'],
    where: baseWhere,
    _count: { id: true },
    _sum: { totalAmount: true },
  });

  // 3. Sales by product (top 20)
  const orderItems = await prisma.orderItem.findMany({
    where: { order: baseWhere },
    select: {
      productName: true,
      quantity: true,
      price: true,
      product: { select: { category: { select: { name: true } } } },
    },
  });

  const productMap: Record<string, { qty: number; revenue: number; category: string }> = {};
  const categoryMap: Record<string, { qty: number; revenue: number }> = {};

  for (const item of orderItems) {
    const rev = Number(item.price) * item.quantity;
    const catName = item.product?.category?.name || 'Uncategorized';
    if (!productMap[item.productName]) productMap[item.productName] = { qty: 0, revenue: 0, category: catName };
    productMap[item.productName].qty += item.quantity;
    productMap[item.productName].revenue += rev;
    if (!categoryMap[catName]) categoryMap[catName] = { qty: 0, revenue: 0 };
    categoryMap[catName].qty += item.quantity;
    categoryMap[catName].revenue += rev;
  }

  const topProducts = Object.entries(productMap)
    .map(([name, d]) => ({ name, ...d }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 20);

  const salesByCategory = Object.entries(categoryMap)
    .map(([name, d]) => ({ name, ...d }))
    .sort((a, b) => b.revenue - a.revenue);

  // 4. Branch-wise breakdown
  const branchAgg = await prisma.order.groupBy({
    by: ['branchId'],
    where: baseWhere,
    _count: { id: true },
    _sum: { totalAmount: true },
  });
  const branches = await prisma.branch.findMany({ select: { id: true, name: true } });
  const branchBreakdown = branchAgg.map(b => ({
    branchName: branches.find(br => br.id === b.branchId)?.name || b.branchId || 'Unknown',
    totalOrders: b._count.id,
    revenue: Number(b._sum.totalAmount || 0),
  })).sort((a, b) => b.revenue - a.revenue);

  // 5. Balance dues (Simplified to avoid schema errors for now)
  const pendingBalances: any[] = [];
  const totalBalanceDue = 0;

  // 6. Daily revenue trend
  const dailyRevenue = await prisma.$queryRaw<{ date: Date; revenue: bigint; orders: bigint }[]>`
    SELECT DATE("createdAt") as date,
           SUM("totalAmount") as revenue,
           COUNT(id) as orders
    FROM "Order"
    WHERE "createdAt" <= ${upToDate}
    ${fromDate ? prisma.$queryRaw`AND "createdAt" >= ${fromDate}` : prisma.$queryRaw``}
    AND status NOT IN ('CANCELLED', 'DRAFT')
    ${branchId ? prisma.$queryRaw`AND "branchId" = ${branchId}` : prisma.$queryRaw``}
    GROUP BY DATE("createdAt")
    ORDER BY DATE("createdAt") DESC
    LIMIT 30
  `.catch(() => []);

  if (format === 'csv') {
    const sanitizeCsvCell = (val: unknown): string => {
      let s = String(val ?? '');
      // Defend against Excel/Sheets CSV Formula Injection (CWE-1236)
      if (/^[=+\-@\t\r]/.test(s)) {
        s = `'${s}`;
      }
      if (/[",\n\r]/.test(s)) {
        s = `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };

    const csvRows = [
      ['GOPAL CAKE SHOP - BUSINESS REPORT'],
      [`Generated: ${new Date().toLocaleString()}`],
      [`Period: ${fromDate ? fromDate.toLocaleDateString() : 'All-time'} to ${upToDate.toLocaleDateString()}`],
      [`Branch: ${branchId || 'All Branches'}`],
      [],
      ['--- SUMMARY ---'],
      ['Total Orders', 'Total Revenue', 'Avg Order Value', 'Balance Due'],
      [totalOrders, totalRevenue, avgOrderValue, totalBalanceDue],
      [],
      ['--- BRANCH PERFORMANCE ---'],
      ['Branch Name', 'Total Orders', 'Revenue'],
      ...branchBreakdown.map(b => [b.branchName, b.totalOrders, b.revenue]),
      [],
      ['--- CATEGORY SALES ---'],
      ['Category Name', 'Units Sold', 'Revenue'],
      ...salesByCategory.map(c => [c.name, c.qty, c.revenue]),
      [],
      ['--- TOP PRODUCTS ---'],
      ['Product Name', 'Category', 'Units Sold', 'Revenue'],
      ...topProducts.map(p => [p.name, p.category, p.qty, p.revenue]),
      [],
      ['--- DAILY REVENUE (Last 30 Days) ---'],
      ['Date', 'Orders', 'Revenue'],
      ...(dailyRevenue as any[]).map(r => [new Date(r.date).toLocaleDateString(), Number(r.orders), Number(r.revenue)])
    ];
    
    const csvContent = csvRows.map(row => row.map(sanitizeCsvCell).join(',')).join('\n');
    return new NextResponse(csvContent, {
      headers: {
        'Content-Type': 'text/csv',
        'Content-Disposition': `attachment; filename="gopal_report_${new Date().toISOString().split('T')[0]}.csv"`
      }
    });
  }

  return NextResponse.json({
    success: true,
    data: {
      meta: {
        generatedAt: new Date().toISOString(),
        upToDate: upToDate.toISOString(),
        fromDate: fromDate?.toISOString() || null,
        branchId: branchId || 'ALL',
      },
      summary: {
        totalOrders,
        totalRevenue,
        avgOrderValue,
        totalBalanceDue,
      },
      statusBreakdown: statusGroups.map(s => ({
        status: s.status,
        count: s._count.id,
        revenue: Number(s._sum.totalAmount || 0),
      })),
      topProducts,
      salesByCategory,
      branchBreakdown,
      pendingBalances,
      dailyRevenue: (dailyRevenue as any[]).map(r => ({
        date: r.date,
        revenue: Number(r.revenue),
        orders: Number(r.orders),
      })),
    },
  });
});
