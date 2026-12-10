"use client";

import React, { useState, useEffect, useMemo } from "react";
import { Receipt21 } from "iconsax-react";
import PurchaseBillItemsEditor, {
  createEmptyPurchaseLine,
  type PurchaseLineDraft,
} from "./PurchaseBillItemsEditor";
import {
  calculatePurchaseGst,
  type GstPriceMode,
  type GstSupplyType,
} from "@/lib/inventory/gst-rules";
import type { RawInventoryItem } from "./RawInventoryExplorer";

interface VendorOption {
  id: string;
  name: string;
  shopName: string | null;
  category: string | null;
  currentBalance?: number | null;
}

interface BranchOption {
  id: string;
  name: string;
  code: string;
}

interface VendorPurchaseBillModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: (summaryMessage: string) => void | Promise<void>;
  catalogItems: RawInventoryItem[];
  branches: BranchOption[];
  defaultBranchId?: string;
  isSales?: boolean;
  lockedBranchName?: string;
  submitUrl?: string;
  externalVendors?: VendorOption[];
  hideVendorBalance?: boolean;
}

export default function VendorPurchaseBillModal({
  open,
  onClose,
  onSaved,
  catalogItems,
  branches,
  defaultBranchId = "CENTRAL",
  isSales = false,
  lockedBranchName,
  submitUrl = "/api/v1/admin/accounts/logbook",
  externalVendors,
  hideVendorBalance = false,
}: VendorPurchaseBillModalProps) {
  const [vendors, setVendors] = useState<VendorOption[]>([]);
  const [loadingVendors, setLoadingVendors] = useState(false);

  const [retailerId, setRetailerId] = useState("");
  const [isNewVendor, setIsNewVendor] = useState(false);
  const [newVendorName, setNewVendorName] = useState("");
  const [newVendorShop, setNewVendorShop] = useState("");
  const [newVendorPhone, setNewVendorPhone] = useState("");

  const [targetBranchId, setTargetBranchId] = useState<string>(
    defaultBranchId === "ALL" ? "CENTRAL" : defaultBranchId || "CENTRAL"
  );
  const [lines, setLines] = useState<PurchaseLineDraft[]>([createEmptyPurchaseLine()]);
  const [gstEnabled, setGstEnabled] = useState<boolean>(true);
  const [gstSupplyType, setGstSupplyType] = useState<GstSupplyType>("INTRA_STATE");
  const [gstPriceMode, setGstPriceMode] = useState<GstPriceMode>("EXCLUSIVE");
  const [vendorGstin, setVendorGstin] = useState<string>("");
  const [billAmount, setBillAmount] = useState("");
  const [amountManuallyEdited, setAmountManuallyEdited] = useState(false);

  const [referenceNo, setReferenceNo] = useState("");
  const [billDate, setBillDate] = useState(() => new Date().toISOString().slice(0, 16));
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [markPaidImmediately, setMarkPaidImmediately] = useState(false);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setTargetBranchId(defaultBranchId === "ALL" ? "CENTRAL" : defaultBranchId || "CENTRAL");

    if (externalVendors) {
      setVendors(externalVendors);
      if (externalVendors.length === 0) setIsNewVendor(true);
      return;
    }

    let active = true;
    const loadVendors = async () => {
      try {
        setLoadingVendors(true);
        const res = await fetch("/api/v1/admin/accounts/retailers?partyType=VENDOR");
        const json = await res.json();
        if (active && json?.success && Array.isArray(json.data)) {
          setVendors(json.data);
          if (json.data.length === 0) setIsNewVendor(true);
        }
      } catch {
        // non-blocking
      } finally {
        if (active) setLoadingVendors(false);
      }
    };
    loadVendors();
    return () => {
      active = false;
    };
  }, [open, defaultBranchId, externalVendors]);

  const gstSummary = useMemo(
    () =>
      calculatePurchaseGst({
        lines: lines.map((l) => ({
          qty: Number(l.qty) || 0,
          unitCost: Number(l.unitCost) || 0,
          gstRate: l.gstRate ?? 5,
        })),
        gstEnabled,
        gstSupplyType,
        gstPriceMode,
        vendorGstin,
      }),
    [lines, gstEnabled, gstSupplyType, gstPriceMode, vendorGstin]
  );

  const itemsTotal = gstSummary.grandTotal;

  useEffect(() => {
    if (!amountManuallyEdited && itemsTotal > 0) {
      setBillAmount(String(Number(itemsTotal.toFixed(2))));
    }
  }, [itemsTotal, amountManuallyEdited]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!isNewVendor && !retailerId) {
      setErrorMsg("Please select a vendor/supplier or click + Quick Add New Supplier.");
      return;
    }
    if (isNewVendor && !newVendorName.trim()) {
      setErrorMsg("Please enter the supplier's name.");
      return;
    }

    const validItems = lines
      .map((l, idx) => ({ line: l, calc: gstSummary.lines[idx] }))
      .filter(({ line }) => line.name.trim() && Number(line.qty) > 0)
      .map(({ line, calc }) => ({
        rawIngredientId: line.rawIngredientId,
        name: line.name.trim(),
        category: line.category,
        unit: line.unit,
        qty: Number(line.qty),
        unitCost: Number(line.unitCost) || 0,
        gstRate: gstEnabled ? (line.gstRate ?? 0) : 0,
        taxableAmount: calc?.taxableAmount ?? 0,
        gstAmount: calc?.gstAmount ?? 0,
      }));

    if (validItems.length === 0) {
      setErrorMsg("Please select at least 1 purchased item and enter its quantity.");
      return;
    }

    const finalAmount = Number(billAmount) > 0 ? Number(billAmount) : Number(itemsTotal.toFixed(2));
    if (!finalAmount || finalAmount <= 0) {
      setErrorMsg("Please enter item rates or total bill amount (₹).");
      return;
    }

    try {
      setSubmitting(true);
      const res = await fetch(submitUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          retailerId: isNewVendor ? undefined : retailerId,
          newRetailerName: isNewVendor ? newVendorName.trim() : undefined,
          newRetailerShop: isNewVendor ? newVendorShop.trim() : undefined,
          newRetailerPhone: isNewVendor ? newVendorPhone.replace(/\D/g, "").slice(-10) : undefined,
          partyType: "VENDOR",
          type: "BILLING",
          date: billDate,
          amount: finalAmount,
          paymentMethod,
          referenceNo: referenceNo.trim() || undefined,
          description: notes.trim() || undefined,
          inventoryBranchId: targetBranchId,
          addToInventory: true,
          purchaseItems: validItems,
          gstDetails: {
            gstEnabled,
            gstSupplyType,
            gstPriceMode,
            taxableAmount: gstSummary.taxableAmount,
            cgstAmount: gstSummary.cgstAmount,
            sgstAmount: gstSummary.sgstAmount,
            igstAmount: gstSummary.igstAmount,
            totalGst: gstSummary.totalGst,
            grandTotal: finalAmount,
            vendorGstin: vendorGstin.trim().toUpperCase() || undefined,
          },
          markPaidImmediately,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json?.success) {
        setErrorMsg(json?.error || "Failed to save purchase bill.");
        return;
      }

      const branchLabel = json.data?.branchLabel || "Selected Branch";
      setLines([createEmptyPurchaseLine()]);
      setBillAmount("");
      setAmountManuallyEdited(false);
      setReferenceNo("");
      setVendorGstin("");
      setNotes("");
      setMarkPaidImmediately(false);
      onClose();
      await onSaved(
        `Added ${validItems.length} item(s) to ${branchLabel} & recorded ₹${finalAmount.toLocaleString("en-IN")} purchase bill${gstEnabled && gstSummary.totalGst > 0 ? ` (incl. ₹${gstSummary.totalGst.toLocaleString("en-IN")} GST)` : ""} in Accounts Ledger.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || "Network error saving purchase bill.");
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
        <div className="flex items-center justify-between border-b border-[#E8D5C4]/70 dark:border-zinc-800 pb-3 gap-2">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-[var(--brand-deep-rose)]/10 text-[var(--brand-deep-rose)]">
              <Receipt21 color="currentColor" size={22} variant="Bold" />
            </span>
            <div>
              <h3 className="font-black text-base sm:text-lg text-foreground">
                Record Vendor Purchase Bill → Auto-Stock
              </h3>
              <p className="text-[11px] text-muted-foreground">
                Purchased items go straight into the selected branch&apos;s inventory &amp; vendor accounts ledger.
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

        {errorMsg && (
          <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-bold text-xs">
            ⚠️ {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Supplier Picker */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="font-black uppercase tracking-wider text-muted-foreground text-[11px]">
                Vendor / Supplier *
              </label>
              <button
                type="button"
                onClick={() => setIsNewVendor((v) => !v)}
                className="text-xs font-bold text-[var(--brand-deep-rose)] hover:underline"
              >
                {isNewVendor ? "← Choose Existing Supplier" : "+ Quick Add New Supplier"}
              </button>
            </div>

            {!isNewVendor ? (
              <select
                value={retailerId}
                onChange={(e) => setRetailerId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF5EE] dark:bg-zinc-800/70 border border-[#E8D5C4] dark:border-zinc-700 text-xs sm:text-sm font-bold text-foreground"
                disabled={loadingVendors}
              >
                <option value="">
                  {loadingVendors ? "Loading suppliers..." : "-- Select Vendor / Supplier --"}
                </option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.shopName || v.name} {v.category ? `(${v.category})` : ""}
                    {!hideVendorBalance && v.currentBalance !== null && v.currentBalance !== undefined
                      ? ` — We Owe: ₹${Number(v.currentBalance).toLocaleString("en-IN")}`
                      : ""}
                  </option>
                ))}
              </select>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-3 rounded-2xl bg-[#FAF5EE] dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-800">
                <input
                  type="text"
                  placeholder="Supplier Contact Name *"
                  value={newVendorName}
                  onChange={(e) => setNewVendorName(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-white dark:bg-zinc-950 border border-[#E8D5C4] dark:border-zinc-700 font-bold text-foreground"
                />
                <input
                  type="text"
                  placeholder="Shop / Brand (e.g. Amul Depot)"
                  value={newVendorShop}
                  onChange={(e) => setNewVendorShop(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-white dark:bg-zinc-950 border border-[#E8D5C4] dark:border-zinc-700 text-foreground"
                />
                <input
                  type="tel"
                  maxLength={10}
                  placeholder="10-digit Mobile (optional)"
                  value={newVendorPhone}
                  onChange={(e) => setNewVendorPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                  className="px-3 py-2 rounded-xl bg-white dark:bg-zinc-950 border border-[#E8D5C4] dark:border-zinc-700 font-mono font-bold text-foreground"
                />
              </div>
            )}
          </div>

          {/* Itemized Branch Inventory Sync Editor */}
          <PurchaseBillItemsEditor
            enabled={true}
            onToggleEnabled={() => {}}
            selectedBranchId={targetBranchId}
            onBranchChange={setTargetBranchId}
            lines={lines}
            onLinesChange={setLines}
            catalogItems={catalogItems}
            branches={branches}
            isSales={isSales}
            lockedBranchName={lockedBranchName}
            gstEnabled={gstEnabled}
          />

          {/* Indian GST Rules & Live Tax Breakdown */}
          <div className="rounded-2xl border border-amber-300/80 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/25 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 cursor-pointer font-black text-amber-950 dark:text-amber-200 text-xs">
                <input
                  type="checkbox"
                  checked={gstEnabled}
                  onChange={(e) => {
                    setGstEnabled(e.target.checked);
                    setAmountManuallyEdited(false);
                  }}
                  className="w-4 h-4 accent-amber-600 rounded cursor-pointer"
                />
                <span>🇮🇳 Apply Indian GST Rules (Auto-Calculates CGST / SGST / IGST)</span>
              </label>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white dark:bg-zinc-900 border border-amber-300/70 text-amber-800 dark:text-amber-300">
                {gstEnabled ? "GST Tax Invoice" : "Non-GST / Unregistered"}
              </span>
            </div>

            {gstEnabled && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="text-[10px] font-bold uppercase tracking-wider text-amber-900/80 dark:text-amber-300 block mb-1">
                      Supply Type
                    </label>
                    <select
                      value={gstSupplyType}
                      onChange={(e) => setGstSupplyType(e.target.value as GstSupplyType)}
                      className="w-full px-2.5 py-2 rounded-xl bg-white dark:bg-zinc-950 border border-amber-300/80 dark:border-amber-800 font-bold text-xs text-foreground"
                    >
                      <option value="INTRA_STATE">Gujarat (CGST + SGST)</option>
                      <option value="INTER_STATE">Outside Gujarat (IGST)</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] font-bold uppercase tracking-wider text-amber-900/80 dark:text-amber-300 block mb-1">
                      Item Rate Mode
                    </label>
                    <select
                      value={gstPriceMode}
                      onChange={(e) => {
                        setGstPriceMode(e.target.value as GstPriceMode);
                        setAmountManuallyEdited(false);
                      }}
                      className="w-full px-2.5 py-2 rounded-xl bg-white dark:bg-zinc-950 border border-amber-300/80 dark:border-amber-800 font-bold text-xs text-foreground"
                    >
                      <option value="EXCLUSIVE">GST Extra (Add on rate)</option>
                      <option value="INCLUSIVE">GST Included in rate</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] font-bold uppercase tracking-wider text-amber-900/80 dark:text-amber-300 block mb-1">
                      Supplier GSTIN (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={15}
                      placeholder="e.g. 24ABCDE1234F1Z5"
                      value={vendorGstin}
                      onChange={(e) => setVendorGstin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                      className="w-full px-2.5 py-2 rounded-xl bg-white dark:bg-zinc-950 border border-amber-300/80 dark:border-amber-800 font-mono font-bold text-xs text-foreground uppercase"
                    />
                  </div>
                </div>

                {/* Live GST Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-amber-300/60 dark:border-amber-800/50 text-xs">
                  <div className="bg-white/90 dark:bg-zinc-900 rounded-xl px-2.5 py-2 border border-amber-200/80">
                    <div className="text-[10px] text-muted-foreground font-bold">Taxable Value</div>
                    <div className="font-black text-foreground">₹{gstSummary.taxableAmount.toLocaleString("en-IN")}</div>
                  </div>
                  {gstSupplyType === "INTRA_STATE" ? (
                    <>
                      <div className="bg-white/90 dark:bg-zinc-900 rounded-xl px-2.5 py-2 border border-amber-200/80">
                        <div className="text-[10px] text-muted-foreground font-bold">CGST</div>
                        <div className="font-black text-amber-800 dark:text-amber-300">₹{gstSummary.cgstAmount.toLocaleString("en-IN")}</div>
                      </div>
                      <div className="bg-white/90 dark:bg-zinc-900 rounded-xl px-2.5 py-2 border border-amber-200/80">
                        <div className="text-[10px] text-muted-foreground font-bold">SGST</div>
                        <div className="font-black text-amber-800 dark:text-amber-300">₹{gstSummary.sgstAmount.toLocaleString("en-IN")}</div>
                      </div>
                    </>
                  ) : (
                    <div className="col-span-2 bg-white/90 dark:bg-zinc-900 rounded-xl px-2.5 py-2 border border-amber-200/80">
                      <div className="text-[10px] text-muted-foreground font-bold">IGST (Inter-State)</div>
                      <div className="font-black text-amber-800 dark:text-amber-300">₹{gstSummary.igstAmount.toLocaleString("en-IN")}</div>
                    </div>
                  )}
                  <div className="bg-emerald-50 dark:bg-emerald-950/40 rounded-xl px-2.5 py-2 border border-emerald-300/80">
                    <div className="text-[10px] text-emerald-700 dark:text-emerald-300 font-bold">Grand Total</div>
                    <div className="font-black text-emerald-900 dark:text-emerald-200">₹{gstSummary.grandTotal.toLocaleString("en-IN")}</div>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Bill Total, Invoice No, Payment */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="font-bold text-foreground mb-1 block">
                Final Bill Amount (₹) *
              </label>
              <input
                type="number"
                min="1"
                step="any"
                required
                placeholder="0.00"
                value={billAmount}
                onChange={(e) => {
                  setBillAmount(e.target.value);
                  setAmountManuallyEdited(true);
                }}
                className="w-full px-3 py-2 rounded-xl bg-[#FAF5EE] dark:bg-zinc-800/70 border border-[#E8D5C4] dark:border-zinc-700 text-base font-black text-foreground"
              />
            </div>
            <div>
              <label className="font-bold text-foreground mb-1 block">Invoice / Bill No.</label>
              <input
                type="text"
                placeholder="e.g. INV-2026-841"
                value={referenceNo}
                onChange={(e) => setReferenceNo(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-[#FAF5EE] dark:bg-zinc-800/70 border border-[#E8D5C4] dark:border-zinc-700 font-mono text-foreground"
              />
            </div>
            <div>
              <label className="font-bold text-foreground mb-1 block">Bill Date &amp; Time</label>
              <input
                type="datetime-local"
                value={billDate}
                onChange={(e) => setBillDate(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-[#FAF5EE] dark:bg-zinc-800/70 border border-[#E8D5C4] dark:border-zinc-700 font-bold text-foreground"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center p-3 rounded-2xl bg-[#FAF5EE] dark:bg-zinc-900/70 border border-[#E8D5C4]/80 dark:border-zinc-800">
            <label className="inline-flex items-center gap-2 cursor-pointer font-bold text-foreground">
              <input
                type="checkbox"
                checked={markPaidImmediately}
                onChange={(e) => setMarkPaidImmediately(e.target.checked)}
                className="w-4 h-4 accent-emerald-600 rounded cursor-pointer"
              />
              <span>💸 Paid Immediately (not on credit)</span>
            </label>

            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold text-muted-foreground whitespace-nowrap">
                Mode:
              </span>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-950 border border-[#E8D5C4] dark:border-zinc-700 font-bold text-foreground"
              >
                <option value="CASH">💵 Cash</option>
                <option value="UPI">📱 UPI / QR</option>
                <option value="CARD">💳 Card</option>
                <option value="MANUAL">🧾 Bank NEFT / Cheque</option>
              </select>
            </div>
          </div>

          <div>
            <label className="font-bold text-foreground mb-1 block">Additional Notes (Optional)</label>
            <input
              type="text"
              placeholder="e.g. Verified quality by Ramesh, GST included"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[#FAF5EE] dark:bg-zinc-800/70 border border-[#E8D5C4] dark:border-zinc-700 text-foreground"
            />
          </div>

          <div className="pt-3 border-t border-[#E8D5C4]/70 dark:border-zinc-800 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl bg-[#FAF5EE] dark:bg-zinc-800 text-foreground font-bold border border-[#E8D5C4] dark:border-zinc-700"
            >
              ✕ Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 rounded-xl bg-[var(--brand-deep-rose)] hover:bg-[#882450] text-white font-bold uppercase tracking-wider shadow-md active:scale-95 transition-all disabled:opacity-50"
            >
              {submitting ? "Saving Bill & Stock..." : "✓ Save Purchase Bill & Add Stock"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

