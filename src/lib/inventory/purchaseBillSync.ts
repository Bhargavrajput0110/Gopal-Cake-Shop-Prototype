import { Prisma } from '@prisma/client';
import { BRANCHES } from '@/lib/branches';
import { formatGstLedgerTag, type GstPriceMode, type GstSupplyType } from '@/lib/inventory/gst-rules';

export interface PurchaseBillGstDetails {
  gstEnabled?: boolean;
  gstSupplyType?: GstSupplyType;
  gstPriceMode?: GstPriceMode;
  taxableAmount?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  totalGst?: number;
  grandTotal?: number;
  vendorGstin?: string;
}

export interface DbBranchSummary {
  id: string;
  name: string;
  code: string;
}

/**
 * Resolves any branch identifier (DB CUID, Branch.code like B_UMA, or slug/alias like 'uma')
 * against actual rows in Postgres `Branch`. Returns null if no match is found.
 */
export function matchBranchFromList(
  branches: DbBranchSummary[],
  rawBranchRef?: string | null
): DbBranchSummary | null {
  if (!rawBranchRef) return null;
  const trimmed = rawBranchRef.trim();
  if (!trimmed || trimmed === 'CENTRAL' || trimmed === 'ALL' || trimmed === 'WAREHOUSE') {
    return null;
  }

  const lower = trimmed.toLowerCase();
  const exact = branches.find(
    (b) => b.id === trimmed || b.code.toLowerCase() === lower || b.name.toLowerCase() === lower
  );
  if (exact) return exact;

  // Match canonical BRANCHES aliases -> DB Branch (by CUID alias, code, or name)
  const spec = BRANCHES.find(
    (b) =>
      b.id === lower ||
      b.displayName.toLowerCase() === lower ||
      b.shortName.toLowerCase() === lower ||
      b.aliases.some((a) => a.toLowerCase() === lower)
  );

  if (!spec) return null;

  return (
    branches.find(
      (b) =>
        spec.aliases.some((a) => a.toLowerCase() === b.id.toLowerCase() || a.toLowerCase() === b.code.toLowerCase()) ||
        b.name.toLowerCase().includes(spec.shortName.toLowerCase()) ||
        (spec.id === 'elora' && b.name.toLowerCase().includes('elora')) ||
        (spec.id === 'varasiya' && (b.name.toLowerCase().includes('varas') || b.name.toLowerCase().includes('waras') || b.name.toLowerCase().includes('warash')))
    ) || null
  );
}

export async function resolveStaffDbBranch(
  tx: Pick<Prisma.TransactionClient, 'branch' | 'user'>,
  userId?: string | null,
  fallbackBranchRef?: string | null
): Promise<DbBranchSummary | null> {
  const activeBranches = await tx.branch.findMany({
    where: { isActive: true },
    select: { id: true, name: true, code: true },
  });

  if (userId) {
    const dbUser = await tx.user.findUnique({
      where: { id: userId },
      select: { branchId: true },
    });
    const matchedFromUser = matchBranchFromList(activeBranches, dbUser?.branchId);
    if (matchedFromUser) return matchedFromUser;
  }

  return matchBranchFromList(activeBranches, fallbackBranchRef);
}

