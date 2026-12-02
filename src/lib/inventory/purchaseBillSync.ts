import { Prisma } from '@prisma/client';

export interface PurchaseBillLineInput {
  rawIngredientId?: string | null;
  name: string;
  category?: string | null;
  subCategory?: string | null;
  variantLabel?: string | null;
  qty: number;
  unit?: string | null;
  unitCost?: number | null;
  bestBeforeDate?: string | null;
}

export interface SyncedPurchaseItemRecord {
  rawIngredientId: string;
  name: string;
  category: string;
  unit: string;
  qty: number;
  unitCost: number;
  totalCost: number;
  branchId: string | null;
}

export function normalizeInventoryBranchId(rawBranchId?: string | null): string | null {
  if (!rawBranchId) return null;
  const trimmed = rawBranchId.trim();
  if (!trimmed || trimmed === 'CENTRAL' || trimmed === 'ALL' || trimmed === 'WAREHOUSE') {
    return null;
  }
  return trimmed;
}

export function normalizePurchaseBillItems(rawItems: unknown): PurchaseBillLineInput[] {
  if (!Array.isArray(rawItems)) return [];
  const normalized: PurchaseBillLineInput[] = [];

  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    const qty = Number(row.qty);
    const rawUnitCost = row.unitCost !== undefined && row.unitCost !== null && row.unitCost !== ''
      ? Number(row.unitCost)
      : 0;

    if (!name || !Number.isFinite(qty) || qty <= 0) {
      continue;
    }

    const unitCost = Number.isFinite(rawUnitCost) && rawUnitCost >= 0 ? rawUnitCost : 0;

    normalized.push({
      rawIngredientId: typeof row.rawIngredientId === 'string' && row.rawIngredientId.trim()
        ? row.rawIngredientId.trim()
        : null,
      name,
      category: typeof row.category === 'string' && row.category.trim() ? row.category.trim() : null,
      subCategory: typeof row.subCategory === 'string' && row.subCategory.trim() ? row.subCategory.trim() : null,
      variantLabel: typeof row.variantLabel === 'string' && row.variantLabel.trim() ? row.variantLabel.trim() : null,
      qty: Number(qty.toFixed(3)),
      unit: typeof row.unit === 'string' && row.unit.trim() ? row.unit.trim() : null,
      unitCost: Number(unitCost.toFixed(2)),
      bestBeforeDate: typeof row.bestBeforeDate === 'string' && row.bestBeforeDate.trim()
        ? row.bestBeforeDate.trim()
        : null,
    });
  }

  return normalized;
}

export function formatPurchaseItemsDescription(
  items: SyncedPurchaseItemRecord[],
  branchLabel: string
): string {
  if (items.length === 0) return '';
  const summary = items
    .map((item) => {
      const ratePart = item.totalCost > 0 ? ` (₹${item.totalCost.toLocaleString('en-IN')})` : '';
      return `${item.name} × ${item.qty} ${item.unit}${ratePart}`;
    })
    .join(', ');
  return `[${branchLabel}] ${summary}`;
}

