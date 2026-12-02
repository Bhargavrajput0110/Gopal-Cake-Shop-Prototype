/**
 * Gopal Cake Shop — Unified Inventory Categories & Super-Group Taxonomy
 *
 * Matches "Gopal-Cake-Shop-Inventory-Clickable-Categories" (33 categories, 365 items)
 * and organizes them into 4 intuitive operational sections for store/kitchen staff.
 */

export interface InventoryCategoryMeta {
  name: string;
  emoji: string;
  description: string;
  superGroupId: 'BAKING_PANTRY' | 'DECOR_TOPPERS' | 'COUNTER_PARTY' | 'PACKAGING_TOOLS';
}

export interface InventorySuperGroupMeta {
  id: 'BAKING_PANTRY' | 'DECOR_TOPPERS' | 'COUNTER_PARTY' | 'PACKAGING_TOOLS';
  title: string;
  subtitle: string;
  emoji: string;
  badgeClass: string;
  cardAccentClass: string;
}

export const INVENTORY_SUPER_GROUPS: InventorySuperGroupMeta[] = [
  {
    id: 'BAKING_PANTRY',
    title: 'Baking Pantry & Kitchen Ingredients',
    subtitle: 'Flours, dairy, mixes, crushes, gels, fillings, additives & seasonings',
    emoji: '🥣',
    badgeClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20',
    cardAccentClass: 'border-amber-200/80 dark:border-amber-800/60 hover:border-amber-500',
  },
  {
    id: 'DECOR_TOPPERS',
    title: 'Chocolate, Fondant, Colours & Cake Decor',
    subtitle: 'Chocolates, toppings, fondant, shimmers, ribbons, toppers, supports & cake toys',
    emoji: '🎨',
    badgeClass: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20',
    cardAccentClass: 'border-rose-200/80 dark:border-rose-800/60 hover:border-rose-500',
  },
  {
    id: 'COUNTER_PARTY',
    title: 'Counter Bakes, Chocolates & Party Shop',
    subtitle: 'Ready cakes, brownies, macarons, cookies, savouries, pizza bases, candles & party gear',
    emoji: '🧁',
    badgeClass: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/20',
    cardAccentClass: 'border-indigo-200/80 dark:border-indigo-800/60 hover:border-indigo-500',
  },
  {
    id: 'PACKAGING_TOOLS',
    title: 'Packaging, Kitchen Tools & Shop Supplies',
    subtitle: 'Cake boards, boxes, gift/print packaging, dessert mixes, baking tools & hygiene',
    emoji: '📦',
    badgeClass: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20',
    cardAccentClass: 'border-emerald-200/80 dark:border-emerald-800/60 hover:border-emerald-500',
  },
];