export interface PurchaseBillLineInput {
  rawIngredientId?: string | null;
  name: string;
  category?: string | null;
  subCategory?: string | null;
  variantLabel?: string | null;
  qty: number;
  unit?: string | null;
  unitCost?: number | null;
  gstRate?: number | null;
  taxableAmount?: number | null;
  gstAmount?: number | null;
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
  gstRate?: number;
  taxableAmount?: number;
  gstAmount?: number;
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
      gstRate: Number.isFinite(Number(row.gstRate)) && Number(row.gstRate) >= 0 ? Number(row.gstRate) : null,
      taxableAmount: Number.isFinite(Number(row.taxableAmount)) && Number(row.taxableAmount) >= 0 ? Number(Number(row.taxableAmount).toFixed(2)) : null,
      gstAmount: Number.isFinite(Number(row.gstAmount)) && Number(row.gstAmount) >= 0 ? Number(Number(row.gstAmount).toFixed(2)) : null,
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
        ...(item.gstRate !== null && item.gstRate !== undefined ? { gstRate: item.gstRate } : {}),
        ...(item.taxableAmount !== null && item.taxableAmount !== undefined ? { taxableAmount: item.taxableAmount } : {}),
        ...(item.gstAmount !== null && item.gstAmount !== undefined ? { gstAmount: item.gstAmount } : {}),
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
        ...(item.gstRate !== null && item.gstRate !== undefined ? { gstRate: item.gstRate } : {}),
        ...(item.taxableAmount !== null && item.taxableAmount !== undefined ? { taxableAmount: item.taxableAmount } : {}),
        ...(item.gstAmount !== null && item.gstAmount !== undefined ? { gstAmount: item.gstAmount } : {}),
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

export interface RecordLedgerEntryWithInventoryParams {
  retailerId?: string | null;
  newRetailerName?: string | null;
  newRetailerShop?: string | null;
  newRetailerPhone?: string | null;
  partyType?: string | null;
  category?: string | null;
  date?: string | Date | null;
  type: 'BILLING' | 'PAYMENT' | 'RETURN' | 'ADJUSTMENT';
  amount: number;
  paymentMethod?: string | null;
  referenceNo?: string | null;
  description?: string | null;
  targetBranchId: string | null;
  normalizedItems: PurchaseBillLineInput[];
  gstDetails?: PurchaseBillGstDetails | null;
  markPaidImmediately?: boolean;
  createdById?: string | null;
}

export async function recordLedgerEntryWithInventoryTx(
  tx: Prisma.TransactionClient,
  params: RecordLedgerEntryWithInventoryParams
) {
  let targetRetailerId = params.retailerId || null;

  if (!targetRetailerId && params.newRetailerName?.trim()) {
    const cleanPhone = params.newRetailerPhone?.trim() || null;
    let found = await tx.retailer.findFirst({
      where: {
        OR: [
          { name: { equals: params.newRetailerName.trim(), mode: 'insensitive' } },
          ...(cleanPhone ? [{ phone: { equals: cleanPhone } }] : []),
        ],
      },
    });

    if (!found) {
      const resolvedPartyType = params.partyType === 'RETAILER' ? 'RETAILER' : 'VENDOR';
      found = await tx.retailer.create({
        data: {
          name: params.newRetailerName.trim(),
          shopName: params.newRetailerShop?.trim() || null,
          phone: cleanPhone,
          partyType: resolvedPartyType,
          category:
            params.category?.trim() ||
            (resolvedPartyType === 'VENDOR' ? 'Raw Ingredients' : 'Retail Store'),
          openingBalance: 0,
          currentBalance: 0,
        },
      });
    }
    targetRetailerId = found.id;
  }

  if (!targetRetailerId) {
    throw new Error('Supplier / Account must be selected or specified');
  }

  const retailer = await tx.retailer.findUnique({
    where: { id: targetRetailerId },
  });

  if (!retailer) {
    throw new Error('Supplier / Retailer account not found');
  }

  if (params.normalizedItems.length > 0 && retailer.partyType === 'RETAILER') {
    throw new Error('Vendor purchase inventory sync is only allowed on Supplier (Vendor) bills.');
  }

  let branchLabel = 'Central Warehouse';
  if (params.normalizedItems.length > 0 && params.targetBranchId !== null) {
    const targetBranch = await tx.branch.findUnique({
      where: { id: params.targetBranchId },
      select: { id: true, name: true, code: true },
    });
    if (!targetBranch) {
      throw new Error('Selected destination branch does not exist');
    }
    branchLabel = `${targetBranch.name} (${targetBranch.code})`;
  }

  const currentBalance = Number(retailer.currentBalance);
  const delta = params.type === 'BILLING' ? params.amount : -params.amount;
  const balanceAfterBill = Math.max(0, currentBalance + delta);
  const entryDate = params.date ? new Date(params.date) : new Date();

  let syncedItems: SyncedPurchaseItemRecord[] = [];
  let inventorySynced = false;
  if (params.normalizedItems.length > 0) {
    syncedItems = await applyPurchaseItemsToBranchInventory(
      tx,
      params.normalizedItems,
      params.targetBranchId
    );
    inventorySynced = syncedItems.length > 0;
  }

  const autoDesc = inventorySynced
    ? formatPurchaseItemsDescription(syncedItems, branchLabel)
    : null;
  const gstTag = params.gstDetails ? formatGstLedgerTag(params.gstDetails) : '';
  const descParts = [params.description?.trim(), gstTag, autoDesc].filter(Boolean);
  const finalDescription = descParts.length > 0 ? descParts.join(' • ') : null;

  const finalBalance =
    params.type === 'BILLING' && params.markPaidImmediately ? currentBalance : balanceAfterBill;

  const updatedRetailer = await tx.retailer.update({
    where: { id: targetRetailerId },
    data: { currentBalance: finalBalance },
  });

  const resolvedMethod = (params.paymentMethod || 'CASH') as any;

  const createdEntry = await tx.retailerLedgerEntry.create({
    data: {
      retailerId: targetRetailerId,
      date: entryDate,
      type: params.type as any,
      amount: params.amount,
      paymentMethod: resolvedMethod,
      referenceNo: params.referenceNo?.trim() || null,
      description: finalDescription,
      balanceAfter: balanceAfterBill,
      createdById: params.createdById || null,
      inventoryBranchId: inventorySynced ? params.targetBranchId : null,
      inventorySynced,
      purchaseItems: inventorySynced ? (syncedItems as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
    },
    include: {
      retailer: {
        select: { id: true, name: true, shopName: true, currentBalance: true, partyType: true },
      },
      inventoryBranch: {
        select: { id: true, name: true, code: true },
      },
    },
  });

  let paymentEntry = null;
  if (params.type === 'BILLING' && params.markPaidImmediately) {
    paymentEntry = await tx.retailerLedgerEntry.create({
      data: {
        retailerId: targetRetailerId,
        date: new Date(entryDate.getTime() + 1000),
        type: 'PAYMENT',
        amount: params.amount,
        paymentMethod: resolvedMethod,
        referenceNo: params.referenceNo?.trim() || null,
        description: `Paid immediately against purchase bill${params.referenceNo?.trim() ? ` (${params.referenceNo.trim()})` : ''}`,
        balanceAfter: finalBalance,
        createdById: params.createdById || null,
      },
    });
  }

  return { createdEntry, paymentEntry, updatedRetailer, syncedItems, branchLabel };
}

