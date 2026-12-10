"use client";

import React, { useState, useEffect, useMemo } from "react";
import { ArrowSwapHorizontal, TruckFast } from "iconsax-react";
import { getCategoryMeta } from "@/lib/inventory/inventory-categories";
import type { RawInventoryItem } from "./RawInventoryExplorer";

interface BranchOption {
  id: string;
  name: string;
  code: string;
}

interface TransferLineDraft {
  key: string;
  rawIngredientId: string | null;
  name: string;
  unit: string;
  qty: string;
}

interface TransferHistoryRecord {
  id: string;
  fromBranch: BranchOption | null;
  toBranch: BranchOption | null;
  items: Array<{
    name: string;
    qty: number;
    unit: string;
    totalValue?: number;
  }>;
  totalItemsCount: number;
  totalValue: number;
  notes: string | null;
  transferredBy: string;
  createdAt: string;
}

interface RawStockTransferModalProps {
  open: boolean;
  onClose: () => void;
  onTransferred: (summaryMessage: string) => void | Promise<void>;
  catalogItems: RawInventoryItem[];
  branches: BranchOption[];
  defaultFromBranchId?: string;
  lockedFromBranchId?: string;
}

function createEmptyTransferLine(): TransferLineDraft {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    rawIngredientId: null,
    name: "",
    unit: "kg",
    qty: "",
  };
}

