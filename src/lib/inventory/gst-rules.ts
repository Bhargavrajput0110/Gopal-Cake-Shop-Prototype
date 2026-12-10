/**
 * Indian GST Rules & Tax Calculator for Bakery Raw Materials & Store Inventory
 * Supports:
 * - Intra-State (Gujarat): CGST (50%) + SGST (50%)
 * - Inter-State (Outside Gujarat): IGST (100%)
 * - Non-GST / Composition / Unregistered Supplier (0%)
 * - Exclusive (GST added on top of rate) vs Inclusive (GST extracted from rate)
 */

export const GST_SLABS = [0, 5, 12, 18, 28] as const;
export type GstSlabRate = (typeof GST_SLABS)[number];

export type GstSupplyType = 'INTRA_STATE' | 'INTER_STATE';
export type GstPriceMode = 'EXCLUSIVE' | 'INCLUSIVE';

export interface GstRuleMeta {
  rate: GstSlabRate;
  hsnHint: string;
  label: string;
}

const CATEGORY_GST_MAP: Record<string, GstRuleMeta> = {
  'Basic Baking Ingredients': { rate: 5, hsnHint: '1101/1701', label: 'Flour, Sugar, Mixes (5%)' },
  'Dairy & Cream': { rate: 12, hsnHint: '0405', label: 'Butter, Cream, Cheese (12%)' },
  'Fresh Milk & Dairy': { rate: 0, hsnHint: '0401', label: 'Fresh Milk (0% Exempt)' },
  'Chocolates & Compounds': { rate: 18, hsnHint: '1806', label: 'Chocolate & Compound (18%)' },
  'Cocoa & Chocolate': { rate: 18, hsnHint: '1806', label: 'Chocolate & Cocoa (18%)' },
  'Crushes, Fillings & Jams': { rate: 12, hsnHint: '2007', label: 'Fruit Crushes & Jams (12%)' },
  'Essences, Colours & Gels': { rate: 18, hsnHint: '2106', label: 'Colours, Gels & Essences (18%)' },
  'Fondant & Cake Decor': { rate: 18, hsnHint: '1704', label: 'Fondant & Sugar Decor (18%)' },
  'Dry Fruits & Nuts': { rate: 12, hsnHint: '0802', label: 'Dry Fruits & Nuts (12%)' },
  'Cake Boards & Cake Boxes': { rate: 12, hsnHint: '4819', label: 'Paper Boxes & Boards (12%)' },
  'Packaging & Carry Bags': { rate: 18, hsnHint: '3923', label: 'Packaging & Plastics (18%)' },
  'Party Decoration Items': { rate: 18, hsnHint: '9505', label: 'Party Props & Decor (18%)' },
  'Candles & Sparklers': { rate: 18, hsnHint: '3406', label: 'Candles & Sparklers (18%)' },
  'Cake Toppers & Toys': { rate: 18, hsnHint: '9503', label: 'Toppers & Cake Toys (18%)' },
  'Kitchen Tools & Consumables': { rate: 18, hsnHint: '3924', label: 'Tools & Consumables (18%)' },
  'Ready-made Cakes & Bakery Items': { rate: 18, hsnHint: '1905', label: 'Bakery & Confectionery (18%)' },
};

/**
 * Suggests the standard Indian GST slab for a given inventory category/item name.
 */
export function getDefaultGstRateForCategory(category?: string | null, itemName?: string | null): GstSlabRate {
  const name = (itemName || '').toLowerCase();
  // Keyword overrides for common bakery purchases
  if (name.includes('fresh milk') || name.includes('fresh fruit') || name.includes('banana') || name.includes('strawberry') || name.includes('mango')) {
    return 0;
  }
  if (name.includes('maida') || name.includes('atta') || name.includes('flour') || name.includes('sugar') || name.includes('oil') || name.includes('spices') || name.includes('tea') || name.includes('coffee')) {
    return 5;
  }
  if (name.includes('butter') || name.includes('ghee') || name.includes('cheese') || name.includes('paneer') || name.includes('crush') || name.includes('jam') || name.includes('box') || name.includes('board')) {
    return 12;
  }
  if (
    name.includes('chocolate') ||
    name.includes('compound') ||
    name.includes('cocoa') ||
    name.includes('biscoff') ||
    name.includes('nutella') ||
    name.includes('fondant') ||
    name.includes('colour') ||
    name.includes('color') ||
    name.includes('gel') ||
    name.includes('essence') ||
    name.includes('candle') ||
    name.includes('balloon') ||
    name.includes('topper') ||
    name.includes('crown') ||
    name.includes('nozzle') ||
    name.includes('piping') ||
    name.includes('ribbon') ||
    name.includes('foil')
  ) {
    return 18;
  }

  if (category && CATEGORY_GST_MAP[category]) {
    return CATEGORY_GST_MAP[category].rate;
  }

  const cat = (category || '').toLowerCase();
  if (cat.includes('dairy') || cat.includes('butter') || cat.includes('jam') || cat.includes('crush') || cat.includes('box') || cat.includes('board') || cat.includes('dry fruit')) {
    return 12;
  }
  if (cat.includes('chocolate') || cat.includes('fondant') || cat.includes('party') || cat.includes('candle') || cat.includes('topper') || cat.includes('tool') || cat.includes('decor') || cat.includes('pack') || cat.includes('ready')) {
    return 18;
  }
  return 5;
}

