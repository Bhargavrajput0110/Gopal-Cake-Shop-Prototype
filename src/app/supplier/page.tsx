"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useOrders } from "@/context/OrderContext";
import { motion, AnimatePresence } from "framer-motion";
import { Box, TruckFast, TickCircle, Warning2, Logout, BoxSearch, Clock, BoxTick, Refresh2 } from "iconsax-react";
import NumberTicker from "@/components/magicui/NumberTicker";
import { useSession } from "next-auth/react";
import { authSignOut } from "@/lib/authUtils";
import { toBranchShortName } from "@/lib/branches";

type LiveIngredientRequest = {
  id: string;
  orderId: string;
  orderNumber?: string;
  itemCode?: string;
  itemName: string;
  qty?: number | null;
  unit?: string | null;
  status: string;
  createdAt?: string;
  timestamp?: string;
  requestedByName?: string;
  branch?: string;
  timeTarget?: string;
  priorityLevel?: string;
  note?: string;
};

function isResolvedStatus(status?: string): boolean {
  const s = (status || "").toUpperCase();
  return s === "RESOLVED" || s === "FULFILLED" || s === "DELIVERED";
}

export default function SupplierDashboard() {
  const { data: session } = useSession();
  const router = useRouter();
  const { orders, updateIngredientRequestStatus } = useOrders();
  const [activeTab, setActiveTab] = useState<"pending" | "resolved">("pending");
  const [dbRequests, setDbRequests] = useState<LiveIngredientRequest[]>([]);
  const [loadingDb, setLoadingDb] = useState(true);
  const [fulfillingId, setFulfillingId] = useState<string | null>(null);

  const partnerName = session?.user?.name || "Supplier & Vendor Portal";
  const partnerRole = ((session?.user as any)?.role || "SUPPLIER").replace(/_/g, " ");
  const partnerId = session?.user?.id || "LIVE-PORTAL";

  const fetchDbRequests = useCallback(async () => {
    try {
      setLoadingDb(true);
      const res = await fetch("/api/v1/supplier/requests");
      if (!res.ok) return;
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setDbRequests(json.data);
      }
    } catch (err) {
      console.warn("[Supplier] Live ingredient request fetch error:", err);
    } finally {
      setLoadingDb(false);
    }
  }, []);

  useEffect(() => {
    fetchDbRequests();
  }, [fetchDbRequests]);

  const handleSignOut = () => {
    authSignOut("/login");
    document.cookie = "e2e-bypass-auth=; path=/; max-age=0";
    router.push("/login");
  };

  // Merge authoritative DB IngredientRequests with any optimistic OrderContext requests
  const allRequests = useMemo(() => {
    const byId = new Map<string, LiveIngredientRequest>();

    for (const r of dbRequests) {
      byId.set(r.id, r);
    }

    for (const order of orders) {
      if (!order.ingredientRequests?.length) continue;
      for (const req of order.ingredientRequests as any[]) {
        const existing = byId.get(req.id);
        byId.set(req.id, {
          ...existing,
          ...req,
          orderId: order.id,
          orderNumber: (order as any).orderNumber || existing?.orderNumber || order.id,
          branch: existing?.branch || toBranchShortName(order.branch),
          priorityLevel: existing?.priorityLevel || order.priorityLevel,
          timeTarget: existing?.timeTarget || order.timeTarget,
        });
      }
    }

    return Array.from(byId.values());
  }, [dbRequests, orders]);

  const visibleRequests = useMemo(() => {
    return allRequests.filter((r) =>
      activeTab === "pending" ? !isResolvedStatus(r.status) : isResolvedStatus(r.status)
    );
  }, [allRequests, activeTab]);

  const sortedRequests = useMemo(() => {
    return [...visibleRequests].sort(
      (a, b) =>
        new Date(a.timeTarget || a.createdAt || Date.now()).getTime() -
        new Date(b.timeTarget || b.createdAt || Date.now()).getTime()
    );
  }, [visibleRequests]);

  const pendingCount = allRequests.filter((r) => !isResolvedStatus(r.status)).length;
  const resolvedCount = allRequests.filter((r) => isResolvedStatus(r.status)).length;

  const handleFulfill = async (orderId: string, reqId: string) => {
    try {
      setFulfillingId(reqId);
      setDbRequests((prev) =>
        prev.map((r) => (r.id === reqId ? { ...r, status: "RESOLVED" } : r))
      );
      await updateIngredientRequestStatus(orderId, reqId, "resolved", partnerName);
      await fetchDbRequests();
    } finally {
      setFulfillingId(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#FDFBF7] pb-24 md:pb-12 text-[#3E2723] font-sans">
      {/* Header */}
      <div className="bg-white/80 backdrop-blur-md border-b border-border sticky top-0 z-40 shadow-sm">
        <div className="container mx-auto px-4 py-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="p-3 rounded-2xl bg-indigo-50 border border-indigo-100 text-indigo-600 hidden sm:block">
                <TruckFast color="currentColor" className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-2xl md:text-3xl font-serif font-black tracking-tight text-foreground flex items-center gap-2">
                  {partnerName}
                </h1>
                <p className="text-[10px] md:text-xs font-bold text-muted-foreground uppercase tracking-widest mt-1 flex flex-wrap gap-2">
                  <span>{partnerRole}</span>
                  <span>&bull;</span>
                  <span>ID: {partnerId.slice(0, 10)}</span>
                  <span>&bull;</span>
                  <span>Live Kitchen Queue</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex gap-2">
                <div className="bg-white border border-border px-4 py-2 rounded-xl flex flex-col items-center justify-center min-w-[80px] shadow-sm">
                  <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Pending</span>
                  <span className="text-xl font-black text-rose-600"><NumberTicker value={pendingCount} /></span>
                </div>
                <div className="bg-white border border-border px-4 py-2 rounded-xl flex flex-col items-center justify-center min-w-[80px] shadow-sm">
                  <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Fulfilled</span>
                  <span className="text-xl font-black text-emerald-600"><NumberTicker value={resolvedCount} /></span>
                </div>
              </div>
              <button
                onClick={fetchDbRequests}
                disabled={loadingDb}
                className="p-3 rounded-xl bg-secondary hover:bg-secondary/80 text-foreground transition-colors border border-border"
                title="Refresh requests"
              >
                <Refresh2 color="currentColor" className={`w-5 h-5 ${loadingDb ? "animate-spin" : ""}`} />
              </button>
              <button onClick={handleSignOut} className="p-3 rounded-xl bg-secondary hover:bg-rose-50 hover:text-rose-600 text-muted-foreground transition-colors border border-border">
                <Logout color="currentColor" className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="container mx-auto px-4 py-8 max-w-5xl">
        {/* Tabs */}
        <div className="flex bg-secondary/50 p-1 rounded-xl w-fit mb-8 border border-border">
          <button
            onClick={() => setActiveTab("pending")}
            className={`px-8 py-2.5 rounded-lg text-sm font-bold transition-all flex items-center gap-2 ${activeTab === "pending" ? "bg-white shadow-sm text-foreground" : "text-muted-foreground hover:bg-white/50"}`}
          >
            <BoxSearch color="currentColor" className="w-4 h-4" /> Pending Requests
            {pendingCount > 0 && <span className="bg-rose-500 text-white px-2 py-0.5 rounded text-[10px] animate-pulse">{pendingCount}</span>}
          </button>
          <button
            onClick={() => setActiveTab("resolved")}
            className={`px-8 py-2.5 rounded-lg text-sm font-bold transition-all flex items-center gap-2 ${activeTab === "resolved" ? "bg-white shadow-sm text-foreground" : "text-muted-foreground hover:bg-white/50"}`}
          >
            <BoxTick color="currentColor" className="w-4 h-4" /> Fulfilled
          </button>
        </div>

        {/* List */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <AnimatePresence mode="popLayout">
            {sortedRequests.map((req) => {
              const resolved = isResolvedStatus(req.status);
              const ts = req.createdAt || req.timestamp;
              return (
                <motion.div
                  key={req.id}
                  layout
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  className="bg-white rounded-3xl border border-border shadow-sm p-6 relative overflow-hidden group hover:shadow-lg transition-all hover:border-indigo-200"
                >
                  <div className={`absolute top-0 left-0 w-1 h-full ${resolved ? "bg-emerald-500" : "bg-rose-500"}`} />

                  <div className="flex justify-between items-start mb-4">
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-widest text-indigo-600 mb-1 flex items-center gap-1">
                        <Box color="currentColor" className="w-3 h-3" />
                        Order #{req.orderNumber || req.orderId} · {req.requestedByName || "Kitchen"}
                      </p>
                      <h3 className="text-xl font-black text-foreground leading-tight">{req.itemName}</h3>
                    </div>
                    {req.priorityLevel === "urgent" && !resolved && (
                      <span className="bg-rose-100 text-rose-700 px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider flex items-center gap-1 animate-pulse">
                        <Warning2 color="currentColor" className="w-3 h-3" /> Urgent
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-4 mb-6">
                    <div className="bg-secondary/40 rounded-xl p-3 border border-border">
                      <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Quantity Required</p>
                      <p className="text-lg font-black text-foreground mt-0.5">
                        {req.qty ?? "1"} {req.unit || ""}
                      </p>
                    </div>
                    <div className="bg-secondary/40 rounded-xl p-3 border border-border">
                      <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Target Branch</p>
                      <p className="text-sm font-bold text-foreground mt-1 line-clamp-1">{req.branch || "Central Kitchen"}</p>
                    </div>
                  </div>

                  {req.note && (
                    <div className="bg-indigo-50/50 rounded-xl p-4 border border-indigo-100 mb-6 relative">
                      <p className="text-[10px] font-black uppercase tracking-widest text-indigo-500 mb-1">Chef&apos;s Note</p>
                      <p className="text-sm font-medium text-foreground">&ldquo;{req.note}&rdquo;</p>
                    </div>
                  )}

                  <div className="flex items-center justify-between mt-auto pt-4 border-t border-border border-dashed">
                    <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
                      <Clock color="currentColor" className="w-4 h-4" />
                      <span>
                        Requested:{" "}
                        {ts
                          ? new Date(ts).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true })
                          : "Just now"}
                      </span>
                    </div>

                    {!resolved ? (
                      <button
                        onClick={() => handleFulfill(req.orderId, req.id)}
                        disabled={fulfillingId === req.id}
                        className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-xl font-bold text-sm shadow-md shadow-indigo-200 transition-all active:scale-95 flex items-center gap-2"
                      >
                        <TickCircle color="currentColor" className="w-4 h-4" />
                        {fulfillingId === req.id ? "Updating..." : "Fulfill Order"}
                      </button>
                    ) : (
                      <div className="px-6 py-2.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl font-bold text-sm flex items-center gap-2">
                        <TickCircle color="currentColor" className="w-4 h-4" /> Delivered
                      </div>
                    )}
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>

        {sortedRequests.length === 0 && (
          <div className="text-center py-32 opacity-60 bg-white/50 rounded-3xl border-2 border-dashed border-border mt-8">
            <BoxTick color="currentColor" className="w-16 h-16 mx-auto mb-6 text-muted-foreground opacity-50" />
            <h3 className="font-serif text-2xl font-black text-foreground">No {activeTab} requests.</h3>
            <p className="text-sm font-medium mt-2 text-muted-foreground">The kitchen is fully stocked right now.</p>
          </div>
        )}
      </div>
    </div>
  );
}
