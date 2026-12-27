/**
 * Gopal Cake Shop — Unified Inventory Categories & Super-Group Taxonomy
 *
 * Matches "Gopal-Cake-Shop-Inventory-Clickable-Categories" (33 categories, 365 items)
 * and organizes them into 4 intuitive operational sections for store/kitchen staff.
 */

export type InventoryStoreSection =
  | 'INGREDIENTS'
  | 'READY_COUNTER'
  | 'PARTY_SHOP'
  | 'PACKAGING';

export interface StoreSectionMeta {
  id: InventoryStoreSection;
  tabLabel: string;
  title: string;
  description: string;
  emoji: string;
  defaultCategory: string;
  activeTabClass: string;
}

export const INVENTORY_STORE_SECTIONS: StoreSectionMeta[] = [
  {
    id: 'INGREDIENTS',
    tabLabel: 'Raw Ingredients',
    title: 'Kitchen & Cake Raw Ingredients',
    description: 'Flours, dairy, butter, crushes, flavours, chocolates, fondant, colours & mixes used for baking.',
    emoji: '🌾',
    defaultCategory: 'Basic Baking Ingredients',
    activeTabClass: 'bg-amber-700 text-white shadow-sm',
  },
  {
    id: 'READY_COUNTER',
    tabLabel: 'Ready & Counter',
    title: 'Ready Counter Stock & Snacks',
    description: 'Ready cakes, brownies, cookies, biscuits, puffs/toast/loaves & branded chocolates for direct sale.',
    emoji: '🛍️',
    defaultCategory: 'Ready-made Cakes & Bakery Items',
    activeTabClass: 'bg-emerald-700 text-white shadow-sm',
  },
  {
    id: 'PARTY_SHOP',
    tabLabel: 'Party & Toppers',
    title: 'Party Shop, Candles & Cake Toppers',
    description: 'Number candles, balloons, poppers, crowns, sashes, toppers, ribbons, cake dolls & pillars.',
    emoji: '🎉',
    defaultCategory: 'Party Decoration Items',
    activeTabClass: 'bg-purple-700 text-white shadow-sm',
  },
  {
    id: 'PACKAGING',
    tabLabel: 'Boxes & Tools',
    title: 'Boxes, Packaging & Kitchen Tools',
    description: 'Cake boards, cake boxes, bags, foil, nozzles, piping bags, trays & shop hygiene supplies.',
    emoji: '📦',
    defaultCategory: 'Cake Boards & Cake Boxes',
    activeTabClass: 'bg-zinc-800 text-white shadow-sm',
  },
];

export interface InventoryCategoryMeta {
  name: string;
  emoji: string;
  description: string;
  superGroupId: 'BAKING_PANTRY' | 'DECOR_TOPPERS' | 'COUNTER_PARTY' | 'PACKAGING_TOOLS';
  storeSection: InventoryStoreSection;
}

export interface InventorySuperGroupMeta {
  id: 'BAKING_PANTRY' | 'DECOR_TOPPERS' | 'COUNTER_PARTY' | 'PACKAGING_TOOLS';
  title: string;
  subtitle: string;
  emoji: string;
  badgeClass: string;
  cardAccentClass: string;
  iconBgClass: string;
  progressBarClass: string;
  stripClass: string;
}

export const INVENTORY_SUPER_GROUPS: InventorySuperGroupMeta[] = [
  {
    id: 'BAKING_PANTRY',
    title: 'Baking Pantry & Kitchen Ingredients',
    subtitle: 'Flours, dairy, mixes, crushes, gels, fillings, additives & seasonings',
    emoji: '🥣',
    badgeClass: 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/60',
    cardAccentClass: 'border-[#E8D5C4] dark:border-zinc-800 hover:border-amber-400 dark:hover:border-amber-600',
    iconBgClass: 'bg-amber-50 dark:bg-amber-950/60 border-amber-200/70 dark:border-amber-800/50',
    progressBarClass: 'bg-amber-500',
    stripClass: 'border-l-amber-500',
  },
  {
    id: 'DECOR_TOPPERS',
    title: 'Chocolate, Fondant, Colours & Cake Decor',
    subtitle: 'Chocolates, toppings, fondant, shimmers, ribbons, toppers, supports & cake toys',
    emoji: '🎨',
    badgeClass: 'bg-rose-50 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300 border-rose-200/80 dark:border-rose-800/60',
    cardAccentClass: 'border-[#E8D5C4] dark:border-zinc-800 hover:border-rose-400 dark:hover:border-rose-600',
    iconBgClass: 'bg-rose-50 dark:bg-rose-950/60 border-rose-200/70 dark:border-rose-800/50',
    progressBarClass: 'bg-rose-500',
    stripClass: 'border-l-rose-500',
  },
  {
    id: 'COUNTER_PARTY',
    title: 'Counter Bakes, Chocolates & Party Shop',
    subtitle: 'Ready cakes, brownies, macarons, cookies, savouries, pizza bases, candles & party gear',
    emoji: '🧁',
    badgeClass: 'bg-indigo-50 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300 border-indigo-200/80 dark:border-indigo-800/60',
    cardAccentClass: 'border-[#E8D5C4] dark:border-zinc-800 hover:border-indigo-400 dark:hover:border-indigo-600',
    iconBgClass: 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-200/70 dark:border-indigo-800/50',
    progressBarClass: 'bg-indigo-500',
    stripClass: 'border-l-indigo-500',
  },
  {
    id: 'PACKAGING_TOOLS',
    title: 'Packaging, Kitchen Tools & Shop Supplies',
    subtitle: 'Cake boards, boxes, gift/print packaging, dessert mixes, baking tools & hygiene',
    emoji: '📦',
    badgeClass: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/60',
    cardAccentClass: 'border-[#E8D5C4] dark:border-zinc-800 hover:border-emerald-400 dark:hover:border-emerald-600',
    iconBgClass: 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200/70 dark:border-emerald-800/50',
    progressBarClass: 'bg-emerald-500',
    stripClass: 'border-l-emerald-500',
  },
];

