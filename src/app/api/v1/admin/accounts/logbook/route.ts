import { NextResponse } from 'next/server';
import { withApiHandler } from '@/lib/withApiHandler';
import { prisma } from '@/lib/prisma';
import { startOfDay, endOfDay, startOfMonth, endOfMonth, parseISO, format } from 'date-fns';
import { Prisma, RetailerTransactionType, PaymentMethod } from '@prisma/client';
import { getISTDateKey, getISTDayBounds } from '@/lib/formatTime';
import {
  normalizeInventoryBranchId,
  normalizePurchaseBillItems,
  recordLedgerEntryWithInventoryTx,
  resolveStaffDbBranch,
} from '@/lib/inventory/purchaseBillSync';

export const GET = withApiHandler(async (ctx) => {
  const { appRole, req } = ctx;
  if (!appRole || !['ADMIN', 'MANAGER', 'SALESPERSON'].includes(appRole)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  const url = req.nextUrl;
  const view = url.searchParams.get('view') || 'daily'; // 'daily' | 'monthly' | 'all'
  const dateStr = url.searchParams.get('date'); // 'YYYY-MM-DD'
  const monthStr = url.searchParams.get('month'); // 'YYYY-MM'
  const retailerId = url.searchParams.get('retailerId');
  const typeParam = url.searchParams.get('type')?.trim();
  const validTypes = Object.values(RetailerTransactionType) as string[];
  if (typeParam && !validTypes.includes(typeParam)) {
    return NextResponse.json({ error: 'Invalid transaction type filter' }, { status: 400 });
  }
  const typeFilter = (typeParam || null) as RetailerTransactionType | null;
  const partyType = url.searchParams.get('partyType')?.trim(); // 'VENDOR' | 'RETAILER' | 'all'

  let startDate: Date;
  let endDate: Date;

  if (view === 'monthly' && monthStr) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthStr)) {
      return NextResponse.json({ error: 'Invalid month format. Expected YYYY-MM.' }, { status: 400 });
    }
    const [year, month] = monthStr.split('-').map(Number);
    const lastDay = new Date(year, month, 0).getDate();
    startDate = new Date(`${year}-${String(month).padStart(2, '0')}-01T00:00:00+05:30`);
    endDate = new Date(`${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}T23:59:59.999+05:30`);
  } else if (dateStr) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      const bounds = getISTDayBounds(dateStr);
      startDate = bounds.start;
      endDate = bounds.end;
    } else {
      const parsed = parseISO(dateStr);
      if (Number.isNaN(parsed.getTime())) {
        return NextResponse.json({ error: 'Invalid date format. Expected YYYY-MM-DD.' }, { status: 400 });
      }
      startDate = startOfDay(parsed);
      endDate = endOfDay(parsed);
    }
  } else {
    // Default to IST today / current IST month
    const todayKey = getISTDateKey(new Date());
    if (view === 'monthly') {
      const [year, month] = todayKey.split('-').map(Number);
      const lastDay = new Date(year, month, 0).getDate();
      startDate = new Date(`${year}-${String(month).padStart(2, '0')}-01T00:00:00+05:30`);
      endDate = new Date(`${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}T23:59:59.999+05:30`);
    } else {
      const bounds = getISTDayBounds(todayKey);
      startDate = bounds.start;
      endDate = bounds.end;
    }
  }

  const whereClause: Prisma.RetailerLedgerEntryWhereInput = {
    date: {
      gte: startDate,
      lte: endDate,
    },
    ...(retailerId ? { retailerId } : {}),
    ...(typeFilter ? { type: typeFilter } : {}),
    ...(partyType && partyType !== 'all' ? { retailer: { partyType } } : {}),
  };

  const entries = await prisma.retailerLedgerEntry.findMany({
    where: whereClause,
    include: {
      retailer: {
        select: {
          id: true,
          name: true,
          shopName: true,
          phone: true,
          currentBalance: true,
          partyType: true,
          category: true,
        },
      },
      createdBy: {
        select: { id: true, name: true, role: true },
      },
      inventoryBranch: {
        select: { id: true, name: true, code: true },
      },
    },
    orderBy: { date: 'desc' },
  });

  // Calculate Aggregates
  let totalBilled = 0;
  let totalPaid = 0;
  let totalReturns = 0;
  let totalAdjustments = 0;

  const paymentMethodBreakdown: Record<string, number> = {
    CASH: 0,
    UPI: 0,
    CARD: 0,
    MANUAL: 0,
  };

  const dayBreakdownMap: Record<string, { date: string; billed: number; paid: number; count: number }> = {};

  entries.forEach((entry) => {
    const amt = Number(entry.amount);
    const dayKey = format(entry.date, 'yyyy-MM-dd');

    if (!dayBreakdownMap[dayKey]) {
      dayBreakdownMap[dayKey] = { date: dayKey, billed: 0, paid: 0, count: 0 };
    }
    dayBreakdownMap[dayKey].count += 1;

    if (entry.type === 'BILLING') {
      totalBilled += amt;
      dayBreakdownMap[dayKey].billed += amt;
    } else if (entry.type === 'PAYMENT') {
      totalPaid += amt;
      dayBreakdownMap[dayKey].paid += amt;
      const m = entry.paymentMethod || 'CASH';
      paymentMethodBreakdown[m] = (paymentMethodBreakdown[m] || 0) + amt;
    } else if (entry.type === 'RETURN') {
      totalReturns += amt;
    } else if (entry.type === 'ADJUSTMENT') {
      totalAdjustments += amt;
    }
  });

  // Retailer Ledger Summaries for Monthly View (true historical opening & closing balances)
  let retailerSummaries: any[] = [];
  if (view === 'monthly') {
    const [allRetailers, priorGrouped] = await Promise.all([
      prisma.retailer.findMany({
        where: {
          isActive: true,
          ...(partyType && partyType !== 'all' ? { partyType } : {}),
        },
        include: {
          ledgerEntries: {
            where: {
              date: {
                gte: startDate,
                lte: endDate,
              },
            },
            select: { type: true, amount: true },
          },
        },
        orderBy: { name: 'asc' },
      }),
      prisma.retailerLedgerEntry.groupBy({
        by: ['retailerId', 'type'],
        where: {
          date: { lt: startDate },
          ...(partyType && partyType !== 'all' ? { retailer: { partyType } } : {}),
        },
        _sum: { amount: true },
      }),
    ]);

    const priorNetByRetailer = new Map<string, number>();
    for (const row of priorGrouped) {
      const amt = Number(row._sum.amount || 0);
      const prev = priorNetByRetailer.get(row.retailerId) || 0;
      const delta = row.type === 'BILLING' ? amt : row.type === 'ADJUSTMENT' ? amt : -amt;
      priorNetByRetailer.set(row.retailerId, prev + delta);
    }

    retailerSummaries = allRetailers.map((r) => {
      let monthBilled = 0;
      let monthPaid = 0;
      let monthReturns = 0;
      let monthAdjustments = 0;

      r.ledgerEntries.forEach((e) => {
        const amt = Number(e.amount);
        if (e.type === 'BILLING') monthBilled += amt;
        else if (e.type === 'PAYMENT') monthPaid += amt;
        else if (e.type === 'RETURN') monthReturns += amt;
        else if (e.type === 'ADJUSTMENT') monthAdjustments += amt;
      });

      const openingBal = Number(r.openingBalance || 0) + (priorNetByRetailer.get(r.id) || 0);
      const closingBal = openingBal + monthBilled - monthPaid - monthReturns + monthAdjustments;

      return {
        id: r.id,
        name: r.name,
        shopName: r.shopName,
        phone: r.phone,
        partyType: r.partyType || 'VENDOR',
        category: r.category || (r.partyType === 'VENDOR' ? 'Raw Ingredients' : 'Retail Store'),
        openingBalance: openingBal,
        billed: monthBilled,
        paid: monthPaid,
        returns: monthReturns,
        adjustments: monthAdjustments,
        closingBalance: closingBal,
        hasActivity: r.ledgerEntries.length > 0,
      };
    });
  }

  // Calculate separate aggregates for Vendors (Payables) and Retailers (Receivables)
  const [vendorPayableAgg, retailerReceivableAgg] = await Promise.all([
    prisma.retailer.aggregate({
      where: { isActive: true, partyType: 'VENDOR' },
      _sum: { currentBalance: true },
      _count: { id: true },
    }),
    prisma.retailer.aggregate({
      where: { isActive: true, partyType: 'RETAILER' },
      _sum: { currentBalance: true },
      _count: { id: true },
    }),
  ]);

  const totalPayableToVendors = Number(vendorPayableAgg._sum.currentBalance || 0);
  const totalReceivableFromRetailers = Number(retailerReceivableAgg._sum.currentBalance || 0);

  return NextResponse.json({
    success: true,
    data: {
      view,
      range: {
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
      },
      summary: {
        totalBilled,
        totalPaid,
        totalReturns,
        totalAdjustments,
        netCashflow: totalPaid,
        netReceivableGrowth: totalBilled - totalPaid - totalReturns,
        totalPayableToVendors,
        totalReceivableFromRetailers,
        vendorCount: vendorPayableAgg._count.id,
        retailerCount: retailerReceivableAgg._count.id,
        entriesCount: entries.length,
        paymentMethodBreakdown,
      },
      trends: Object.values(dayBreakdownMap).sort((a, b) => a.date.localeCompare(b.date)),
      retailerSummaries,
      entries: entries.map((e) => ({
        id: e.id,
        date: e.date,
        type: e.type,
        amount: Number(e.amount),
        paymentMethod: e.paymentMethod,
        referenceNo: e.referenceNo,
        description: e.description,
        balanceAfter: e.balanceAfter ? Number(e.balanceAfter) : null,
        inventoryBranchId: e.inventoryBranchId ?? null,
        inventoryBranch: e.inventoryBranch || null,
        inventorySynced: Boolean(e.inventorySynced),
        purchaseItems: Array.isArray(e.purchaseItems) ? e.purchaseItems : [],
        retailer: {
          id: e.retailer.id,
          name: e.retailer.name,
          shopName: e.retailer.shopName,
          phone: e.retailer.phone,
          currentBalance: Number(e.retailer.currentBalance),
          partyType: e.retailer.partyType || 'VENDOR',
          category: e.retailer.category || (e.retailer.partyType === 'VENDOR' ? 'Raw Ingredients' : 'Retail Store'),
        },
        createdBy: e.createdBy?.name || 'Admin',
      })),
    },
  });
});