export interface GstLineInput {
  qty: number;
  unitCost: number;
  gstRate?: number | null;
}

export interface GstLineCalculation {
  grossBase: number;
  taxableAmount: number;
  gstRate: number;
  gstAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  lineTotal: number;
}

export interface PurchaseGstSummary {
  gstEnabled: boolean;
  gstSupplyType: GstSupplyType;
  gstPriceMode: GstPriceMode;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalGst: number;
  grandTotal: number;
  vendorGstin?: string;
  slabBreakdown: Array<{ rate: number; taxable: number; gst: number }>;
  lines: GstLineCalculation[];
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function calculatePurchaseGst(params: {
  lines: GstLineInput[];
  gstEnabled: boolean;
  gstSupplyType: GstSupplyType;
  gstPriceMode: GstPriceMode;
  vendorGstin?: string;
}): PurchaseGstSummary {
  const { lines, gstEnabled, gstSupplyType, gstPriceMode, vendorGstin } = params;

  let taxableSum = 0;
  let cgstSum = 0;
  let sgstSum = 0;
  let igstSum = 0;
  let grandSum = 0;
  const slabMap = new Map<number, { taxable: number; gst: number }>();
  const computedLines: GstLineCalculation[] = [];

  for (const line of lines) {
    const qty = Number(line.qty);
    const rate = Number(line.unitCost);
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(rate) || rate < 0) {
      computedLines.push({
        grossBase: 0,
        taxableAmount: 0,
        gstRate: 0,
        gstAmount: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        lineTotal: 0,
      });
      continue;
    }

    const gross = round2(qty * rate);
    const effRate = gstEnabled && Number.isFinite(Number(line.gstRate)) && Number(line.gstRate) >= 0
      ? Number(line.gstRate)
      : 0;

    let taxable = gross;
    let gst = 0;
    let lineTotal = gross;

    if (effRate > 0) {
      if (gstPriceMode === 'INCLUSIVE') {
        taxable = round2(gross / (1 + effRate / 100));
        gst = round2(gross - taxable);
        lineTotal = gross;
      } else {
        taxable = gross;
        gst = round2((gross * effRate) / 100);
        lineTotal = round2(taxable + gst);
      }
    }

    const cgst = gstSupplyType === 'INTRA_STATE' ? round2(gst / 2) : 0;
    const sgst = gstSupplyType === 'INTRA_STATE' ? round2(gst - cgst) : 0;
    const igst = gstSupplyType === 'INTER_STATE' ? gst : 0;

    taxableSum = round2(taxableSum + taxable);
    cgstSum = round2(cgstSum + cgst);
    sgstSum = round2(sgstSum + sgst);
    igstSum = round2(igstSum + igst);
    grandSum = round2(grandSum + lineTotal);

    if (effRate > 0) {
      const prev = slabMap.get(effRate) || { taxable: 0, gst: 0 };
      slabMap.set(effRate, {
        taxable: round2(prev.taxable + taxable),
        gst: round2(prev.gst + gst),
      });
    }

    computedLines.push({
      grossBase: gross,
      taxableAmount: taxable,
      gstRate: effRate,
      gstAmount: gst,
      cgstAmount: cgst,
      sgstAmount: sgst,
      igstAmount: igst,
      lineTotal,
    });
  }

  const totalGst = round2(cgstSum + sgstSum + igstSum);
  const slabBreakdown = Array.from(slabMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([rate, vals]) => ({ rate, taxable: vals.taxable, gst: vals.gst }));

  return {
    gstEnabled,
    gstSupplyType,
    gstPriceMode,
    taxableAmount: taxableSum,
    cgstAmount: cgstSum,
    sgstAmount: sgstSum,
    igstAmount: igstSum,
    totalGst,
    grandTotal: grandSum,
    vendorGstin: vendorGstin?.trim().toUpperCase() || undefined,
    slabBreakdown,
    lines: computedLines,
  };
}

export function formatGstLedgerTag(summary: {
  gstEnabled?: boolean;
  gstSupplyType?: GstSupplyType;
  taxableAmount?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  totalGst?: number;
  vendorGstin?: string;
}): string {
  if (!summary?.gstEnabled || !summary.totalGst || summary.totalGst <= 0) {
    return '';
  }
  const taxPart =
    summary.gstSupplyType === 'INTER_STATE'
      ? `IGST ₹${Number(summary.igstAmount || summary.totalGst).toLocaleString('en-IN')}`
      : `CGST ₹${Number(summary.cgstAmount || 0).toLocaleString('en-IN')} + SGST ₹${Number(summary.sgstAmount || 0).toLocaleString('en-IN')}`;
  const taxablePart = summary.taxableAmount
    ? ` | Taxable ₹${Number(summary.taxableAmount).toLocaleString('en-IN')}`
    : '';
  const gstinPart = summary.vendorGstin ? ` | GSTIN ${summary.vendorGstin}` : '';
  return `[GST: ${taxPart} = ₹${Number(summary.totalGst).toLocaleString('en-IN')}${taxablePart}${gstinPart}]`;
}

