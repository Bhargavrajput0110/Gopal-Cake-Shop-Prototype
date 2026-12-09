"use client";

import React, { useState, useEffect } from "react";
import { SearchNormal1, Edit2, Trash, AddCircle } from "iconsax-react";
import {
  INVENTORY_SUPER_GROUPS,
  INVENTORY_CATEGORY_META,
  INVENTORY_STORE_SECTIONS,
  RAW_CATEGORY_ORDER,
  getCategoryMeta,
  getCategorySection,
  getSectionMeta,
  type InventoryStoreSection,
} from "@/lib/inventory/inventory-categories";

export interface RawInventoryItem {
  id: string;
  name: string;
  category: string;
  subCategory?: string | null;
  variantLabel?: string | null;
  currentStock: number;
  unit: string;
  minAlertLevel: number;
  costPerUnit: number;
  sellingPrice?: number | null;
  notes?: string | null;
  bestBeforeDate?: string | null;
  branch?: { id: string; name: string; code: string } | null;
}

type StockStatusFilter = "ALL" | "IN_STOCK" | "ZERO" | "LOW_ACTIVE";
type ExplorerViewMode = "CARDS" | "SHEET";

interface RawInventoryExplorerProps {
  items: RawInventoryItem[];
  sectionScope?: InventoryStoreSection;
  onSwitchSection?: (section: InventoryStoreSection) => void;
  prepItemsCount: number;
  canPrep: boolean;
  canRaw: boolean;
  canEditDelete: boolean;
  isSales: boolean;
  branches: { id: string; name: string; code: string }[];
  selectedBranch: string;
  onBranchChange: (branchId: string) => void;
  userBranchName?: string;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  showExpiredOnly: boolean;
  onToggleExpired: () => void;
  expiredCount: number;
  selectedCategory: string;
  onSelectCategory: (cat: string) => void;
  onOpenPrepTab: () => void;
  onOpenPurchaseBill?: () => void;
  onOpenTransferModal?: () => void;
  onOpenAddModal: (defaultCategory?: string, defaultSubGroup?: string) => void;
  onOpenEditModal: (item: RawInventoryItem) => void;
  onDeleteItem: (id: string, name: string) => void;
  onQuickAdjust: (id: string, adjustmentQty: number, operation: "ADD" | "SUBTRACT") => Promise<boolean | void>;
  onSetExactStock: (id: string, exactStock: number) => Promise<boolean>;
  onOpenCustomQty: (item: RawInventoryItem) => void;
  isItemExpired: (dateStr?: string | null) => boolean;
  formatDateShort: (dateStr: string) => string;
}