export const INVENTORY_CATEGORY_META: InventoryCategoryMeta[] = [
  // ── 1. Baking Pantry & Kitchen Ingredients ──
  { name: 'Basic Baking Ingredients', emoji: '🌾', description: 'Maida, sugar, oil, ghee, baking powder, yeast & dry staples', superGroupId: 'BAKING_PANTRY' },
  { name: 'Dairy & Cake Ingredients', emoji: '🥛', description: 'Fresh milk, whipping cream, condensed milk & cream cheese', superGroupId: 'BAKING_PANTRY' },
  { name: 'Dairy, Butter & Cake Mixes', emoji: '🧈', description: 'Butter, cocoa powder, premixes & essence', superGroupId: 'BAKING_PANTRY' },
  { name: 'Baking Ingredients & Additives', emoji: '🧪', description: 'Gelatin, CMC, emulsifier, bread crumbs & compound', superGroupId: 'BAKING_PANTRY' },
  { name: 'Fruit Crushes & Spreads', emoji: '🍓', description: 'Fruit crushes, Biscoff spread & Nutella', superGroupId: 'BAKING_PANTRY' },
  { name: 'Cake Filling & Flavours', emoji: '🍯', description: 'Pineapple slices, jams, fillings, vanilla & ganache', superGroupId: 'BAKING_PANTRY' },
  { name: 'Cake Gels & Flavour Gels', emoji: '✨', description: 'Neutral, white, chocolate & fruit flavgels', superGroupId: 'BAKING_PANTRY' },
  { name: 'Savoury Seasonings', emoji: '🌿', description: 'Oregano & chilli flakes for savoury items', superGroupId: 'BAKING_PANTRY' },

  // ── 2. Chocolate, Fondant, Colours & Cake Decor ──
  { name: 'Chocolate & Biscuit Toppings', emoji: '🍫', description: 'Milk/dark/white chocolate, chips, dice & wafers', superGroupId: 'DECOR_TOPPERS' },
  { name: 'Cake Toppings & Decorations', emoji: '🌰', description: 'Sauces, dry fruits, tutti frutti & silver leaf', superGroupId: 'DECOR_TOPPERS' },
  { name: 'Fondant & Food Colours', emoji: '🎨', description: 'Fondants, phus-phus shimmer powders, liquid colours & glitter', superGroupId: 'DECOR_TOPPERS' },
  { name: 'Cake Decoration Materials', emoji: '🌟', description: 'Edible glue, wafer paper, gold dust, curls & decor sheets', superGroupId: 'DECOR_TOPPERS' },
  { name: 'Cake Message Toppers', emoji: '🎂', description: 'Birthday, anniversary, engagement & wedding acrylic toppers', superGroupId: 'DECOR_TOPPERS' },
  { name: 'Cake Support Items', emoji: '🏛️', description: 'Pillars, pipes, GI wire, spacers & thermocol dummies', superGroupId: 'DECOR_TOPPERS' },
  { name: 'Ribbons & Decorative Lace', emoji: '🎀', description: 'Colour ribbons, golden lace & silver lace', superGroupId: 'DECOR_TOPPERS' },
  { name: 'Cake Toys & Dolls', emoji: '🧸', description: 'Character toppers, cars, dolls & fairy figures', superGroupId: 'DECOR_TOPPERS' },

  // ── 3. Counter Bakes, Chocolates & Party Shop ──
  { name: 'Ready-made Cakes & Bakery Items', emoji: '🧁', description: 'Brownies, macarons, tea cakes, mawa cakes, cupcakes & pastries', superGroupId: 'COUNTER_PARTY' },
  { name: 'Cookies & Biscuits (Ready to Sell)', emoji: '🍪', description: 'Nankhatai, butter/jeera cookies & flavoured cookies', superGroupId: 'COUNTER_PARTY' },
  { name: 'Savoury Bakery Items', emoji: '🥖', description: 'Garlic bread, French loaf, khari, toast & kulcha', superGroupId: 'COUNTER_PARTY' },
  { name: 'Pizza Bases', emoji: '🍕', description: '6", 8", 10" & 12" pizza bases', superGroupId: 'COUNTER_PARTY' },
  { name: 'Branded Chocolates & Biscuits', emoji: '🍬', description: 'Ferrero Rocher, Dairy Milk/Silk, KitKat, Oreo & snacks', superGroupId: 'COUNTER_PARTY' },
  { name: 'Party Decoration Items', emoji: '🎉', description: 'Party poppers, sprays, balloons, butterflies, knives & sparklers', superGroupId: 'COUNTER_PARTY' },
  { name: 'Number Candles', emoji: '🕯️', description: 'Colourful (₹20) & Golden (₹40) 0–9 number candles', superGroupId: 'COUNTER_PARTY' },
  { name: 'Birthday Caps & Crowns', emoji: '👑', description: 'Birthday caps & ₹50–₹300 crowns', superGroupId: 'COUNTER_PARTY' },
  { name: 'Party Sashes', emoji: '🎗️', description: 'Birthday, anniversary, bride-to-be & retirement sashes', superGroupId: 'COUNTER_PARTY' },

  // ── 4. Packaging, Kitchen Tools & Shop Supplies ──
  { name: 'Cake Boards & Cake Boxes', emoji: '📦', description: '100g to 5kg cake boards & cake boxes', superGroupId: 'PACKAGING_TOOLS' },
  { name: 'Gift, Cookie & Printing Packaging', emoji: '🎁', description: 'Cookie/flower/acrylic boxes, poly bags, butter/sugar sheets & ink', superGroupId: 'PACKAGING_TOOLS' },
  { name: 'Cake & Food Packaging', emoji: '🥡', description: 'Drums, window/cupcake/pastry boxes, gloves, foil & cling film', superGroupId: 'PACKAGING_TOOLS' },
  { name: 'Dessert & Pastry Mixes', emoji: '🍮', description: 'Tiramisu, brownie, cheesecake, mousse mixes, cups & cones', superGroupId: 'PACKAGING_TOOLS' },
  { name: 'Cake Making Tools & Consumables', emoji: '🛠️', description: 'Piping bags, nozzles, spatulas, turntables, moulds & scales', superGroupId: 'PACKAGING_TOOLS' },
  { name: 'Reusable Equipment & Assets', emoji: '⚙️', description: 'Hand mixer, baking trays, tins, thermometers & knives', superGroupId: 'PACKAGING_TOOLS' },
  { name: 'Shop Consumables', emoji: '🧼', description: 'Tissues, napkins, garbage bags, cleaners, hair nets & aprons', superGroupId: 'PACKAGING_TOOLS' },
];

export const RAW_CATEGORY_MAP: Record<string, InventoryCategoryMeta> = Object.fromEntries(
  INVENTORY_CATEGORY_META.map((c) => [c.name, c])
);

export const RAW_CATEGORY_ORDER: string[] = INVENTORY_CATEGORY_META.map((c) => c.name);

export const INVENTORY_UNITS = [
  'pcs',
  'kg',
  'litre',
  'pkt',
  'bottle',
  'jar',
  'roll',
  'sheet',
  'box',
  'can',
  'tin',
  'set',
  'units',
  'boxes',
] as const;

export function getCategoryMeta(categoryName: string): InventoryCategoryMeta {
  return (
    RAW_CATEGORY_MAP[categoryName] || {
      name: categoryName || 'Uncategorized',
      emoji: '📋',
      description: 'Custom store inventory category',
      superGroupId: 'PACKAGING_TOOLS',
    }
  );
}

