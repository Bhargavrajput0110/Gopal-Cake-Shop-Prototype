"use client";

import React, { useState, useEffect, useMemo } from "react";
import {
  INVENTORY_SUPER_GROUPS,
  INVENTORY_CATEGORY_META,
  INVENTORY_UNITS,
  getCategoryMeta,
} from "@/lib/inventory/inventory-categories";
import { GST_SLABS, getDefaultGstRateForCategory } from "@/lib/inventory/gst-rules";
import type { RawInventoryItem } from "./RawInventoryExplorer";

export interface PurchaseLineDraft {
  key: string;
  rawIngredientId: string | null;
  name: string;
  category: string;
  unit: string;
  qty: string;
  unitCost: string;
  gstRate: number;
  isNewCustom: boolean;
}

export function createEmptyPurchaseLine(): PurchaseLineDraft {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    rawIngredientId: null,
    name: "",
    category: "Basic Baking Ingredients",
    unit: "kg",
    qty: "",
    unitCost: "",
    gstRate: 5,
    isNewCustom: false,
  };
}

interface BranchOption {
  id: string;
  name: string;
  code: string;
}

interface PurchaseBillItemsEditorProps {
  enabled: boolean;
  onToggleEnabled: (enabled: boolean) => void;
  selectedBranchId: string; // "CENTRAL" or Branch.id
  onBranchChange: (branchId: string) => void;
  lines: PurchaseLineDraft[];
  onLinesChange: (lines: PurchaseLineDraft[]) => void;
  catalogItems?: RawInventoryItem[];
  branches?: BranchOption[];
  isSales?: boolean;
  lockedBranchName?: string;
  gstEnabled?: boolean;
}

