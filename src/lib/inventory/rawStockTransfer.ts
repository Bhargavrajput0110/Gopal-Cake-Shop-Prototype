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

  // Pre-resolve source rows and acquire ALL source + destination advisory locks in lexicographical order
  // BEFORE performing any UPDATE/CREATE to prevent Postgres 40P01 deadlocks on concurrent multi-item or bidirectional transfers.
  const resolvedItems: Array<{ item: TransferLineInput; sourceRow: NonNullable<Awaited<ReturnType<typeof tx.rawIngredient.findFirst>>> }> = [];
  const lockKeySet = new Set<string>();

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

    const normName = sourceRow.name.trim().toLowerCase();
    lockKeySet.add(`raw:${fromBranchId ?? 'CENTRAL'}:${normName}`);
    lockKeySet.add(`raw:${toBranchId ?? 'CENTRAL'}:${normName}`);
    resolvedItems.push({ item, sourceRow });
  }

  if (typeof (tx as any).$executeRaw === 'function') {
    const sortedKeys = Array.from(lockKeySet).sort();
    for (const key of sortedKeys) {
      await (tx as any).$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
    }
  }

  for (const { item, sourceRow } of resolvedItems) {
    const qtyDecimal = new Prisma.Decimal(Number(item.qty.toFixed(3)));
    const deducted = await tx.rawIngredient.updateMany({
      where: {
        id: sourceRow.id,
        currentStock: { gte: qtyDecimal },
      },
      data: {
        currentStock: { decrement: qtyDecimal },
      },
    });

    if (deducted.count === 0) {
      const freshSource = await tx.rawIngredient.findUnique({ where: { id: sourceRow.id } });
      const available = freshSource ? Number(freshSource.currentStock) : 0;
      throw new Error(
        `Insufficient stock for "${sourceRow.name}" in ${fromLabel}: available ${available} ${sourceRow.unit}, requested ${item.qty} ${sourceRow.unit}.`
      );
    }

    // Increment existing destination item atomically or create it inheriting full catalog metadata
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
      const updatedDest = await tx.rawIngredient.update({
        where: { id: destRow.id },
        data: {
          currentStock: { increment: qtyDecimal },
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
          currentStock: qtyDecimal,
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

