import { Prisma } from '@prisma/client';
import { getBranchFilterValues, toBranchId, toBranchShortName } from '@/lib/branches';

const SPECIFIC_FLAVOUR_TOKENS = [
  'veg',
  'paneer',
  'chinese',
  'cheese',
  'garlic',
  'corn',
  'mushroom',
  'chicken',
  'masala',
  'aloo',
  'schezwan',
  'chocolate',
  'walnut',
];

/**
 * Normalizes a Hot Bakes product name or batch title for accurate matching.
 * Strips batch metadata ("Morning Batch", "(30 pcs)", weights/counts) while keeping flavour words.
 */
export function normalizeHotBakeKey(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .toLowerCase()
    .replace(/\[hot_bake:([^\]]+)\]/gi, '$1')
    .replace(/\bmorning\s*batch\b/g, ' ')
    .replace(/\bevening\s*batch\b/g, ' ')
    .replace(/\bfreshly\s*baked\b/g, ' ')
    .replace(/\bfresh\b/g, ' ')
    .replace(/\bbatch\b/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b\d+(\.\d+)?\s*(g|gm|gms|kg|kgs|pc|pcs|piece|pieces|unit|units)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function extractHotBakeItemName(item: {
  productId?: string | null;
  productName?: string | null;
  name?: string | null;
  notes?: string | null;
}): string {
  if (item.notes) {
    const match = item.notes.match(/\[HOT_BAKE:([^\]]+)\]/i);
    if (match?.[1]?.trim()) return match[1].trim();
  }
  if (item.productName && !item.productName.toLowerCase().includes('fresh hot bake puff')) {
    return item.productName.trim();
  }
  if (item.name) {
    return item.name.trim();
  }
  if (item.productId?.startsWith('hot-bake-')) {
    return item.productId
      .replace(/^hot-bake-/i, '')
      .replace(/-/g, ' ')
      .trim();
  }
  return '';
}

/**
 * Returns:
 *  - 2 for an exact/specific product match (e.g. "chinese puff" <-> "chinese puff Morning Batch")
 *  - 1 for a generic umbrella batch (e.g. "Morning Hot Bakes (Puffs & Patties)") when it does not name a conflicting flavour
 *  - 0 when the batch belongs to a different product/flavour (e.g. "Veg Puff" must NEVER match "Chinese Puff" or "Cheese Garlic Bread")
 */
export function scoreHotBakeBatchMatch(targetName: string, batchTitle?: string | null): 0 | 1 | 2 {
  const targetKey = normalizeHotBakeKey(targetName);
  const batchKey = normalizeHotBakeKey(batchTitle);
  if (!batchKey) return 0;
  if (!targetKey) return 1;

  if (batchKey === targetKey || batchKey.includes(targetKey) || targetKey.includes(batchKey)) {
    return 2;
  }

  const targetTokens = new Set(targetKey.split(/\s+/).filter(Boolean));
  const batchTokens = new Set(batchKey.split(/\s+/).filter(Boolean));

  const targetFlavours = SPECIFIC_FLAVOUR_TOKENS.filter((t) => targetTokens.has(t));
  const batchFlavours = SPECIFIC_FLAVOUR_TOKENS.filter((t) => batchTokens.has(t));

  // If both specify flavour tokens and share all of target's flavour tokens (e.g. "garlic bread" vs "cheese garlic")
  if (
    targetFlavours.length > 0 &&
    batchFlavours.length > 0 &&
    targetFlavours.every((f) => batchTokens.has(f))
  ) {
    return 2;
  }

  // If the batch names a specific flavour that doesn't match the target, reject it strictly
  if (batchFlavours.length > 0) {
    return 0;
  }

  // Generic catch-all batch (e.g. "Morning Hot Bakes") with no specific flavour token
  if (
    batchKey.includes('hot bake') ||
    batchKey.includes('puff') ||
    batchKey.includes('pattie') ||
    batchKey.includes('savour')
  ) {
    return 1;
  }

  return 0;
}

export interface HotBakeDeductionRecord {
  batchId: string;
  qty: number;
}

export function formatHotBakeDeductionTag(records: HotBakeDeductionRecord[]): string {
  if (records.length === 0) return '';
  const body = records.map((r) => `${r.batchId}=${r.qty}`).join(',');
  return `[HB_STOCK_DEDUCTED:${body}]`;
}

export function parseHotBakeDeductionTag(internalNotes?: string | null): HotBakeDeductionRecord[] {
  if (!internalNotes) return [];
  const matches = Array.from(internalNotes.matchAll(/\[HB_STOCK_DEDUCTED:([^\]]+)\]/gi));
  const map = new Map<string, number>();
  for (const m of matches) {
    const pairs = (m[1] || '').split(',');
    for (const pair of pairs) {
      const [batchId, qtyStr] = pair.split('=');
      const qty = parseInt(qtyStr || '0', 10);
      if (batchId && Number.isFinite(qty) && qty > 0) {
        map.set(batchId.trim(), (map.get(batchId.trim()) || 0) + qty);
      }
    }
  }
  return Array.from(map.entries()).map(([batchId, qty]) => ({ batchId, qty }));
}

/**
 * Deducts Hot Bakes quantity from matching open InventoryBatch rows inside a Prisma transaction.
 * - strict=true (Instant Counter Bakes): requires full stock at `branchId`, throws if short.
 * - strict=false (Catalog Hot Bakes orders): deducts available stock from `branchId` first, then Warasiya Factory,
 *   allowing any remaining unstocked quantity to be baked fresh to order without failing checkout.
 */