export async function applyPurchaseItemsToBranchInventory(
  tx: Prisma.TransactionClient,
  items: PurchaseBillLineInput[],
  targetBranchId: string | null
): Promise<SyncedPurchaseItemRecord[]> {
  const syncedRecords: SyncedPurchaseItemRecord[] = [];

  for (const item of items) {
    const cleanName = item.name.trim();
    const rate = Number(item.unitCost || 0);
    const totalCost = Number((item.qty * rate).toFixed(2));
    const parsedBestBefore = item.bestBeforeDate ? new Date(item.bestBeforeDate) : null;
    const validBestBefore =
      parsedBestBefore && !Number.isNaN(parsedBestBefore.getTime()) ? parsedBestBefore : null;

    let templateRow: Awaited<ReturnType<typeof tx.rawIngredient.findFirst>> = null;
    let targetRow: Awaited<ReturnType<typeof tx.rawIngredient.findFirst>> = null;

    if (item.rawIngredientId) {
      const byId = await tx.rawIngredient.findUnique({ where: { id: item.rawIngredientId } });
      if (byId) {
        templateRow = byId;
        if ((byId.branchId ?? null) === targetBranchId) {
          targetRow = byId;
        }
      }
    }

    if (!targetRow) {
      targetRow = await tx.rawIngredient.findFirst({
        where: {
          name: { equals: templateRow?.name || cleanName, mode: 'insensitive' },
          branchId: targetBranchId,
        },
      });
    }

    if (!templateRow && targetBranchId !== null) {
      templateRow = await tx.rawIngredient.findFirst({
        where: {
          name: { equals: cleanName, mode: 'insensitive' },
          branchId: null,
        },
      });
    }

    if (targetRow) {
      const nextStock = Number((Number(targetRow.currentStock) + item.qty).toFixed(3));
      const nextCost = rate > 0 ? rate : Number(targetRow.costPerUnit);

      const updated = await tx.rawIngredient.update({
        where: { id: targetRow.id },
        data: {
          currentStock: new Prisma.Decimal(nextStock),
          costPerUnit: new Prisma.Decimal(nextCost),
          ...(validBestBefore ? { bestBeforeDate: validBestBefore } : {}),
        },
      });

      syncedRecords.push({
        rawIngredientId: updated.id,
        name: updated.name,
        category: updated.category,
        unit: updated.unit,
        qty: item.qty,
        unitCost: rate > 0 ? rate : Number(updated.costPerUnit),
        totalCost,
        branchId: updated.branchId ?? null,
      });
    } else {
      const resolvedName = templateRow?.name || cleanName;
      const resolvedCategory = item.category || templateRow?.category || 'Basic Baking Ingredients';
      const resolvedSubCategory = item.subCategory ?? templateRow?.subCategory ?? null;
      const resolvedVariantLabel = item.variantLabel ?? templateRow?.variantLabel ?? null;
      const resolvedUnit = item.unit || templateRow?.unit || 'pcs';
      const resolvedMinAlert = templateRow ? Number(templateRow.minAlertLevel) : 2;
      const resolvedSellingPrice = templateRow?.sellingPrice ?? null;

      const created = await tx.rawIngredient.create({
        data: {
          name: resolvedName,
          category: resolvedCategory,
          subCategory: resolvedSubCategory,
          variantLabel: resolvedVariantLabel,
          unit: resolvedUnit,
          currentStock: new Prisma.Decimal(item.qty),
          minAlertLevel: new Prisma.Decimal(resolvedMinAlert),
          costPerUnit: new Prisma.Decimal(rate),
          sellingPrice: resolvedSellingPrice,
          branchId: targetBranchId,
          bestBeforeDate: validBestBefore,
        },
      });

      syncedRecords.push({
        rawIngredientId: created.id,
        name: created.name,
        category: created.category,
        unit: created.unit,
        qty: item.qty,
        unitCost: rate,
        totalCost,
        branchId: created.branchId ?? null,
      });
    }
  }

  return syncedRecords;
}

export async function reversePurchaseItemsFromInventory(
  tx: Prisma.TransactionClient,
  purchaseItems: unknown
): Promise<number> {
  if (!Array.isArray(purchaseItems)) return 0;
  let reversedCount = 0;

  for (const raw of purchaseItems) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Partial<SyncedPurchaseItemRecord>;
    const qty = Number(item.qty);
    if (!Number.isFinite(qty) || qty <= 0) continue;

    let row = item.rawIngredientId
      ? await tx.rawIngredient.findUnique({ where: { id: item.rawIngredientId } })
      : null;

    if (!row && item.name) {
      row = await tx.rawIngredient.findFirst({
        where: {
          name: { equals: item.name, mode: 'insensitive' },
          branchId: item.branchId ?? null,
        },
      });
    }

    if (!row) continue;

    const decremented = Math.max(0, Number((Number(row.currentStock) - qty).toFixed(3)));
    await tx.rawIngredient.update({
      where: { id: row.id },
      data: { currentStock: new Prisma.Decimal(decremented) },
    });
    reversedCount += 1;
  }

  return reversedCount;
}