export default function PurchaseBillItemsEditor({
  enabled,
  onToggleEnabled,
  selectedBranchId,
  onBranchChange,
  lines,
  onLinesChange,
  catalogItems: externalItems,
  branches: externalBranches,
  isSales = false,
  lockedBranchName,
  gstEnabled = false,
}: PurchaseBillItemsEditorProps) {
  const [internalItems, setInternalItems] = useState<RawInventoryItem[]>([]);
  const [internalBranches, setInternalBranches] = useState<BranchOption[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);

  // Per-row search dropdown tracking
  const [openPickerKey, setOpenPickerKey] = useState<string | null>(null);
  const [pickerQueries, setPickerQueries] = useState<Record<string, string>>({});

  useEffect(() => {
    if (externalItems && externalBranches) return;
    let active = true;
    const loadMissingData = async () => {
      try {
        setLoadingCatalog(true);
        const requests: Promise<void>[] = [];
        if (!externalItems) {
          requests.push(
            fetch("/api/v1/admin/inventory/raw")
              .then((r) => r.json())
              .then((d) => {
                if (active && d?.success && Array.isArray(d.ingredients)) {
                  setInternalItems(d.ingredients);
                }
              })
              .catch(() => {})
          );
        }
        if (!externalBranches) {
          requests.push(
            fetch("/api/v1/branches")
              .then((r) => r.json())
              .then((d) => {
                const list = Array.isArray(d?.data) ? d.data : Array.isArray(d?.branches) ? d.branches : [];
                if (active) setInternalBranches(list);
              })
              .catch(() => {})
          );
        }
        await Promise.all(requests);
      } finally {
        if (active) setLoadingCatalog(false);
      }
    };
    loadMissingData();
    return () => {
      active = false;
    };
  }, [externalItems, externalBranches]);

  const allItems = externalItems ?? internalItems;
  const branchList = externalBranches ?? internalBranches;

  // Deduplicate catalog templates by name, while tracking stock specifically for selectedBranchId
  const searchableTemplates = useMemo(() => {
    const targetBranch = selectedBranchId === "CENTRAL" || !selectedBranchId ? null : selectedBranchId;
    const byName = new Map<
      string,
      {
        template: RawInventoryItem;
        branchStock: number;
        branchCost: number;
        branchSpecificId: string | null;
      }
    >();

    // First pass: register central items or any baseline
    for (const item of allItems) {
      const key = item.name.trim().toLowerCase();
      const itemBranch = item.branch?.id ?? null;
      const existing = byName.get(key);

      if (!existing) {
        byName.set(key, {
          template: item,
          branchStock: itemBranch === targetBranch ? Number(item.currentStock) : 0,
          branchCost: Number(item.costPerUnit),
          branchSpecificId: itemBranch === targetBranch ? item.id : null,
        });
      } else {
        if (itemBranch === null) {
          existing.template = item;
        }
        if (itemBranch === targetBranch) {
          existing.branchStock = Number(item.currentStock);
          existing.branchCost = Number(item.costPerUnit) || existing.branchCost;
          existing.branchSpecificId = item.id;
        }
      }
    }

    return Array.from(byName.values()).sort((a, b) =>
      a.template.name.localeCompare(b.template.name)
    );
  }, [allItems, selectedBranchId]);

  const targetBranchDisplay = useMemo(() => {
    if (isSales && lockedBranchName) return lockedBranchName;
    if (!selectedBranchId || selectedBranchId === "CENTRAL") return "Central Warehouse (Warasiya)";
    const b = branchList.find((br) => br.id === selectedBranchId);
    return b ? `${b.name} (${b.code})` : "Selected Branch";
  }, [isSales, lockedBranchName, selectedBranchId, branchList]);

  const itemsSubtotal = useMemo(
    () =>
      lines.reduce((sum, l) => {
        const q = Number(l.qty);
        const r = Number(l.unitCost);
        if (!Number.isFinite(q) || q <= 0 || !Number.isFinite(r) || r < 0) return sum;
        return sum + q * r;
      }, 0),
    [lines]
  );

  const updateLine = (key: string, patch: Partial<PurchaseLineDraft>) => {
    onLinesChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };

  const removeLine = (key: string) => {
    if (lines.length <= 1) {
      onLinesChange([createEmptyPurchaseLine()]);
      return;
    }
    onLinesChange(lines.filter((l) => l.key !== key));
  };

  const handleSelectCatalogEntry = (
    rowKey: string,
    entry: (typeof searchableTemplates)[number]
  ) => {
    const t = entry.template;
    updateLine(rowKey, {
      rawIngredientId: entry.branchSpecificId ?? t.id,
      name: t.name,
      category: t.category,
      unit: t.unit,
      unitCost: entry.branchCost > 0 ? String(entry.branchCost) : "",
      gstRate: getDefaultGstRateForCategory(t.category, t.name),
      isNewCustom: false,
    });
    setPickerQueries((prev) => ({ ...prev, [rowKey]: t.name }));
    setOpenPickerKey(null);
  };

  const handleStartCustomItem = (rowKey: string, rawQuery: string) => {
    const clean = rawQuery.trim();
    updateLine(rowKey, {
      rawIngredientId: null,
      name: clean,
      gstRate: getDefaultGstRateForCategory("Basic Baking Ingredients", clean),
      isNewCustom: true,
    });
    setOpenPickerKey(null);
  };

  return (
    <div className="rounded-2xl border border-[#E8D5C4] dark:border-zinc-700/80 bg-[#FAF5EE] dark:bg-zinc-900/70 p-3.5 space-y-3">
      {/* Header + Auto-Sync Toggle */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <span className="text-xs font-black text-foreground flex items-center gap-1.5">
            <span>📦</span>
            <span>Add Purchased Items Directly to Inventory</span>
          </span>
          <p className="text-[11px] text-muted-foreground">
            Selected items will automatically increase stock in the chosen branch when you save this bill.
          </p>
        </div>

        <label className="inline-flex items-center gap-2 cursor-pointer select-none px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-800 border border-[#E8D5C4] dark:border-zinc-700 shadow-xs">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => onToggleEnabled(e.target.checked)}
            className="w-4 h-4 accent-[var(--brand-deep-rose)] rounded cursor-pointer"
          />
          <span className="text-xs font-bold text-foreground">
            {enabled ? "Sync ON" : "Sync OFF"}
          </span>
        </label>
      </div>

      {enabled && (
        <>
          {/* Destination Branch Picker */}
          <div className="p-3 rounded-xl bg-white dark:bg-zinc-950 border border-[#E8D5C4]/80 dark:border-zinc-800 space-y-2">
            <label className="text-[11px] font-black uppercase tracking-wider text-muted-foreground block">
              Which Branch Received These Items? *
            </label>

            {isSales ? (
              <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-bold text-amber-900 dark:text-amber-200">
                📍 Locked to your outlet: {lockedBranchName || "Assigned Branch"}
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => onBranchChange("CENTRAL")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${
                    selectedBranchId === "CENTRAL" || !selectedBranchId
                      ? "bg-[var(--brand-deep-rose)] text-white border-[var(--brand-deep-rose)] shadow-xs"
                      : "bg-[#FAF5EE] dark:bg-zinc-800 text-foreground border-[#E8D5C4] dark:border-zinc-700 hover:border-[var(--brand-deep-rose)]"
                  }`}
                >
                  <span>🏭</span>
                  <span>Central Warehouse (Warasiya)</span>
                </button>
                {branchList.map((b) => (
                  <button
                    type="button"
                    key={b.id}
                    onClick={() => onBranchChange(b.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${
                      selectedBranchId === b.id
                        ? "bg-[var(--brand-deep-rose)] text-white border-[var(--brand-deep-rose)] shadow-xs"
                        : "bg-[#FAF5EE] dark:bg-zinc-800 text-foreground border-[#E8D5C4] dark:border-zinc-700 hover:border-[var(--brand-deep-rose)]"
                    }`}
                  >
                    <span>📍</span>
                    <span>
                      {b.name} ({b.code})
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Line Items */}
          <div className="space-y-2.5">
            {loadingCatalog && allItems.length === 0 ? (
              <div className="text-xs text-muted-foreground py-3 text-center">
                Loading 356 inventory items...
              </div>
            ) : (
              lines.map((line, idx) => {
                const query = (pickerQueries[line.key] ?? line.name).trim();
                const matches = searchableTemplates
                  .filter((entry) => {
                    if (!query) return true;
                    const q = query.toLowerCase();
                    return (
                      entry.template.name.toLowerCase().includes(q) ||
                      entry.template.category.toLowerCase().includes(q) ||
                      (entry.template.subCategory && entry.template.subCategory.toLowerCase().includes(q))
                    );
                  })
                  .slice(0, 14);

                const matchedTemplate = line.name
                  ? searchableTemplates.find(
                      (e) => e.template.name.toLowerCase() === line.name.trim().toLowerCase()
                    )
                  : undefined;

                const qtyNum = Number(line.qty) || 0;
                const rateNum = Number(line.unitCost) || 0;
                const lineTotal = qtyNum * rateNum;
                const currentBranchStock = matchedTemplate ? matchedTemplate.branchStock : 0;

                return (
                  <div
                    key={line.key}
                    className="p-3 rounded-2xl bg-white dark:bg-zinc-950 border border-[#E8D5C4]/90 dark:border-zinc-800 space-y-2.5 shadow-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                        Item #{idx + 1}
                        {line.isNewCustom && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300">
                            + New Item
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeLine(line.key)}
                        className="text-[11px] font-bold text-rose-600 hover:underline"
                        title="Remove line"
                      >
                        Remove ✕
                      </button>
                    </div>

                    {/* Searchable Item Selector */}
                    <div className="relative">
                      <input
                        type="text"
                        placeholder="Type item name to search (e.g. Butter, Maida, Cake Box, Ribbon)..."
                        value={pickerQueries[line.key] ?? line.name}
                        onFocus={() => setOpenPickerKey(line.key)}
                        onChange={(e) => {
                          const v = e.target.value;
                          setPickerQueries((prev) => ({ ...prev, [line.key]: v }));
                          setOpenPickerKey(line.key);
                          updateLine(line.key, {
                            name: v,
                            rawIngredientId: null,
                          });
                        }}
                        className="w-full px-3 py-2 rounded-xl bg-[#FAF5EE] dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-700 text-xs sm:text-sm font-bold text-foreground focus:outline-none focus:border-[var(--brand-deep-rose)]"
                      />

                      {openPickerKey === line.key && (
                        <div className="mt-1 max-h-56 overflow-y-auto rounded-2xl bg-white dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-700 shadow-xl z-20 divide-y divide-[#E8D5C4]/40 dark:divide-zinc-800">
                          {matches.map((entry) => {
                            const t = entry.template;
                            const catMeta = getCategoryMeta(t.category);
                            return (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => handleSelectCatalogEntry(line.key, entry)}
                                className="w-full text-left px-3 py-2 hover:bg-[#FAF5EE] dark:hover:bg-zinc-800 flex items-center justify-between gap-2 transition-colors"
                              >
                                <div className="min-w-0">
                                  <div className="font-bold text-xs text-foreground truncate">
                                    {t.name}
                                  </div>
                                  <div className="text-[10px] text-muted-foreground">
                                    {catMeta.emoji} {t.category} · Unit: {t.unit}
                                  </div>
                                </div>
                                <div className="text-right shrink-0">
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-stone-100 dark:bg-zinc-800 text-foreground">
                                    Now: {entry.branchStock} {t.unit}
                                  </span>
                                  {entry.branchCost > 0 && (
                                    <div className="text-[10px] text-muted-foreground mt-0.5">
                                      ₹{entry.branchCost}/{t.unit}
                                    </div>
                                  )}
                                </div>
                              </button>
                            );
                          })}

                          {query.length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleStartCustomItem(line.key, query)}
                              className="w-full text-left px-3 py-2.5 bg-indigo-50/70 dark:bg-indigo-950/40 hover:bg-indigo-100/80 text-xs font-bold text-indigo-700 dark:text-indigo-300 flex items-center justify-between"
                            >
                              <span>+ Create New Inventory Item &quot;{query}&quot;</span>
                              <span className="text-[10px] uppercase">Select →</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setOpenPickerKey(null)}
                            className="w-full text-center py-1.5 text-[11px] font-bold text-muted-foreground hover:text-foreground bg-[#FAF5EE]/60 dark:bg-zinc-950"
                          >
                            Close Suggestions
                          </button>
                        </div>
                      )}
                    </div>

                    {/* New Custom Item Metadata if creating on the fly */}
                    {line.isNewCustom && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        <div>
                          <label className="text-[10px] font-bold text-muted-foreground block mb-1">
                            New Item Category
                          </label>
                          <select
                            value={line.category}
                            onChange={(e) =>
                              updateLine(line.key, {
                                category: e.target.value,
                                gstRate: getDefaultGstRateForCategory(e.target.value, line.name),
                              })
                            }
                            className="w-full px-2.5 py-1.5 rounded-xl bg-[#FAF5EE] dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-700 text-xs font-bold text-foreground"
                          >
                            {INVENTORY_SUPER_GROUPS.map((group) => (
                              <optgroup key={group.id} label={`${group.emoji} ${group.title}`}>
                                {INVENTORY_CATEGORY_META.filter((c) => c.superGroupId === group.id).map((c) => (
                                  <option key={c.name} value={c.name}>
                                    {c.emoji} {c.name}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-muted-foreground block mb-1">
                            Unit
                          </label>
                          <select
                            value={line.unit}
                            onChange={(e) => updateLine(line.key, { unit: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded-xl bg-[#FAF5EE] dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-700 text-xs font-bold text-foreground"
                          >
                            {INVENTORY_UNITS.map((u) => (
                              <option key={u} value={u}>
                                {u}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    )}

                    {/* Quantity, Rate, GST Slab & Stock Preview */}
                    <div className={`grid ${gstEnabled ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"} gap-2 items-end`}>
                      <div>
                        <label className="text-[10px] font-bold text-muted-foreground block mb-1">
                          Qty ({line.unit || "pcs"}) *
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          placeholder="0"
                          value={line.qty}
                          onChange={(e) => updateLine(line.key, { qty: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded-xl bg-[#FAF5EE] dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-700 text-xs sm:text-sm font-black text-foreground focus:outline-none focus:border-[var(--brand-deep-rose)]"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] font-bold text-muted-foreground block mb-1">
                          Rate / {line.unit || "unit"} (₹)
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          placeholder="0"
                          value={line.unitCost}
                          onChange={(e) => updateLine(line.key, { unitCost: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded-xl bg-[#FAF5EE] dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-700 text-xs sm:text-sm font-black text-foreground focus:outline-none focus:border-[var(--brand-deep-rose)]"
                        />
                      </div>

                      {gstEnabled && (
                        <div>
                          <label className="text-[10px] font-bold text-amber-700 dark:text-amber-400 block mb-1">
                            GST %
                          </label>
                          <select
                            value={line.gstRate ?? 5}
                            onChange={(e) => updateLine(line.key, { gstRate: Number(e.target.value) })}
                            className="w-full px-2 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-xs sm:text-sm font-black text-amber-900 dark:text-amber-200 focus:outline-none focus:border-amber-500"
                          >
                            {GST_SLABS.map((slab) => (
                              <option key={slab} value={slab}>
                                {slab}% {slab === 0 ? "(Exempt)" : ""}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div className="text-right p-1.5 rounded-xl bg-[#FAF5EE] dark:bg-zinc-900 border border-[#E8D5C4]/70 dark:border-zinc-800">
                        <div className="text-[10px] text-muted-foreground">Line Base</div>
                        <div className="text-xs sm:text-sm font-black text-foreground">
                          ₹{lineTotal.toLocaleString("en-IN")}
                        </div>
                      </div>
                    </div>

                    {line.name.trim() && qtyNum > 0 && (
                      <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 flex items-center justify-between pt-1">
                        <span>
                          ✓ Will add +{qtyNum} {line.unit} to {targetBranchDisplay}
                        </span>
                        <span className="font-mono text-[10px]">
                          {currentBranchStock} → {Number((currentBranchStock + qtyNum).toFixed(3))} {line.unit}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
            <button
              type="button"
              onClick={() => onLinesChange([...lines, createEmptyPurchaseLine()])}
              className="px-3.5 py-2 rounded-xl bg-white dark:bg-zinc-800 border border-[#E8D5C4] dark:border-zinc-700 hover:border-[var(--brand-deep-rose)] text-xs font-bold text-foreground shadow-xs transition-all active:scale-95"
            >
              + Add Another Item
            </button>

            <div className="text-xs font-bold text-foreground">
              Items Total:{" "}
              <span className="text-sm font-black text-[var(--brand-deep-rose)]">
                ₹{itemsSubtotal.toLocaleString("en-IN")}
              </span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

