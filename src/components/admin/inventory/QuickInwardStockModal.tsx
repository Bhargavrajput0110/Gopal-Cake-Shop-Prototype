"use client";

import React, { useState, useEffect } from "react";
import { CloseSquare, TickCircle, Calendar, Box, Warning2 } from "iconsax-react";
import { Button } from "@/components/ui/button";

export interface StockBranchOption {
  id: string;
  name: string;
  shortName: string;
  code?: string;
}

export interface QuickInwardProduct {
  id: string;
  name: string;
  basePrice: number | string;
}

interface QuickInwardStockModalProps {
  isOpen: boolean;
  mode: "FRESH_BAKES" | "HOT_BAKES";
  product: QuickInwardProduct | null;
  branches: StockBranchOption[];
  onClose: () => void;
  onSuccess: (message: string) => void;
}

function getFutureDateStr(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return d.toISOString().split("T")[0];
}

export function QuickInwardStockModal({
  isOpen,
  mode,
  product,
  branches,
  onClose,
  onSuccess,
}: QuickInwardStockModalProps) {
  const isFresh = mode === "FRESH_BAKES";
  const [branchId, setBranchId] = useState("");
  const [quantity, setQuantity] = useState<number>(isFresh ? 4 : 30);
  const [weight, setWeight] = useState("500g");
  const [flavor, setFlavor] = useState("");
  const [sellingPrice, setSellingPrice] = useState<number>(400);
  const [shelfLifeDays, setShelfLifeDays] = useState<number>(isFresh ? 2 : 1);
  const [bestBeforeDate, setBestBeforeDate] = useState<string>(getFutureDateStr(isFresh ? 2 : 1));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isOpen || !product) return;
    setError("");
    setQuantity(isFresh ? 4 : 30);
    setWeight("500g");
    setFlavor("");
    setSellingPrice(Math.max(0, Number(product.basePrice) || (isFresh ? 400 : 30)));
    const defaultDays = isFresh ? 2 : 1;
    setShelfLifeDays(defaultDays);
    setBestBeforeDate(getFutureDateStr(defaultDays));
    if (!branchId && branches.length > 0) {
      setBranchId(branches[0].id);
    }
  }, [isOpen, product, isFresh, branches, branchId]);

  if (!isOpen || !product) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchId) {
      setError("Please select a branch.");
      return;
    }
    if (quantity < 1) {
      setError("Quantity must be at least 1.");
      return;
    }

    try {
      setSubmitting(true);
      setError("");

      const payload = isFresh
        ? {
            branchId,
            category: "FRESH_BAKES",
            title: `${product.name} (${quantity} units)`,
            bestBeforeDate,
            items: [
              {
                productId: product.id,
                itemTitle: product.name,
                flavor: flavor.trim() || undefined,
                variantWeight: weight,
                sellingPrice,
                bestBeforeDate,
                quantity: Math.min(100, quantity),
              },
            ],
          }
        : {
            branchId,
            category: "HOT_BAKES",
            title: `${product.name} Morning Batch (${quantity} pcs)`,
            isBarcodeTracked: false,
            openingQty: Math.min(500, quantity),
            closingQty: Math.min(500, quantity),
            bestBeforeDate,
            items: [],
          };

      const res = await fetch("/api/v1/admin/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to add inventory batch");
      }

      const targetBranchName = branches.find((b) => b.id === branchId)?.shortName || "branch";
      onSuccess(
        isFresh
          ? `Added ${quantity} barcode unit(s) of "${product.name}" to ${targetBranchName} counter inventory.`
          : `Inwarded ${quantity} pcs of "${product.name}" to ${targetBranchName} counter inventory.`
      );
      onClose();
    } catch (err: any) {
      setError(err.message || "Failed to save inventory stock");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="bg-white rounded-3xl shadow-2xl border border-black/10 w-full max-w-md p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-black/5 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
              <Box color="currentColor" className="w-5 h-5" variant="Bold" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-black text-[#3E2723] truncate">
                {isFresh ? "Add Counter Cake Stock" : "Add Hot Bakes Stock"}
              </h3>
              <p className="text-xs text-muted-foreground truncate">{product.name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="p-1 text-muted-foreground hover:text-foreground rounded-full"
          >
            <CloseSquare color="currentColor" className="w-5 h-5" variant="Bold" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 text-sm">
          {error && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
              <Warning2 color="currentColor" className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="text-xs font-bold text-[#3E2723] uppercase tracking-wider block mb-1">
              Outlet Branch *
            </label>
            <select
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="w-full px-3 py-2 bg-black/[0.03] border border-black/10 rounded-xl font-bold text-[#3E2723]"
              required
            >
              <option value="">Select branch...</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.shortName} ({b.name})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-[#3E2723] uppercase tracking-wider block mb-1">
                {isFresh ? "Quantity (Cakes)" : "Quantity (Pcs)"} *
              </label>
              <input
                type="number"
                min={1}
                max={isFresh ? 100 : 500}
                value={quantity}
                onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                className="w-full px-3 py-2 bg-black/[0.03] border border-black/10 rounded-xl font-bold text-[#3E2723]"
                required
              />
            </div>

            {isFresh ? (
              <div>
                <label className="text-xs font-bold text-[#3E2723] uppercase tracking-wider block mb-1">
                  Price (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  value={sellingPrice}
                  onChange={(e) => setSellingPrice(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 bg-black/[0.03] border border-black/10 rounded-xl font-bold text-[#3E2723]"
                  required
                />
              </div>
            ) : (
              <div>
                <label className="text-xs font-bold text-[#3E2723] uppercase tracking-wider block mb-1">
                  Shelf Life
                </label>
                <select
                  value={shelfLifeDays}
                  onChange={(e) => {
                    const days = Number(e.target.value);
                    setShelfLifeDays(days);
                    setBestBeforeDate(getFutureDateStr(days));
                  }}
                  className="w-full px-3 py-2 bg-black/[0.03] border border-black/10 rounded-xl font-bold text-[#3E2723]"
                >
                  <option value={1}>Today Fresh (1 Day)</option>
                  <option value={2}>2 Days</option>
                </select>
              </div>
            )}
          </div>

          {isFresh && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-[#3E2723] uppercase tracking-wider block mb-1">
                  Weight / Size
                </label>
                <select
                  value={weight}
                  onChange={(e) => setWeight(e.target.value)}
                  className="w-full px-3 py-2 bg-black/[0.03] border border-black/10 rounded-xl font-bold text-[#3E2723]"
                >
                  {(/\bmuffin\b/i.test(product.name) && !/tea\s*cake/i.test(product.name)
                    ? ["Muffin (Fixed)"]
                    : /plum\s*cake/i.test(product.name)
                    ? ["250 gm", "500 gm", "750 gm", "1kg", "1.5 kg", "2kg"]
                    : /tea\s*cake|dry\s*cake/i.test(product.name)
                    ? ["250 gm", "Muffin (Fixed)", "500 gm", "1kg", "1.5 kg", "2kg"]
                    : ["250g", "Muffin (Fixed)", "500g", "750g", "1kg", "1.5kg", "2kg", "Pastry"]
                  ).map((w) => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-[#3E2723] uppercase tracking-wider block mb-1">
                  Flavour (Optional)
                </label>
                <input
                  type="text"
                  value={flavor}
                  onChange={(e) => setFlavor(e.target.value)}
                  placeholder="e.g. Truffle"
                  className="w-full px-3 py-2 bg-black/[0.03] border border-black/10 rounded-xl text-[#3E2723]"
                />
              </div>
            </div>
          )}

          <div>
            <label className="text-xs font-bold text-[#3E2723] uppercase tracking-wider flex items-center gap-1.5 mb-1">
              <Calendar color="currentColor" className="w-3.5 h-3.5 text-amber-600" />
              <span>Best Before Date</span>
            </label>
            <input
              type="date"
              value={bestBeforeDate}
              onChange={(e) => setBestBeforeDate(e.target.value)}
              className="w-full px-3 py-2 bg-black/[0.03] border border-black/10 rounded-xl font-semibold text-[#3E2723]"
              required
            />
          </div>

          <div className="pt-2 flex justify-end gap-2 border-t border-black/5">
            <Button type="button" variant="outline" onClick={onClose} disabled={submitting} className="text-xs font-bold">
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={submitting}
              className="bg-[#3E2723] hover:bg-[#2C1810] text-white text-xs font-bold flex items-center gap-1.5"
            >
              <TickCircle color="currentColor" className="w-4 h-4" variant="Bold" />
              <span>{submitting ? "Saving..." : isFresh ? "Generate Stock & Barcodes" : "Add Counter Batch"}</span>
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