export async function deductHotBakeBatchStockInTx(
  tx: Prisma.TransactionClient,
  params: {
    branchId: string;
    targetName: string;
    quantity: number;
    strict: boolean;
  }
): Promise<HotBakeDeductionRecord[]> {
  const { branchId, targetName, quantity, strict } = params;
  if (quantity <= 0) return [];

  const localBranchAliases = getBranchFilterValues(branchId);
  const warasiyaAliases = strict ? [] : getBranchFilterValues('varasiya');
  const allBranchValues = Array.from(new Set([...localBranchAliases, ...warasiyaAliases]));

  if (typeof (tx as any).$executeRaw === 'function') {
    const lockKey = `hotbake:${toBranchId(branchId)}`;
    await (tx as any).$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
  }

  const now = new Date();
  const activeBatches = await tx.inventoryBatch.findMany({
    where: {
      branchId: { in: allBranchValues },
      category: 'HOT_BAKES',
      isClosed: false,
      closingQty: { gt: 0 },
    },
    orderBy: { createdAt: 'asc' },
  });

  const localSet = new Set(localBranchAliases.map((b) => b.toLowerCase()));

  const candidates = activeBatches
    .filter((b) => !b.bestBeforeDate || new Date(b.bestBeforeDate) >= now)
    .map((b) => ({
      batch: b,
      matchScore: scoreHotBakeBatchMatch(targetName, b.title),
      isLocalBranch: localSet.has((b.branchId || '').toLowerCase()),
    }))
    .filter((c) => c.matchScore > 0)
    .sort((a, b) => {
      // 1. Exact product match (2) before generic umbrella batch (1)
      if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
      // 2. Ordering branch stock before Warasiya Factory stock
      if (a.isLocalBranch !== b.isLocalBranch) return a.isLocalBranch ? -1 : 1;
      // 3. FIFO by createdAt
      return new Date(a.batch.createdAt).getTime() - new Date(b.batch.createdAt).getTime();
    });

  let needed = quantity;
  const deductions: HotBakeDeductionRecord[] = [];

  for (const { batch } of candidates) {
    const take = Math.min(needed, batch.closingQty);
    if (take <= 0) continue;

    const batchUpdate = await tx.inventoryBatch.updateMany({
      where: {
        id: batch.id,
        isClosed: false,
        closingQty: { gte: take },
      },
      data: {
        soldQty: { increment: take },
        closingQty: { decrement: take },
      },
    });

    if (batchUpdate.count === 0) {
      if (strict) {
        throw new Error(
          `CONCURRENCY_ERROR: Insufficient "${targetName || 'Hot Bakes'}" stock at ${toBranchShortName(branchId)} branch.`
        );
      }
      continue;
    }

    deductions.push({ batchId: batch.id, qty: take });
    needed -= take;
    if (needed === 0) break;
  }

  if (strict && needed > 0) {
    throw new Error(
      `Insufficient "${targetName || 'Hot Bakes'}" stock at ${toBranchShortName(branchId)} branch (short by ${needed} pcs).`
    );
  }

  return deductions;
}

/**
 * Syncs Hot Bakes batch deductions for an existing order transitioning from DRAFT/QUOTE/NEW into kitchen production,
 * if not already deducted at checkout (`[HB_STOCK_DEDUCTED:...]`).
 */
export async function syncOrderHotBakesDeductionInTx(
  tx: Prisma.TransactionClient,
  orderId: string
): Promise<void> {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: {
      items: {
        include: {
          product: { include: { category: true } },
        },
      },
    },
  });
  if (!order) return;
  if (order.internalNotes && /\[HB_STOCK_DEDUCTED:/i.test(order.internalNotes)) {
    return; // Already deducted idempotently
  }

  const allDeductions: HotBakeDeductionRecord[] = [];

  for (const item of order.items) {
    if (item.parentItemId) continue;
    const notesUpper = (item.notes || '').toUpperCase();
    const isExplicitCounter = notesUpper.includes('[HOT_BAKE:');
    const isCatalogHotBake = Boolean(
      item.product?.categoryId === 'cmuts899k0000ygu3pigymkyy' ||
      item.product?.category?.slug === 'hot-bakes'
    );
    if (!isExplicitCounter && !isCatalogHotBake) continue;

    const targetName = extractHotBakeItemName({
      productId: item.productId,
      productName: item.product?.name || item.productName,
      notes: item.notes,
    });

    const records = await deductHotBakeBatchStockInTx(tx, {
      branchId: order.branchId,
      targetName,
      quantity: item.quantity,
      strict: false,
    });
    allDeductions.push(...records);
  }

  if (allDeductions.length > 0) {
    const tag = formatHotBakeDeductionTag(allDeductions);
    const nextInternalNotes = [order.internalNotes || '', tag].filter(Boolean).join(' ').trim();
    await tx.order.update({
      where: { id: order.id },
      data: { internalNotes: nextInternalNotes },
    });
  }
}

/**
 * Restores previously deducted Hot Bakes batch quantities when an order is cancelled.
 */
export async function restoreOrderHotBakesStockInTx(
  tx: Prisma.TransactionClient,
  orderId: string,
  internalNotes?: string | null
): Promise<void> {
  const records = parseHotBakeDeductionTag(internalNotes);
  if (records.length === 0) return;

  for (const { batchId, qty } of records) {
    await tx.inventoryBatch.updateMany({
      where: {
        id: batchId,
        isClosed: false,
        soldQty: { gte: qty },
      },
      data: {
        soldQty: { decrement: qty },
        closingQty: { increment: qty },
      },
    });
  }

  const cleanedNotes = (internalNotes || '')
    .replace(/\[HB_STOCK_DEDUCTED:[^\]]+\]/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  await tx.order.update({
    where: { id: orderId },
    data: { internalNotes: cleanedNotes || null },
  });
}

