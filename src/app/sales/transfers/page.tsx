"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import { useSession } from "next-auth/react";
import { SearchNormal1, CloseSquare, ArrowSwapHorizontal, ArchiveBook, Send, TruckFast, Warning2, Calendar } from "iconsax-react";
import { motion, AnimatePresence } from "framer-motion";
import { BackButton } from "@/components/ui/BackButton";
import { toBranchShortName, toBranchId } from "@/lib/branches";
import { getISTDateKey, shiftISTDateKey } from "@/lib/formatTime";

const fetcher = (url: string) => fetch(url).then(r => r.json());

const BRANCHES = [
  { id: "khanderao", name: "Khanderao Market", shortName: "Khanderao" },
  { id: "uma", name: "Uma Char Rasta", shortName: "Uma" },
  { id: "varasiya", name: "Warasiya Factory", shortName: "Warasiya" },

  { id: "elora", name: "Ellora Park", shortName: "Ellora Park" }
] as const;

// Statuses that are eligible for branch transfer
const TRANSFERABLE_STATUSES = [
  "NEW", "WAITING_FOR_CHEF", "CHEF_ACCEPTED", "MAKING", "DECORATING",
  "READY_FOR_PICKUP", "PENDING_ASSIGNMENT"
];

function matchesOrderQuery(order: any, query: string): boolean {
  if (!query) return true;
  const q = query.trim().toLowerCase().replace(/^#/, "");
  if (!q) return true;

  const orderNum = (order.orderNumber || order.id || "").toLowerCase();
  const idStr = (order.id || "").toLowerCase();
  const trackingStr = (order.trackingId || "").toLowerCase();
  const custName = (order.customerName || order.customer?.name || "").toLowerCase();
  const phone = (order.customerPhone || order.customer?.phone || "").toLowerCase();
  const status = (order.status || "").toLowerCase().replace(/_/g, " ");

  if (orderNum.includes(q) || idStr.includes(q) || trackingStr.includes(q) || custName.includes(q) || phone.includes(q) || status.includes(q)) {
    return true;
  }

  if (Array.isArray(order.items)) {
    for (const item of order.items) {
      const name = (item.name || item.product?.name || "").toLowerCase();
      if (name.includes(q)) return true;
    }
  }

  const cleanOrderNum = orderNum.replace(/[^a-z0-9]/g, "");
  const cleanQ = q.replace(/[^a-z0-9]/g, "");
  if (cleanQ && cleanOrderNum.endsWith(cleanQ)) return true;

  return false;
}

function matchesTransferQuery(t: any, query: string): boolean {
  if (!query) return true;
  const q = query.trim().toLowerCase().replace(/^#/, "");
  if (!q) return true;

  const order = t.order || {};
  const orderNum = (order.orderNumber || order.id || t.orderId || "").toLowerCase();
  const idStr = (t.id || order.id || "").toLowerCase();
  const custName = (order.customerName || order.customer?.name || "").toLowerCase();
  const phone = (order.customerPhone || order.customer?.phone || "").toLowerCase();
  const fromBranch = (toBranchShortName(t.fromBranchId) || "").toLowerCase();
  const toBranch = (toBranchShortName(t.toBranchId) || "").toLowerCase();
  const status = (t.status || "").toLowerCase().replace(/_/g, " ");

  if (orderNum.includes(q) || idStr.includes(q) || custName.includes(q) || phone.includes(q) || fromBranch.includes(q) || toBranch.includes(q) || status.includes(q)) {
    return true;
  }

  const cleanOrderNum = orderNum.replace(/[^a-z0-9]/g, "");
  const cleanQ = q.replace(/[^a-z0-9]/g, "");
  if (cleanQ && cleanOrderNum.endsWith(cleanQ)) return true;

  return false;
}

// ---------------------------------------------------------------------------
// Utility: convert a Date object to "YYYY-MM-DDTHH:mm" in LOCAL timezone
// This is what <input type="datetime-local"> expects — local time, no offset.
// ---------------------------------------------------------------------------
function toLocalInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------
export default function BranchTransferPage() {
  const [activeTab, setActiveTab] = useState<"local" | "outgoing" | "incoming">("local");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "PENDING" | "PROGRESS" | "READY">("ALL");
  const [dateFilter, setDateFilter] = useState<"TODAY" | "YESTERDAY" | "TOMORROW" | "ALL" | "PICK_DATE">("TODAY");
  const [pickedDate, setPickedDate] = useState<string>(() => getISTDateKey(new Date()));

  const { data: session } = useSession();
  const activeBranch = (session?.user as any)?.branchId || "";

  // Live toast notification state (no manual page refresh needed!)
  const [toast, setToast] = useState<{ id: number; title: string; message: string; tone: "success" | "info" | "warning" } | null>(null);
  const showToast = useCallback((title: string, message: string, tone: "success" | "info" | "warning" = "success", playSound = false) => {
    const id = Date.now();
    setToast({ id, title, message, tone });
    if (playSound && typeof window !== "undefined") {
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "sine";
          osc.frequency.setValueAtTime(880, ctx.currentTime);
          osc.frequency.setValueAtTime(1174.66, ctx.currentTime + 0.12);
          gain.gain.setValueAtTime(0.12, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.35);
        }
      } catch {}
    }
    setTimeout(() => {
      setToast((curr) => (curr && curr.id === id ? null : curr));
    }, 5000);
  }, []);

  // Fetch active transferable orders (lighter limit=100, 20s poll, keepPreviousData for zero flicker)
  const { data: ordersData, mutate: mutateOrders, isLoading: ordersLoading } = useSWR(
    `/api/v1/orders?status=${TRANSFERABLE_STATUSES.join(',')}${activeBranch ? `&branch=${encodeURIComponent(activeBranch)}` : ''}&sortField=targetDate&sortOrder=asc&limit=100`,
    fetcher,
    { refreshInterval: 20000, revalidateOnFocus: true, dedupingInterval: 3000, keepPreviousData: true }
  );

  // Single combined /api/v1/transfers call (50% fewer DB queries!) polled every 8s
  const { data: allTransfersRaw, mutate: mutateTransfers } = useSWR(
    `/api/v1/transfers`,
    fetcher,
    { refreshInterval: 8000, revalidateOnFocus: true, dedupingInterval: 2000, keepPreviousData: true }
  );

  const allTransfers = Array.isArray(allTransfersRaw) ? allTransfersRaw : [];
  const canonicalUserBranch = activeBranch ? toBranchId(activeBranch) : "";
  const incoming = canonicalUserBranch
    ? allTransfers.filter((t: any) => toBranchId(t.toBranchId) === canonicalUserBranch)
    : allTransfers;
  const outgoing = canonicalUserBranch
    ? allTransfers.filter((t: any) => toBranchId(t.fromBranchId) === canonicalUserBranch)
    : allTransfers;
  const mutateIncoming = mutateTransfers;
  const mutateOutgoing = mutateTransfers;

  const rawOrders = ordersData?.data || (Array.isArray(ordersData) ? ordersData : []);
  const outgoingTransfers = Array.isArray(outgoing) ? outgoing : [];
  const incomingTransfers = Array.isArray(incoming) ? incoming : [];

  // Detect new incoming swaps & status updates on outgoing swaps automatically (live notification without manual refresh)
  const prevIncomingIdsRef = useRef<Set<string> | null>(null);
  const prevOutgoingStatusRef = useRef<Map<string, string> | null>(null);

  useEffect(() => {
    if (!Array.isArray(incoming)) return;
    const currentIds = new Set<string>(incoming.map((t: any) => t.id));
    if (prevIncomingIdsRef.current !== null) {
      const newlyArrived = incoming.filter((t: any) => !prevIncomingIdsRef.current!.has(t.id) && t.status === "PENDING");
      if (newlyArrived.length > 0) {
        const first = newlyArrived[0];
        const ordNum = first.order?.orderNumber || first.orderId;
        const fromName = toBranchShortName(first.fromBranchId);
        showToast(
          "🔔 New Branch Swap Received!",
          `Order ${ordNum} transferred from ${fromName} Branch — tap Pickup tab to accept.`,
          "info",
          true
        );
      }
    }
    prevIncomingIdsRef.current = currentIds;
  }, [incoming, showToast]);

  useEffect(() => {
    if (!Array.isArray(outgoing)) return;
    const nextMap = new Map<string, string>();
    outgoing.forEach((t: any) => nextMap.set(t.id, t.status));
    if (prevOutgoingStatusRef.current !== null) {
      for (const t of outgoing) {
        const prevStatus = prevOutgoingStatusRef.current.get(t.id);
        if (prevStatus && prevStatus !== t.status) {
          const ordNum = t.order?.orderNumber || t.orderId;
          const toName = toBranchShortName(t.toBranchId);
          if (t.status === "ACCEPTED") {
            showToast(
              `✅ Swap Accepted by ${toName}!`,
              `Order ${ordNum} is now being made at ${toName} Branch and will arrive from there.`,
              "success",
              true
            );
          } else if (t.status === "REJECTED") {
            showToast(
              `❌ Swap Rejected by ${toName}`,
              `Order ${ordNum} was rejected by ${toName} Branch.`,
              "warning",
              true
            );
          } else if (t.status === "IN_TRANSIT") {
            showToast(
              `🛵 Order ${ordNum} In Transit`,
              `On the way from ${toName} Branch.`,
              "info",
              true
            );
          } else if (t.status === "RECEIVED") {
            showToast(
              `📦 Order ${ordNum} Arrived!`,
              `Transfer completed for ${ordNum}.`,
              "success",
              true
            );
          }
        }
      }
    }
    prevOutgoingStatusRef.current = nextMap;
  }, [outgoing, showToast]);

  // Exclude orders that already have a PENDING, ACCEPTED, or IN_TRANSIT outgoing transfer from the "Swap an Order" list
  const activeTransferOrderIds = new Set(
    outgoingTransfers
      .filter((t: any) => t.status === 'PENDING' || t.status === 'ACCEPTED' || t.status === 'IN_TRANSIT')
      .map((t: any) => t.order?.id || t.orderId)
  );
  const localOrders = rawOrders.filter((o: any) =>
    TRANSFERABLE_STATUSES.includes(o.status) && !activeTransferOrderIds.has(o.id)
  );

  // Date helpers (IST)
  const getOrderTimestamp = (order: any): any =>
    order?.targetDate || order?.timeTarget || order?.pickupTime || order?.createdAt || null;
  const getTransferTimestamp = (t: any): any =>
    t?.order?.targetDate || t?.order?.timeTarget || t?.createdAt || null;
  const getDateKeyFromVal = (val: any): string => (val ? getISTDateKey(val) : "");

  const todayStr = getISTDateKey(new Date());
  const yesterdayStr = shiftISTDateKey(todayStr, -1);
  const tomorrowStr = shiftISTDateKey(todayStr, 1);

  const matchesDateSelection = (val: any, fallbackUnscheduledToday = false): boolean => {
    if (dateFilter === "ALL") return true;
    const dStr = getDateKeyFromVal(val);
    if (dateFilter === "TODAY") return dStr === todayStr || (fallbackUnscheduledToday && !dStr);
    if (dateFilter === "YESTERDAY") return dStr === yesterdayStr;
    if (dateFilter === "TOMORROW") return dStr === tomorrowStr;
    if (dateFilter === "PICK_DATE") return dStr === pickedDate;
    return true;
  };

  // Status helpers: Pending = no chef has accepted yet, Ready = finished / on the way
  const PENDING_ORDER_STATUSES = ["NEW", "WAITING_FOR_CHEF"];
  const PROGRESS_ORDER_STATUSES = ["CHEF_ACCEPTED", "MAKING", "DECORATING"];
  const READY_ORDER_STATUSES = [
    "READY_FOR_PICKUP", "PENDING_ASSIGNMENT", "ASSIGNED_TO_DRIVER",
    "PICKED_UP", "ON_THE_WAY", "OUT_FOR_DELIVERY", "COMPLETED", "DELIVERED",
  ];
  const isReadyStatus = (s: any) => READY_ORDER_STATUSES.includes(String(s || "").toUpperCase());
  const isPendingStatus = (s: any) => PENDING_ORDER_STATUSES.includes(String(s || "").toUpperCase());
  const isProgressStatus = (s: any) => PROGRESS_ORDER_STATUSES.includes(String(s || "").toUpperCase());
  const matchesStatusSelection = (s: any): boolean => {
    if (statusFilter === "ALL") return true;
    if (statusFilter === "READY") return isReadyStatus(s);
    if (statusFilter === "PROGRESS") return isProgressStatus(s);
    return isPendingStatus(s);
  };

  // Date filter first, then Pending/Ready counts reflect the chosen date
  const dateOrders = localOrders.filter((o: any) => matchesDateSelection(getOrderTimestamp(o), true));
  const dateOutgoing = outgoingTransfers.filter((t: any) => matchesDateSelection(getTransferTimestamp(t)));
  const dateIncoming = incomingTransfers.filter((t: any) => matchesDateSelection(getTransferTimestamp(t)));

  const tabStatuses: any[] =
    activeTab === "local"
      ? dateOrders.map((o: any) => o.status)
      : activeTab === "outgoing"
        ? dateOutgoing.map((t: any) => t.order?.status ?? t.status)
        : dateIncoming.map((t: any) => t.order?.status ?? t.status);

  // Date counts for the active tab
  const tabItems: Array<{ ts: any; fb: boolean }> =
    activeTab === "local"
      ? localOrders.map((o: any) => ({ ts: getOrderTimestamp(o), fb: true }))
      : activeTab === "outgoing"
        ? outgoingTransfers.map((t: any) => ({ ts: getTransferTimestamp(t), fb: false }))
        : incomingTransfers.map((t: any) => ({ ts: getTransferTimestamp(t), fb: false }));
  const todayCount = tabItems.filter((x) => { const d = getDateKeyFromVal(x.ts); return d === todayStr || (x.fb && !d); }).length;
  const yesterdayCount = tabItems.filter((x) => getDateKeyFromVal(x.ts) === yesterdayStr).length;
  const tomorrowCount = tabItems.filter((x) => getDateKeyFromVal(x.ts) === tomorrowStr).length;
  const pickedDateCount = tabItems.filter((x) => getDateKeyFromVal(x.ts) === pickedDate).length;
  const allDatesCount = tabItems.length;

  const allCount = tabStatuses.length;
  const readyCount = tabStatuses.filter((s) => isReadyStatus(s)).length;
  const pendingCount = tabStatuses.filter((s) => isPendingStatus(s)).length;
  const progressCount = tabStatuses.filter((s) => isProgressStatus(s)).length;
  const tabLabel = activeTab === "local" ? "transferable" : activeTab === "outgoing" ? "delivery" : "pickup";

  const dateFilteredOrders = dateOrders.filter((o: any) => matchesStatusSelection(o.status));
  const dateFilteredOutgoing = dateOutgoing.filter((t: any) => matchesStatusSelection(t.order?.status ?? t.status));
  const dateFilteredIncoming = dateIncoming.filter((t: any) => matchesStatusSelection(t.order?.status ?? t.status));

  const filteredActiveOrders = dateFilteredOrders.filter((o: any) => matchesOrderQuery(o, search));
  const filteredOutgoing = dateFilteredOutgoing.filter((t: any) => matchesTransferQuery(t, search));
  const filteredIncoming = dateFilteredIncoming.filter((t: any) => matchesTransferQuery(t, search));

  const handleRefresh = () => {
    mutateOrders();
    mutateTransfers();
  };

  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-6 min-h-[calc(100vh-8rem)] flex flex-col pb-12">
      {/* Live Swap Toast Notification */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: -24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.96 }}
            className={`fixed top-5 right-5 z-[10000] max-w-sm w-[calc(100vw-2.5rem)] rounded-2xl shadow-2xl border p-4 flex items-start justify-between gap-3 ${
              toast.tone === "success"
                ? "bg-emerald-950 text-white border-emerald-500/40"
                : toast.tone === "warning"
                  ? "bg-rose-950 text-white border-rose-500/40"
                  : "bg-[#3E2723] text-white border-[#C5A059]/50"
            }`}
          >
            <div className="space-y-0.5">
              <p className="text-sm font-black tracking-tight">{toast.title}</p>
              <p className="text-xs text-white/85 font-medium leading-snug">{toast.message}</p>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-white/60 hover:text-white text-xs font-bold shrink-0"
            >
              ✕
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 shrink-0">
        <div>
          <div className="mb-2">
            <BackButton fallback="/sales" label="Back to Sales" variant="outline" size="sm" />
          </div>
          <h2 className="text-3xl font-black tracking-tight font-serif text-[#3E2723] flex items-center gap-2">
            Branch Swap
          </h2>
          <p className="text-muted-foreground text-xs mt-0.5 tracking-wide">Manage internal logistics and order routing between branches.</p>
        </div>
        <button
          onClick={handleRefresh}
          className="shrink-0 self-start sm:self-auto px-4 py-2 rounded-xl border border-[#C5A059]/40 bg-white text-[#3E2723] text-xs font-bold hover:bg-[#FFF8F0] transition-colors shadow-sm flex items-center gap-2"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
          Refresh
        </button>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-3 sm:flex gap-1.5 sm:gap-2 shrink-0 border-b border-[#C5A059]/20 pb-2">
        <button
          onClick={() => setActiveTab("local")}
          className={`flex items-center justify-center sm:justify-start gap-1 sm:gap-2 px-2 sm:px-5 py-2 sm:py-2.5 rounded-t-xl font-bold text-[11px] sm:text-sm transition-all min-w-0 ${activeTab === "local" ? "bg-white border border-b-0 border-[#C5A059]/30 text-[#3E2723] shadow-[0_-2px_10px_rgba(0,0,0,0.02)] relative after:absolute after:-bottom-[1px] after:left-0 after:right-0 after:h-[2px] after:bg-white z-10" : "bg-secondary/50 text-muted-foreground hover:bg-secondary"}`}
        >
          <Send color="currentColor" className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span className="sm:hidden truncate">Swap</span>
          <span className="hidden sm:inline">Swap an Order</span>
          {dateFilteredOrders.length > 0 && <span className="bg-[#3E2723] text-white px-1.5 py-0.5 rounded-full text-[10px] shrink-0">{dateFilteredOrders.length}</span>}
        </button>
        <button
          onClick={() => setActiveTab("outgoing")}
          className={`flex items-center justify-center sm:justify-start gap-1 sm:gap-2 px-2 sm:px-5 py-2 sm:py-2.5 rounded-t-xl font-bold text-[11px] sm:text-sm transition-all min-w-0 ${activeTab === "outgoing" ? "bg-white border border-b-0 border-[#C5A059]/30 text-[#3E2723] shadow-[0_-2px_10px_rgba(0,0,0,0.02)] relative after:absolute after:-bottom-[1px] after:left-0 after:right-0 after:h-[2px] after:bg-white z-10" : "bg-secondary/50 text-muted-foreground hover:bg-secondary"}`}
        >
          <TruckFast color="currentColor" className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span className="truncate">Delivery</span>
          {dateFilteredOutgoing.length > 0 && <span className="bg-orange-500 text-white px-1.5 py-0.5 rounded-full text-[10px] shrink-0">{dateFilteredOutgoing.length}</span>}
        </button>
        <button
          onClick={() => setActiveTab("incoming")}
          className={`flex items-center justify-center sm:justify-start gap-1 sm:gap-2 px-2 sm:px-5 py-2 sm:py-2.5 rounded-t-xl font-bold text-[11px] sm:text-sm transition-all min-w-0 ${activeTab === "incoming" ? "bg-white border border-b-0 border-[#C5A059]/30 text-[#3E2723] shadow-[0_-2px_10px_rgba(0,0,0,0.02)] relative after:absolute after:-bottom-[1px] after:left-0 after:right-0 after:h-[2px] after:bg-white z-10" : "bg-secondary/50 text-muted-foreground hover:bg-secondary"}`}
        >
          <ArchiveBook color="currentColor" className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span className="truncate">Pickup</span>
          {dateFilteredIncoming.length > 0 && <span className="bg-[#C5A059] text-white px-1.5 py-0.5 rounded-full text-[10px] shrink-0">{dateFilteredIncoming.length}</span>}
        </button>
      </div>

      {/* Date + Status Filter (works on every tab) */}
      <div className="bg-[#FFF8F0]/80 p-3 rounded-2xl border border-[#C5A059]/30 shadow-xs space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-[#3E2723]/70 mr-1">
            <Calendar color="currentColor" size={15} className="text-[#C5A059]" />
            <span>Date:</span>
          </div>
          {(
            [
              { id: "TODAY", label: "Today", count: todayCount },
              { id: "YESTERDAY", label: "Yesterday", count: yesterdayCount },
              { id: "TOMORROW", label: "Tomorrow", count: tomorrowCount },
              { id: "ALL", label: "All Dates", count: allDatesCount },
            ] as const
          ).map((df) => (
            <button
              key={df.id}
              type="button"
              onClick={() => setDateFilter(df.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${dateFilter === df.id
                  ? "bg-[#3E2723] text-white shadow-sm"
                  : "bg-white text-[#3E2723]/80 hover:bg-[#C5A059]/10 border border-[#C5A059]/30"
                }`}
            >
              <span>{df.label}</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${dateFilter === df.id ? "bg-amber-400 text-[#3E2723] font-black" : "bg-black/10 text-gray-700 font-bold"
                }`}>
                {df.count}
              </span>
            </button>
          ))}
          <div className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border transition-all ${dateFilter === "PICK_DATE"
              ? "bg-[#3E2723] text-white border-[#3E2723] shadow-sm"
              : "bg-white text-[#3E2723]/80 hover:bg-[#C5A059]/10 border-[#C5A059]/30"
            }`}>
            <button type="button" onClick={() => setDateFilter("PICK_DATE")} className="text-xs font-bold cursor-pointer">
              Pick:
            </button>
            <input
              type="date"
              value={pickedDate}
              onChange={(e) => { setPickedDate(e.target.value); setDateFilter("PICK_DATE"); }}
              className={`text-xs font-bold bg-transparent outline-none cursor-pointer ${dateFilter === "PICK_DATE" ? "text-white [color-scheme:dark]" : "text-[#3E2723]"
                }`}
            />
            <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${dateFilter === "PICK_DATE" ? "bg-amber-400 text-[#3E2723] font-black" : "bg-black/10 text-gray-700 font-bold"
              }`}>
              {pickedDateCount}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#C5A059]/20">
          <span className="text-[11px] font-black uppercase tracking-wider text-[#3E2723]/70 mr-1">Show:</span>
          {(
            [
              { id: "ALL", label: "All", count: allCount },
              { id: "PENDING", label: "⏳ Pending", count: pendingCount },
              { id: "PROGRESS", label: "👨‍🍳 In Progress", count: progressCount },
              { id: "READY", label: "✅ Ready", count: readyCount },
            ] as const
          ).map((sf) => (
            <button
              key={sf.id}
              type="button"
              onClick={() => setStatusFilter(sf.id)}
              className={`px-4 py-2 rounded-xl text-sm font-bold transition-all flex items-center gap-1.5 cursor-pointer ${statusFilter === sf.id
                  ? "bg-[#3E2723] text-white shadow-sm"
                  : "bg-white text-[#3E2723]/80 hover:bg-[#C5A059]/10 border border-[#C5A059]/30"
                }`}
            >
              <span>{sf.label}</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${statusFilter === sf.id ? "bg-amber-400 text-[#3E2723] font-black" : "bg-black/10 text-gray-700 font-bold"
                }`}>
                {sf.count}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="relative shrink-0 -mt-4 z-0">
        <SearchNormal1 color="currentColor" className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          type="text"
          placeholder="Search by last 4 digits (e.g. 3B5E, CE8D), order #, customer name, or phone..."
          className="w-full pl-9 pr-4 py-3 rounded-xl border border-[#C5A059]/30 bg-white backdrop-blur-md text-sm focus:outline-none focus:ring-2 focus:ring-[#C5A059]/50 shadow-sm"
        />
        {search && (
          <button
            onClick={() => setSearch("")}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-gray-400 hover:text-gray-600 bg-gray-100 hover:bg-gray-200 px-2 py-1 rounded-md"
          >
            Clear
          </button>
        )}
      </div>

      <div className="space-y-4 flex-1">
        {activeTab === "local" && ordersLoading && (
          <div className="flex items-center justify-center h-32 text-muted-foreground text-sm font-bold animate-pulse">
            Loading orders...
          </div>
        )}
        {activeTab === "local" && !ordersLoading && filteredActiveOrders.map((order: any) => (
          <LocalOrderCard
            key={order.id}
            order={order}
            activeBranch={activeBranch}
            onTransfer={async (targetBranchId: string) => {
              await Promise.all([mutateOutgoing(), mutateOrders(), mutateIncoming()]);
              setActiveTab("outgoing");
              const toName = toBranchShortName(targetBranchId);
              showToast(
                `🔄 Swapped to ${toName} Branch!`,
                `Order ${order.orderNumber || order.id} sent to ${toName}. It will be made there and arrive back.`,
                "success",
                true
              );
            }}
          />
        ))}
        {activeTab === "outgoing" && filteredOutgoing.map((t: any) => (
          <TransferCard
            key={t.id}
            transfer={t}
            type="outgoing"
            mutate={async (msg?: { title: string; body: string; tone?: "success" | "info" | "warning" }) => {
              await Promise.all([mutateOutgoing(), mutateOrders(), mutateIncoming()]);
              if (msg) showToast(msg.title, msg.body, msg.tone || "success", true);
            }}
          />
        ))}
        {activeTab === "incoming" && filteredIncoming.map((t: any) => (
          <TransferCard
            key={t.id}
            transfer={t}
            type="incoming"
            mutate={async (msg?: { title: string; body: string; tone?: "success" | "info" | "warning" }) => {
              await Promise.all([mutateIncoming(), mutateOrders(), mutateOutgoing()]);
              if (msg) showToast(msg.title, msg.body, msg.tone || "success", true);
            }}
          />
        ))}
        {((activeTab === "local" && !ordersLoading && filteredActiveOrders.length === 0) ||
          (activeTab === "outgoing" && filteredOutgoing.length === 0) ||
          (activeTab === "incoming" && filteredIncoming.length === 0)) && (
            <div className="flex flex-col items-center justify-center h-48 bg-white/50 border border-dashed border-[#C5A059]/30 rounded-xl">
              <ArrowSwapHorizontal color="currentColor" className="w-8 h-8 text-[#C5A059]/40 mb-2" />
              <p className="text-muted-foreground font-bold text-sm uppercase tracking-widest text-center px-4">
                {search
                  ? `No matching ${tabLabel} orders for "${search}"`
                  : `No ${statusFilter === "PENDING" ? "pending " : statusFilter === "PROGRESS" ? "in progress " : statusFilter === "READY" ? "ready " : ""}${tabLabel} records found for ${dateFilter === "TODAY" ? "Today" : dateFilter === "YESTERDAY" ? "Yesterday" : dateFilter === "TOMORROW" ? "Tomorrow" : dateFilter === "ALL" ? "All Dates" : pickedDate}`}
              </p>
              {(statusFilter !== "ALL" || dateFilter !== "ALL") && allDatesCount > 0 && !search && (
                <button
                  type="button"
                  onClick={() => { setStatusFilter("ALL"); setDateFilter("ALL"); }}
                  className="mt-3 px-4 py-2 rounded-xl bg-[#3E2723] text-white text-xs font-bold hover:bg-[#2c1c19] transition-colors cursor-pointer"
                >
                  Show All {allDatesCount} Records →
                </button>
              )}
              {activeTab === "local" && !search && (
                <p className="text-muted-foreground text-xs mt-1 text-center px-8">
                  Only active orders (NEW → READY FOR PICKUP) appear here
                </p>
              )}
            </div>
          )}
      </div>
    </motion.div>
  );
}

// ---------------------------------------------------------------------------
// LocalOrderCard
// ---------------------------------------------------------------------------
function LocalOrderCard({ order, activeBranch, onTransfer }: any) {
  const [showModal, setShowModal] = useState(false);
  const canonicalActive = toBranchId(activeBranch);
  const availableBranches = BRANCHES.filter(b => b.id !== canonicalActive);
  const [transferTarget, setTransferTarget] = useState<string>(availableBranches[0]?.id || "varasiya");
  const [loading, setLoading] = useState(false);
  const [mounted, setMounted] = useState(false);
  // Custom 12-hour time picker state
  const [pickerDate, setPickerDate] = useState(''); // YYYY-MM-DD
  const [pickerHour, setPickerHour] = useState('12');
  const [pickerMinute, setPickerMinute] = useState('00');
  const [pickerAmPm, setPickerAmPm] = useState<'AM' | 'PM'>('AM');

  // Derive newTargetDate ISO string from picker state
  const newTargetDate = (() => {
    if (!pickerDate) return '';
    let h = parseInt(pickerHour, 10);
    if (pickerAmPm === 'AM') { if (h === 12) h = 0; }
    else { if (h !== 12) h += 12; }
    return `${pickerDate}T${String(h).padStart(2, '0')}:${pickerMinute}:00`;
  })();

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    if (showModal) {
      if (availableBranches.length > 0 && !availableBranches.some(b => b.id === transferTarget)) {
        setTransferTarget(availableBranches[0].id);
      }
      const target = order.timeTarget || order.targetDate || order.expectedDeliveryDate;
      const d = target ? new Date(target) : new Date();
      if (!isNaN(d.getTime())) {
        const pad = (n: number) => String(n).padStart(2, '0');
        setPickerDate(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
        const rawH = d.getHours();
        const isPM = rawH >= 12;
        const h12 = rawH % 12 === 0 ? 12 : rawH % 12;
        setPickerHour(String(h12));
        setPickerMinute(pad(d.getMinutes()));
        setPickerAmPm(isPM ? 'PM' : 'AM');
      }
    }
  }, [showModal, order, activeBranch]);

  const hasOriginalDate = !!(order.timeTarget || order.targetDate || order.expectedDeliveryDate);
  const originalDateObj: Date | null = hasOriginalDate
    ? new Date(order.timeTarget || order.targetDate || order.expectedDeliveryDate)
    : null;

  // Soft indicator if transfer target is later than promised customer time
  const isTimeDelayed =
    hasOriginalDate && originalDateObj !== null
      ? new Date(newTargetDate).getTime() > originalDateObj.getTime() + 60_000
      : false;

  const handleInitiate = async () => {
    setLoading(true);
    try {
      const parsedDate = new Date(newTargetDate);
      const targetISO = !isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : undefined;
      const res = await fetch("/api/v1/transfers", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-branch-id": activeBranch },
        body: JSON.stringify({
          orderId: order.id,
          toBranchId: transferTarget,
          reason: "Manual route",
          newTargetDate: targetISO,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.message || data.error || "Failed to initiate transfer");
      } else {
        setShowModal(false);
        await onTransfer(transferTarget);
      }
    } catch (err: any) {
      alert("Error initiating transfer: " + (err?.message || "Server error"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      className="bg-white/80 backdrop-blur-md border border-[#C5A059]/20 rounded-xl shadow-sm p-5 flex flex-col md:flex-row justify-between gap-4 group hover:border-[#C5A059]/50 transition-colors"
    >
      <div className="flex-1">
        <div className="flex items-center gap-2 mb-2">
          <h3 className="text-lg font-serif font-black text-[#3E2723]">{order.orderNumber || order.id}</h3>
          <span className="bg-[#C5A059]/10 text-[#C5A059] border border-[#C5A059]/20 px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-widest">
            {order.status ? order.status.replace(/_/g, " ") : "PENDING"}
          </span>
        </div>
        <p className="text-sm font-bold text-foreground mb-1">{order.customerName || "Walk-in Customer"}</p>
        <p className="text-xs text-muted-foreground">
          Pickup:{" "}
          {order.timeTarget || order.pickupTime || order.targetDate
            ? new Date(order.timeTarget || order.pickupTime || order.targetDate).toLocaleString("en-IN", { day: '2-digit', month: '2-digit', year: '2-digit', hour: 'numeric', minute: '2-digit', hour12: true })
            : "ASAP"}
        </p>
      </div>
      <div className="shrink-0 pt-2 md:pt-0">
        <button
          onClick={() => setShowModal(true)}
          className="w-full md:w-auto px-6 py-2.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl text-sm font-bold hover:bg-emerald-100 flex items-center justify-center gap-2 shadow-sm transition-transform active:scale-95 cursor-pointer"
        >
          <Send color="currentColor" className="w-4 h-4" /> Initiate Transfer
        </button>
      </div>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {showModal && (
              <motion.div
                key="transfer-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[9999] flex items-center justify-center p-4 overflow-y-auto"
                onClick={e => { if (e.target === e.currentTarget) setShowModal(false); }}
              >
                <motion.div
                  initial={{ scale: 0.95, opacity: 0, y: 10 }}
                  animate={{ scale: 1, opacity: 1, y: 0 }}
                  exit={{ scale: 0.95, opacity: 0, y: 10 }}
                  transition={{ type: "spring", stiffness: 400, damping: 30 }}
                  className="bg-white w-full max-w-sm rounded-2xl shadow-2xl relative my-auto"
                  style={{ maxHeight: "calc(100vh - 4rem)", overflowY: "auto" }}
                  onClick={e => e.stopPropagation()}
                >
                  <div className="p-6">
                    <button
                      onClick={() => setShowModal(false)}
                      className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 z-10"
                    >
                      <CloseSquare color="currentColor" className="w-5 h-5" />
                    </button>

                    <h3 className="font-serif text-xl font-black text-[#3E2723] mb-4 pr-8">
                      Transfer {order.orderNumber || order.id}
                    </h3>

                    <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground mb-1">
                      Destination Branch
                    </p>
                    <select
                      value={transferTarget}
                      onChange={e => setTransferTarget(e.target.value)}
                      className="w-full bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm font-bold mb-4 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    >
                      {availableBranches.map(b => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>

                    <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground mb-1">
                      Adjust Timeline
                      {hasOriginalDate && originalDateObj && (
                        <span className="ml-2 text-gray-400 font-normal normal-case tracking-normal block">
                          (customer deadline: {originalDateObj.toLocaleString("en-IN", { day: '2-digit', month: '2-digit', year: '2-digit', hour: 'numeric', minute: '2-digit', hour12: true })})
                        </span>
                      )}
                    </p>
                    {/* Custom 12-hour time picker */}
                    <div className={`w-full bg-white border rounded-lg px-3 py-2 mb-1 grid grid-cols-4 gap-1 ${isTimeDelayed ? 'border-amber-400' : 'border-gray-200'
                      }`}>
                      <input
                        type="date"
                        value={pickerDate}
                        onChange={e => setPickerDate(e.target.value)}
                        className="col-span-2 bg-transparent text-sm font-bold focus:outline-none"
                      />
                      <div className="flex gap-1 col-span-2">
                        <select value={pickerHour} onChange={e => setPickerHour(e.target.value)} className="flex-1 bg-transparent text-sm font-bold focus:outline-none text-center">
                          {[12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(h => <option key={h} value={String(h)}>{String(h).padStart(2, '0')}</option>)}
                        </select>
                        <span className="text-sm font-bold self-center">:</span>
                        <select value={pickerMinute} onChange={e => setPickerMinute(e.target.value)} className="flex-1 bg-transparent text-sm font-bold focus:outline-none text-center">
                          {['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'].map(m => <option key={m} value={m}>{m}</option>)}
                        </select>
                        <select value={pickerAmPm} onChange={e => setPickerAmPm(e.target.value as 'AM' | 'PM')} className="flex-1 bg-transparent text-sm font-bold focus:outline-none text-center">
                          <option value="AM">AM</option>
                          <option value="PM">PM</option>
                        </select>
                      </div>
                    </div>
                    <div className="min-h-6 mb-4">
                      {isTimeDelayed ? (
                        <span className="text-[10px] text-amber-600 font-bold flex items-center gap-1">
                          <Warning2 color="currentColor" className="w-3 h-3 shrink-0" /> Note: Deadline is adjusted later than customer promised time.
                        </span>
                      ) : (
                        <span className="text-[10px] text-emerald-600 font-bold flex items-center gap-1">
                          ✓ Ready for branch transfer
                        </span>
                      )}
                    </div>

                    <button
                      disabled={loading}
                      onClick={handleInitiate}
                      className="w-full py-3 bg-emerald-600 text-white rounded-xl font-black text-sm uppercase tracking-widest hover:bg-emerald-700 disabled:opacity-50 transition-colors shadow-md hover:shadow-lg cursor-pointer"
                    >
                      {loading ? "Sending..." : "Confirm Transfer"}
                    </button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </motion.div>
  );
}

// ---------------------------------------------------------------------------
// TransferCard
// ---------------------------------------------------------------------------
function TransferCard({ transfer, type, mutate }: any) {
  const [loading, setLoading] = useState(false);

  const handleAction = async (action: string) => {
    setLoading(true);
    try {
      const branchId = type === "incoming" ? transfer.toBranchId : transfer.fromBranchId;
      const res = await fetch(`/api/v1/transfers/${transfer.id}/${action}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-branch-id": branchId },
        body: JSON.stringify({ notes: `Performed ${action} from UI` }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.message || data.error || `Failed to ${action} transfer`);
      } else {
        const ordNum = transfer.order?.orderNumber || transfer.orderId;
        const fromName = toBranchShortName(transfer.fromBranchId);
        const toName = toBranchShortName(transfer.toBranchId);
        const msgMap: Record<string, { title: string; body: string; tone: "success" | "info" | "warning" }> = {
          accept: { title: `✅ Accepted ${ordNum}`, body: `Order from ${fromName} is now live in your kitchen.`, tone: "success" },
          reject: { title: `❌ Rejected ${ordNum}`, body: `Swap request from ${fromName} was declined.`, tone: "warning" },
          receive: { title: `📦 Received ${ordNum}`, body: `Order marked received at ${toName} Branch.`, tone: "success" },
        };
        await mutate(msgMap[action]);
      }
    } catch (err: any) {
      alert(`Error during ${action}: ` + (err?.message || "Server error"));
    } finally {
      setLoading(false);
    }
  };

  const getStatusColor = (s: string) => {
    if (s === "PENDING") return "bg-yellow-100 text-yellow-800 border-yellow-200";
    if (s === "ACCEPTED") return "bg-blue-100 text-blue-800 border-blue-200";
    if (s === "REJECTED") return "bg-red-100 text-red-800 border-red-200";
    if (s === "IN_TRANSIT") return "bg-orange-100 text-orange-800 border-orange-200";
    if (s === "RECEIVED") return "bg-green-100 text-green-800 border-green-200";
    return "bg-gray-100 text-gray-800";
  };

  return (
    <div className="bg-white/80 backdrop-blur-md border border-gray-200 rounded-xl shadow-sm p-5 flex flex-col md:flex-row justify-between gap-4 relative overflow-hidden">
      <div className="flex-1">
        <div className="flex items-center gap-2 mb-2">
          <h3 className="text-lg font-serif font-black text-[#3E2723]">{transfer.order.orderNumber}</h3>
          <span className={`border px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-widest ${getStatusColor(transfer.status)}`}>
            {transfer.status.replace(/_/g, " ")}
          </span>
        </div>
        <div className="flex items-center gap-2 text-sm font-bold text-gray-600 mb-1">
          <span>{toBranchShortName(transfer.fromBranchId)}</span>
          <span className="text-emerald-500">➔</span>
          <span>{toBranchShortName(transfer.toBranchId)}</span>
        </div>
        <div className="flex flex-col gap-1 mt-2">
          <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest flex items-center gap-1.5">
            <span className="text-amber-600">🎯 DUE:</span>
            <span className="text-gray-900">
              {(transfer.order?.targetDate || transfer.order?.timeTarget)
                ? new Date(transfer.order.targetDate || transfer.order.timeTarget).toLocaleString("en-IN", { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })
                : "N/A"}
            </span>
          </p>
          <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest flex items-center gap-1.5">
            <span className="text-blue-600">📥 REC'D:</span>
            <span className="text-gray-600">{new Date(transfer.createdAt).toLocaleString("en-IN", { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })}</span>
          </p>
        </div>
      </div>

      <div className="shrink-0 pt-2 md:pt-0 flex flex-col gap-2 justify-center">
        {type === "incoming" && transfer.status === "PENDING" && (
          <div className="flex gap-2">
            <button
              disabled={loading}
              onClick={() => handleAction("reject")}
              className="px-4 py-2 bg-red-50 text-red-700 border border-red-200 rounded-lg text-xs font-bold hover:bg-red-100 disabled:opacity-50"
            >
              Reject
            </button>
            <button
              disabled={loading}
              onClick={() => handleAction("accept")}
              className="px-4 py-2 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-xs font-bold hover:bg-emerald-100 disabled:opacity-50"
            >
              Accept
            </button>
          </div>
        )}
        {type === "incoming" && transfer.status === "IN_TRANSIT" && (
          <button
            disabled={loading}
            onClick={() => handleAction("receive")}
            className="px-6 py-2.5 bg-green-600 text-white rounded-xl text-sm font-bold hover:bg-green-700 disabled:opacity-50 shadow-md"
          >
            Mark Received
          </button>
        )}
        {type === "outgoing" && transfer.status === "PENDING" && (
          <span className="px-4 py-2 bg-amber-50 text-amber-900 border border-amber-200 rounded-xl text-xs font-black flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            Sent to {toBranchShortName(transfer.toBranchId)} — Waiting for acceptance (will be made there)
          </span>
        )}
        {type === "outgoing" && transfer.status === "ACCEPTED" && (
          <span className="px-4 py-2 bg-indigo-50 text-indigo-900 border border-indigo-200 rounded-xl text-xs font-black flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
            Transferred to {toBranchShortName(transfer.toBranchId)} — Baking there &amp; will arrive back
          </span>
        )}
        {type === "outgoing" && transfer.status === "IN_TRANSIT" && (
          <span className="px-4 py-2 bg-orange-50 text-orange-900 border border-orange-200 rounded-xl text-xs font-black flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-orange-500 animate-pulse" />
            On the way back from {toBranchShortName(transfer.toBranchId)}
          </span>
        )}
        {type === "outgoing" && transfer.status === "RECEIVED" && (
          <span className="px-4 py-2 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-black flex items-center gap-1.5">
            ✅ Received from {toBranchShortName(transfer.toBranchId)}
          </span>
        )}
      </div>
    </div>
  );
}
