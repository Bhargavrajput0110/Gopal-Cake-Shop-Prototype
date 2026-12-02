import { describe, it, expect } from 'vitest';
import {
  INVENTORY_SUPER_GROUPS,
  INVENTORY_CATEGORY_META,
  RAW_CATEGORY_ORDER,
  RAW_CATEGORY_MAP,
  INVENTORY_UNITS,
  INVENTORY_STORE_SECTIONS,
  getCategoryMeta,
  getCategorySection,
} from '@/lib/inventory/inventory-categories';
import { PREP_ITEMS_9, RAW_ITEMS_356 } from '@/lib/inventory/catalog-items-365';

describe('Excel 365-Item Inventory Taxonomy & Catalog (@unit)', () => {
  it('contains exact 9 prep items + 356 raw items = 365 continuous excelNo entries', () => {
    expect(PREP_ITEMS_9).toHaveLength(9);
    expect(RAW_ITEMS_356).toHaveLength(356);

    const all = [...PREP_ITEMS_9, ...RAW_ITEMS_356];
    expect(all).toHaveLength(365);

    const excelNos = all.map((item) => item.excelNo).sort((a, b) => a - b);
    expect(excelNos[0]).toBe(1);
    expect(excelNos[excelNos.length - 1]).toBe(365);
    expect(new Set(excelNos).size).toBe(365);
  });

  it('has unique normalized item names within prep and raw catalogs', () => {
    const prepNames = new Set(PREP_ITEMS_9.map((i) => i.name.trim()));
    const rawNames = new Set(RAW_ITEMS_356.map((i) => i.name.trim()));

    expect(prepNames.size).toBe(9);
    expect(rawNames.size).toBe(356);
  });

  it('maps every raw catalog category to INVENTORY_CATEGORY_META and a valid super group', () => {
    expect(INVENTORY_SUPER_GROUPS).toHaveLength(4);
    expect(INVENTORY_CATEGORY_META).toHaveLength(32);
    expect(RAW_CATEGORY_ORDER).toHaveLength(32);

    const superGroupIds = new Set(INVENTORY_SUPER_GROUPS.map((g) => g.id));
    for (const meta of INVENTORY_CATEGORY_META) {
      expect(superGroupIds.has(meta.superGroupId)).toBe(true);
      expect(meta.emoji.length).toBeGreaterThan(0);
      expect(meta.description.length).toBeGreaterThan(5);
    }

    const rawCategories = new Set(RAW_ITEMS_356.map((i) => i.category));
    expect(rawCategories.size).toBe(32);
    for (const cat of rawCategories) {
      expect(RAW_CATEGORY_MAP[cat]).toBeDefined();
      expect(getCategoryMeta(cat).name).toBe(cat);
    }
  });

  it('uses only known inventory units and preserves disambiguated candle SKUs + prices', () => {
    const unitSet = new Set<string>(INVENTORY_UNITS);
    for (const item of RAW_ITEMS_356) {
      expect(unitSet.has(item.unit)).toBe(true);
    }

    const colourfulCandles = RAW_ITEMS_356.filter((i) =>
      i.name.startsWith('Number Candle (Colourful ₹20) - ')
    );
    const goldenCandles = RAW_ITEMS_356.filter((i) =>
      i.name.startsWith('Number Candle (Golden ₹40) - ')
    );

    expect(colourfulCandles).toHaveLength(10);
    expect(goldenCandles).toHaveLength(10);
    expect(colourfulCandles.every((c) => c.sellingPrice === 20)).toBe(true);
    expect(goldenCandles.every((c) => c.sellingPrice === 40)).toBe(true);
  });

  it('assigns every raw item into the 4 clean store sections with exact 356 coverage', () => {
    const counts = new Map<string, number>();
    for (const item of RAW_ITEMS_356) {
      const sec = getCategorySection(item.category);
      counts.set(sec, (counts.get(sec) || 0) + 1);
    }
    expect(INVENTORY_STORE_SECTIONS).toHaveLength(4);
    expect(counts.get('INGREDIENTS')).toBe(132);
    expect(counts.get('READY_COUNTER')).toBe(68);
    expect(counts.get('PARTY_SHOP')).toBe(89);
    expect(counts.get('PACKAGING')).toBe(67);
    expect(
      (counts.get('INGREDIENTS') || 0) +
        (counts.get('READY_COUNTER') || 0) +
        (counts.get('PARTY_SHOP') || 0) +
        (counts.get('PACKAGING') || 0)
    ).toBe(356);
  });

  it('returns safe fallback metadata for custom categories added by staff', () => {
    const custom = getCategoryMeta('Seasonal Special Boxes');
    expect(custom.name).toBe('Seasonal Special Boxes');
    expect(custom.emoji).toBe('📋');
    expect(custom.superGroupId).toBe('PACKAGING_TOOLS');
  });
});

