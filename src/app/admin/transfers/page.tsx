"use client";

import { useState, useEffect } from "react";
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
// This is what <input type="datetime-local"> expects â€” local time, no offset.
// ---------------------------------------------------------------------------
function toLocalInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------
export default function AdminBranchTransferPage() {
  const [activeTab, setActiveTab] = useState<"local" | "outgoing" | "incoming">("local");
  const [search, setSearch] = useState("");
  const [selectedBranch, setSelectedBranch] = useState<string>("khanderao");
  const [dateFilter, setDateFilter] = useState<"TODAY" | "YESTERDAY" | "TOMORROW" | "ALL" | "PICK_DATE">("TODAY");
  const [pickedDate, setPickedDate] = useState<string>(() => getISTDateKey(new Date()));
  const [timeSlot, setTimeSlot] = useState<"ALL" | "MORNING" | "AFTERNOON" | "EVENING" | "NIGHT" | "CUSTOM">("ALL");
  const [fromTime, setFromTime] = useState<string>("09:00");
  const [toTime, setToTime] = useState<string>("21:00");

  // Fetch orders directly via SWR so newly created orders always appear
  const { data: ordersData, mutate: mutateOrders, isLoading: ordersLoading } = useSWR(
    `/api/v1/orders?sortField=targetDate&sortOrder=asc&limit=1000`,
    fetcher,
    { refreshInterval: 30000 }
  );

  // Fetch transfers
  const { data: incoming, mutate: mutateIncoming } = useSWR(`/api/v1/transfers?mode=incoming`, fetcher);
  const { data: outgoing, mutate: mutateOutgoing } = useSWR(`/api/v1/transfers?mode=outgoing`, fetcher);

  const rawOrders = ordersData?.data || (Array.isArray(ordersData) ? ordersData : []);
  // Filter for admin: simulate being in `selectedBranch`
  const localRawOrders = rawOrders.filter((o: any) => toBranchId(o.branch) === selectedBranch);

  const allOutgoing = Array.isArray(outgoing) ? outgoing : [];
  const allIncoming = Array.isArray(incoming) ? incoming : [];
  
  const outgoingTransfers = allOutgoing.filter((t: any) => toBranchId(t.fromBranchId) === selectedBranch);
  const incomingTransfers = allIncoming.filter((t: any) => toBranchId(t.toBranchId) === selectedBranch);

  // Exclude orders that already have a PENDING or IN_TRANSIT transfer
  const activeTransferOrderIds = new Set(
    outgoingTransfers
      .filter((t: any) => t.status === 'PENDING' || t.status === 'IN_TRANSIT')
      .map((t: any) => t.order?.id || t.orderId)
  );
  const localOrders = localRawOrders.filter((o: any) =>
    TRANSFERABLE_STATUSES.includes(o.status) && !activeTransferOrderIds.has(o.id)
  );

  // IST Date & Time helpers
  const getISTHourMinute = (val: any): { hour: number; minute: number } | null => {
    if (!val) return null;
    const d = new Date(val);
    if (isNaN(d.getTime())) return null;
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(d);
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
    const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    return { hour, minute };
  };

  const getOrderTimestamp = (order: any): any =>
    order?.targetDate || order?.timeTarget || order?.pickupTime || order?.createdAt || null;

  const getTransferTimestamp = (t: any): any =>
    t?.order?.targetDate || t?.order?.timeTarget || t?.createdAt || null;

  const getDateKeyFromVal = (val: any): string => {
    if (!val) return "";
    return getISTDateKey(val);
  };

  const todayStr = getISTDateKey(new Date());
  const yesterdayStr = shiftISTDateKey(todayStr, -1);
  const tomorrowStr = shiftISTDateKey(todayStr, 1);

  const matchesDateSelection = (val: any, fallbackUnscheduledToday = false): boolean => {
    if (dateFilter === "ALL") return true;
    const dStr = getDateKeyFromVal(val);
    if (dateFilter === "TODAY") {
      return dStr === todayStr || (fallbackUnscheduledToday && !dStr);
    }
    if (dateFilter === "YESTERDAY") return dStr === yesterdayStr;
    if (dateFilter === "TOMORROW") return dStr === tomorrowStr;
    if (dateFilter === "PICK_DATE") return dStr === pickedDate;
    return true;
  };

  const matchesTimeSelection = (val: any): boolean => {
    if (timeSlot === "ALL") return true;
    const hm = getISTHourMinute(val);
    if (!hm) return false;
    const mins = hm.hour * 60 + hm.minute;
    if (timeSlot === "MORNING") return mins >= 360 && mins < 720;       // 6:00 AM - 12:00 PM
    if (timeSlot === "AFTERNOON") return mins >= 720 && mins < 1020;    // 12:00 PM - 5:00 PM
    if (timeSlot === "EVENING") return mins >= 1020 && mins < 1260;     // 5:00 PM - 9:00 PM
    if (timeSlot === "NIGHT") return mins >= 1260 || mins < 360;        // 9:00 PM - 6:00 AM
    if (timeSlot === "CUSTOM") {
      const [fh, fm] = fromTime.split(":").map(Number);
      const [th, tm] = toTime.split(":").map(Number);
      if (isNaN(fh) || isNaN(fm) || isNaN(th) || isNaN(tm)) return true;
      const startMins = fh * 60 + fm;
      const endMins = th * 60 + tm;
      if (startMins <= endMins) return mins >= startMins && mins <= endMins;
      return mins >= startMins || mins <= endMins;
    }
    return true;
  };

  // Counts for the currently active tab's date pills
  const activeTabItemsForCounts: Array<{ ts: any; fallbackToday: boolean }> =
    activeTab === "local"
      ? localOrders.map((o: any) => ({ ts: getOrderTimestamp(o), fallbackToday: o.status !== "COMPLETED" }))
      : activeTab === "outgoing"
      ? outgoingTransfers.map((t: any) => ({ ts: getTransferTimestamp(t), fallbackToday: false }))
      : incomingTransfers.map((t: any) => ({ ts: getTransferTimestamp(t), fallbackToday: false }));

  const todayCount = activeTabItemsForCounts.filter((x) => {
    const dStr = getDateKeyFromVal(x.ts);
    return dStr === todayStr || (x.fallbackToday && !dStr);
  }).length;
  const yesterdayCount = activeTabItemsForCounts.filter((x) => getDateKeyFromVal(x.ts) === yesterdayStr).length;
  const tomorrowCount = activeTabItemsForCounts.filter((x) => getDateKeyFromVal(x.ts) === tomorrowStr).length;
  const pickedDateCount = activeTabItemsForCounts.filter((x) => getDateKeyFromVal(x.ts) === pickedDate).length;
  const allDatesCount = activeTabItemsForCounts.length;

  const dateFilteredOrders = localOrders.filter((o: any) => {
    const ts = getOrderTimestamp(o);
    return matchesDateSelection(ts, o.status !== "COMPLETED") && matchesTimeSelection(ts);
  });

  const dateFilteredOutgoing = outgoingTransfers.filter((t: any) => {
    const ts = getTransferTimestamp(t);
    return matchesDateSelection(ts, false) && matchesTimeSelection(ts);
  });

  const dateFilteredIncoming = incomingTransfers.filter((t: any) => {
    const ts = getTransferTimestamp(t);
    return matchesDateSelection(ts, false) && matchesTimeSelection(ts);
  });

  const filteredActiveOrders = dateFilteredOrders.filter((o: any) => matchesOrderQuery(o, search));
  const filteredOutgoing = dateFilteredOutgoing.filter((t: any) => matchesTransferQuery(t, search));
  const filteredIncoming = dateFilteredIncoming.filter((t: any) => matchesTransferQuery(t, search));

  const handleRefresh = () => {
    mutateOrders();
    mutateIncoming();
    mutateOutgoing();
  };

  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-6 min-h-[calc(100vh-8rem)] flex flex-col pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 shrink-0">
        <div>
          <div className="mb-2">
            <BackButton fallback="/admin" label="Back to Dashboard" variant="outline" size="sm" />
          </div>
          <h2 className="text-3xl font-black tracking-tight font-serif text-[#3E2723] flex items-center gap-2">
            Admin Transfers
          </h2>
          <p className="text-muted-foreground text-xs mt-0.5 tracking-wide">Manage internal logistics and order routing between branches globally.</p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="flex flex-col">
            <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest mb-1">Select Branch Context</span>
            <select
              value={selectedBranch}
              onChange={e => setSelectedBranch(e.target.value)}
              className="px-3 py-2 border border-[#C5A059]/40 rounded-xl bg-white text-sm font-bold shadow-sm focus:ring-2 focus:ring-[#C5A059]/50 focus:outline-none"
            >
              {BRANCHES.map(b => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </div>
          <button
            onClick={handleRefresh}
            className="shrink-0 self-end px-4 py-2 h-[38px] rounded-xl border border-[#C5A059]/40 bg-white text-[#3E2723] text-xs font-bold hover:bg-[#FFF8F0] transition-colors shadow-sm flex items-center gap-2"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            Refresh
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-3 sm:flex gap-1.5 sm:gap-2 shrink-0 border-b border-[#C5A059]/20 pb-2">
        <button
          onClick={() => setActiveTab("local")}
          className={`flex items-center justify-center sm:justify-start gap-1 sm:gap-2 px-2 sm:px-5 py-2 sm:py-2.5 rounded-t-xl font-bold text-[11px] sm:text-sm transition-all min-w-0 ${activeTab === "local" ? "bg-white border border-b-0 border-[#C5A059]/30 text-[#3E2723] shadow-[0_-2px_10px_rgba(0,0,0,0.02)] relative after:absolute after:-bottom-[1px] after:left-0 after:right-0 after:h-[2px] after:bg-white z-10" : "bg-secondary/50 text-muted-foreground hover:bg-secondary"}`}
        >
          <Send color="currentColor" className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span className="sm:hidden truncate">Transfer</span>
          <span className="hidden sm:inline">Transfer an Order</span>
          {dateFilteredOrders.length > 0 && <span className="bg-[#3E2723] text-white px-1.5 py-0.5 rounded-full text-[10px] shrink-0">{dateFilteredOrders.length}</span>}
        </button>
        <button
          onClick={() => setActiveTab("outgoing")}
          className={`flex items-center justify-center sm:justify-start gap-1 sm:gap-2 px-2 sm:px-5 py-2 sm:py-2.5 rounded-t-xl font-bold text-[11px] sm:text-sm transition-all min-w-0 ${activeTab === "outgoing" ? "bg-white border border-b-0 border-[#C5A059]/30 text-[#3E2723] shadow-[0_-2px_10px_rgba(0,0,0,0.02)] relative after:absolute after:-bottom-[1px] after:left-0 after:right-0 after:h-[2px] after:bg-white z-10" : "bg-secondary/50 text-muted-foreground hover:bg-secondary"}`}
        >
          <TruckFast color="currentColor" className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span className="truncate">Outgoing</span>
          {dateFilteredOutgoing.length > 0 && <span className="bg-orange-500 text-white px-1.5 py-0.5 rounded-full text-[10px] shrink-0">{dateFilteredOutgoing.length}</span>}
        </button>
        <button
          onClick={() => setActiveTab("incoming")}
          className={`flex items-center justify-center sm:justify-start gap-1 sm:gap-2 px-2 sm:px-5 py-2 sm:py-2.5 rounded-t-xl font-bold text-[11px] sm:text-sm transition-all min-w-0 ${activeTab === "incoming" ? "bg-white border border-b-0 border-[#C5A059]/30 text-[#3E2723] shadow-[0_-2px_10px_rgba(0,0,0,0.02)] relative after:absolute after:-bottom-[1px] after:left-0 after:right-0 after:h-[2px] after:bg-white z-10" : "bg-secondary/50 text-muted-foreground hover:bg-secondary"}`}
        >
          <ArchiveBook color="currentColor" className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span className="truncate">Incoming</span>
          {dateFilteredIncoming.length > 0 && <span className="bg-[#C5A059] text-white px-1.5 py-0.5 rounded-full text-[10px] shrink-0">{dateFilteredIncoming.length}</span>}
        </button>
      </div>

      {/* Unified Date & Time Filter Bar (Works on Transfer an Order, Outgoing & Incoming) */}
      <div className="bg-[#FFF8F0]/80 p-3 rounded-2xl border border-[#C5A059]/30 shadow-xs space-y-2.5">
        {/* Row 1: Date Filter */}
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
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                dateFilter === df.id
                  ? "bg-[#3E2723] text-white shadow-sm"
                  : "bg-white text-[#3E2723]/80 hover:bg-[#C5A059]/10 border border-[#C5A059]/30"
              }`}
            >
              <span>{df.label}</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                  dateFilter === df.id ? "bg-amber-400 text-[#3E2723] font-black" : "bg-black/10 text-gray-700 font-bold"
                }`}
              >
                {df.count}
              </span>
            </button>
          ))}

          <div
            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border transition-all ${
              dateFilter === "PICK_DATE"
                ? "bg-[#3E2723] text-white border-[#3E2723] shadow-sm"
                : "bg-white text-[#3E2723]/80 hover:bg-[#C5A059]/10 border-[#C5A059]/30"
            }`}
          >
            <button
              type="button"
              onClick={() => setDateFilter("PICK_DATE")}
              className="text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <span>Pick:</span>
            </button>
            <input
              type="date"
              value={pickedDate}
              onChange={(e) => {
                setPickedDate(e.target.value);
                setDateFilter("PICK_DATE");
              }}
              className={`text-xs font-bold bg-transparent outline-none cursor-pointer ${
                dateFilter === "PICK_DATE" ? "text-white [color-scheme:dark]" : "text-[#3E2723]"
              }`}
            />
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                dateFilter === "PICK_DATE" ? "bg-amber-400 text-[#3E2723] font-black" : "bg-black/10 text-gray-700 font-bold"
              }`}
            >
              {pickedDateCount}
            </span>
          </div>
        </div>

        {/* Row 2: Time Filter */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#C5A059]/20">
          <span className="text-[11px] font-black uppercase tracking-wider text-[#3E2723]/70 mr-1">
            🕒 Time:
          </span>

          {(
            [
              { id: "ALL", label: "All Times" },
              { id: "MORNING", label: "Morning (6AM–12PM)" },
              { id: "AFTERNOON", label: "Afternoon (12–5PM)" },
              { id: "EVENING", label: "Evening (5–9PM)" },
              { id: "NIGHT", label: "Night (9PM+)" },
            ] as const
          ).map((ts) => (
            <button
              key={ts.id}
              type="button"
              onClick={() => setTimeSlot(ts.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                timeSlot === ts.id
                  ? "bg-amber-600 text-white shadow-sm"
                  : "bg-white text-[#3E2723]/80 hover:bg-amber-50 border border-[#C5A059]/30"
              }`}
            >
              {ts.label}
            </button>
          ))}

          <div
            className={`flex items-center gap-1.5 px-3 py-1 rounded-xl border text-xs font-bold transition-all ${
              timeSlot === "CUSTOM"
                ? "bg-amber-600 text-white border-amber-600 shadow-sm"
                : "bg-white text-[#3E2723]/80 border-[#C5A059]/30"
            }`}
          >
            <button
              type="button"
              onClick={() => setTimeSlot("CUSTOM")}
              className="cursor-pointer"
            >
              Range:
            </button>
            <input
              type="time"
              value={fromTime}
              onChange={(e) => {
                setFromTime(e.target.value);
                setTimeSlot("CUSTOM");
              }}
              className={`bg-transparent outline-none text-xs font-bold cursor-pointer ${
                timeSlot === "CUSTOM" ? "text-white [color-scheme:dark]" : "text-[#3E2723]"
              }`}
            />
            <span>–</span>
            <input
              type="time"
              value={toTime}
              onChange={(e) => {
                setToTime(e.target.value);
                setTimeSlot("CUSTOM");
              }}
              className={`bg-transparent outline-none text-xs font-bold cursor-pointer ${
                timeSlot === "CUSTOM" ? "text-white [color-scheme:dark]" : "text-[#3E2723]"
              }`}
            />
          </div>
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
            activeBranch={selectedBranch}
            onTransfer={() => { mutateOutgoing(); mutateOrders(); setActiveTab("outgoing"); }}
          />
        ))}
        {activeTab === "outgoing" && filteredOutgoing.map((t: any) => (
          <TransferCard key={t.id} transfer={t} type="outgoing" mutate={() => mutateOutgoing()} activeBranch={selectedBranch} />
        ))}
        {activeTab === "incoming" && filteredIncoming.map((t: any) => (
          <TransferCard key={t.id} transfer={t} type="incoming" mutate={() => mutateIncoming()} activeBranch={selectedBranch} />
        ))}
        {((activeTab === "local" && !ordersLoading && filteredActiveOrders.length === 0) ||
          (activeTab === "outgoing" && filteredOutgoing.length === 0) ||
          (activeTab === "incoming" && filteredIncoming.length === 0)) && (
          <div className="flex flex-col items-center justify-center h-48 bg-white/50 border border-dashed border-[#C5A059]/30 rounded-xl">
            <ArrowSwapHorizontal color="currentColor" className="w-8 h-8 text-[#C5A059]/40 mb-2" />
            <p className="text-muted-foreground font-bold text-sm uppercase tracking-widest text-center px-4">
              {search
                ? `No matching ${activeTab} orders for "${search}"`
                : `No ${activeTab === "local" ? "transferable" : activeTab} records found for ${dateFilter === "TODAY" ? "Today" : dateFilter === "YESTERDAY" ? "Yesterday" : dateFilter === "TOMORROW" ? "Tomorrow" : dateFilter === "ALL" ? "All Dates" : pickedDate}${timeSlot !== "ALL" ? ` (${timeSlot.toLowerCase()})` : ""}`}
            </p>
            {(dateFilter !== "ALL" || timeSlot !== "ALL") && allDatesCount > 0 && !search && (
              <button
                type="button"
                onClick={() => {
                  setDateFilter("ALL");
                  setTimeSlot("ALL");
                }}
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
  const [pickerAmPm, setPickerAmPm] = useState<'AM'|'PM'>('AM');

  // Derive newTargetDate ISO string from picker state
  const newTargetDate = (() => {
    if (!pickerDate) return '';
    let h = parseInt(pickerHour, 10);
    if (pickerAmPm === 'AM') { if (h === 12) h = 0; }
    else { if (h !== 12) h += 12; }
    return `${pickerDate}T${String(h).padStart(2,'0')}:${pickerMinute}:00`;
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
        const pad = (n: number) => String(n).padStart(2,'0');
        setPickerDate(`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`);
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
        onTransfer();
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
                    <div className={`w-full bg-white border rounded-lg px-3 py-2 mb-1 grid grid-cols-4 gap-1 ${
                        isTimeDelayed ? 'border-amber-400' : 'border-gray-200'
                      }`}>
                      <input
                        type="date"
                        value={pickerDate}
                        onChange={e => setPickerDate(e.target.value)}
                        className="col-span-2 bg-transparent text-sm font-bold focus:outline-none"
                      />
                      <div className="flex gap-1 col-span-2">
                        <select value={pickerHour} onChange={e => setPickerHour(e.target.value)} className="flex-1 bg-transparent text-sm font-bold focus:outline-none text-center">
                          {[12,1,2,3,4,5,6,7,8,9,10,11].map(h => <option key={h} value={String(h)}>{String(h).padStart(2,'0')}</option>)}
                        </select>
                        <span className="text-sm font-bold self-center">:</span>
                        <select value={pickerMinute} onChange={e => setPickerMinute(e.target.value)} className="flex-1 bg-transparent text-sm font-bold focus:outline-none text-center">
                          {['00','05','10','15','20','25','30','35','40','45','50','55'].map(m => <option key={m} value={m}>{m}</option>)}
                        </select>
                        <select value={pickerAmPm} onChange={e => setPickerAmPm(e.target.value as 'AM'|'PM')} className="flex-1 bg-transparent text-sm font-bold focus:outline-none text-center">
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
function TransferCard({ transfer, type, mutate, activeBranch }: any) {
  const [loading, setLoading] = useState(false);

  const handleAction = async (action: string) => {
    setLoading(true);
    try {
      const branchId = activeBranch || (type === "incoming" ? transfer.toBranchId : transfer.fromBranchId);
      const res = await fetch(`/api/v1/transfers/${transfer.id}/${action}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-branch-id": branchId },
        body: JSON.stringify({ notes: `Performed ${action} from UI` }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.message || data.error || `Failed to ${action} transfer`);
      } else {
        mutate();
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
          <span className="text-emerald-500">→</span>
          <span>{toBranchShortName(transfer.toBranchId)}</span>
        </div>
        <div className="flex flex-col gap-1 mt-2">
          <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest flex items-center gap-1.5">
            <span className="text-amber-600">🎯 DUE:</span> 
            <span className="text-gray-900">{(transfer.order?.targetDate || transfer.order?.timeTarget) ? new Date(transfer.order.targetDate || transfer.order.timeTarget).toLocaleString("en-IN", { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }) : "N/A"}</span>
          </p>
          <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest flex items-center gap-1.5">
            <span className="text-blue-600">📥 REC&apos;D:</span>
            <span className="text-gray-600">{new Date(transfer.createdAt).toLocaleString("en-IN", { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })}</span>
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
        {type === "outgoing" && transfer.status === "ACCEPTED" && (
          <span className="px-4 py-2 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            Accepted — Assigned to {toBranchShortName(transfer.toBranchId)}
          </span>
        )}
      </div>
    </div>
  );
}