export const INVENTORY_CATEGORY_META: InventoryCategoryMeta[] = [
  // ── 1. Baking Pantry & Kitchen Ingredients ──
  { name: 'Basic Baking Ingredients', emoji: '🌾', description: 'Maida, sugar, oil, ghee, baking powder, yeast & dry staples', superGroupId: 'BAKING_PANTRY', storeSection: 'INGREDIENTS' },
  { name: 'Dairy & Cake Ingredients', emoji: '🥛', description: 'Fresh milk, whipping cream, condensed milk & cream cheese', superGroupId: 'BAKING_PANTRY', storeSection: 'INGREDIENTS' },
  { name: 'Dairy, Butter & Cake Mixes', emoji: '🧈', description: 'Butter, cocoa powder, premixes & essence', superGroupId: 'BAKING_PANTRY', storeSection: 'INGREDIENTS' },
  { name: 'Baking Ingredients & Additives', emoji: '🧪', description: 'Gelatin, CMC, emulsifier, bread crumbs & compound', superGroupId: 'BAKING_PANTRY', storeSection: 'INGREDIENTS' },
  { name: 'Fruit Crushes & Spreads', emoji: '🍓', description: 'Fruit crushes, Biscoff spread & Nutella', superGroupId: 'BAKING_PANTRY', storeSection: 'INGREDIENTS' },
  { name: 'Cake Filling & Flavours', emoji: '🍯', description: 'Pineapple slices, jams, fillings, vanilla & ganache', superGroupId: 'BAKING_PANTRY', storeSection: 'INGREDIENTS' },
  { name: 'Cake Gels & Flavour Gels', emoji: '✨', description: 'Neutral, white, chocolate & fruit flavgels', superGroupId: 'BAKING_PANTRY', storeSection: 'INGREDIENTS' },
  { name: 'Savoury Seasonings', emoji: '🌿', description: 'Oregano & chilli flakes for savoury items', superGroupId: 'BAKING_PANTRY', storeSection: 'INGREDIENTS' },

  // ── 2. Chocolate, Fondant, Colours & Cake Decor ──
  { name: 'Chocolate & Biscuit Toppings', emoji: '🍫', description: 'Milk/dark/white chocolate, chips, dice & wafers', superGroupId: 'DECOR_TOPPERS', storeSection: 'INGREDIENTS' },
  { name: 'Cake Toppings & Decorations', emoji: '🌰', description: 'Sauces, dry fruits, tutti frutti & silver leaf', superGroupId: 'DECOR_TOPPERS', storeSection: 'INGREDIENTS' },
  { name: 'Fondant & Food Colours', emoji: '🎨', description: 'Fondants, phus-phus shimmer powders, liquid colours & glitter', superGroupId: 'DECOR_TOPPERS', storeSection: 'INGREDIENTS' },
  { name: 'Cake Decoration Materials', emoji: '🌟', description: 'Edible glue, wafer paper, gold dust, curls & decor sheets', superGroupId: 'DECOR_TOPPERS', storeSection: 'INGREDIENTS' },
  { name: 'Cake Message Toppers', emoji: '🎂', description: 'Birthday, anniversary, engagement & wedding acrylic toppers', superGroupId: 'DECOR_TOPPERS', storeSection: 'PARTY_SHOP' },
  { name: 'Cake Support Items', emoji: '🏛️', description: 'Pillars, pipes, GI wire, spacers & thermocol dummies', superGroupId: 'DECOR_TOPPERS', storeSection: 'PARTY_SHOP' },
  { name: 'Ribbons & Decorative Lace', emoji: '🎀', description: 'Colour ribbons, golden lace & silver lace', superGroupId: 'DECOR_TOPPERS', storeSection: 'PARTY_SHOP' },
  { name: 'Cake Toys & Dolls', emoji: '🧸', description: 'Character toppers, cars, dolls & fairy figures', superGroupId: 'DECOR_TOPPERS', storeSection: 'PARTY_SHOP' },

  // ── 3. Counter Bakes, Chocolates & Party Shop ──
  { name: 'Ready-made Cakes & Bakery Items', emoji: '🧁', description: 'Brownies, macarons, tea cakes, mawa cakes, cupcakes & pastries', superGroupId: 'COUNTER_PARTY', storeSection: 'READY_COUNTER' },
  { name: 'Cookies & Biscuits (Ready to Sell)', emoji: '🍪', description: 'Biscuits, Nankhatai, butter/jeera & flavoured cookies', superGroupId: 'COUNTER_PARTY', storeSection: 'READY_COUNTER' },
  { name: 'Savoury Bakery Items', emoji: '🥖', description: 'Breads, Bun, Pizza, garlic bread, khari, toast & kulcha', superGroupId: 'COUNTER_PARTY', storeSection: 'READY_COUNTER' },
  { name: 'Pizza Bases', emoji: '🍕', description: '6", 8", 10" & 12" pizza bases', superGroupId: 'COUNTER_PARTY', storeSection: 'INGREDIENTS' },
  { name: 'Branded Chocolates & Biscuits', emoji: '🍬', description: 'Ferrero Rocher, Dairy Milk/Silk, KitKat, Oreo & snacks', superGroupId: 'COUNTER_PARTY', storeSection: 'READY_COUNTER' },
  { name: 'Party Decoration Items', emoji: '🎉', description: 'Party poppers, sprays, balloons, butterflies, knives & sparklers', superGroupId: 'COUNTER_PARTY', storeSection: 'PARTY_SHOP' },
  { name: 'Number Candles', emoji: '🕯️', description: 'Colourful (₹20) & Golden (₹40) 0–9 number candles', superGroupId: 'COUNTER_PARTY', storeSection: 'PARTY_SHOP' },
  { name: 'Birthday Caps & Crowns', emoji: '👑', description: 'Birthday caps & ₹50–₹300 crowns', superGroupId: 'COUNTER_PARTY', storeSection: 'PARTY_SHOP' },
  { name: 'Party Sashes', emoji: '🎗️', description: 'Birthday, anniversary, bride-to-be & retirement sashes', superGroupId: 'COUNTER_PARTY', storeSection: 'PARTY_SHOP' },

  // ── 4. Packaging, Kitchen Tools & Shop Supplies ──
  { name: 'Cake Boards & Cake Boxes', emoji: '📦', description: '100g to 5kg cake boards & cake boxes', superGroupId: 'PACKAGING_TOOLS', storeSection: 'PACKAGING' },
  { name: 'Gift, Cookie & Printing Packaging', emoji: '🎁', description: 'Cookie/flower/acrylic boxes, poly bags, butter/sugar sheets & ink', superGroupId: 'PACKAGING_TOOLS', storeSection: 'PACKAGING' },
  { name: 'Cake & Food Packaging', emoji: '🥡', description: 'Drums, window/cupcake/pastry boxes, gloves, foil & cling film', superGroupId: 'PACKAGING_TOOLS', storeSection: 'PACKAGING' },
  { name: 'Dessert & Pastry Mixes', emoji: '🍮', description: 'Tiramisu, brownie, cheesecake, mousse mixes, cups & cones', superGroupId: 'PACKAGING_TOOLS', storeSection: 'INGREDIENTS' },
  { name: 'Cake Making Tools & Consumables', emoji: '🛠️', description: 'Piping bags, nozzles, spatulas, turntables, moulds & scales', superGroupId: 'PACKAGING_TOOLS', storeSection: 'PACKAGING' },
  { name: 'Reusable Equipment & Assets', emoji: '⚙️', description: 'Hand mixer, baking trays, tins, thermometers & knives', superGroupId: 'PACKAGING_TOOLS', storeSection: 'PACKAGING' },
  { name: 'Shop Consumables', emoji: '🧼', description: 'Tissues, napkins, garbage bags, cleaners, hair nets & aprons', superGroupId: 'PACKAGING_TOOLS', storeSection: 'PACKAGING' },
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
      storeSection: 'PACKAGING',
    }
  );
}

export function getCategorySection(categoryName: string): InventoryStoreSection {
  return getCategoryMeta(categoryName).storeSection;
}

export function getSectionMeta(sectionId: InventoryStoreSection): StoreSectionMeta {
  return INVENTORY_STORE_SECTIONS.find((s) => s.id === sectionId) || INVENTORY_STORE_SECTIONS[0];
}

