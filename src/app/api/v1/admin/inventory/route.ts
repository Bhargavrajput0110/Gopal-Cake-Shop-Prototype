import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { InventoryCategory, InventoryUnitStatus } from '@prisma/client';
import { auth } from '@/auth';
import { getISTDayBounds } from '@/lib/formatTime';

export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const role = (session.user as any)?.role?.toUpperCase();
    const rawPerms = (session.user as any)?.customPermissions;
    let customPerms: Record<string, boolean> = {};
    if (rawPerms) {
      try {
        customPerms = typeof rawPerms === 'string' ? JSON.parse(rawPerms) : rawPerms;
      } catch (e) {}
    }

    const hasInventoryAccess = role === 'ADMIN' || 
      role === 'MANAGER' || 
      customPerms['inventory_management'] === true ||
      customPerms['inv_view'] === true ||
      customPerms['inv_inward'] === true ||
      customPerms['inv_hot_bakes'] === true ||
      customPerms['inv_brownie_trays'] === true ||
      customPerms['inv_kitchen_prep'] === true ||
      customPerms['inv_raw_ingredients'] === true ||
      customPerms['inv_eod_closing'] === true;
    if (!hasInventoryAccess) {
      return NextResponse.json({ 
        success: false, 
        error: "Forbidden: You do not have permission to view or manage inventory." 
      }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const requestedBranchId = searchParams.get('branchId');
    const rawCategory = searchParams.get('category');
    const search = searchParams.get('search');
    const dateFilter = searchParams.get('dateFilter') || 'ALL'; // TODAY, YESTERDAY, LAST_7_DAYS, ALL, or CUSTOM
    const dateStr = searchParams.get('date');

    if (rawCategory && !Object.values(InventoryCategory).includes(rawCategory as InventoryCategory)) {
      return NextResponse.json({ success: false, error: "Invalid category parameter" }, { status: 400 });
    }
    const category = rawCategory as InventoryCategory | null;

    if (dateStr) {
      const parsedDate = new Date(dateStr);
      if (Number.isNaN(parsedDate.getTime())) {
        return NextResponse.json({ success: false, error: "Invalid date parameter" }, { status: 400 });
      }
    }

    // Branch Scoping:
    // Strictly enforce assigned branch for SALESPERSON and MANAGER
    let effectiveBranchId = requestedBranchId;
    if (role === 'SALESPERSON' || role === 'MANAGER') {
      const userBranchId = (session.user as any)?.branchId;
      if (!userBranchId) {
        return NextResponse.json({ 
          success: false, 
          error: "Forbidden: No branch is assigned to your account." 
        }, { status: 403 });
      }
      if (requestedBranchId && requestedBranchId !== 'ALL' && requestedBranchId !== userBranchId) {
        return NextResponse.json({
          success: false,
          error: "Forbidden: You cannot access inventory outside your assigned branch."
        }, { status: 403 });
      }
      effectiveBranchId = userBranchId;
    }

    const now = new Date();

    // 0. Proactively auto-mark expired items and keep parent batch closingQty synchronized
    await prisma.$transaction(async (tx) => {
      const expiringUnits = await tx.inventoryUnit.findMany({
        where: {
          status: InventoryUnitStatus.IN_STOCK,
          bestBeforeDate: { lt: now }
        },
        select: { id: true, batchId: true }
      });
      if (expiringUnits.length === 0) return;

      const ids = expiringUnits.map((u) => u.id);
      const flipped = await tx.inventoryUnit.updateMany({
        where: { id: { in: ids }, status: InventoryUnitStatus.IN_STOCK },
        data: { status: InventoryUnitStatus.EXPIRED }
      });
      if (flipped.count > 0) {
        const byBatch = new Map<string, number>();
        for (const u of expiringUnits) {
          byBatch.set(u.batchId, (byBatch.get(u.batchId) || 0) + 1);
        }
        for (const [bId, cnt] of byBatch.entries()) {
          await tx.inventoryBatch.updateMany({
            where: { id: bId, closingQty: { gte: cnt } },
            data: { closingQty: { decrement: cnt } }
          });
        }
      }
    });

    const whereBatch: any = {};
    if (effectiveBranchId && effectiveBranchId !== 'ALL') {
      whereBatch.branchId = effectiveBranchId;
    }
    if (category) {
      whereBatch.category = category;
    }

    // Day-wise filtering logic
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);

    const twoDaysAgo = new Date();
    twoDaysAgo.setHours(twoDaysAgo.getHours() - 48);

    if (dateFilter === 'TODAY') {
      whereBatch.batchDate = { gte: startOfToday, lte: endOfToday };
    } else if (dateFilter === 'YESTERDAY') {
      const startOfYesterday = new Date(startOfToday);
      startOfYesterday.setDate(startOfYesterday.getDate() - 1);
      const endOfYesterday = new Date(startOfYesterday);
      endOfYesterday.setHours(23, 59, 59, 999);
      whereBatch.batchDate = { gte: startOfYesterday, lte: endOfYesterday };
    } else if (dateFilter === 'LAST_7_DAYS') {
      const sevenDaysAgo = new Date(startOfToday);
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
      whereBatch.batchDate = { gte: sevenDaysAgo, lte: endOfToday };
    } else if (dateFilter === 'DEAD_STOCK') {
      const canSeeDeadStock = role === 'ADMIN' || role === 'MANAGER' || customPerms['inv_dead_stock'] === true || customPerms['inventory_management'] === true;
      if (!canSeeDeadStock) {
        return NextResponse.json({ success: false, error: "Forbidden: You do not have permission to view dead stock registers." }, { status: 403 });
      }
      whereBatch.units = {
        some: {
          OR: [
            { status: InventoryUnitStatus.IN_STOCK, category: InventoryCategory.FRESH_BAKES, createdAt: { lte: twoDaysAgo } },
            { status: InventoryUnitStatus.EXPIRED },
            { status: InventoryUnitStatus.IN_STOCK, bestBeforeDate: { lt: now } }
          ]
        }
      };
    } else if (dateStr) {
      const startOfDay = new Date(dateStr);
      startOfDay.setHours(0, 0, 0, 0);
      const endOfDay = new Date(dateStr);
      endOfDay.setHours(23, 59, 59, 999);
      whereBatch.batchDate = { gte: startOfDay, lte: endOfDay };
    }

    const batches = await prisma.inventoryBatch.findMany({
      where: whereBatch,
      include: {
        branch: { select: { id: true, name: true, code: true } },
        units: {
          orderBy: { createdAt: 'desc' }
        }
      },
      orderBy: { createdAt: 'desc' },
      take: 300
    });

    // Compute live inventory counts across branches
    const totalInStock = await prisma.inventoryUnit.count({
      where: {
        status: InventoryUnitStatus.IN_STOCK,
        ...(effectiveBranchId && effectiveBranchId !== 'ALL' ? { branchId: effectiveBranchId } : {}),
        ...(category ? { category } : {})
      }
    });

    // Today's fresh stock (created today & in stock)
    const todayStock = await prisma.inventoryUnit.count({
      where: {
        status: InventoryUnitStatus.IN_STOCK,
        createdAt: { gte: startOfToday, lte: endOfToday },
        ...(effectiveBranchId && effectiveBranchId !== 'ALL' ? { branchId: effectiveBranchId } : {}),
        ...(category ? { category } : {})
      }
    });

    const totalSoldToday = await prisma.inventoryUnit.count({
      where: {
        status: InventoryUnitStatus.SOLD,
        soldAt: { gte: startOfToday },
        ...(effectiveBranchId && effectiveBranchId !== 'ALL' ? { branchId: effectiveBranchId } : {})
      }
    });

    const totalExpired = await prisma.inventoryUnit.count({
      where: {
        status: InventoryUnitStatus.EXPIRED,
        ...(effectiveBranchId && effectiveBranchId !== 'ALL' ? { branchId: effectiveBranchId } : {})
      }
    });

    const totalDamaged = await prisma.inventoryUnit.count({
      where: {
        status: InventoryUnitStatus.DAMAGED,
        ...(effectiveBranchId && effectiveBranchId !== 'ALL' ? { branchId: effectiveBranchId } : {})
      }
    });

    // Wastage & Spoilage breakdown by reason tags (Feature 4)
    const startOfYesterday = new Date(startOfToday);
    startOfYesterday.setDate(startOfYesterday.getDate() - 1);
    const endOfYesterday = new Date(startOfYesterday);
    endOfYesterday.setHours(23, 59, 59, 999);

    const sevenDaysAgo = new Date(startOfToday);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const startOfDay = dateStr ? new Date(dateStr) : null;
    if (startOfDay) startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = dateStr ? new Date(dateStr) : null;
    if (endOfDay) endOfDay.setHours(23, 59, 59, 999);

    const wastageDateRange = 
      dateFilter === 'TODAY' ? { updatedAt: { gte: startOfToday, lte: endOfToday } } :
      dateFilter === 'YESTERDAY' ? { updatedAt: { gte: startOfYesterday, lte: endOfYesterday } } :
      dateFilter === 'LAST_7_DAYS' ? { updatedAt: { gte: sevenDaysAgo, lte: endOfToday } } :
      (startOfDay && endOfDay) ? { updatedAt: { gte: startOfDay, lte: endOfDay } } : {};

    const wastageUnits = await prisma.inventoryUnit.findMany({
      where: {
        status: { in: [InventoryUnitStatus.DAMAGED, InventoryUnitStatus.EXPIRED] },
        ...(effectiveBranchId && effectiveBranchId !== 'ALL' ? { branchId: effectiveBranchId } : {}),
        ...wastageDateRange
      },
      select: {
        status: true,
        damageReason: true,
        sellingPrice: true
      }
    });

    const reasonMap: Record<string, { count: number; lossAmount: number }> = {};
    let totalWastageLoss = 0;

    for (const u of wastageUnits) {
      const reason = u.damageReason || (u.status === 'EXPIRED' ? 'Unsold expired' : 'Unspecified damage');
      const loss = Number(u.sellingPrice) || 0;
      totalWastageLoss += loss;
      if (!reasonMap[reason]) {
        reasonMap[reason] = { count: 0, lossAmount: 0 };
      }
      reasonMap[reason].count += 1;
      reasonMap[reason].lossAmount += loss;
    }

    // Role-based Revenue & Financials (Strictly ADMIN or inv_financials)
    const isAdmin = role === 'ADMIN';
    const canSeeFinancials = isAdmin || customPerms['inv_financials'] === true;
    const canSeeDeadStock = isAdmin || role === 'MANAGER' || customPerms['inv_dead_stock'] === true || customPerms['inventory_management'] === true;

    const wastageBreakdown = Object.entries(reasonMap).map(([reason, data]) => ({
      reason,
      count: data.count,
      lossAmount: canSeeFinancials ? data.lossAmount : 0,
      percentage: wastageUnits.length > 0 ? Math.round((data.count / wastageUnits.length) * 100) : 0
    })).sort((a, b) => b.count - a.count);

    let revenueStats: {
      totalRevenue: number;
      totalDiscountGiven: number;
      totalOriginalValue: number;
      realizationRate: number;
      soldUnitsCount: number;
    } | null = null;

    if (canSeeFinancials) {
      const soldDateRange = 
        dateFilter === 'TODAY' ? { soldAt: { gte: startOfToday, lte: endOfToday } } :
        dateFilter === 'YESTERDAY' ? { soldAt: { gte: startOfYesterday, lte: endOfYesterday } } :
        dateFilter === 'LAST_7_DAYS' ? { soldAt: { gte: sevenDaysAgo, lte: endOfToday } } :
        (startOfDay && endOfDay) ? { soldAt: { gte: startOfDay, lte: endOfDay } } : {};

      const soldUnits = await prisma.inventoryUnit.findMany({
        where: {
          status: InventoryUnitStatus.SOLD,
          ...(effectiveBranchId && effectiveBranchId !== 'ALL' ? { branchId: effectiveBranchId } : {}),
          ...soldDateRange
        },
        select: {
          sellingPrice: true,
          soldPrice: true
        }
      });

      let totalRevenue = 0;
      let totalOriginalValue = 0;
      let totalDiscountGiven = 0;

      for (const u of soldUnits) {
        const orig = Number(u.sellingPrice) || 0;
        const sold = u.soldPrice !== null && u.soldPrice !== undefined ? Number(u.soldPrice) : orig;
        totalRevenue += sold;
        totalOriginalValue += orig;
        if (orig > sold) {
          totalDiscountGiven += (orig - sold);
        }
      }

      const realizationRate = totalOriginalValue > 0 ? (totalRevenue / totalOriginalValue) * 100 : 100;

      revenueStats = {
        totalRevenue,
        totalDiscountGiven,
        totalOriginalValue,
        realizationRate,
        soldUnitsCount: soldUnits.length
      };
    }

    // Dead Stock Calculation (Cakes unsold >48h, Expired items, BestBefore passed)
    const deadStockWhere: any = {
      OR: [
        {
          status: InventoryUnitStatus.IN_STOCK,
          category: InventoryCategory.FRESH_BAKES,
          createdAt: { lte: twoDaysAgo }
        },
        {
          status: InventoryUnitStatus.EXPIRED
        },
        {
          status: InventoryUnitStatus.IN_STOCK,
          bestBeforeDate: { lt: now }
        }
      ],
      ...(effectiveBranchId && effectiveBranchId !== 'ALL' ? { branchId: effectiveBranchId } : {})
    };

    const deadUnits = await prisma.inventoryUnit.findMany({
      where: deadStockWhere,
      select: {
        id: true,
        sellingPrice: true,
      }
    });

    const totalDeadStock = deadUnits.length;
    const deadStockLockedCapital = deadUnits.reduce((sum: number, u: any) => sum + Number(u.sellingPrice || 0), 0);

    // Daily Stock Movement Register Calculation: Opening + Inward - Sold - Damaged = Closing
    const dailyMovementRegister = {
      openingStock: Math.max(0, totalInStock + totalSoldToday + totalDamaged - todayStock),
      inwardToday: todayStock,
      soldToday: totalSoldToday,
      damagedToday: totalDamaged,
      closingStock: totalInStock
    };

    // If Salesperson or Manager, only return their assigned branch in the list
    const branches = ((role === 'SALESPERSON' || role === 'MANAGER') && effectiveBranchId)
      ? await prisma.branch.findMany({
          where: { id: effectiveBranchId, isActive: true },
          select: { id: true, name: true, code: true }
        })
      : await prisma.branch.findMany({
          where: { isActive: true },
          select: { id: true, name: true, code: true }
        });

    // Actual IST-today CASH payments for accurate EOD cash-drawer reconciliation (never hardcoded ₹450/unit)
    const { start: istTodayStart, end: istTodayEnd } = getISTDayBounds();
    const cashAgg = await prisma.ledgerEntry.aggregate({
      where: {
        type: 'PAYMENT',
        method: 'CASH',
        status: 'SUCCESS',
        createdAt: { gte: istTodayStart, lte: istTodayEnd },
        ...(effectiveBranchId && effectiveBranchId !== 'ALL' ? { branchId: effectiveBranchId } : {})
      },
      _sum: { amount: true }
    });
    const todayCashSales = Number(cashAgg._sum.amount || 0);

    return NextResponse.json({
      success: true,
      batches,
      stats: {
        totalInStock,
        todayStock,
        totalSoldToday,
        todayCashSales,
        totalExpired,
        totalDamaged,
        totalWastageLoss: canSeeFinancials ? totalWastageLoss : 0,
        totalDeadStock: canSeeDeadStock ? totalDeadStock : 0,
        deadStockLockedCapital: (canSeeFinancials && canSeeDeadStock) ? deadStockLockedCapital : 0
      },
      dailyMovementRegister,
      wastageBreakdown,
      revenueStats,
      isAdmin,
      branches
    });
  } catch (error: any) {
    console.error("GET /api/v1/admin/inventory error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// POST: Create morning inward batch with unique serial barcodes & best before dates
export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const role = (session.user as any)?.role?.toUpperCase();
    const rawPerms = (session.user as any)?.customPermissions;
    let customPerms: Record<string, boolean> = {};
    if (rawPerms) {
      try {
        customPerms = typeof rawPerms === 'string' ? JSON.parse(rawPerms) : rawPerms;
      } catch (e) {}
    }

    const hasInventoryAccess = role === 'ADMIN' || 
      role === 'MANAGER' || 
      customPerms['inventory_management'] === true ||
      customPerms['inv_view'] === true ||
      customPerms['inv_inward'] === true ||
      customPerms['inv_hot_bakes'] === true ||
      customPerms['inv_brownie_trays'] === true ||
      customPerms['inv_kitchen_prep'] === true ||
      customPerms['inv_raw_ingredients'] === true ||
      customPerms['inv_eod_closing'] === true;
    if (!hasInventoryAccess) {
      return NextResponse.json({ success: false, error: "Forbidden: Inventory access denied." }, { status: 403 });
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: "Invalid JSON request body" }, { status: 400 });
    }
    let { 
      branchId, 
      category, 
      items = [], 
      title, 
      notes, 
      isBarcodeTracked = true, 
      openingQty, 
      bestBeforeDate,
      shelfLifeDays = 2 
    } = body;

    const isHotBake = !isBarcodeTracked || category === 'HOT_BAKES';
    const canInward = role === 'ADMIN' || 
      role === 'MANAGER' || 
      customPerms['inventory_management'] === true ||
      (isHotBake ? (customPerms['inv_hot_bakes'] === true || customPerms['inv_inward'] === true) : customPerms['inv_inward'] === true);

    if (!canInward) {
      return NextResponse.json({ 
        success: false, 
        error: isHotBake 
          ? "Forbidden: You do not have permission to inward hot bakes / puffs." 
          : "Forbidden: You do not have permission to inward morning inventory batches." 
      }, { status: 403 });
    }

    // Enforce branch for SALESPERSON and MANAGER
    if (role === 'SALESPERSON' || role === 'MANAGER') {
      const userBranchId = (session.user as any)?.branchId;
      if (!userBranchId) {
        return NextResponse.json({ success: false, error: "Forbidden: No branch assigned to your account." }, { status: 403 });
      }
      if (branchId && branchId !== 'ALL' && branchId !== userBranchId) {
        return NextResponse.json({ success: false, error: "Forbidden: You cannot inward stock for another branch." }, { status: 403 });
      }
      branchId = userBranchId;
    }

    if (!branchId || !category) {
      return NextResponse.json({
        success: false,
        error: "Branch and category are required"
      }, { status: 400 });
    }

    if (!Object.values(InventoryCategory).includes(category as InventoryCategory)) {
      return NextResponse.json({
        success: false,
        error: `Invalid category "${category}"`
      }, { status: 400 });
    }

    // Determine Best Before Date
    let computedBestBefore: Date | null = null;
    if (bestBeforeDate) {
      computedBestBefore = new Date(bestBeforeDate);
      if (Number.isNaN(computedBestBefore.getTime())) {
        return NextResponse.json({ success: false, error: "Invalid bestBeforeDate format" }, { status: 400 });
      }
    } else if (shelfLifeDays !== undefined && shelfLifeDays !== null && shelfLifeDays !== '') {
      const days = Number(shelfLifeDays);
      if (!Number.isFinite(days) || days < 0) {
        return NextResponse.json({ success: false, error: "shelfLifeDays must be a non-negative number" }, { status: 400 });
      }
      if (days > 0) {
        computedBestBefore = new Date();
        computedBestBefore.setDate(computedBestBefore.getDate() + days);
        computedBestBefore.setHours(23, 59, 59, 999);
      }
    }

    // 1. Hot Bakes (Puffs) - Quantity based counter stock (No barcodes)
    if (!isBarcodeTracked) {
      const parsedOpeningQty = openingQty !== undefined ? Number(openingQty) : 1;
      if (!Number.isFinite(parsedOpeningQty) || !Number.isInteger(parsedOpeningQty) || parsedOpeningQty <= 0) {
        return NextResponse.json({ success: false, error: "openingQty must be a positive integer" }, { status: 400 });
      }
      const qty = Math.min(500, parsedOpeningQty);
      const batch = await prisma.inventoryBatch.create({
        data: {
          branchId,
          category: category as InventoryCategory,
          title: title || `${category} Batch`,
          notes,
          openingQty: qty,
          closingQty: qty,
          isBarcodeTracked: false,
          bestBeforeDate: computedBestBefore
        },
        include: { branch: true }
      });

      return NextResponse.json({
        success: true,
        message: `Inwarded ${qty} hot bakes for counter sale`,
        batch
      });
    }

    // 2. Barcode Tracked Finished Goods (Cakes, Bouquets, Add-ons)
    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json({
        success: false,
        error: "At least one item required for barcode generation"
      }, { status: 400 });
    }

    for (const it of items) {
      if (it.quantity !== undefined) {
        const q = Number(it.quantity);
        if (!Number.isFinite(q) || !Number.isInteger(q) || q <= 0) {
          return NextResponse.json({ success: false, error: "Item quantity must be a positive integer" }, { status: 400 });
        }
      }
      if (it.sellingPrice !== undefined) {
        const p = Number(it.sellingPrice);
        if (!Number.isFinite(p) || p < 0) {
          return NextResponse.json({ success: false, error: "Item sellingPrice cannot be negative" }, { status: 400 });
        }
      }
      if (it.bestBeforeDate) {
        const d = new Date(it.bestBeforeDate);
        if (Number.isNaN(d.getTime())) {
          return NextResponse.json({ success: false, error: "Invalid item bestBeforeDate format" }, { status: 400 });
        }
      }
    }

    const totalQty = items.reduce((sum: number, it: any) => sum + Math.min(100, Math.max(1, Number(it.quantity) || 1)), 0);
    if (totalQty > 500) {
      return NextResponse.json({ success: false, error: "Maximum batch limit is 500 units per inward" }, { status: 400 });
    }

    const batch = await prisma.inventoryBatch.create({
      data: {
        branchId,
        category: category as InventoryCategory,
        title: title || `${category.replace('_', ' ')} Batch`,
        notes,
        openingQty: totalQty,
        closingQty: totalQty,
        isBarcodeTracked: true,
        bestBeforeDate: computedBestBefore
      }
    });

    const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
    const catCode = category === 'FRESH_BAKES' ? 'FB'
                  : category === 'HOT_BAKES' ? 'HB'
                  : category === 'BOUQUETS' ? 'BQ'
                  : 'SG';

    const unitsToCreate: any[] = [];
    let sequence = 1;

    for (const it of items) {
      const qty = Math.min(100, Math.max(1, Number(it.quantity) || 1));
      const price = Math.max(0, Number(it.sellingPrice) || 0);
      const weight = it.variantWeight || "500g";
      const flavor = it.flavor || null;
      const itemTitle = it.itemTitle || "Bakery Item";
      const productId = it.productId || null;
      const itemBestBefore = it.bestBeforeDate ? new Date(it.bestBeforeDate) : computedBestBefore;

      for (let i = 0; i < qty; i++) {
        const randHex = Math.random().toString(36).substring(2, 6).toUpperCase();
        const barcode = `GCS-${catCode}-${datePart}-${String(sequence).padStart(3, '0')}${randHex}`;
        sequence++;

        unitsToCreate.push({
          barcode,
          batchId: batch.id,
          branchId,
          productId,
          itemTitle,
          category: category as InventoryCategory,
          variantWeight: weight,
          flavor,
          sellingPrice: price,
          bestBeforeDate: itemBestBefore,
          status: InventoryUnitStatus.IN_STOCK
        });
      }
    }

    await prisma.inventoryUnit.createMany({
      data: unitsToCreate
    });

    const createdUnits = await prisma.inventoryUnit.findMany({
      where: { batchId: batch.id },
      orderBy: { createdAt: 'asc' }
    });

    return NextResponse.json({
      success: true,
      message: `Created batch with ${createdUnits.length} unique barcode units`,
      batch: {
        ...batch,
        units: createdUnits
      }
    });
  } catch (error: any) {
    console.error("POST /api/v1/admin/inventory error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// PUT: Modify an existing batch or inventory unit
export async function PUT(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const role = (session.user as any)?.role?.toUpperCase();
    const rawPerms = (session.user as any)?.customPermissions;
    let customPerms: Record<string, boolean> = {};
    if (rawPerms) {
      try {
        customPerms = typeof rawPerms === 'string' ? JSON.parse(rawPerms) : rawPerms;
      } catch (e) {}
    }

    const hasInventoryAccess = role === 'ADMIN' || 
      role === 'MANAGER' || 
      customPerms['inventory_management'] === true ||
      customPerms['inv_view'] === true ||
      customPerms['inv_inward'] === true ||
      customPerms['inv_hot_bakes'] === true ||
      customPerms['inv_brownie_trays'] === true ||
      customPerms['inv_kitchen_prep'] === true ||
      customPerms['inv_raw_ingredients'] === true ||
      customPerms['inv_eod_closing'] === true;
    if (!hasInventoryAccess) {
      return NextResponse.json({ success: false, error: "Forbidden: Inventory access denied." }, { status: 403 });
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: "Invalid JSON request body" }, { status: 400 });
    }
    const { batchId, unitId, title, closingQty, sellingPrice, soldPrice, itemTitle, flavor, variantWeight, bestBeforeDate, status, notes, damageReason } = body;

    if (status !== undefined && !Object.values(InventoryUnitStatus).includes(status as InventoryUnitStatus)) {
      return NextResponse.json({ success: false, error: `Invalid inventory unit status "${status}"` }, { status: 400 });
    }
    if (sellingPrice !== undefined && (!Number.isFinite(Number(sellingPrice)) || Number(sellingPrice) < 0)) {
      return NextResponse.json({ success: false, error: "sellingPrice cannot be negative" }, { status: 400 });
    }
    if (soldPrice !== undefined && soldPrice !== null && (!Number.isFinite(Number(soldPrice)) || Number(soldPrice) < 0)) {
      return NextResponse.json({ success: false, error: "soldPrice cannot be negative" }, { status: 400 });
    }
    if (closingQty !== undefined && (!Number.isFinite(Number(closingQty)) || Number(closingQty) < 0)) {
      return NextResponse.json({ success: false, error: "closingQty cannot be negative" }, { status: 400 });
    }
    if (bestBeforeDate !== undefined && bestBeforeDate) {
      const parsedDate = new Date(bestBeforeDate);
      if (Number.isNaN(parsedDate.getTime())) {
        return NextResponse.json({ success: false, error: "Invalid bestBeforeDate format" }, { status: 400 });
      }
    }

    const canReportDamage = role === 'ADMIN' || 
      role === 'MANAGER' || 
      role === 'CHEF' || 
      customPerms['inventory_management'] === true || 
      customPerms['inv_spoilage_damage'] === true;
    const canEditDetails = role === 'ADMIN' || customPerms['inv_edit_delete'] === true;

    if (status === 'DAMAGED' && !canReportDamage) {
      return NextResponse.json({ success: false, error: "Forbidden: You do not have permission to report damaged items." }, { status: 403 });
    }

    if ((sellingPrice !== undefined || itemTitle || flavor || variantWeight || bestBeforeDate || title) && !canEditDetails && status !== 'DAMAGED') {
      return NextResponse.json({ success: false, error: "Forbidden: You do not have permission to modify inventory item details." }, { status: 403 });
    }

    // Enforce branch ownership for SALESPERSON and MANAGER
    const userBranchId = (session.user as any)?.branchId;
    if (role === 'SALESPERSON' || role === 'MANAGER') {
      if (!userBranchId) {
        return NextResponse.json({ success: false, error: "Forbidden: No branch is assigned to your account." }, { status: 403 });
      }
      if (unitId) {
        const existingUnit = await prisma.inventoryUnit.findUnique({ where: { id: unitId } });
        if (!existingUnit) {
          return NextResponse.json({ success: false, error: "Unit not found" }, { status: 404 });
        }
        if (existingUnit.branchId !== userBranchId) {
          return NextResponse.json({ success: false, error: "Forbidden: You cannot modify stock outside your assigned branch." }, { status: 403 });
        }
      }
      if (batchId) {
        const existingBatch = await prisma.inventoryBatch.findUnique({ where: { id: batchId } });
        if (!existingBatch) {
          return NextResponse.json({ success: false, error: "Batch not found" }, { status: 404 });
        }
        if (existingBatch.branchId !== userBranchId) {
          return NextResponse.json({ success: false, error: "Forbidden: You cannot modify batches outside your assigned branch." }, { status: 403 });
        }
      }
    }

    // Modify single unit
    if (unitId) {
      const existing = await prisma.inventoryUnit.findUnique({ where: { id: unitId } });
      if (!existing) {
        return NextResponse.json({ success: false, error: "Unit not found" }, { status: 404 });
      }

      // Security: Already sold items cannot be modified at all
      if (existing.status === InventoryUnitStatus.SOLD) {
        return NextResponse.json(
          { success: false, error: "Conflict: Sold inventory units cannot be modified or marked as damaged." },
          { status: 409 }
        );
      }

      const dataToUpdate: any = {};
      if (itemTitle !== undefined) dataToUpdate.itemTitle = itemTitle;
      if (flavor !== undefined) dataToUpdate.flavor = flavor;
      if (variantWeight !== undefined) dataToUpdate.variantWeight = variantWeight;
      if (sellingPrice !== undefined) dataToUpdate.sellingPrice = Number(sellingPrice);
      if (soldPrice !== undefined) dataToUpdate.soldPrice = soldPrice !== null ? Number(soldPrice) : null;
      if (status !== undefined) {
        dataToUpdate.status = status;
        if (status === 'DAMAGED' || status === 'EXPIRED') {
          dataToUpdate.damagedAt = new Date();
        }
      }
      if (damageReason !== undefined) dataToUpdate.damageReason = damageReason;
      if (bestBeforeDate !== undefined) {
        dataToUpdate.bestBeforeDate = bestBeforeDate ? new Date(bestBeforeDate) : null;
      }

      // Atomic transition guard ONLY when transitioning an IN_STOCK unit to DAMAGED or EXPIRED
      // (allows normal edits & EXPIRED -> DAMAGED transitions on already DAMAGED/EXPIRED units without 409 or double-decrement)
      if (
        existing.status === InventoryUnitStatus.IN_STOCK &&
        (status === InventoryUnitStatus.DAMAGED || status === InventoryUnitStatus.EXPIRED)
      ) {
        try {
          const updated = await prisma.$transaction(async (tx) => {
            const unitRes = await tx.inventoryUnit.updateMany({
              where: { id: unitId, status: InventoryUnitStatus.IN_STOCK },
              data: dataToUpdate
            });
            if (unitRes.count === 0) {
              return null;
            }

            const batchRes = await tx.inventoryBatch.updateMany({
              where: { id: existing.batchId, closingQty: { gte: 1 } },
              data: {
                damagedQty: { increment: 1 },
                closingQty: { decrement: 1 }
              }
            });
            if (batchRes.count === 0) {
              const err: any = new Error('Batch closing quantity is insufficient to deduct damaged unit.');
              err.status = 409;
              throw err;
            }

            return tx.inventoryUnit.findUnique({ where: { id: unitId } });
          });

          if (!updated) {
            return NextResponse.json(
              { success: false, error: "Conflict: Unit is no longer IN_STOCK and cannot be marked as damaged/expired." },
              { status: 409 }
            );
          }

          return NextResponse.json({
            success: true,
            message: "Inventory unit updated successfully",
            unit: updated
          });
        } catch (txErr: any) {
          if (txErr.status === 409) {
            return NextResponse.json({ success: false, error: txErr.message }, { status: 409 });
          }
          throw txErr;
        }
      }

      const updated = await prisma.inventoryUnit.update({
        where: { id: unitId },
        data: dataToUpdate
      });

      return NextResponse.json({
        success: true,
        message: "Inventory unit updated successfully",
        unit: updated
      });
    }

    // Modify parent batch
    if (batchId) {
      const existingBatch = await prisma.inventoryBatch.findUnique({ where: { id: batchId } });
      if (!existingBatch) {
        return NextResponse.json({ success: false, error: "Batch not found" }, { status: 404 });
      }

      const dataToUpdate: any = {};
      if (title !== undefined) dataToUpdate.title = title;
      if (closingQty !== undefined) dataToUpdate.closingQty = Number(closingQty);
      if (notes !== undefined) dataToUpdate.notes = notes;
      if (bestBeforeDate !== undefined) {
        dataToUpdate.bestBeforeDate = bestBeforeDate ? new Date(bestBeforeDate) : null;
      }

      const updated = await prisma.inventoryBatch.update({
        where: { id: batchId },
        data: dataToUpdate
      });

      return NextResponse.json({
        success: true,
        message: "Inventory batch updated successfully",
        batch: updated
      });
    }

    return NextResponse.json({ success: false, error: "unitId or batchId is required" }, { status: 400 });
  } catch (error: any) {
    console.error("PUT /api/v1/admin/inventory error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// DELETE: Delete a batch or unit
export async function DELETE(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const role = (session.user as any)?.role?.toUpperCase();
    const rawPerms = (session.user as any)?.customPermissions;
    let customPerms: Record<string, boolean> = {};
    if (rawPerms) {
      try {
        customPerms = typeof rawPerms === 'string' ? JSON.parse(rawPerms) : rawPerms;
      } catch (e) {}
    }

    const hasInventoryAccess = role === 'ADMIN' || 
      role === 'MANAGER' || 
      customPerms['inventory_management'] === true ||
      customPerms['inv_view'] === true ||
      customPerms['inv_inward'] === true ||
      customPerms['inv_hot_bakes'] === true ||
      customPerms['inv_brownie_trays'] === true ||
      customPerms['inv_kitchen_prep'] === true ||
      customPerms['inv_raw_ingredients'] === true ||
      customPerms['inv_eod_closing'] === true;
    if (!hasInventoryAccess) {
      return NextResponse.json({ success: false, error: "Forbidden: Inventory access denied." }, { status: 403 });
    }

    const canDelete = role === 'ADMIN' || customPerms['inv_edit_delete'] === true;
    if (!canDelete) {
      return NextResponse.json({ success: false, error: "Forbidden: You do not have permission to delete inventory items." }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const batchId = searchParams.get('batchId');
    const unitId = searchParams.get('unitId');

    // Enforce branch ownership for SALESPERSON and MANAGER
    if (role === 'SALESPERSON' || role === 'MANAGER') {
      const userBranchId = (session.user as any)?.branchId;
      if (!userBranchId) {
        return NextResponse.json({ success: false, error: "Forbidden: No branch assigned to your account." }, { status: 403 });
      }
      if (unitId) {
        const unit = await prisma.inventoryUnit.findUnique({ where: { id: unitId } });
        if (!unit) {
          return NextResponse.json({ success: false, error: "Unit not found" }, { status: 404 });
        }
        if (unit.branchId !== userBranchId) {
          return NextResponse.json({ success: false, error: "Forbidden: Cannot delete items outside your assigned branch." }, { status: 403 });
        }
      }
      if (batchId) {
        const batch = await prisma.inventoryBatch.findUnique({ where: { id: batchId } });
        if (!batch) {
          return NextResponse.json({ success: false, error: "Batch not found" }, { status: 404 });
        }
        if (batch.branchId !== userBranchId) {
          return NextResponse.json({ success: false, error: "Forbidden: Cannot delete batches outside your assigned branch." }, { status: 403 });
        }
      }
    }

    if (unitId) {
      const delOutcome = await prisma.$transaction(async (tx) => {
        const unit = await tx.inventoryUnit.findUnique({ where: { id: unitId } });
        if (!unit) return { status: 404 as const, error: "Unit not found" };
        if (unit.status === InventoryUnitStatus.SOLD) {
          return { status: 409 as const, error: "Conflict: Sold inventory units cannot be deleted." };
        }

        // First attempt to atomically delete if IN_STOCK (so we decrement closingQty ONLY if it was genuinely IN_STOCK)
        const delInStock = await tx.inventoryUnit.deleteMany({
          where: { id: unitId, status: InventoryUnitStatus.IN_STOCK }
        });
        if (delInStock.count === 1) {
          await tx.inventoryBatch.updateMany({
            where: { id: unit.batchId, closingQty: { gte: 1 } },
            data: { closingQty: { decrement: 1 } }
          });
          return { status: 200 as const };
        }

        // Otherwise delete non-IN_STOCK, non-SOLD unit (e.g., DAMAGED or EXPIRED) without decrementing closingQty
        const delOther = await tx.inventoryUnit.deleteMany({
          where: { id: unitId, status: { notIn: [InventoryUnitStatus.SOLD, InventoryUnitStatus.IN_STOCK] } }
        });
        if (delOther.count === 1) {
          return { status: 200 as const };
        }

        return { status: 409 as const, error: "Conflict: Sold inventory units cannot be deleted." };
      });

      if (delOutcome.status !== 200) {
        return NextResponse.json({ success: false, error: delOutcome.error }, { status: delOutcome.status });
      }
      return NextResponse.json({ success: true, message: "Unit deleted successfully" });
    }

    if (batchId) {
      const batchOutcome = await prisma.$transaction(async (tx) => {
        const batch = await tx.inventoryBatch.findUnique({ where: { id: batchId } });
        if (!batch) return { status: 404 as const, error: "Batch not found" };

        const soldCount = await tx.inventoryUnit.count({
          where: { batchId, status: InventoryUnitStatus.SOLD }
        });
        if (soldCount > 0) {
          return { status: 409 as const, error: "Conflict: Cannot delete a batch that contains sold inventory units." };
        }

        await tx.inventoryBatch.delete({ where: { id: batchId } });
        return { status: 200 as const };
      });

      if (batchOutcome.status !== 200) {
        return NextResponse.json({ success: false, error: batchOutcome.error }, { status: batchOutcome.status });
      }
      return NextResponse.json({ success: true, message: "Batch and all attached units deleted successfully" });
    }

    return NextResponse.json({ success: false, error: "batchId or unitId required" }, { status: 400 });
  } catch (error: any) {
    console.error("DELETE /api/v1/admin/inventory error:", error);
    const status = error?.status === 409 ? 409 : 500;
    return NextResponse.json({ success: false, error: error.message }, { status });
  }
}
