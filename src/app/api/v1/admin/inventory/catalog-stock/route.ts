import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import { toBranchShortName, toBranchId, getBranchFilterValues } from '@/lib/branches';
import { InventoryCategory, InventoryUnitStatus } from '@prisma/client';
import { normalizeHotBakeKey, scoreHotBakeBatchMatch } from '@/lib/inventory/hotBakesInventorySync';

const FRESH_CAKES_CAT_ID = 'cmv94ork70000lou35ftrwfno';
const HOT_BAKES_CAT_ID = 'cmuts899k0000ygu3pigymkyy';

/** Normalize a product / inventory item title for fuzzy catalog <-> inventory fallback matching. */
function normalizeStockKey(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .toLowerCase()
    .replace(/\bmorning\s*batch\b/g, ' ')
    .replace(/\bbatch\b/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b\d+(\.\d+)?\s*(g|gm|gms|kg|kgs|pc|pcs|unit|units)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export interface ProductStockSummary {
  totalInStock: number;
  byBranch: Record<string, { branchId: string; branchName: string; count: number }>;
  batchCount: number;
}

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const role = ((session.user as any)?.role || '').toUpperCase();
    const rawPerms = (session.user as any)?.customPermissions;
    let customPerms: Record<string, boolean> = {};
    if (rawPerms) {
      try {
        customPerms = typeof rawPerms === 'string' ? JSON.parse(rawPerms) : rawPerms;
      } catch {}
    }

    const allowed =
      role === 'ADMIN' ||
      role === 'MANAGER' ||
      role === 'SALESPERSON' ||
      role === 'CHEF' ||
      customPerms['inventory_management'] === true ||
      customPerms['inv_view'] === true ||
      customPerms['inv_inward'] === true ||
      customPerms['inv_hot_bakes'] === true ||
      customPerms['product_manage'] === true;

    if (!allowed) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }

    const now = new Date();
    const userBranchId = (session.user as any)?.branchId as string | undefined;
    const isBranchLocked = role === 'SALESPERSON' || role === 'MANAGER';
    if (isBranchLocked && !userBranchId) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: No branch assigned to your account.' },
        { status: 403 }
      );
    }
    const branchScopeValues =
      isBranchLocked && userBranchId ? getBranchFilterValues(userBranchId) : [];
    const branchScopeWhere =
      branchScopeValues.length > 0 ? { branchId: { in: branchScopeValues } } : {};

    // Proactively refresh IN_STOCK units whose bestBeforeDate has passed so EXPIRED counts and parent batch closingQty stay synchronized
    await prisma.$transaction(async (tx) => {
      const expiringUnits = await tx.inventoryUnit.findMany({
        where: {
          ...branchScopeWhere,
          status: InventoryUnitStatus.IN_STOCK,
          bestBeforeDate: { lt: now },
        },
        select: { id: true, batchId: true },
      });
      if (expiringUnits.length === 0) return;

      const ids = expiringUnits.map((u) => u.id);
      const flipped = await tx.inventoryUnit.updateMany({
        where: { id: { in: ids }, status: InventoryUnitStatus.IN_STOCK },
        data: { status: InventoryUnitStatus.EXPIRED },
      });
      if (flipped.count > 0) {
        const byBatch = new Map<string, number>();
        for (const u of expiringUnits) {
          byBatch.set(u.batchId, (byBatch.get(u.batchId) || 0) + 1);
        }
        for (const [bId, cnt] of byBatch.entries()) {
          await tx.inventoryBatch.updateMany({
            where: { id: bId, closingQty: { gte: cnt } },
            data: { closingQty: { decrement: cnt } },
          });
        }
      }
    });

    const [branches, catalogProducts, inStockUnits, openHotBakeBatches, expiredUnitsCount] =
      await Promise.all([
        prisma.branch.findMany({
          where: {
            isActive: true,
            ...(branchScopeValues.length > 0 ? { id: { in: branchScopeValues } } : {}),
          },
          select: { id: true, name: true, code: true },
          orderBy: { name: 'asc' },
        }),
        prisma.product.findMany({
          where: {
            isArchived: false,
            OR: [
              { categoryId: { in: [FRESH_CAKES_CAT_ID, HOT_BAKES_CAT_ID] } },
              { category: { slug: { in: ['fresh-cakes', 'hot-bakes'] } } },
            ],
          },
          select: {
            id: true,
            name: true,
            categoryId: true,
            category: { select: { slug: true } },
          },
        }),
        prisma.inventoryUnit.findMany({
          where: {
            ...branchScopeWhere,
            status: InventoryUnitStatus.IN_STOCK,
            category: InventoryCategory.FRESH_BAKES,
            OR: [{ bestBeforeDate: null }, { bestBeforeDate: { gte: now } }],
          },
          select: {
            id: true,
            productId: true,
            itemTitle: true,
            branchId: true,
          },
        }),
        prisma.inventoryBatch.findMany({
          where: {
            ...branchScopeWhere,
            category: InventoryCategory.HOT_BAKES,
            isClosed: false,
            closingQty: { gt: 0 },
            OR: [{ bestBeforeDate: null }, { bestBeforeDate: { gte: now } }],
          },
          select: {
            id: true,
            title: true,
            branchId: true,
            closingQty: true,
          },
        }),
        prisma.inventoryUnit.count({
          where: {
            ...branchScopeWhere,
            category: InventoryCategory.FRESH_BAKES,
            OR: [
              { status: InventoryUnitStatus.EXPIRED },
              { status: InventoryUnitStatus.IN_STOCK, bestBeforeDate: { lt: now } },
            ],
          },
        }),
      ]);

    const branchNameMap = new Map<string, string>();
    const canonicalBranchDbIdMap = new Map<string, string>();
    for (const b of branches) {
      branchNameMap.set(b.id, toBranchShortName(b.name || b.id));
      canonicalBranchDbIdMap.set(toBranchId(b.id), b.id);
    }

    const freshProducts = catalogProducts.filter(
      (p) => p.categoryId === FRESH_CAKES_CAT_ID || p.category?.slug === 'fresh-cakes'
    );
    const hotBakeProducts = catalogProducts.filter(
      (p) => p.categoryId === HOT_BAKES_CAT_ID || p.category?.slug === 'hot-bakes'
    );

    const freshNameIndex = new Map<string, string>();
    for (const p of freshProducts) {
      const key = normalizeStockKey(p.name);
      if (key) freshNameIndex.set(key, p.id);
    }

    const hotNameList = hotBakeProducts
      .map((p) => ({ id: p.id, name: p.name, key: normalizeHotBakeKey(p.name) }))
      .filter((x) => x.key.length > 0);

    const productStock: Record<string, ProductStockSummary> = {};

    const addStockEntry = (productId: string, rawBranchId: string, qty: number, isBatch = false) => {
      if (!productStock[productId]) {
        productStock[productId] = { totalInStock: 0, byBranch: {}, batchCount: 0 };
      }
      const entry = productStock[productId];
      entry.totalInStock += qty;
      if (isBatch) entry.batchCount += 1;
      const resolvedBranchId = canonicalBranchDbIdMap.get(toBranchId(rawBranchId)) || rawBranchId;
      const branchLabel = branchNameMap.get(resolvedBranchId) || toBranchShortName(rawBranchId);
      if (!entry.byBranch[resolvedBranchId]) {
        entry.byBranch[resolvedBranchId] = { branchId: resolvedBranchId, branchName: branchLabel, count: 0 };
      }
      entry.byBranch[resolvedBranchId].count += qty;
    };

    // Match Fresh Bake barcode units to catalog Fresh Cake products
    for (const unit of inStockUnits) {
      let matchedId = unit.productId || undefined;
      if (!matchedId) {
        const uKey = normalizeStockKey(unit.itemTitle);
        matchedId = freshNameIndex.get(uKey);
        if (!matchedId && uKey) {
          for (const [pKey, pId] of freshNameIndex.entries()) {
            if (uKey.includes(pKey) || pKey.includes(uKey)) {
              matchedId = pId;
              break;
            }
          }
        }
      }
      if (matchedId) {
        addStockEntry(matchedId, unit.branchId, 1, false);
      }
    }

    // Match open Hot Bake batches to catalog Hot Bake products using shared flavour-aware scorer
    let matchedHotBakeQty = 0;
    for (const batch of openHotBakeBatches) {
      let matchedId: string | undefined;
      for (const p of hotNameList) {
        if (scoreHotBakeBatchMatch(p.name, batch.title) === 2) {
          matchedId = p.id;
          break;
        }
      }
      if (matchedId) {
        addStockEntry(matchedId, batch.branchId, batch.closingQty, true);
        matchedHotBakeQty += batch.closingQty;
      }
    }

    const totalFreshCounterStock = inStockUnits.length;
    const totalHotBakesCounterStock = openHotBakeBatches.reduce((sum, b) => sum + b.closingQty, 0);

    return NextResponse.json({
      success: true,
      branches: branches.map((b) => ({
        id: b.id,
        name: b.name,
        shortName: toBranchShortName(b.name || b.id),
        code: b.code,
      })),
      productStock,
      summary: {
        freshCakesTotalInStock: totalFreshCounterStock,
        freshCakesExpiredCount: expiredUnitsCount,
        hotBakesTotalInStock: totalHotBakesCounterStock,
        hotBakesMatchedInStock: matchedHotBakeQty,
        hotBakesActiveBatches: openHotBakeBatches.length,
      },
    });
  } catch (error: any) {
    console.error('GET /api/v1/admin/inventory/catalog-stock error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