export default function RawInventoryExplorer({
  items,
  sectionScope,
  onSwitchSection,
  prepItemsCount,
  canPrep,
  canRaw,
  canEditDelete,
  isSales,
  branches,
  selectedBranch,
  onBranchChange,
  userBranchName,
  searchQuery,
  onSearchChange,
  showExpiredOnly,
  onToggleExpired,
  expiredCount,
  selectedCategory,
  onSelectCategory,
  onOpenPrepTab,
  onOpenPurchaseBill,
  onOpenTransferModal,
  onOpenAddModal,
  onOpenEditModal,
  onDeleteItem,
  onQuickAdjust,
  onSetExactStock,
  onOpenCustomQty,
  isItemExpired,
  formatDateShort,
}: RawInventoryExplorerProps) {
  const [selectedSubGroup, setSelectedSubGroup] = useState<string>("ALL");
  const [stockFilter, setStockFilter] = useState<StockStatusFilter>("ALL");
  const [browseAllItems, setBrowseAllItems] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<ExplorerViewMode>("CARDS");

  // Inline card editor state & sheet draft state
  const [editingStockId, setEditingStockId] = useState<string | null>(null);
  const [inlineCardDraft, setInlineCardDraft] = useState<string>("");
  const [sheetDrafts, setSheetDrafts] = useState<Record<string, string>>({});
  const [savingIds, setSavingIds] = useState<Record<string, boolean>>({});
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setSelectedSubGroup("ALL");
    setStockFilter("ALL");
    setBrowseAllItems(false);
    onSelectCategory("ALL");
  }, [sectionScope]); // eslint-disable-line react-hooks/exhaustive-deps

  const sectionMeta = sectionScope ? getSectionMeta(sectionScope) : null;

  const scopedItems = React.useMemo(() => {
    if (!sectionScope) return items;
    return items.filter((r) => getCategorySection(r.category) === sectionScope);
  }, [items, sectionScope]);

  const otherSectionSearchHits = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!sectionScope || !q) return [];
    const hits: { section: typeof INVENTORY_STORE_SECTIONS[number]; count: number }[] = [];
    for (const sec of INVENTORY_STORE_SECTIONS) {
      if (sec.id === sectionScope) continue;
      const count = items.filter(
        (r) =>
          getCategorySection(r.category) === sec.id &&
          (r.name.toLowerCase().includes(q) ||
            r.category.toLowerCase().includes(q) ||
            (r.subCategory && r.subCategory.toLowerCase().includes(q)))
      ).length;
      if (count > 0) hits.push({ section: sec, count });
    }
    return hits;
  }, [items, sectionScope, searchQuery]);

  const selectCategory = (cat: string) => {
    onSelectCategory(cat);
    setSelectedSubGroup("ALL");
    if (cat !== "ALL") {
      setBrowseAllItems(false);
    }
  };

  const resetToIndex = () => {
    onSelectCategory("ALL");
    setSelectedSubGroup("ALL");
    setBrowseAllItems(false);
    setStockFilter("ALL");
    onSearchChange("");
    if (showExpiredOnly) onToggleExpired();
  };

  const markJustSaved = (id: string) => {
    setSavedIds((prev) => ({ ...prev, [id]: true }));
    setTimeout(() => {
      setSavedIds((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }, 1800);
  };

  const commitExactStock = async (id: string, rawVal: string) => {
    const parsed = Number(rawVal);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    setSavingIds((prev) => ({ ...prev, [id]: true }));
    try {
      const ok = await onSetExactStock(id, parsed);
      if (ok) {
        setEditingStockId(null);
        setSheetDrafts((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        markJustSaved(id);
      }
    } finally {
      setSavingIds((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  };

  const runQuickStep = async (id: string, delta: number, op: "ADD" | "SUBTRACT") => {
    setSavingIds((prev) => ({ ...prev, [id]: true }));
    try {
      const ok = await onQuickAdjust(id, delta, op);
      if (ok !== false) {
        markJustSaved(id);
      }
    } finally {
      setSavingIds((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  };

  // Category metrics memo
  const categoryStats = React.useMemo(() => {
    const map: Record<
      string,
      { total: number; stocked: number; lowActive: number; zeroCount: number; subGroups: Set<string> }
    > = {};
    for (const r of scopedItems) {
      const cat = r.category || "Uncategorized";
      if (!map[cat]) {
        map[cat] = { total: 0, stocked: 0, lowActive: 0, zeroCount: 0, subGroups: new Set() };
      }
      const stock = Number(r.currentStock);
      const alert = Number(r.minAlertLevel);
      map[cat].total += 1;
      if (stock > 0) map[cat].stocked += 1;
      else map[cat].zeroCount += 1;
      if (stock > 0 && stock <= alert) map[cat].lowActive += 1;
      if (r.subCategory && r.subCategory !== "General") {
        map[cat].subGroups.add(r.subCategory);
      }
    }
    return map;
  }, [scopedItems]);

  const orderedCategoryCounts = React.useMemo(() => {
    const counts: Record<string, number> = { ALL: scopedItems.length };
    for (const cat of RAW_CATEGORY_ORDER) {
      if (categoryStats[cat]) counts[cat] = categoryStats[cat].total;
    }
    for (const [cat, stat] of Object.entries(categoryStats)) {
      if (!(cat in counts)) counts[cat] = stat.total;
    }
    return counts;
  }, [scopedItems.length, categoryStats]);

  const customCategories = React.useMemo(() => {
    const standard = new Set(INVENTORY_CATEGORY_META.map((c) => c.name));
    return Object.keys(categoryStats).filter((cat) => !standard.has(cat));
  }, [categoryStats]);

  const overallCounts = React.useMemo(() => {
    let stocked = 0;
    let zero = 0;
    let lowActive = 0;
    for (const r of scopedItems) {
      const stock = Number(r.currentStock);
      const alert = Number(r.minAlertLevel);
      if (stock > 0) {
        stocked += 1;
        if (stock <= alert) lowActive += 1;
      } else {
        zero += 1;
      }
    }
    return {
      total: scopedItems.length,
      categories: Object.keys(categoryStats).length,
      stocked,
      zero,
      lowActive,
    };
  }, [scopedItems, categoryStats]);

  const subGroupCounts = React.useMemo(() => {
    if (selectedCategory === "ALL") return {} as Record<string, number>;
    const inCat = scopedItems.filter((r) => (r.category || "Uncategorized") === selectedCategory);
    const counts: Record<string, number> = { ALL: inCat.length };
    for (const r of inCat) {
      const sg = r.subCategory?.trim() || "General";
      counts[sg] = (counts[sg] || 0) + 1;
    }
    return counts;
  }, [scopedItems, selectedCategory]);

  const filteredItems = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedItems.filter((r) => {
      if (selectedCategory !== "ALL" && r.category !== selectedCategory) return false;
      if (selectedCategory !== "ALL" && selectedSubGroup !== "ALL") {
        if ((r.subCategory?.trim() || "General") !== selectedSubGroup) return false;
      }
      if (showExpiredOnly && !isItemExpired(r.bestBeforeDate)) return false;

      const stock = Number(r.currentStock);
      const alert = Number(r.minAlertLevel);
      if (stockFilter === "IN_STOCK" && stock <= 0) return false;
      if (stockFilter === "ZERO" && stock > 0) return false;
      if (stockFilter === "LOW_ACTIVE" && !(stock > 0 && stock <= alert)) return false;

      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        (r.subCategory && r.subCategory.toLowerCase().includes(q)) ||
        (r.variantLabel && r.variantLabel.toLowerCase().includes(q)) ||
        (r.notes && r.notes.toLowerCase().includes(q))
      );
    });
  }, [scopedItems, selectedCategory, selectedSubGroup, showExpiredOnly, stockFilter, searchQuery, isItemExpired]);

  const isShowingIndex =
    selectedCategory === "ALL" &&
    !browseAllItems &&
    stockFilter === "ALL" &&
    !showExpiredOnly &&
    !searchQuery.trim();

  const selectedMeta = selectedCategory !== "ALL" ? getCategoryMeta(selectedCategory) : null;
  const subGroupEntries = Object.entries(subGroupCounts).filter(([k]) => k !== "ALL");
  const showSubGroupBar =
    selectedCategory !== "ALL" &&
    (subGroupEntries.length > 1 || (subGroupEntries.length === 1 && subGroupEntries[0][0] !== "General"));

  const canModifyStock = canRaw || canEditDelete;

  return (
    <div className="space-y-5">
      {/* ── UNIFIED STORE INVENTORY HERO & COMMAND BAR ── */}
      <div className="rounded-3xl bg-card border border-[#E8D5C4] dark:border-zinc-800 shadow-sm overflow-hidden">
        <div className="p-4 sm:p-5 bg-gradient-to-br from-[#FFF9F2] via-white to-[#FDF2F6] dark:from-zinc-900 dark:via-zinc-900 dark:to-rose-950/20 space-y-4">
          {/* Top Title Row */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="space-y-1">
              {selectedMeta ? (
                <div className="flex items-center gap-2.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => selectCategory("ALL")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-800 border border-[#E8D5C4] dark:border-zinc-700 hover:border-[var(--brand-deep-rose)] text-foreground text-xs font-bold shadow-xs transition-all active:scale-95"
                  >
                    <span>←</span>
                    <span>All Categories</span>
                  </button>
                  <div className="flex items-center gap-2">
                    <span className="w-9 h-9 rounded-xl bg-white dark:bg-zinc-800 border border-[#E8D5C4] dark:border-zinc-700 flex items-center justify-center text-lg shadow-xs">
                      {selectedMeta.emoji}
                    </span>
                    <div>
                      <h2 className="font-black text-base sm:text-lg text-foreground leading-tight">
                        {selectedMeta.name}
                      </h2>
                      <p className="text-[11px] text-muted-foreground">{selectedMeta.description}</p>
                    </div>
                  </div>
                </div>
              ) : (
                <div>
                  <h2 className="font-black text-base sm:text-lg text-foreground flex items-center gap-2">
                    <span className="w-8 h-8 rounded-xl bg-[var(--brand-deep-rose)]/10 text-[var(--brand-deep-rose)] flex items-center justify-center text-base">
                      {sectionMeta?.emoji || "📦"}
                    </span>
                    <span>{sectionMeta?.title || "Store Inventory Explorer"}</span>
                  </h2>
                  <p className="text-xs text-muted-foreground mt-1">
                    {sectionMeta?.description ||
                      "Tap any category to check or update quantities, or use Fast Sheet to count many items quickly."}
                  </p>
                </div>
              )}
            </div>

            {canRaw && (
              <div className="grid grid-cols-3 sm:flex sm:items-center gap-2 shrink-0">
                {onOpenTransferModal && (
                  <button
                    type="button"
                    onClick={onOpenTransferModal}
                    className="inline-flex items-center justify-center gap-1 px-2.5 sm:px-3.5 py-2.5 rounded-2xl bg-white dark:bg-zinc-800 hover:bg-[#FAF5EE] text-foreground border border-[#E8D5C4] dark:border-zinc-700 hover:border-[var(--brand-deep-rose)] font-bold text-[11px] sm:text-xs shadow-xs transition-all active:scale-95"
                    title="Send stock from Central Warehouse (Warasiya) or between branches"
                  >
                    <span>🚚</span>
                    <span>Send Stock</span>
                  </button>
                )}
                {onOpenPurchaseBill && (
                  <button
                    type="button"
                    onClick={onOpenPurchaseBill}
                    className="inline-flex items-center justify-center gap-1 px-2.5 sm:px-3.5 py-2.5 rounded-2xl bg-white dark:bg-zinc-800 hover:bg-[#FAF5EE] text-foreground border border-[#E8D5C4] dark:border-zinc-700 hover:border-[var(--brand-deep-rose)] font-bold text-[11px] sm:text-xs shadow-xs transition-all active:scale-95"
                    title="Enter vendor purchase bill and add items straight to any branch"
                  >
                    <span>🧾</span>
                    <span>Add Bill</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    onOpenAddModal(
                      selectedCategory !== "ALL"
                        ? selectedCategory
                        : sectionMeta?.defaultCategory,
                      selectedSubGroup !== "ALL" ? selectedSubGroup : undefined
                    )
                  }
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-4 py-2.5 rounded-2xl bg-[var(--brand-deep-rose)] hover:bg-[#882450] text-white font-bold text-[11px] sm:text-xs shadow-md shadow-[var(--brand-deep-rose)]/20 transition-all active:scale-95 shrink-0"
                >
                  <AddCircle size={16} variant="Bold" color="currentColor" />
                  <span>
                    {selectedCategory !== "ALL" ? "Add Here" : "New Item"}
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Interactive Status Pills (Filter everything with 1 tap) */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={resetToIndex}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${
                isShowingIndex
                  ? "bg-[var(--brand-deep-rose)] text-white border-[var(--brand-deep-rose)] shadow-xs"
                  : "bg-white dark:bg-zinc-800/90 text-foreground border-[#E8D5C4] dark:border-zinc-700 hover:border-[var(--brand-deep-rose)]"
              }`}
            >
              <span>📁</span>
              <span>{overallCounts.categories} Categories</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStockFilter("ALL");
                setBrowseAllItems(true);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${
                !isShowingIndex && stockFilter === "ALL" && selectedCategory === "ALL"
                  ? "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100 shadow-xs"
                  : "bg-white dark:bg-zinc-800/90 text-foreground border-[#E8D5C4] dark:border-zinc-700 hover:bg-[#FAF5EE]"
              }`}
            >
              <span>📋</span>
              <span>All ({overallCounts.total})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStockFilter((prev) => (prev === "IN_STOCK" ? "ALL" : "IN_STOCK"));
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${
                stockFilter === "IN_STOCK"
                  ? "bg-emerald-600 text-white border-emerald-600 shadow-xs"
                  : "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60 hover:bg-emerald-100"
              }`}
            >
              <span>✅</span>
              <span>In Stock ({overallCounts.stocked})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStockFilter((prev) => (prev === "ZERO" ? "ALL" : "ZERO"));
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${
                stockFilter === "ZERO"
                  ? "bg-amber-600 text-white border-amber-600 shadow-xs"
                  : "bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60 hover:bg-amber-100"
              }`}
              title="Items with 0 stock waiting to be counted"
            >
              <span>📝</span>
              <span>Empty / 0 ({overallCounts.zero})</span>
            </button>

            {overallCounts.lowActive > 0 && (
              <button
                type="button"
                onClick={() => {
                  setStockFilter((prev) => (prev === "LOW_ACTIVE" ? "ALL" : "LOW_ACTIVE"));
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${
                  stockFilter === "LOW_ACTIVE"
                    ? "bg-rose-600 text-white border-rose-600 shadow-xs"
                    : "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60 hover:bg-rose-100"
                }`}
              >
                <span>⚠️</span>
                <span>Low Stock ({overallCounts.lowActive})</span>
              </button>
            )}
          </div>
        </div>

        {/* Search + Outlet + View Mode Bar */}
        <div className="px-4 sm:px-5 py-3 bg-[#FAF5EE] dark:bg-zinc-900/80 border-t border-[#E8D5C4]/70 dark:border-zinc-800 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          {/* Search Bar */}
          <div className="relative flex-1 max-w-xl">
            <SearchNormal1
              size={16}
              color="currentColor"
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <input
              type="text"
              placeholder={
                sectionScope === "INGREDIENTS"
                  ? "Search raw ingredients (Maida, Butter, Biscoff, Cream...)"
                  : sectionScope === "PARTY_SHOP"
                  ? "Search candles, balloons, toppers, crowns..."
                  : sectionScope === "PACKAGING"
                  ? "Search boxes, cake boards, bags, piping nozzles..."
                  : sectionScope === "READY_COUNTER"
                  ? "Search brownies, cookies, khari, Dairy Milk..."
                  : "Search items..."
              }
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              className="w-full pl-10 pr-9 py-2.5 bg-white dark:bg-zinc-950 border border-[#E8D5C4] dark:border-zinc-700 rounded-2xl text-xs sm:text-sm font-medium text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-[var(--brand-deep-rose)] focus:ring-2 focus:ring-[var(--brand-deep-rose)]/15 transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-stone-100 dark:bg-zinc-800 hover:bg-stone-200 text-xs font-bold text-muted-foreground flex items-center justify-center"
                title="Clear search"
              >
                ✕
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Branch Selector */}
            {isSales ? (
              <span className="px-3 py-2 rounded-xl bg-white dark:bg-zinc-800 border border-[#E8D5C4] dark:border-zinc-700 text-xs font-bold text-foreground">
                📍 {userBranchName || "Assigned Branch"}
              </span>
            ) : (
              <select
                value={selectedBranch}
                onChange={(e) => onBranchChange(e.target.value)}
                className="px-3 py-2 bg-white dark:bg-zinc-950 border border-[#E8D5C4] dark:border-zinc-700 rounded-xl text-xs font-bold text-foreground focus:outline-none focus:border-[var(--brand-deep-rose)]"
              >
                <option value="ALL">🏢 All Branches &amp; Warehouse</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    📍 {b.name} ({b.code})
                  </option>
                ))}
              </select>
            )}

            {/* Cards vs Fast Sheet Toggle */}
            <div className="inline-flex rounded-xl bg-white dark:bg-zinc-950 p-1 border border-[#E8D5C4] dark:border-zinc-700 shadow-xs">
              <button
                type="button"
                onClick={() => {
                  setViewMode("CARDS");
                  if (isShowingIndex) setBrowseAllItems(true);
                }}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all ${
                  !isShowingIndex && viewMode === "CARDS"
                    ? "bg-[var(--brand-deep-rose)] text-white shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                title="Visual cards with quick +/- steppers"
              >
                🗂️ Cards
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewMode("SHEET");
                  if (isShowingIndex) setBrowseAllItems(true);
                }}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all ${
                  !isShowingIndex && viewMode === "SHEET"
                    ? "bg-[var(--brand-deep-rose)] text-white shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                title="Excel-style table to type stock numbers row by row"
              >
                📊 Fast Sheet
              </button>
            </div>

            {expiredCount > 0 && (
              <button
                type="button"
                onClick={onToggleExpired}
                className={`px-3 py-2 rounded-xl text-[11px] font-bold border transition-all ${
                  showExpiredOnly
                    ? "bg-rose-600 text-white border-rose-600 shadow-xs"
                    : "bg-white dark:bg-zinc-950 text-rose-600 border-rose-200 dark:border-rose-800 hover:bg-rose-50"
                }`}
              >
                ⛔ Expired ({expiredCount})
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── VIEW A: CLICKABLE CATEGORY INDEX ── */}
      {isShowingIndex ? (
        <div className="space-y-6">
          {/* Compact link to Prepared Kitchen Sponges & Creams only inside Raw Ingredients */}
          {canPrep && (!sectionScope || sectionScope === "INGREDIENTS") && (
            <button
              type="button"
              onClick={onOpenPrepTab}
              className="w-full text-left px-4 py-3 rounded-2xl border border-amber-200 dark:border-amber-800/60 bg-gradient-to-r from-[#FFF9ED] to-white dark:from-amber-950/30 dark:to-zinc-900 hover:border-amber-400 transition-all shadow-xs flex items-center justify-between gap-2 group"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-lg shrink-0">🥣</span>
                <div className="min-w-0">
                  <span className="font-bold text-xs sm:text-sm text-foreground">
                    Looking for ready Sponges, Buns &amp; Creams ({prepItemsCount})?
                  </span>
                </div>
              </div>
              <span className="px-3 py-1 rounded-xl bg-amber-600 text-white font-bold text-[11px] shrink-0 group-hover:bg-amber-700">
                Open Sponges &amp; Creams →
              </span>
            </button>
          )}

          {/* Scoped Operational Sections */}
          {INVENTORY_SUPER_GROUPS.map((group) => {
            const groupCats = INVENTORY_CATEGORY_META.filter(
              (c) =>
                (!sectionScope || c.storeSection === sectionScope) &&
                c.superGroupId === group.id &&
                (categoryStats[c.name]?.total ?? 0) > 0
            );
            if (groupCats.length === 0) return null;

            const groupTotal = groupCats.reduce((sum, c) => sum + (categoryStats[c.name]?.total ?? 0), 0);
            const groupStocked = groupCats.reduce((sum, c) => sum + (categoryStats[c.name]?.stocked ?? 0), 0);

            return (
              <section key={group.id} className="space-y-3.5">
                <div
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 pl-3 border-l-4 ${group.stripClass}`}
                >
                  <div className="flex items-center gap-2.5">
                    <span className="text-xl">{group.emoji}</span>
                    <div>
                      <h3 className="font-black text-sm sm:text-base text-foreground">{group.title}</h3>
                      <p className="text-xs text-muted-foreground">{group.subtitle}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 self-start sm:self-center">
                    <span className={`text-[11px] font-bold px-3 py-1 rounded-full border ${group.badgeClass}`}>
                      {groupCats.length} Categories · {groupTotal} Items
                      {groupStocked > 0 ? ` · ${groupStocked} In Stock` : ""}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
                  {groupCats.map((catMeta) => {
                    const stat = categoryStats[catMeta.name] || {
                      total: 0,
                      stocked: 0,
                      lowActive: 0,
                      zeroCount: 0,
                      subGroups: new Set<string>(),
                    };
                    const previewGroups = Array.from(stat.subGroups).slice(0, 3);
                    const pct = stat.total > 0 ? Math.round((stat.stocked / stat.total) * 100) : 0;

                    return (
                      <button
                        key={catMeta.name}
                        type="button"
                        onClick={() => selectCategory(catMeta.name)}
                        className={`text-left p-4 rounded-2xl bg-card border shadow-xs hover:shadow-md hover:-translate-y-0.5 transition-all flex flex-col justify-between gap-3.5 group active:scale-[0.99] ${group.cardAccentClass}`}
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <span
                              className={`w-11 h-11 rounded-2xl border flex items-center justify-center text-xl shrink-0 ${group.iconBgClass}`}
                            >
                              {catMeta.emoji}
                            </span>
                            <span className="text-[11px] font-black px-2.5 py-1 rounded-full bg-[#FAF5EE] dark:bg-zinc-800 text-foreground border border-[#E8D5C4]/90 dark:border-zinc-700">
                              {stat.total} {stat.total === 1 ? "item" : "items"}
                            </span>
                          </div>
                          <div>
                            <h4 className="font-black text-sm text-foreground group-hover:text-[var(--brand-deep-rose)] transition-colors leading-snug">
                              {catMeta.name}
                            </h4>
                            <p className="text-[11px] text-muted-foreground mt-1 line-clamp-2 leading-relaxed">
                              {catMeta.description}
                            </p>
                          </div>
                        </div>

                        <div className="space-y-2.5 pt-2.5 border-t border-[#E8D5C4]/60 dark:border-zinc-800">
                          {previewGroups.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {previewGroups.map((sg) => (
                                <span
                                  key={sg}
                                  className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-[#F7F1EB] dark:bg-zinc-800 text-[#5C443B] dark:text-zinc-300"
                                >
                                  {sg}
                                </span>
                              ))}
                              {stat.subGroups.size > 3 && (
                                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-[#F7F1EB] dark:bg-zinc-800 text-muted-foreground">
                                  +{stat.subGroups.size - 3}
                                </span>
                              )}
                            </div>
                          )}

                          {/* Mini Progress Bar */}
                          <div className="w-full h-1.5 rounded-full bg-[#F3E9DD] dark:bg-zinc-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                stat.stocked > 0 ? group.progressBarClass : "bg-transparent"
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {stat.stocked > 0 ? (
                                <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                                  ✓ {stat.stocked}/{stat.total} stocked
                                </span>
                              ) : (
                                <span className="text-[10px] font-semibold text-muted-foreground">
                                  Tap to update count
                                </span>
                              )}
                              {stat.lowActive > 0 && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300">
                                  ⚠️ {stat.lowActive} low
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] font-black text-[var(--brand-deep-rose)] group-hover:translate-x-0.5 transition-transform">
                              Open →
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}

          {/* Any Custom Categories Created Manually */}
          {customCategories.length > 0 && (
            <section className="space-y-3">
              <div className="pl-3 border-l-4 border-zinc-400">
                <h3 className="font-black text-sm text-foreground">📋 Custom Categories</h3>
                <p className="text-xs text-muted-foreground">Additional categories added manually</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {customCategories.map((cat) => {
                  const stat = categoryStats[cat];
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => selectCategory(cat)}
                      className="text-left p-4 rounded-2xl bg-card border border-[#E8D5C4] dark:border-zinc-800 hover:border-[var(--brand-deep-rose)] shadow-xs hover:shadow-md transition-all flex items-center justify-between gap-3"
                    >
                      <div>
                        <h4 className="font-black text-sm text-foreground">{cat}</h4>
                        <span className="text-xs text-muted-foreground">{stat?.total ?? 0} items</span>
                      </div>
                      <span className="text-xs font-black text-[var(--brand-deep-rose)]">Open →</span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      ) : (
        /* ── VIEW B: ITEMS VIEW (CARDS OR EXCEL FAST SHEET) ── */
        <div className="space-y-3.5">
          {/* Quick Category Switcher Strip */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
            {Object.entries(orderedCategoryCounts).map(([cat, count]) => {
              const meta = cat !== "ALL" ? getCategoryMeta(cat) : null;
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => selectCategory(cat)}
                  className={`px-3 py-1.5 rounded-xl font-bold text-xs whitespace-nowrap transition-all shrink-0 border flex items-center gap-1.5 ${
                    active
                      ? "bg-[var(--brand-deep-rose)] text-white border-[var(--brand-deep-rose)] shadow-xs"
                      : "bg-white dark:bg-zinc-900 text-muted-foreground border-[#E8D5C4] dark:border-zinc-800 hover:text-foreground hover:border-[var(--brand-deep-rose)]/50"
                  }`}
                >
                  <span>{cat === "ALL" ? "All Categories" : `${meta?.emoji || "📦"} ${cat}`}</span>
                  <span className="opacity-75 text-[10px]">({count})</span>
                </button>
              );
            })}
          </div>

          {/* Item Group Pills when inside a category */}
          {showSubGroupBar && (
            <div className="flex items-center gap-1.5 flex-wrap p-3 rounded-2xl bg-[#FAF5EE] dark:bg-zinc-900/70 border border-[#E8D5C4]/80 dark:border-zinc-800">
              <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground px-1">
                Item Group:
              </span>
              {Object.entries(subGroupCounts).map(([sg, count]) => (
                <button
                  key={sg}
                  type="button"
                  onClick={() => setSelectedSubGroup(sg)}
                  className={`px-3 py-1 rounded-xl font-bold text-[11px] transition-all border ${
                    selectedSubGroup === sg
                      ? "bg-[var(--brand-deep-rose)] text-white border-[var(--brand-deep-rose)] shadow-xs"
                      : "bg-white dark:bg-zinc-800 text-foreground border-[#E8D5C4] dark:border-zinc-700 hover:border-[var(--brand-deep-rose)]"
                  }`}
                >
                  {sg === "ALL" ? `All (${count})` : `${sg} (${count})`}
                </button>
              ))}
            </div>
          )}

          {/* Result Status Line */}
          <div className="flex items-center justify-between text-xs text-muted-foreground px-1 flex-wrap gap-2">
            <span>
              Showing <strong className="text-foreground">{filteredItems.length}</strong>{" "}
              {filteredItems.length === 1 ? "item" : "items"}
              {searchQuery.trim() ? ` for "${searchQuery.trim()}"` : ""}
              {stockFilter === "IN_STOCK" ? " · In Stock only" : ""}
              {stockFilter === "ZERO" ? " · Needs Stock Count (0)" : ""}
              {stockFilter === "LOW_ACTIVE" ? " · Low Stock Alert" : ""}
            </span>
            <button
              type="button"
              onClick={resetToIndex}
              className="text-[var(--brand-deep-rose)] font-bold hover:underline"
            >
              ← Back to All Categories
            </button>
          </div>

          {filteredItems.length === 0 ? (
            <div className="p-8 sm:p-10 rounded-3xl bg-card border border-[#E8D5C4] dark:border-zinc-800 text-center space-y-3">
              <div className="text-3xl">🔍</div>
              <div>
                <p className="font-bold text-sm text-foreground">
                  No items match in {sectionMeta?.tabLabel || "this tab"}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  Try clearing your search, switching back to categories, or check other tabs below.
                </p>
              </div>
              {otherSectionSearchHits.length > 0 && onSwitchSection && (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {otherSectionSearchHits.map(({ section, count }) => (
                    <button
                      key={section.id}
                      type="button"
                      onClick={() => onSwitchSection(section.id)}
                      className="px-3.5 py-2 rounded-xl bg-[#FAF5EE] dark:bg-zinc-800 hover:border-[var(--brand-deep-rose)] border border-[#E8D5C4] dark:border-zinc-700 text-xs font-bold text-foreground shadow-xs"
                    >
                      Found {count} in {section.emoji} {section.tabLabel} →
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={resetToIndex}
                className="px-4 py-2 rounded-xl bg-[var(--brand-deep-rose)] text-white font-bold text-xs shadow-xs"
              >
                Show All Categories
              </button>
            </div>
          ) : viewMode === "SHEET" ? (
            /* ── EXCEL-LIKE FAST COUNT SHEET VIEW ── */
            <div className="rounded-3xl bg-card border border-[#E8D5C4] dark:border-zinc-800 shadow-sm overflow-hidden">
              <div className="px-4 py-2.5 bg-[#FAF5EE] dark:bg-zinc-900 border-b border-[#E8D5C4] dark:border-zinc-800 flex items-center justify-between text-[11px] text-muted-foreground">
                <span>
                  💡 <strong>Fast Count Tip:</strong> Type any stock quantity and press{" "}
                  <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-zinc-800 border border-[#E8D5C4] dark:border-zinc-700 font-mono text-[10px]">
                    Enter
                  </kbd>{" "}
                  or click <strong>Save ✓</strong> — changes save immediately without leaving the page.
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#FDF8F2] dark:bg-zinc-900/90 border-b border-[#E8D5C4] dark:border-zinc-800 text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                      <th className="py-3 px-4">Item Name &amp; Group</th>
                      <th className="py-3 px-3">Category</th>
                      <th className="py-3 px-3">Current Stock (Quick Edit)</th>
                      <th className="py-3 px-3">Alert</th>
                      <th className="py-3 px-3">Cost ₹</th>
                      <th className="py-3 px-3">Sell ₹</th>
                      {canEditDelete && <th className="py-3 px-4 text-right">Details</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8D5C4]/50 dark:divide-zinc-800">
                    {filteredItems.map((item) => {
                      const stockNum = Number(item.currentStock);
                      const minAlertNum = Number(item.minAlertLevel);
                      const draftVal = sheetDrafts[item.id] ?? String(stockNum);
                      const isDirty =
                        sheetDrafts[item.id] !== undefined && Number(sheetDrafts[item.id]) !== stockNum;
                      const isSaving = Boolean(savingIds[item.id]);
                      const justSaved = Boolean(savedIds[item.id]);
                      const isLowActive = stockNum > 0 && stockNum <= minAlertNum;
                      const catMeta = getCategoryMeta(item.category);
                      const isCentralReadOnly = isSales && !item.branch;
                      const canModifyRow = canModifyStock && !isCentralReadOnly;
                      const canEditRow = canEditDelete && !isCentralReadOnly;

                      return (
                        <tr
                          key={item.id}
                          className={`hover:bg-[#FFFBF6] dark:hover:bg-zinc-800/40 transition-colors ${
                            justSaved ? "bg-emerald-50/70 dark:bg-emerald-950/20" : ""
                          }`}
                        >
                          <td className="py-2.5 px-4">
                            <div className="font-bold text-foreground">{item.name}</div>
                            <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                              {item.subCategory && item.subCategory !== "General" && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300">
                                  {item.subCategory}
                                </span>
                              )}
                              {item.variantLabel && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300">
                                  {item.variantLabel}
                                </span>
                              )}
                              {isLowActive && (
                                <span className="text-[10px] font-bold text-rose-600">⚠️ Low</span>
                              )}
                            </div>
                          </td>

                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => selectCategory(item.category)}
                              className="text-[11px] font-semibold text-muted-foreground hover:text-[var(--brand-deep-rose)] transition-colors"
                            >
                              {catMeta.emoji} {item.category}
                            </button>
                          </td>

                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {canModifyRow ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isSaving || stockNum <= 0}
                                  onClick={() => runQuickStep(item.id, 1, "SUBTRACT")}
                                  className="w-7 h-7 rounded-lg bg-[#FAF5EE] dark:bg-zinc-800 border border-[#E8D5C4] dark:border-zinc-700 font-black text-foreground hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                                >
                                  −
                                </button>
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={draftVal}
                                  onChange={(e) =>
                                    setSheetDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      commitExactStock(item.id, draftVal);
                                    }
                                  }}
                                  className={`w-20 px-2 py-1 rounded-lg border text-center font-black bg-white dark:bg-zinc-950 focus:outline-none focus:ring-2 focus:ring-[var(--brand-deep-rose)]/20 ${
                                    isDirty
                                      ? "border-[var(--brand-deep-rose)] text-[var(--brand-deep-rose)]"
                                      : "border-[#E8D5C4] dark:border-zinc-700 text-foreground"
                                  }`}
                                />
                                <span className="text-[11px] font-bold text-muted-foreground w-10">
                                  {item.unit}
                                </span>
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => runQuickStep(item.id, 1, "ADD")}
                                  className="w-7 h-7 rounded-lg bg-[#FAF5EE] dark:bg-zinc-800 border border-[#E8D5C4] dark:border-zinc-700 font-black text-foreground hover:bg-emerald-50 hover:text-emerald-700"
                                >
                                  +
                                </button>
                                {isDirty && (
                                  <button
                                    type="button"
                                    disabled={isSaving}
                                    onClick={() => commitExactStock(item.id, draftVal)}
                                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] shadow-xs"
                                  >
                                    {isSaving ? "..." : "Save ✓"}
                                  </button>
                                )}
                                {justSaved && !isDirty && (
                                  <span className="text-[11px] font-bold text-emerald-600">✓ Saved</span>
                                )}
                              </div>
                            ) : (
                              <span className="font-black text-foreground">
                                {stockNum} {item.unit}
                              </span>
                            )}
                          </td>

                          <td className="py-2.5 px-3 text-muted-foreground whitespace-nowrap">
                            {minAlertNum} {item.unit}
                          </td>

                          <td className="py-2.5 px-3 font-semibold whitespace-nowrap">
                            {Number(item.costPerUnit) > 0 ? `₹${Number(item.costPerUnit)}` : "—"}
                          </td>

                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {item.sellingPrice !== null &&
                            item.sellingPrice !== undefined &&
                            Number(item.sellingPrice) > 0 ? (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-black border border-emerald-200 dark:border-emerald-800/60">
                                ₹{Number(item.sellingPrice)}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>

                          {canEditDelete && (
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              {canEditRow ? (
                                <button
                                  type="button"
                                  onClick={() => onOpenEditModal(item)}
                                  className="px-2.5 py-1 rounded-lg bg-[#FAF5EE] dark:bg-zinc-800 hover:bg-[var(--brand-deep-rose)] hover:text-white border border-[#E8D5C4] dark:border-zinc-700 font-bold text-[11px] transition-colors"
                                >
                                  Edit
                                </button>
                              ) : (
                                <span className="text-[10px] font-semibold text-muted-foreground">Central (Read-only)</span>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            /* ── CLEAN VISUAL CARDS VIEW WITH TAP-TO-EDIT INLINE STOCK ── */
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {filteredItems.map((item) => {
                const stockNum = Number(item.currentStock);
                const minAlertNum = Number(item.minAlertLevel);
                const isLowActive = stockNum > 0 && stockNum <= minAlertNum;
                const isOut = stockNum <= 0;
                const expired = isItemExpired(item.bestBeforeDate);
                const catMeta = getCategoryMeta(item.category);
                const isEditingHere = editingStockId === item.id;
                const isSaving = Boolean(savingIds[item.id]);
                const justSaved = Boolean(savedIds[item.id]);
                const isCentralReadOnly = isSales && !item.branch;
                const canModifyCard = canModifyStock && !isCentralReadOnly;
                const canEditCard = canEditDelete && !isCentralReadOnly;

                return (
                  <div
                    key={item.id}
                    className={`p-4 rounded-2xl border shadow-xs hover:shadow-md transition-all flex flex-col justify-between gap-3.5 ${
                      expired
                        ? "bg-rose-50/70 dark:bg-rose-950/20 border-rose-300"
                        : isLowActive
                          ? "bg-rose-50/40 dark:bg-rose-950/10 border-rose-300/80 dark:border-rose-800"
                          : "bg-card border-[#E8D5C4] dark:border-zinc-800"
                    }`}
                  >
                    {/* Top Row: Badges + Title + Edit/Delete */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => selectCategory(item.category)}
                            className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-[#FAF5EE] dark:bg-zinc-800 hover:border-[var(--brand-deep-rose)] border border-[#E8D5C4]/80 dark:border-zinc-700 text-foreground transition-colors"
                          >
                            {catMeta.emoji} {item.category}
                          </button>
                          {item.subCategory && item.subCategory !== "General" && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/50">
                              {item.subCategory}
                            </span>
                          )}
                          {item.variantLabel && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800/50">
                              {item.variantLabel}
                            </span>
                          )}
                          {item.sellingPrice !== null &&
                            item.sellingPrice !== undefined &&
                            Number(item.sellingPrice) > 0 && (
                              <span className="text-[10px] font-black px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
                                Sell ₹{Number(item.sellingPrice)}
                              </span>
                            )}
                          {item.notes && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300">
                              {item.notes}
                            </span>
                          )}
                          {item.bestBeforeDate && (
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                                expired
                                  ? "bg-rose-600 text-white"
                                  : "bg-[#FAF5EE] dark:bg-zinc-800 text-muted-foreground"
                              }`}
                            >
                              {expired ? "⛔ EXPIRED" : `Exp: ${formatDateShort(item.bestBeforeDate)}`}
                            </span>
                          )}
                        </div>

                        <h4 className="font-black text-sm sm:text-base text-foreground mt-2 leading-snug">
                          {item.name}
                        </h4>
                        <p className="text-[11px] text-muted-foreground mt-0.5">
                          {item.branch ? item.branch.name : "Central Warehouse"}
                          {Number(item.costPerUnit) > 0 && (
                            <span>
                              {" "}
                              · Cost <strong>₹{Number(item.costPerUnit)}/{item.unit}</strong>
                            </span>
                          )}
                        </p>
                      </div>

                      {canEditCard && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => onOpenEditModal(item)}
                            className="p-1.5 rounded-lg hover:bg-[#FAF5EE] dark:hover:bg-zinc-800 text-muted-foreground hover:text-foreground transition-colors"
                            title="Edit item name, category, prices & alert level"
                          >
                            <Edit2 size={15} color="currentColor" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteItem(item.id, item.name)}
                            className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-muted-foreground hover:text-rose-600 transition-colors"
                            title="Delete Item"
                          >
                            <Trash size={15} color="currentColor" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Middle Stock Stepper & Tap-to-Type Box */}
                    <div className="p-3 rounded-2xl bg-[#FAF5EE] dark:bg-zinc-800/70 border border-[#E8D5C4]/80 dark:border-zinc-700/80 space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold text-muted-foreground flex items-center gap-1.5">
                          <span>Stock</span>
                          {justSaved ? (
                            <span className="text-emerald-600 font-black">✓ Saved</span>
                          ) : isLowActive ? (
                            <span className="text-rose-600 font-black">⚠️ Low</span>
                          ) : isOut ? (
                            <span className="text-amber-700 dark:text-amber-400 font-semibold">· Tap to count</span>
                          ) : (
                            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">· Ready</span>
                          )}
                        </span>
                        <span className="text-muted-foreground">
                          Alert &lt; <strong>{minAlertNum} {item.unit}</strong>
                        </span>
                      </div>

                      {isEditingHere ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            autoFocus
                            value={inlineCardDraft}
                            onChange={(e) => setInlineCardDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                commitExactStock(item.id, inlineCardDraft);
                              } else if (e.key === "Escape") {
                                setEditingStockId(null);
                              }
                            }}
                            className="w-full px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-950 border-2 border-[var(--brand-deep-rose)] font-black text-sm text-foreground focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => commitExactStock(item.id, inlineCardDraft)}
                            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shrink-0 shadow-xs"
                          >
                            {isSaving ? "..." : "Save"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingStockId(null)}
                            className="px-2 py-1.5 rounded-xl bg-white dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-700 text-muted-foreground font-bold text-xs shrink-0"
                          >
                            ✕
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            {canModifyCard && (
                              <button
                                type="button"
                                disabled={isSaving || stockNum <= 0}
                                onClick={() => runQuickStep(item.id, 1, "SUBTRACT")}
                                className="w-8 h-8 rounded-xl bg-white dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-700 font-black text-sm text-foreground hover:bg-rose-50 hover:text-rose-600 hover:border-rose-300 disabled:opacity-40 transition-all active:scale-95"
                                title="Subtract 1"
                              >
                                −
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={!canModifyCard}
                              onClick={() => {
                                if (!canModifyCard) return;
                                setEditingStockId(item.id);
                                setInlineCardDraft(String(stockNum));
                              }}
                              className={`px-3 py-1 rounded-xl bg-white dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-700 hover:border-[var(--brand-deep-rose)] transition-all flex items-baseline gap-1 ${
                                canModifyCard ? "cursor-pointer" : "cursor-default"
                              }`}
                              title={canModifyCard ? "Click to type exact stock number" : "Central Warehouse stock is read-only"}
                            >
                              <span
                                className={`font-black text-lg ${
                                  isLowActive
                                    ? "text-rose-600"
                                    : isOut
                                      ? "text-amber-700 dark:text-amber-400"
                                      : "text-foreground"
                                }`}
                              >
                                {stockNum}
                              </span>
                              <span className="text-xs font-bold text-muted-foreground">{item.unit}</span>
                            </button>

                            {canModifyCard && (
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => runQuickStep(item.id, 1, "ADD")}
                                className="w-8 h-8 rounded-xl bg-white dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-700 font-black text-sm text-foreground hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-300 transition-all active:scale-95"
                                title="Add 1"
                              >
                                +
                              </button>
                            )}
                          </div>

                          {canEditCard && (
                            <button
                              type="button"
                              onClick={() => onOpenEditModal(item)}
                              className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-700 hover:border-[var(--brand-deep-rose)] text-[var(--brand-deep-rose)] font-bold text-[11px] transition-all active:scale-95"
                              title="Edit price, alert level, category & details"
                            >
                              Details
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Quick Bulk Step Buttons */}
                    {canModifyCard && (
                      <div className="flex items-center justify-between gap-1.5 flex-wrap pt-1">
                        <div className="flex items-center gap-1 flex-wrap">
                          <button
                            type="button"
                            disabled={isSaving || stockNum <= 0}
                            onClick={() => runQuickStep(item.id, 5, "SUBTRACT")}
                            className="px-2 py-1 rounded-lg bg-[#FAF5EE] dark:bg-zinc-800 border border-[#E8D5C4]/80 dark:border-zinc-700 text-[11px] font-bold text-foreground hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40 transition-colors"
                          >
                            -5
                          </button>
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => runQuickStep(item.id, 5, "ADD")}
                            className="px-2 py-1 rounded-lg bg-[#FAF5EE] dark:bg-zinc-800 border border-[#E8D5C4]/80 dark:border-zinc-700 text-[11px] font-bold text-foreground hover:bg-emerald-50 hover:text-emerald-700 transition-colors"
                          >
                            +5
                          </button>
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => runQuickStep(item.id, 10, "ADD")}
                            className="px-2 py-1 rounded-lg bg-[#FAF5EE] dark:bg-zinc-800 border border-[#E8D5C4]/80 dark:border-zinc-700 text-[11px] font-bold text-foreground hover:bg-emerald-50 hover:text-emerald-700 transition-colors"
                          >
                            +10
                          </button>
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => runQuickStep(item.id, 50, "ADD")}
                            className="px-2 py-1 rounded-lg bg-[#FAF5EE] dark:bg-zinc-800 border border-[#E8D5C4]/80 dark:border-zinc-700 text-[11px] font-bold text-foreground hover:bg-emerald-50 hover:text-emerald-700 transition-colors"
                          >
                            +50
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => onOpenCustomQty(item)}
                          className="px-2.5 py-1 rounded-lg bg-[var(--brand-deep-rose)]/10 hover:bg-[var(--brand-deep-rose)] text-[var(--brand-deep-rose)] hover:text-white text-[11px] font-bold transition-all border border-[var(--brand-deep-rose)]/20 active:scale-95"
                        >
                          Custom ±
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
