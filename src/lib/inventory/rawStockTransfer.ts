import { Prisma } from '@prisma/client';
import { normalizeInventoryBranchId } from './purchaseBillSync';

export interface TransferLineInput {
  rawIngredientId?: string | null;
  name: string;
  qty: number;
}

export interface SyncedTransferItemRecord {
  fromIngredientId: string;
  toIngredientId: string;
  name: string;
  category: string;
  unit: string;
  qty: number;
  unitCost: number;
  totalValue: number;
}

export function normalizeTransferLines(rawItems: unknown): TransferLineInput[] {
  if (!Array.isArray(rawItems)) return [];

  const merged = new Map<string, TransferLineInput>();

  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const rawId = typeof row.rawIngredientId === 'string' && row.rawIngredientId.trim()
      ? row.rawIngredientId.trim()
      : null;
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    const qty = Number(row.qty);

    if ((!name && !rawId) || !Number.isFinite(qty) || qty <= 0) {
      continue;
    }

    const dedupeKey = rawId ? `id:${rawId}` : `name:${name.toLowerCase()}`;
    const existing = merged.get(dedupeKey);
    if (existing) {
      existing.qty = Number((existing.qty + qty).toFixed(3));
    } else {
      merged.set(dedupeKey, {
        rawIngredientId: rawId,
        name,
        qty: Number(qty.toFixed(3)),
      });
    }
  }

  return Array.from(merged.values());
}

export interface ExecuteRawTransferParams {
  fromBranchId: string | null;
  toBranchId: string | null;
  fromBranchLabel?: string;
  toBranchLabel?: string;
  items: TransferLineInput[];
  notes?: string | null;
  transferredById?: string | null;
}

export async function transferRawItemsBetweenBranches(
  tx: Prisma.TransactionClient,
  params: ExecuteRawTransferParams
) {
  const fromBranchId = normalizeInventoryBranchId(params.fromBranchId);
  const toBranchId = normalizeInventoryBranchId(params.toBranchId);

  if (fromBranchId === toBranchId) {
    throw new Error('Source and destination branches must be different.');
  }

  if (!params.items || params.items.length === 0) {
    throw new Error('Select at least 1 inventory item with a positive transfer quantity.');
  }

  const fromLabel = params.fromBranchLabel || (fromBranchId ? 'Source Branch' : 'Central Warehouse (Warasiya)');
  const toLabel = params.toBranchLabel || (toBranchId ? 'Destination Branch' : 'Central Warehouse (Warasiya)');

  const syncedItems: SyncedTransferItemRecord[] = [];
  let totalValue = 0;

  for (const item of params.items) {
    let sourceRow: Awaited<ReturnType<typeof tx.rawIngredient.findFirst>> = null;

    if (item.rawIngredientId) {
      const byId = await tx.rawIngredient.findUnique({ where: { id: item.rawIngredientId } });
      if (byId && (byId.branchId ?? null) === fromBranchId) {
        sourceRow = byId;
      }
    }

    if (!sourceRow && item.name) {
      sourceRow = await tx.rawIngredient.findFirst({
        where: {
          name: { equals: item.name.trim(), mode: 'insensitive' },
          branchId: fromBranchId,
        },
      });
    }

    if (!sourceRow) {
      throw new Error(`"${item.name || item.rawIngredientId}" was not found in ${fromLabel}.`);
    }

    const available = Number(sourceRow.currentStock);
    if (available < item.qty) {
      throw new Error(
        `Insufficient stock for "${sourceRow.name}" in ${fromLabel}: available ${available} ${sourceRow.unit}, requested ${item.qty} ${sourceRow.unit}.`
      );
    }

    const nextSourceStock = Number((available - item.qty).toFixed(3));
    await tx.rawIngredient.update({
      where: { id: sourceRow.id },
      data: { currentStock: new Prisma.Decimal(nextSourceStock) },
    });

    // Increment existing destination item or create it inheriting full catalog metadata
    const destRow = await tx.rawIngredient.findFirst({
      where: {
        name: { equals: sourceRow.name, mode: 'insensitive' },
        branchId: toBranchId,
      },
    });

    const unitCost = Number(sourceRow.costPerUnit) || 0;
    const itemValue = Number((item.qty * unitCost).toFixed(2));
    totalValue += itemValue;

    let toIngredientId: string;

    if (destRow) {
      const nextDestStock = Number((Number(destRow.currentStock) + item.qty).toFixed(3));
      const updatedDest = await tx.rawIngredient.update({
        where: { id: destRow.id },
        data: {
          currentStock: new Prisma.Decimal(nextDestStock),
          ...(Number(destRow.costPerUnit) <= 0 && unitCost > 0
            ? { costPerUnit: new Prisma.Decimal(unitCost) }
            : {}),
          ...(!destRow.sellingPrice && sourceRow.sellingPrice
            ? { sellingPrice: sourceRow.sellingPrice }
            : {}),
          ...(!destRow.bestBeforeDate && sourceRow.bestBeforeDate
            ? { bestBeforeDate: sourceRow.bestBeforeDate }
            : {}),
        },
      });
      toIngredientId = updatedDest.id;
    } else {
      const createdDest = await tx.rawIngredient.create({
        data: {
          name: sourceRow.name,
          category: sourceRow.category,
          subCategory: sourceRow.subCategory,
          variantLabel: sourceRow.variantLabel,
          unit: sourceRow.unit,
          currentStock: new Prisma.Decimal(item.qty),
          minAlertLevel: sourceRow.minAlertLevel,
          costPerUnit: sourceRow.costPerUnit,
          sellingPrice: sourceRow.sellingPrice,
          branchId: toBranchId,
          bestBeforeDate: sourceRow.bestBeforeDate,
          notes: sourceRow.notes,
        },
      });
      toIngredientId = createdDest.id;
    }

    syncedItems.push({
      fromIngredientId: sourceRow.id,
      toIngredientId,
      name: sourceRow.name,
      category: sourceRow.category,
      unit: sourceRow.unit,
      qty: item.qty,
      unitCost,
      totalValue: itemValue,
    });
  }

  const transferRecord = await tx.rawStockTransfer.create({
    data: {
      fromBranchId,
      toBranchId,
      items: syncedItems as unknown as Prisma.InputJsonValue,
      totalItemsCount: syncedItems.length,
      totalValue: new Prisma.Decimal(Number(totalValue.toFixed(2))),
      notes: params.notes?.trim() || null,
      transferredById: params.transferredById || null,
    },
    include: {
      fromBranch: { select: { id: true, name: true, code: true } },
      toBranch: { select: { id: true, name: true, code: true } },
      transferredBy: { select: { id: true, name: true } },
    },
  });

  await tx.auditLog.create({
    data: {
      actorId: params.transferredById || null,
      action: 'RAW_STOCK_TRANSFER',
      tableName: 'RawStockTransfer',
      recordId: transferRecord.id,
      newValue: {
        fromBranch: fromLabel,
        toBranch: toLabel,
        itemsCount: syncedItems.length,
        totalValue: Number(totalValue.toFixed(2)),
        items: syncedItems.map((i) => `${i.name} (${i.qty} ${i.unit})`),
      },
      reason: params.notes?.trim() || `Transferred ${syncedItems.length} item(s) from ${fromLabel} to ${toLabel}`,
    },
  });

  return transferRecord;
}