export default function RawStockTransferModal({
  open,
  onClose,
  onTransferred,
  catalogItems,
  branches,
  defaultFromBranchId = "CENTRAL",
  lockedFromBranchId,
}: RawStockTransferModalProps) {
  const [tab, setTab] = useState<"NEW" | "HISTORY">("NEW");
  const [fromBranchId, setFromBranchId] = useState<string>("CENTRAL");
  const [toBranchId, setToBranchId] = useState<string>("");
  const [lines, setLines] = useState<TransferLineDraft[]>([createEmptyTransferLine()]);
  const [notes, setNotes] = useState("");
  const [onlyStocked, setOnlyStocked] = useState(true);
  const [openPickerKey, setOpenPickerKey] = useState<string | null>(null);
  const [pickerQueries, setPickerQueries] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [history, setHistory] = useState<TransferHistoryRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [fullCatalogItems, setFullCatalogItems] = useState<RawInventoryItem[] | null>(null);
  const [allBranches, setAllBranches] = useState<BranchOption[]>(branches);

  const effectiveBranches = allBranches.length > 0 ? allBranches : branches;

  // Pick sensible initial from/to and load unfiltered multi-branch catalog + destination branches whenever modal opens
  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    const initialFrom = lockedFromBranchId
      ? lockedFromBranchId
      : (defaultFromBranchId === "ALL" || !defaultFromBranchId ? "CENTRAL" : defaultFromBranchId);
    setFromBranchId(initialFrom);

    if (initialFrom === "CENTRAL") {
      const preferredUma = effectiveBranches.find((b) => b.name.toLowerCase().includes("uma"));
      setToBranchId(preferredUma?.id || effectiveBranches[0]?.id || "");
    } else {
      const otherBranch = effectiveBranches.find((b) => b.id !== initialFrom);
      setToBranchId(otherBranch?.id || "CENTRAL");
    }

    let active = true;
    fetch("/api/v1/branches")
      .then((r) => r.json())
      .then((d) => {
        if (active && d?.success && Array.isArray(d.data) && d.data.length > 0) {
          setAllBranches(d.data);
        }
      })
      .catch(() => {});

    fetch("/api/v1/admin/inventory/raw")
      .then((r) => r.json())
      .then((d) => {
        if (active && d?.success && Array.isArray(d.ingredients)) {
          setFullCatalogItems(d.ingredients);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open, defaultFromBranchId, lockedFromBranchId, branches]);

  const loadHistory = async () => {
    try {
      setLoadingHistory(true);
      const res = await fetch("/api/v1/admin/inventory/raw/transfer");
      const json = await res.json();
      if (json?.success && Array.isArray(json.transfers)) {
        setHistory(json.transfers);
      }
    } catch {
      // non-blocking
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    if (open && tab === "HISTORY") {
      loadHistory();
    }
  }, [open, tab]);

  const locationOptions = useMemo(
    () => [
      { id: "CENTRAL", label: "Central Warehouse (Warasiya)", emoji: "🏭" },
      ...effectiveBranches.map((b) => ({
        id: b.id,
        label: `${b.name} (${b.code})`,
        emoji: "📍",
      })),
    ],
    [effectiveBranches]
  );

  const effectiveCatalog = fullCatalogItems ?? catalogItems;

  // Build map of source-branch items alongside current stock at destination branch
  const sourceStockItems = useMemo(() => {
    const targetFrom = fromBranchId === "CENTRAL" ? null : fromBranchId;
    const targetTo = toBranchId === "CENTRAL" ? null : toBranchId;

    const destByName = new Map<string, number>();
    for (const item of effectiveCatalog) {
      if ((item.branch?.id ?? null) === targetTo) {
        destByName.set(item.name.trim().toLowerCase(), Number(item.currentStock));
      }
    }

    return effectiveCatalog
      .filter((item) => (item.branch?.id ?? null) === targetFrom)
      .filter((item) => (onlyStocked ? Number(item.currentStock) > 0 : true))
      .map((item) => ({
        ...item,
        sourceQty: Number(item.currentStock),
        destQty: destByName.get(item.name.trim().toLowerCase()) ?? 0,
      }))
      .sort((a, b) => b.sourceQty - a.sourceQty || a.name.localeCompare(b.name));
  }, [effectiveCatalog, fromBranchId, toBranchId, onlyStocked]);

  if (!open) return null;

  const fromLabel =
    locationOptions.find((l) => l.id === fromBranchId)?.label || "Source Location";
  const toLabel =
    locationOptions.find((l) => l.id === toBranchId)?.label || "Destination Location";

  const updateLine = (key: string, patch: Partial<TransferLineDraft>) => {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };

  const removeLine = (key: string) => {
    if (lines.length <= 1) {
      setLines([createEmptyTransferLine()]);
      setPickerQueries({});
      return;
    }
    setLines((prev) => prev.filter((l) => l.key !== key));
  };

  const handleSwapLocations = () => {
    const prevFrom = fromBranchId;
    const prevTo = toBranchId || "CENTRAL";
    setFromBranchId(prevTo);
    setToBranchId(prevFrom);
    setLines([createEmptyTransferLine()]);
    setPickerQueries({});
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!toBranchId) {
      setErrorMsg("Please select a destination branch.");
      return;
    }
    if (fromBranchId === toBranchId) {
      setErrorMsg("Source and destination locations must be different.");
      return;
    }

    const validItems = lines
      .filter((l) => l.name.trim() && Number(l.qty) > 0)
      .map((l) => ({
        rawIngredientId: l.rawIngredientId,
        name: l.name.trim(),
        qty: Number(l.qty),
      }));

    if (validItems.length === 0) {
      setErrorMsg("Select at least 1 item and enter a valid quantity to send.");
      return;
    }

    try {
      setSubmitting(true);
      const res = await fetch("/api/v1/admin/inventory/raw/transfer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromBranchId,
          toBranchId,
          items: validItems,
          notes: notes.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        setErrorMsg(json?.error || "Failed to complete stock transfer.");
        return;
      }

      setLines([createEmptyTransferLine()]);
      setPickerQueries({});
      setNotes("");
      onClose();
      await onTransferred(
        json.message || `Transferred ${validItems.length} item(s) to ${toLabel}.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || "Network error during stock transfer.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-md overflow-y-auto cursor-pointer"
    >
      <div className="bg-card border border-[#E8D5C4] dark:border-zinc-800 w-full max-w-2xl rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4 my-auto max-h-[92vh] overflow-y-auto cursor-default text-xs">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E8D5C4]/70 dark:border-zinc-800 pb-3 gap-2">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-[var(--brand-deep-rose)]/10 text-[var(--brand-deep-rose)]">
              <TruckFast color="currentColor" size={22} variant="Bold" />
            </span>
            <div>
              <h3 className="font-black text-base sm:text-lg text-foreground">
                Transfer Stock Between Branches
              </h3>
              <p className="text-[11px] text-muted-foreground">
                Move raw materials or party shop stock from Central Warehouse (or any branch) to another branch.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-xl bg-[#FAF5EE] dark:bg-zinc-800 hover:bg-[#F2E7DA] text-foreground font-black text-xs border border-[#E8D5C4] dark:border-zinc-700"
          >
            ✕ Close
          </button>
        </div>

        {/* Modal Mode Switcher */}
        <div className="flex items-center gap-2 bg-[#FAF5EE] dark:bg-zinc-900 p-1 rounded-2xl border border-[#E8D5C4] dark:border-zinc-800">
          <button
            type="button"
            onClick={() => setTab("NEW")}
            className={`flex-1 py-2 rounded-xl font-bold text-xs transition-all ${
              tab === "NEW"
                ? "bg-[var(--brand-deep-rose)] text-white shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            🚚 Send Stock Now
          </button>
          <button
            type="button"
            onClick={() => setTab("HISTORY")}
            className={`flex-1 py-2 rounded-xl font-bold text-xs transition-all ${
              tab === "HISTORY"
                ? "bg-[var(--brand-deep-rose)] text-white shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            📜 Transfer History
          </button>
        </div>

        {tab === "NEW" ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            {errorMsg && (
              <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-bold text-xs">
                ⚠️ {errorMsg}
              </div>
            )}

            {/* From -> To Location Selectors */}
            <div className="p-3.5 rounded-2xl bg-[#FAF5EE] dark:bg-zinc-900/70 border border-[#E8D5C4] dark:border-zinc-800 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-end gap-2.5">
                <div>
                  <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground block mb-1">
                    From (Send From) *
                  </label>
                  <select
                    value={fromBranchId}
                    disabled={Boolean(lockedFromBranchId)}
                    onChange={(e) => {
                      if (lockedFromBranchId) return;
                      const nextFrom = e.target.value;
                      setFromBranchId(nextFrom);
                      if (nextFrom === toBranchId) {
                        setToBranchId(nextFrom === "CENTRAL" ? effectiveBranches[0]?.id || "" : "CENTRAL");
                      }
                      setLines([createEmptyTransferLine()]);
                      setPickerQueries({});
                    }}
                    className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-zinc-950 border border-[#E8D5C4] dark:border-zinc-700 font-bold text-foreground text-xs disabled:opacity-70 disabled:cursor-not-allowed"
                  >
                    {(lockedFromBranchId
                      ? locationOptions.filter((loc) => loc.id === lockedFromBranchId)
                      : locationOptions
                    ).map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.emoji} {loc.label}
                      </option>
                    ))}
                  </select>
                </div>

                {!lockedFromBranchId ? (
                  <button
                    type="button"
                    onClick={handleSwapLocations}
                    title="Swap From and To locations"
                    className="self-center sm:mb-0.5 px-3 py-2 rounded-xl bg-white dark:bg-zinc-800 border border-[#E8D5C4] dark:border-zinc-700 hover:border-[var(--brand-deep-rose)] text-foreground font-bold flex items-center justify-center gap-1"
                  >
                    <ArrowSwapHorizontal color="currentColor" size={16} />
                    <span className="sm:hidden">Swap</span>
                  </button>
                ) : (
                  <div className="self-center sm:mb-0.5 px-3 py-2 text-muted-foreground flex items-center justify-center">
                    <ArrowSwapHorizontal color="currentColor" size={16} className="opacity-40" />
                  </div>
                )}

                <div>
                  <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground block mb-1">
                    To (Deliver Stock To) *
                  </label>
                  <select
                    value={toBranchId}
                    onChange={(e) => setToBranchId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-zinc-950 border border-[#E8D5C4] dark:border-zinc-700 font-bold text-foreground text-xs"
                  >
                    <option value="">-- Select Destination Branch --</option>
                    {locationOptions
                      .filter((loc) => loc.id !== fromBranchId)
                      .map((loc) => (
                        <option key={loc.id} value={loc.id}>
                          {loc.emoji} {loc.label}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between flex-wrap gap-2 text-[11px] text-muted-foreground pt-1">
                <span>
                  Stock in <strong className="text-foreground">{fromLabel}</strong>:{" "}
                  <strong>{sourceStockItems.filter((i) => i.sourceQty > 0).length}</strong> active items
                </span>
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-semibold text-foreground">
                  <input
                    type="checkbox"
                    checked={onlyStocked}
                    onChange={(e) => setOnlyStocked(e.target.checked)}
                    className="accent-[var(--brand-deep-rose)] rounded cursor-pointer"
                  />
                  <span>Show in-stock items only</span>
                </label>
              </div>
            </div>

            {/* Transfer Line Items */}
            <div className="space-y-2.5">
              {lines.map((line, idx) => {
                const query = (pickerQueries[line.key] ?? line.name).trim().toLowerCase();
                const matches = sourceStockItems
                  .filter((item) => {
                    if (!query) return true;
                    return (
                      item.name.toLowerCase().includes(query) ||
                      item.category.toLowerCase().includes(query) ||
                      (item.subCategory && item.subCategory.toLowerCase().includes(query))
                    );
                  })
                  .slice(0, 14);

                const selectedSource = line.rawIngredientId
                  ? sourceStockItems.find((i) => i.id === line.rawIngredientId)
                  : line.name
                  ? sourceStockItems.find(
                      (i) => i.name.toLowerCase() === line.name.trim().toLowerCase()
                    )
                  : undefined;

                const qtyNum = Number(line.qty) || 0;
                const avail = selectedSource ? selectedSource.sourceQty : 0;
                const destNow = selectedSource ? selectedSource.destQty : 0;
                const overLimit = Boolean(selectedSource && qtyNum > avail);

                return (
                  <div
                    key={line.key}
                    className="p-3 rounded-2xl bg-[#FAF5EE]/60 dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-800 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                        Transfer Item #{idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeLine(line.key)}
                        className="text-[11px] font-bold text-rose-600 hover:underline"
                      >
                        Remove ✕
                      </button>
                    </div>

                    <div className="relative">
                      <input
                        type="text"
                        placeholder={
                          sourceStockItems.length === 0
                            ? `No items stocked in ${fromLabel} yet...`
                            : `Search item in ${fromLabel}...`
                        }
                        value={pickerQueries[line.key] ?? line.name}
                        onFocus={() => setOpenPickerKey(line.key)}
                        onChange={(e) => {
                          const v = e.target.value;
                          setPickerQueries((prev) => ({ ...prev, [line.key]: v }));
                          setOpenPickerKey(line.key);
                          updateLine(line.key, { name: v, rawIngredientId: null });
                        }}
                        className="w-full px-3 py-2 rounded-xl bg-white dark:bg-zinc-950 border border-[#E8D5C4] dark:border-zinc-700 font-bold text-foreground text-xs sm:text-sm focus:outline-none focus:border-[var(--brand-deep-rose)]"
                      />

                      {openPickerKey === line.key && (
                        <div className="mt-1 max-h-52 overflow-y-auto rounded-2xl bg-white dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-700 shadow-xl divide-y divide-[#E8D5C4]/40 dark:divide-zinc-800">
                          {matches.length === 0 ? (
                            <div className="p-3 text-center text-muted-foreground text-xs">
                              No stocked items matching &quot;{query}&quot; in {fromLabel}.
                            </div>
                          ) : (
                            matches.map((item) => {
                              const meta = getCategoryMeta(item.category);
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  onClick={() => {
                                    updateLine(line.key, {
                                      rawIngredientId: item.id,
                                      name: item.name,
                                      unit: item.unit,
                                    });
                                    setPickerQueries((prev) => ({
                                      ...prev,
                                      [line.key]: item.name,
                                    }));
                                    setOpenPickerKey(null);
                                  }}
                                  className="w-full text-left px-3 py-2 hover:bg-[#FAF5EE] dark:hover:bg-zinc-800 flex items-center justify-between gap-2"
                                >
                                  <div className="min-w-0">
                                    <div className="font-bold text-xs text-foreground truncate">
                                      {item.name}
                                    </div>
                                    <div className="text-[10px] text-muted-foreground">
                                      {meta.emoji} {item.category} · Dest now: {item.destQty}{" "}
                                      {item.unit}
                                    </div>
                                  </div>
                                  <span
                                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                                      item.sourceQty > 0
                                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                                        : "bg-stone-100 text-muted-foreground"
                                    }`}
                                  >
                                    Avail: {item.sourceQty} {item.unit}
                                  </span>
                                </button>
                              );
                            })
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

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                      <div>
                        <label className="text-[10px] font-bold text-muted-foreground block mb-1">
                          Quantity to Send ({selectedSource?.unit || line.unit}) *
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            placeholder="0"
                            value={line.qty}
                            onChange={(e) => updateLine(line.key, { qty: e.target.value })}
                            className={`w-full px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-950 border text-xs font-black text-foreground focus:outline-none ${
                              overLimit
                                ? "border-rose-500 text-rose-600"
                                : "border-[#E8D5C4] dark:border-zinc-700 focus:border-[var(--brand-deep-rose)]"
                            }`}
                          />
                          {selectedSource && avail > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                updateLine(line.key, { qty: String(avail) })
                              }
                              className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-zinc-800 border border-[#E8D5C4] dark:border-zinc-700 text-[10px] font-black text-[var(--brand-deep-rose)] hover:bg-[#FAF5EE] shrink-0"
                            >
                              All ({avail})
                            </button>
                          )}
                        </div>
                      </div>

                      {selectedSource && (
                        <div className="p-2 rounded-xl bg-white dark:bg-zinc-950 border border-[#E8D5C4]/70 dark:border-zinc-800 text-[10px] space-y-0.5">
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Source:</span>
                            <span
                              className={`font-bold ${
                                overLimit ? "text-rose-600" : "text-foreground"
                              }`}
                            >
                              {avail} → {Math.max(0, Number((avail - qtyNum).toFixed(2)))}{" "}
                              {selectedSource.unit}
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">{toLabel.split(" ")[0]} dest:</span>
                            <span className="font-bold text-emerald-700 dark:text-emerald-400">
                              {destNow} → {Number((destNow + qtyNum).toFixed(2))}{" "}
                              {selectedSource.unit}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, createEmptyTransferLine()])}
                className="w-full py-2.5 rounded-2xl border-2 border-dashed border-[#E8D5C4] dark:border-zinc-700 hover:border-[var(--brand-deep-rose)] bg-[#FAF5EE]/50 dark:bg-zinc-950 text-xs font-black text-[var(--brand-deep-rose)] transition-colors"
              >
                + Add Another Item to Transfer
              </button>
            </div>

            {/* Dispatch Note */}
            <div>
              <label className="text-[11px] font-black uppercase tracking-wider text-muted-foreground block mb-1">
                Dispatch Note / Delivery Slip Ref (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Morning dispatch via tempo, handed to Ramesh..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF5EE] dark:bg-zinc-800/70 border border-[#E8D5C4] dark:border-zinc-700 text-foreground text-xs"
              />
            </div>

            {/* Submit Actions */}
            <div className="flex gap-2.5 pt-2 pb-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-3 px-3 rounded-2xl border border-[#E8D5C4] dark:border-zinc-700 font-bold text-foreground hover:bg-[#FAF5EE] text-xs shrink-0"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-[2] min-w-0 py-3 px-3 rounded-2xl bg-[var(--brand-deep-rose)] hover:bg-[#882450] text-white font-black text-xs sm:text-sm uppercase tracking-wider shadow-lg transition-all active:scale-95 disabled:opacity-50 truncate"
              >
                {submitting
                  ? "Transferring..."
                  : `🚚 Send to ${toLabel.split(" (")[0]}`}
              </button>
            </div>
          </form>
        ) : (
          /* Transfer History List */
          <div className="space-y-3">
            {loadingHistory ? (
              <div className="py-10 text-center text-muted-foreground text-xs">
                Loading transfer history...
              </div>
            ) : history.length === 0 ? (
              <div className="py-10 text-center space-y-2 bg-[#FAF5EE]/60 dark:bg-zinc-900 rounded-2xl border border-[#E8D5C4]/70 dark:border-zinc-800">
                <div className="text-2xl">🚚</div>
                <p className="font-bold text-foreground text-sm">No stock transfers yet</p>
                <p className="text-xs text-muted-foreground">
                  Send items from Central Warehouse (Warasiya) to any outlet and they will appear here.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[55vh] overflow-y-auto pr-1">
                {history.map((t) => (
                  <div
                    key={t.id}
                    className="p-3.5 rounded-2xl bg-[#FAF5EE]/70 dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-800 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="font-black text-xs text-foreground flex items-center gap-1.5">
                        <span>{t.fromBranch ? t.fromBranch.name : "Central Warehouse"}</span>
                        <span className="text-[var(--brand-deep-rose)]">→</span>
                        <span>{t.toBranch ? t.toBranch.name : "Central Warehouse"}</span>
                      </div>
                      <span className="text-[10px] text-muted-foreground font-mono">
                        {new Date(t.createdAt).toLocaleString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {t.items.map((item, i) => (
                        <span
                          key={i}
                          className="px-2 py-0.5 rounded-lg bg-white dark:bg-zinc-950 border border-[#E8D5C4]/80 dark:border-zinc-800 text-[11px] font-bold text-foreground"
                        >
                          {item.name} × {item.qty} {item.unit}
                        </span>
                      ))}
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-muted-foreground pt-1 border-t border-[#E8D5C4]/50 dark:border-zinc-800">
                      <span>By: {t.transferredBy}{t.notes ? ` · "${t.notes}"` : ""}</span>
                      {t.totalValue > 0 && (
                        <span className="font-bold text-foreground">
                          Est. Value: ₹{t.totalValue.toLocaleString("en-IN")}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
