import { describe, it, expect, vi } from 'vitest';
import {
  normalizeTransferLines,
  transferRawItemsBetweenBranches,
} from '@/lib/inventory/rawStockTransfer';
import { matchBranchFromList } from '@/lib/inventory/purchaseBillSync';

describe('RawStockTransfer (@unit)', () => {
  it('merges duplicate transfer rows and filters invalid quantities', () => {
    const cleaned = normalizeTransferLines([
      { rawIngredientId: 'raw-1', name: 'Madhur Sugar', qty: 5 },
      { rawIngredientId: 'raw-1', name: 'Madhur Sugar', qty: 3.5 },
      { rawIngredientId: 'raw-2', name: 'Invalid Qty', qty: -2 },
      { name: '', qty: 4 },
    ]);

    expect(cleaned).toEqual([
      { rawIngredientId: 'raw-1', name: 'Madhur Sugar', qty: 8.5 },
    ]);
  });

  it('rejects transfers where source and destination branch match', async () => {
    const tx: any = {};
    await expect(
      transferRawItemsBetweenBranches(tx, {
        fromBranchId: 'CENTRAL',
        toBranchId: null,
        items: [{ rawIngredientId: 'r1', name: 'Sugar', qty: 2 }],
      })
    ).rejects.toThrow('Source and destination branches must be different');
  });

  it('throws clear error when source branch has insufficient stock', async () => {
    const tx: any = {
      rawIngredient: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'central-butter',
          name: 'Amul Butter (500g)',
          category: 'Dairy',
          unit: 'pcs',
          currentStock: 4,
          branchId: null,
          costPerUnit: 270,
        }),
        findFirst: vi.fn(),
        update: vi.fn(),
        create: vi.fn(),
      },
    };

    await expect(
      transferRawItemsBetweenBranches(tx, {
        fromBranchId: null,
        toBranchId: 'branch-uma',
        toBranchLabel: 'Uma',
        items: [{ rawIngredientId: 'central-butter', name: 'Amul Butter (500g)', qty: 10 }],
      })
    ).rejects.toThrow('Insufficient stock for "Amul Butter (500g)"');

    expect(tx.rawIngredient.update).not.toHaveBeenCalled();
    expect(tx.rawIngredient.create).not.toHaveBeenCalled();
  });

  it('moves stock from Central Warehouse to a branch and creates missing branch item', async () => {
    const centralRow = {
      id: 'central-maida',
      name: 'Maida (Refined Flour)',
      category: 'Basic Baking Ingredients',
      subCategory: 'Flour',
      variantLabel: '1kg',
      unit: 'kg',
      currentStock: 50,
      minAlertLevel: 5,
      costPerUnit: 42,
      sellingPrice: null,
      bestBeforeDate: null,
      notes: 'Fine grade',
      branchId: null,
    };

    const tx: any = {
      rawIngredient: {
        findUnique: vi.fn().mockResolvedValue(centralRow),
        findFirst: vi.fn().mockResolvedValue(null),
        update: vi.fn().mockResolvedValue({ ...centralRow, currentStock: 35 }),
        create: vi.fn().mockResolvedValue({ id: 'uma-maida', name: 'Maida (Refined Flour)' }),
      },
      rawStockTransfer: {
        create: vi.fn().mockImplementation(({ data }) =>
          Promise.resolve({ id: 'xfer-1', ...data, fromBranch: null, toBranch: { id: 'branch-uma', name: 'Uma', code: 'B_UMA' } })
        ),
      },
      auditLog: {
        create: vi.fn().mockResolvedValue({ id: 'audit-1' }),
      },
    };

    const result = await transferRawItemsBetweenBranches(tx, {
      fromBranchId: 'CENTRAL',
      toBranchId: 'branch-uma',
      toBranchLabel: 'Uma (B_UMA)',
      items: [{ rawIngredientId: 'central-maida', name: 'Maida (Refined Flour)', qty: 15 }],
      transferredById: 'user-1',
      notes: 'Morning dispatch',
    });

    expect(tx.rawIngredient.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'central-maida' },
      })
    );
    expect(tx.rawIngredient.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: 'Maida (Refined Flour)',
          category: 'Basic Baking Ingredients',
          branchId: 'branch-uma',
        }),
      })
    );
    expect(tx.rawStockTransfer.create).toHaveBeenCalledTimes(1);
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    expect(result.id).toBe('xfer-1');
  });

  it('resolves branch slugs and DB aliases accurately for SALESPERSON sessions', () => {
    const dbBranches = [
      { id: 'cuid-khm', name: 'Khanderao Branch', code: 'B_KHM' },
      { id: 'cuid-uma', name: 'Uma Branch', code: 'B_UMA' },
      { id: 'cuid-var', name: 'Warashiya Factory', code: 'B_VAR' },
    ];

    expect(matchBranchFromList(dbBranches, 'uma')?.id).toBe('cuid-uma');
    expect(matchBranchFromList(dbBranches, 'B_KHM')?.id).toBe('cuid-khm');
    expect(matchBranchFromList(dbBranches, 'cuid-var')?.id).toBe('cuid-var');
    expect(matchBranchFromList(dbBranches, 'CENTRAL')).toBeNull();
  });
});

