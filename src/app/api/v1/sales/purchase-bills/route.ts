import { NextResponse } from 'next/server';
import { withApiHandler } from '@/lib/withApiHandler';
import { prisma } from '@/lib/prisma';
import {
  normalizePurchaseBillItems,
  recordLedgerEntryWithInventoryTx,
  resolveStaffDbBranch,
} from '@/lib/inventory/purchaseBillSync';

const ALLOWED_ROLES = new Set(['SALESPERSON', 'MANAGER', 'ADMIN']);

export const GET = withApiHandler(async (ctx) => {
  const { appRole, user, branchId, req } = ctx;
  if (!appRole || !ALLOWED_ROLES.has(appRole)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 403 });
  }

  const requestedBranch = appRole === 'SALESPERSON'
    ? branchId
    : (req.nextUrl.searchParams.get('branchId') || branchId);

  const staffBranch = await resolveStaffDbBranch(prisma, user?.id, requestedBranch);
  if (!staffBranch) {
    return NextResponse.json(
      { success: false, error: 'Branch assignment is required for local purchase bills.' },
      { status: 400 }
    );
  }

  const canSeeFinancials = appRole === 'ADMIN' || appRole === 'MANAGER';

  const [vendors, rawRows, recentBills, allBranches] = await Promise.all([
    prisma.retailer.findMany({
      where: { partyType: 'VENDOR', isActive: true },
      select: {
        id: true,
        name: true,
        shopName: true,
        category: true,
        ...(canSeeFinancials ? { currentBalance: true } : {}),
      },
      orderBy: [{ updatedAt: 'desc' }, { name: 'asc' }],
    }),
    prisma.rawIngredient.findMany({
      where: {
        OR: [{ branchId: staffBranch.id }, { branchId: null }],
      },
      select: {
        id: true,
        name: true,
        category: true,
        subCategory: true,
        variantLabel: true,
        unit: true,
        currentStock: true,
        minAlertLevel: true,
        costPerUnit: true,
        branchId: true,
        branch: { select: { id: true, name: true, code: true } },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.retailerLedgerEntry.findMany({
      where: {
        inventoryBranchId: staffBranch.id,
        inventorySynced: true,
        type: 'BILLING',
        retailer: { partyType: 'VENDOR' },
      },
      include: {
        retailer: {
          select: { id: true, name: true, shopName: true, category: true },
        },
        createdBy: { select: { id: true, name: true } },
        inventoryBranch: { select: { id: true, name: true, code: true } },
      },
      orderBy: { date: 'desc' },
      take: 30,
    }),
    canSeeFinancials
      ? prisma.branch.findMany({
          where: { isActive: true },
          select: { id: true, name: true, code: true },
          orderBy: { name: 'asc' },
        })
      : Promise.resolve([staffBranch]),
  ]);

  // Never leak Central Warehouse stock counts or factory wholesale prices to SALESPERSON;
  // merge Central templates with zeroed baseline + actual branch-specific stock/cost.
  const catalogByKey = new Map<string, any>();
  for (const row of rawRows) {
    const key = row.name.trim().toLowerCase();
    const isBranchRow = row.branchId === staffBranch.id;
    const existing = catalogByKey.get(key);

    if (!existing) {
      catalogByKey.set(key, {
        id: row.id,
        name: row.name,
        category: row.category,
        subCategory: row.subCategory,
        variantLabel: row.variantLabel,
        unit: row.unit,
        currentStock: isBranchRow ? Number(row.currentStock) : 0,
        minAlertLevel: Number(row.minAlertLevel),
        costPerUnit: isBranchRow || canSeeFinancials ? Number(row.costPerUnit) : 0,
        branch: isBranchRow ? staffBranch : null,
      });
    } else if (isBranchRow) {
      catalogByKey.set(key, {
        id: row.id,
        name: row.name,
        category: row.category,
        subCategory: row.subCategory,
        variantLabel: row.variantLabel,
        unit: row.unit,
        currentStock: Number(row.currentStock),
        minAlertLevel: Number(row.minAlertLevel),
        costPerUnit: Number(row.costPerUnit),
        branch: staffBranch,
      });
    }
  }

  return NextResponse.json({
    success: true,
    data: {
      branch: staffBranch,
      branches: allBranches,
      vendors: vendors.map((v: any) => ({
        id: v.id,
        name: v.name,
        shopName: v.shopName,
        category: v.category,
        currentBalance: canSeeFinancials ? Number(v.currentBalance ?? 0) : null,
      })),
      catalog: Array.from(catalogByKey.values()).sort((a, b) => a.name.localeCompare(b.name)),
      recentBills: recentBills.map((b) => ({
        id: b.id,
        date: b.date,
        amount: Number(b.amount),
        paymentMethod: b.paymentMethod,
        referenceNo: b.referenceNo,
        description: b.description,
        purchaseItems: Array.isArray(b.purchaseItems) ? b.purchaseItems : [],
        retailer: b.retailer,
        createdBy: b.createdBy?.name || 'Branch Staff',
        inventoryBranch: b.inventoryBranch,
      })),
    },
  });
});

export const POST = withApiHandler(async (ctx) => {
  const { appRole, user, branchId, req } = ctx;
  if (!appRole || !ALLOWED_ROLES.has(appRole)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 403 });
  }

  const body = await req.json();
  const {
    retailerId,
    newRetailerName,
    newRetailerShop,
    newRetailerPhone,
    date,
    amount,
    paymentMethod,
    referenceNo,
    description,
    inventoryBranchId: requestedBranchId,
    purchaseItems: rawPurchaseItems,
    gstDetails,
    markPaidImmediately = false,
  } = body;

  // SALESPERSON is strictly locked to their assigned branch; ADMIN/MANAGER may specify branchId
  const targetBranchRef = appRole === 'SALESPERSON' ? branchId : (requestedBranchId || branchId);
  const resolvedBranch = await resolveStaffDbBranch(prisma, user?.id, targetBranchRef);

  if (!resolvedBranch) {
    return NextResponse.json(
      { success: false, error: 'Valid destination branch is required for local purchase bills.' },
      { status: 400 }
    );
  }

  const normalizedItems = normalizePurchaseBillItems(rawPurchaseItems);
  if (normalizedItems.length === 0) {
    return NextResponse.json(
      { success: false, error: 'Add at least 1 purchased item with a positive quantity.' },
      { status: 400 }
    );
  }

  const computedItemsTotal = normalizedItems.reduce(
    (sum, item) => sum + item.qty * Number(item.unitCost || 0),
    0
  );
  const numericAmount =
    amount !== undefined && amount !== null && amount !== '' && Number(amount) > 0
      ? Math.abs(Number(amount))
      : Number(computedItemsTotal.toFixed(2));

  if (!numericAmount || Number.isNaN(numericAmount) || numericAmount <= 0) {
    return NextResponse.json(
      { success: false, error: 'Enter item rates or the total bill amount (₹).' },
      { status: 400 }
    );
  }

  const result = await prisma.$transaction(
    (tx) =>
      recordLedgerEntryWithInventoryTx(tx, {
        retailerId,
        newRetailerName,
        newRetailerShop,
        newRetailerPhone,
        partyType: 'VENDOR',
        category: 'Raw Ingredients',
        date,
        type: 'BILLING',
        amount: numericAmount,
        paymentMethod,
        referenceNo,
        description,
        targetBranchId: resolvedBranch.id,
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
});

