import { describe, it, expect, vi } from 'vitest';
import {
  normalizeInventoryBranchId,
  normalizePurchaseBillItems,
  formatPurchaseItemsDescription,
  applyPurchaseItemsToBranchInventory,
  reversePurchaseItemsFromInventory,
} from '@/lib/inventory/purchaseBillSync';

describe('PurchaseBillSync (@unit)', () => {
  it('normalizes Central / ALL / blank branch values to null while preserving outlet branch IDs', () => {
    expect(normalizeInventoryBranchId(null)).toBeNull();
    expect(normalizeInventoryBranchId('')).toBeNull();
    expect(normalizeInventoryBranchId('CENTRAL')).toBeNull();
    expect(normalizeInventoryBranchId('ALL')).toBeNull();
    expect(normalizeInventoryBranchId(' uma ')).toBe('uma');
  });

  it('sanitizes bill lines and filters invalid quantities or blank names', () => {
    const items = normalizePurchaseBillItems([
      { rawIngredientId: 'raw_1', name: ' Butter ', qty: 10, unit: 'kg', unitCost: 280 },
      { name: '', qty: 5, unitCost: 100 },
      { name: 'Sugar', qty: 0, unitCost: 44 },
      { name: 'Maida', qty: '25.5', unit: 'kg', unitCost: '38.5' },
    ]);

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ rawIngredientId: 'raw_1', name: 'Butter', qty: 10, unitCost: 280 });
    expect(items[1]).toMatchObject({ rawIngredientId: null, name: 'Maida', qty: 25.5, unitCost: 38.5 });
  });

  it('formats a readable ledger summary string with destination branch and line totals', () => {
    const desc = formatPurchaseItemsDescription(
      [
        {
          rawIngredientId: '1',
          name: 'Butter',
          category: 'Dairy, Butter & Cake Mixes',
          unit: 'kg',
          qty: 10,
          unitCost: 280,
          totalCost: 2800,
          branchId: 'uma',
        },
        {
          rawIngredientId: '2',
          name: 'Sugar',
          category: 'Basic Baking Ingredients',
          unit: 'kg',
          qty: 50,
          unitCost: 44,
          totalCost: 2200,
          branchId: 'uma',
        },
      ],
      'Uma Char Rasta (UMA)'
    );

    expect(desc).toContain('[Uma Char Rasta (UMA)]');
    expect(desc).toContain('Butter × 10 kg');
    expect(desc).toContain('Sugar × 50 kg');
  });

  it('copies central catalog metadata when creating branch stock and increments existing branch stock', async () => {
    const createdPayloads: any[] = [];
    const updatedPayloads: any[] = [];

    const mockTx: any = {
      rawIngredient: {
        findUnique: vi.fn(async ({ where }: any) => {
          if (where.id === 'central_butter') {
            return {
              id: 'central_butter',
              name: 'Butter',
              category: 'Dairy, Butter & Cake Mixes',
              subCategory: 'General',
              variantLabel: null,
              unit: 'kg',
              minAlertLevel: 2,
              sellingPrice: null,
              currentStock: 40,
              costPerUnit: 270,
              branchId: null,
            };
          }
          if (where.id === 'uma_sugar') {
            return {
              id: 'uma_sugar',
              name: 'Sugar',
              category: 'Basic Baking Ingredients',
              subCategory: 'General',
              variantLabel: null,
              unit: 'kg',
              minAlertLevel: 5,
              sellingPrice: null,
              currentStock: 15,
              costPerUnit: 42,
              branchId: 'uma',
            };
          }
          return null;
        }),
        findFirst: vi.fn(async () => null),
        create: vi.fn(async ({ data }: any) => {
          createdPayloads.push(data);
          return { id: 'uma_butter_new', ...data };
        }),
        update: vi.fn(async ({ where, data }: any) => {
          updatedPayloads.push({ id: where.id, data });
          return {
            id: where.id,
            name: 'Sugar',
            category: 'Basic Baking Ingredients',
            unit: 'kg',
            branchId: 'uma',
            currentStock: data.currentStock,
            costPerUnit: data.costPerUnit,
          };
        }),
      },
    };

    const synced = await applyPurchaseItemsToBranchInventory(
      mockTx,
      [
        { rawIngredientId: 'central_butter', name: 'Butter', qty: 12, unit: 'kg', unitCost: 290 },
        { rawIngredientId: 'uma_sugar', name: 'Sugar', qty: 25, unit: 'kg', unitCost: 45 },
      ],
      'uma'
    );

    expect(createdPayloads).toHaveLength(1);
    expect(createdPayloads[0].branchId).toBe('uma');
    expect(createdPayloads[0].category).toBe('Dairy, Butter & Cake Mixes');
    expect(Number(createdPayloads[0].currentStock)).toBe(12);
    expect(Number(createdPayloads[0].costPerUnit)).toBe(290);

    expect(updatedPayloads).toHaveLength(1);
    expect(updatedPayloads[0].id).toBe('uma_sugar');
    expect(Number(updatedPayloads[0].data.currentStock)).toBe(40); // 15 + 25
    expect(Number(updatedPayloads[0].data.costPerUnit)).toBe(45);

    expect(synced).toHaveLength(2);
    expect(synced[0].branchId).toBe('uma');
    expect(synced[1].totalCost).toBe(1125);
  });

  it('reverses synced purchase quantities safely without going negative', async () => {
    const updateSpy = vi.fn(async () => ({}));
    const mockTx: any = {
      rawIngredient: {
        findUnique: vi.fn(async ({ where }: any) => ({
          id: where.id,
          name: 'Butter',
          currentStock: 5,
          branchId: 'uma',
        })),
        findFirst: vi.fn(async () => null),
        update: updateSpy,
      },
    };

    const count = await reversePurchaseItemsFromInventory(mockTx, [
      { rawIngredientId: 'uma_butter', name: 'Butter', qty: 12, branchId: 'uma' },
    ]);

    expect(count).toBe(1);
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(Number((updateSpy.mock.calls[0] as any)[0].data.currentStock)).toBe(0);
  });
});

