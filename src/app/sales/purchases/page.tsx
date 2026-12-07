"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useSession } from "next-auth/react";
import { Receipt21, AddCircle, Refresh2, Shop } from "iconsax-react";
import { BackButton } from "@/components/ui/BackButton";
import VendorPurchaseBillModal from "@/components/admin/inventory/VendorPurchaseBillModal";
import type { RawInventoryItem } from "@/components/admin/inventory/RawInventoryExplorer";

interface SalesBranchInfo {
  id: string;
  name: string;
  code: string;
}

interface SalesVendorOption {
  id: string;
  name: string;
  shopName: string | null;
  category: string | null;
  currentBalance: number | null;
}

interface RecentPurchaseBill {
  id: string;
  date: string;
  amount: number;
  paymentMethod: string;
  referenceNo: string | null;
  description: string | null;
  purchaseItems: Array<{
    name: string;
    qty: number;
    unit: string;
    totalCost?: number;
  }>;
  retailer: {
    id: string;
    name: string;
    shopName: string | null;
    category: string | null;
  };
  createdBy: string;
  inventoryBranch: SalesBranchInfo | null;
}

export default function SalesPurchaseBillsPage() {
  const { data: session } = useSession();
  const role = ((session?.user as any)?.role || "").toUpperCase();
  const isSales = role === "SALESPERSON";

  const [selectedBranchId, setSelectedBranchId] = useState<string>("");
  const [branch, setBranch] = useState<SalesBranchInfo | null>(null);
  const [branches, setBranches] = useState<SalesBranchInfo[]>([]);
  const [vendors, setVendors] = useState<SalesVendorOption[]>([]);
  const [catalog, setCatalog] = useState<RawInventoryItem[]>([]);
  const [recentBills, setRecentBills] = useState<RecentPurchaseBill[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const loadBills = useCallback(async (branchOverride?: string) => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const q = branchOverride ? `?branchId=${encodeURIComponent(branchOverride)}` : "";
      const res = await fetch(`/api/v1/sales/purchase-bills${q}`);
      const json = await res.json();
      if (!res.ok || !json?.success) {
        setErrorMsg(json?.error || "Could not load local purchase bills.");
        return;
      }
      const d = json.data;
      setBranch(d.branch || null);
      setSelectedBranchId(d.branch?.id || "");
      setBranches(Array.isArray(d.branches) ? d.branches : []);
      setVendors(Array.isArray(d.vendors) ? d.vendors : []);
      setCatalog(Array.isArray(d.catalog) ? d.catalog : []);
      setRecentBills(Array.isArray(d.recentBills) ? d.recentBills : []);
    } catch (err: any) {
      setErrorMsg(err?.message || "Network error loading purchase bills.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBills();
  }, [loadBills]);

  const todayCount = recentBills.filter(
    (b) => new Date(b.date).toDateString() === new Date().toDateString()
  ).length;

  const todaySpend = recentBills
    .filter((b) => new Date(b.date).toDateString() === new Date().toDateString())
    .reduce((sum, b) => sum + Number(b.amount || 0), 0);

  return (
    <div className="space-y-6 pb-20">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <BackButton fallback="/sales" label="Back to Sales" variant="outline" size="sm" />
        <button
          type="button"
          onClick={() => loadBills(selectedBranchId || undefined)}
          disabled={loading}
          className="px-3.5 py-2 rounded-xl bg-white dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-800 text-xs font-bold text-foreground hover:bg-[#FAF5EE] flex items-center gap-1.5"
        >
          <Refresh2 color="currentColor" size={15} className={loading ? "animate-spin" : ""} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Header Card */}
      <div className="rounded-3xl bg-gradient-to-br from-[#FFF9ED] via-[#FFFDF7] to-white dark:from-zinc-900 dark:via-zinc-900 dark:to-zinc-950 border border-[#E8D5C4] dark:border-zinc-800 p-5 sm:p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--brand-deep-rose)]/10 text-[var(--brand-deep-rose)] text-[11px] font-black uppercase tracking-wider">
            <Shop color="currentColor" size={14} variant="Bold" />
            <span>
              {branch ? `${branch.name} (${branch.code})` : "Branch Outlet Stock"}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-foreground flex items-center gap-2.5">
            <Receipt21 color="currentColor" size={28} variant="Bold" className="text-[var(--brand-deep-rose)]" />
            <span>Local Vendor Purchase Bills</span>
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground max-w-xl">
            When your outlet buys dairy, fruits, boxes, candles, or ingredients locally, record the vendor bill here — purchased items add directly into{" "}
            <strong className="text-foreground">{branch?.name || "your branch"}</strong> inventory automatically.
          </p>
        </div>

        <div className="flex flex-col sm:items-end gap-2.5 shrink-0">
          {!isSales && branches.length > 1 && (
            <select
              value={selectedBranchId}
              onChange={(e) => {
                setSelectedBranchId(e.target.value);
                loadBills(e.target.value);
              }}
              className="px-3.5 py-2 rounded-xl bg-white dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-700 text-xs font-bold text-foreground"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  📍 {b.name} ({b.code})
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            disabled={!branch || loading}
            onClick={() => setShowModal(true)}
            className="px-5 py-3 rounded-2xl bg-[var(--brand-deep-rose)] hover:bg-[#882450] text-white font-black text-xs sm:text-sm uppercase tracking-wider shadow-lg shadow-[var(--brand-deep-rose)]/20 flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50"
          >
            <AddCircle color="currentColor" size={20} variant="Bold" />
            <span>🧾 Enter Purchase Bill</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold">
          ⚠️ {errorMsg}
        </div>
      )}

      {/* Quick Branch Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="p-4 rounded-2xl bg-card border border-[#E8D5C4] dark:border-zinc-800 shadow-xs">
          <div className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
            Bills Today
          </div>
          <div className="text-2xl font-black text-foreground mt-1">{todayCount}</div>
        </div>
        <div className="p-4 rounded-2xl bg-card border border-[#E8D5C4] dark:border-zinc-800 shadow-xs">
          <div className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
            Today&apos;s Purchase Value
          </div>
          <div className="text-2xl font-black text-emerald-700 dark:text-emerald-400 mt-1">
            ₹{todaySpend.toLocaleString("en-IN")}
          </div>
        </div>
        <div className="col-span-2 sm:col-span-1 p-4 rounded-2xl bg-card border border-[#E8D5C4] dark:border-zinc-800 shadow-xs">
          <div className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
            Stocked Items in Catalog
          </div>
          <div className="text-2xl font-black text-foreground mt-1">
            {catalog.filter((c) => Number(c.currentStock) > 0).length}
            <span className="text-xs font-bold text-muted-foreground ml-1">
              / {catalog.length}
            </span>
          </div>
        </div>
      </div>

      {/* Recent Branch Purchase Bills */}
      <div className="rounded-3xl bg-card border border-[#E8D5C4] dark:border-zinc-800 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E8D5C4]/70 dark:border-zinc-800 flex items-center justify-between">
          <div>
            <h2 className="font-black text-base text-foreground">
              Recent Local Purchase Bills ({recentBills.length})
            </h2>
            <p className="text-xs text-muted-foreground">
              All items below were automatically added to {branch?.name || "this branch"}&apos;s stock.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="p-10 text-center text-xs text-muted-foreground">
            Loading branch purchase bills...
          </div>
        ) : recentBills.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <div className="text-3xl">🧾</div>
            <div>
              <p className="font-bold text-sm text-foreground">
                No local purchase bills recorded for {branch?.name || "this branch"} yet
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                Click <strong>🧾 Enter Purchase Bill</strong> whenever your outlet purchases raw ingredients or party shop supplies.
              </p>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[#E8D5C4]/60 dark:divide-zinc-800">
            {recentBills.map((bill) => (
              <div key={bill.id} className="p-4 sm:p-5 space-y-2.5 hover:bg-[#FAF5EE]/40 dark:hover:bg-zinc-900/40 transition-colors">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-black text-sm text-foreground truncate">
                      {bill.retailer.shopName || bill.retailer.name}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {new Date(bill.date).toLocaleString("en-IN", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                      {bill.referenceNo ? ` · Bill #${bill.referenceNo}` : ""}
                      {` · By ${bill.createdBy}`}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-black text-base text-foreground">
                      ₹{bill.amount.toLocaleString("en-IN")}
                    </div>
                    <span className="inline-block text-[10px] font-bold px-2 py-0.5 rounded bg-stone-100 dark:bg-zinc-800 text-muted-foreground font-mono">
                      {bill.paymentMethod}
                    </span>
                  </div>
                </div>

                {bill.purchaseItems.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {bill.purchaseItems.map((item, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border border-emerald-500/20 text-[11px] font-bold"
                      >
                        <span>📦</span>
                        <span>
                          {item.name} × {item.qty} {item.unit}
                        </span>
                      </span>
                    ))}
                  </div>
                ) : (
                  bill.description && (
                    <p className="text-xs text-muted-foreground">{bill.description}</p>
                  )
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {toastMsg && (
        <div className="fixed bottom-20 md:bottom-5 right-5 z-[99999] max-w-sm px-4 py-3 rounded-2xl bg-emerald-600 text-white font-bold text-xs shadow-2xl border border-emerald-400/50 flex items-center justify-between gap-3">
          <span>✅ {toastMsg}</span>
          <button
            type="button"
            onClick={() => setToastMsg(null)}
            className="text-white/80 hover:text-white font-black"
          >
            ✕
          </button>
        </div>
      )}

      {branch && (
        <VendorPurchaseBillModal
          open={showModal}
          onClose={() => setShowModal(false)}
          onSaved={async (summaryMessage) => {
            setToastMsg(summaryMessage);
            setTimeout(() => setToastMsg(null), 5500);
            await loadBills(branch.id);
          }}
          catalogItems={catalog}
          branches={branches}
          defaultBranchId={branch.id}
          isSales={isSales}
          lockedBranchName={`${branch.name} (${branch.code})`}
          submitUrl="/api/v1/sales/purchase-bills"
          externalVendors={vendors}
          hideVendorBalance={isSales}
        />
      )}
    </div>
  );
}