export const POST = withApiHandler(async (ctx) => {
  const { appRole, user, req } = ctx;
  if (!appRole || !['ADMIN', 'MANAGER', 'SALESPERSON'].includes(appRole)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request payload' }, { status: 400 });
  }

  const {
    retailerId,
    newRetailerName,
    newRetailerShop,
    newRetailerPhone,
    partyType,
    category,
    date,
    type,
    amount,
    paymentMethod,
    referenceNo,
    description,
    inventoryBranchId: rawInventoryBranchId,
    addToInventory = true,
    purchaseItems: rawPurchaseItems,
    gstDetails,
    markPaidImmediately = false,
  } = body;

  if (!type || !['BILLING', 'PAYMENT', 'RETURN', 'ADJUSTMENT'].includes(type)) {
    return NextResponse.json({ error: 'Valid transaction type (BILLING, PAYMENT, RETURN, ADJUSTMENT) is required' }, { status: 400 });
  }

  let parsedDate: Date | undefined = undefined;
  if (date !== undefined && date !== null && date !== '') {
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) {
      return NextResponse.json({ error: 'Invalid date value' }, { status: 400 });
    }
    parsedDate = d;
  }

  if (paymentMethod !== undefined && paymentMethod !== null && paymentMethod !== '') {
    const validMethods = Object.values(PaymentMethod) as string[];
    if (typeof paymentMethod !== 'string' || !validMethods.includes(paymentMethod)) {
      return NextResponse.json({ error: 'Invalid payment method' }, { status: 400 });
    }
  }

  if (!retailerId && (!newRetailerName || typeof newRetailerName !== 'string' || !newRetailerName.trim())) {
    return NextResponse.json({ error: 'Supplier / Account must be selected or specified' }, { status: 400 });
  }

  if (amount !== undefined && amount !== null && amount !== '') {
    const parsedAmt = Number(amount);
    if (!Number.isFinite(parsedAmt) || parsedAmt < 0) {
      return NextResponse.json({ error: 'Amount must be a valid non-negative number' }, { status: 400 });
    }
  }

  const normalizedItems = type === 'BILLING' && addToInventory
    ? normalizePurchaseBillItems(rawPurchaseItems)
    : [];

  const computedItemsTotal = normalizedItems.reduce(
    (sum, item) => sum + item.qty * Number(item.unitCost || 0),
    0
  );

  const numericAmount = amount !== undefined && amount !== null && amount !== '' && Number(amount) > 0
    ? Math.abs(Number(amount))
    : Number(computedItemsTotal.toFixed(2));

  if (!numericAmount || isNaN(numericAmount) || numericAmount <= 0) {
    return NextResponse.json({ error: 'Valid positive amount (or priced purchase items) is required' }, { status: 400 });
  }

  // Resolve destination branch for purchased stock; SALESPERSON is strictly limited to own branch VENDOR purchase bills
  let targetBranchId = normalizeInventoryBranchId(rawInventoryBranchId);
  if (appRole === 'SALESPERSON') {
    if (type !== 'BILLING' || partyType === 'RETAILER') {
      return NextResponse.json(
        { error: 'Salespersons can only record local Supplier purchase bills (BILLING). Contact Admin/Manager for payments or retailer ledgers.' },
        { status: 403 }
      );
    }
    if (retailerId) {
      const targetParty = await prisma.retailer.findUnique({ where: { id: retailerId }, select: { partyType: true } });
      if (targetParty?.partyType === 'RETAILER') {
        return NextResponse.json({ error: 'Forbidden: Salespersons cannot post to B2B Retailer accounts' }, { status: 403 });
      }
    }
    const staffBranch = await resolveStaffDbBranch(prisma, user?.id, ctx.branchId);
    if (!staffBranch) {
      return NextResponse.json({ error: 'Assigned branch could not be resolved for your account' }, { status: 400 });
    }
    targetBranchId = staffBranch.id;
  }

  // Handle atomic transaction (Vendor Ledger + Inventory Stock Update + Optional Immediate Payment)
  try {
    const result = await prisma.$transaction(
      (tx) =>
        recordLedgerEntryWithInventoryTx(tx, {
          retailerId,
          newRetailerName,
          newRetailerShop,
          newRetailerPhone,
          partyType,
          category,
          date: parsedDate,
          type,
          amount: numericAmount,
          paymentMethod,
          referenceNo,
          description,
          targetBranchId,
          normalizedItems,
          gstDetails: gstDetails && typeof gstDetails === 'object' ? gstDetails : null,
          markPaidImmediately,
          createdById: user?.id || null,
        }),
      { timeout: 30000 }
    );

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    const msg = err?.message || 'Failed to record logbook entry';
    if (msg.includes('not found')) {
      return NextResponse.json({ error: msg }, { status: 404 });
    }
    if (
      msg.includes('must be selected') ||
      msg.includes('does not exist') ||
      msg.includes('only allowed on Supplier')
    ) {
      return NextResponse.json({ error: msg }, { status: 400 });
    }
    throw err;
  }
});
