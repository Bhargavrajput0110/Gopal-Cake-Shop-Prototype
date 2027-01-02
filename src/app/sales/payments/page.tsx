"use client";

import React, { useState, useMemo } from "react";
import { Card, Warning2, TickCircle, Calendar, Clock, Call, Wallet, SearchNormal1 } from "iconsax-react";
import { BackButton } from "@/components/ui/BackButton";
import { useOrders, Order } from "@/context/OrderContext";
import { ReceiptStub } from "@/app/sales/pos/components/ReceiptStub";
import { useSession } from "next-auth/react";
import { toBranchId, toBranchShortName, BRANCHES, BranchId } from "@/lib/branches";
import { getISTDateKey, shiftISTDateKey, formatTime, formatDate } from "@/lib/formatTime";
import useSWR from "swr";

const fetcher = (url: string) => fetch(url, { cache: "no-store" }).then((r) => r.json());

const NON_BILLABLE_STATUSES = new Set([
  "CANCELLED",
  "DRAFT",
  "QUOTE_DRAFT",
  "QUOTE_SENT",
  "QUOTE_EXPIRED",
  "QUOTE_REJECTED",
]);

function getISTMinutes(val: string | Date | undefined | null): number | null {
  if (!val) return null;
  const d = new Date(val);
  if (isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}

export default function PaymentTrackingPage() {
  const { orders, refetchOrders } = useOrders();
  const { data: session } = useSession();

  const todayStr = getISTDateKey(new Date());
  const yesterdayStr = shiftISTDateKey(todayStr, -1);
  const tomorrowStr = shiftISTDateKey(todayStr, 1);

  const [dateFilter, setDateFilter] = useState<"TODAY" | "YESTERDAY" | "TOMORROW" | "ALL" | "PICK_DATE">("TODAY");
  const [pickedDate, setPickedDate] = useState<string>(todayStr);
  const [timeSlot, setTimeSlot] = useState<"ALL" | "MORNING" | "AFTERNOON" | "EVENING" | "NIGHT">("ALL");
  const [filter, setFilter] = useState<"ALL" | "PENDING" | "PAID">("ALL");
  const [search, setSearch] = useState("");
  const [selectedBranch, setSelectedBranch] = useState<BranchId | "all">("all");

  const [collectingId, setCollectingId] = useState<string | null>(null);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [paymentAmount, setPaymentAmount] = useState<string>("");
  const [discountAmount, setDiscountAmount] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "UPI" | "PENDING" | "CARD">("CASH");
  const [isSaving, setIsSaving] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [zoomedImage, setZoomedImage] = useState<string | null>(null);

  const userRole = ((session?.user as any)?.role || "").toUpperCase();
  const isAdmin = userRole === "ADMIN" || userRole === "SUPER_ADMIN";
  const userBranchId = (session?.user as any)?.branchId ? toBranchId((session?.user as any).branchId) : null;

  // Fetch exact date from API when user picks a specific calendar date
  const { data: pickedDateRes, mutate: mutatePickedDate, isLoading: isPickedLoading } = useSWR(
    dateFilter === "PICK_DATE" && pickedDate
      ? `/api/v1/orders?startDate=${encodeURIComponent(pickedDate)}&endDate=${encodeURIComponent(pickedDate)}&sortField=targetDate&sortOrder=asc&limit=250`
      : null,
    fetcher
  );

  const baseBranchOrders = useMemo(() => {
    const source: Order[] = dateFilter === "PICK_DATE" ? (pickedDateRes?.data || []) : orders;
    return source.filter((o) => {
      if (NON_BILLABLE_STATUSES.has(String(o.status || "").toUpperCase())) return false;
      if (isAdmin) {
        if (selectedBranch !== "all" && toBranchId(o.branch) !== selectedBranch) return false;
        return true;
      }
      if (userBranchId && toBranchId(o.branch) !== userBranchId) return false;
      return true;
    });
  }, [orders, pickedDateRes, dateFilter, isAdmin, selectedBranch, userBranchId]);

  const liveOrdersForCounts = useMemo(() => {
    return orders.filter((o) => {
      if (NON_BILLABLE_STATUSES.has(String(o.status || "").toUpperCase())) return false;
      if (isAdmin) {
        if (selectedBranch !== "all" && toBranchId(o.branch) !== selectedBranch) return false;
        return true;
      }
      if (userBranchId && toBranchId(o.branch) !== userBranchId) return false;
      return true;
    });
  }, [orders, isAdmin, selectedBranch, userBranchId]);

  const getOrderDateKey = (o: Order) => {
    const ts = o.timeTarget || (o as any).targetDate || o.createdAt;
    return ts ? getISTDateKey(ts) : "";
  };

  const todayCount = useMemo(() => liveOrdersForCounts.filter((o) => getOrderDateKey(o) === todayStr).length, [liveOrdersForCounts, todayStr]);
  const yesterdayCount = useMemo(() => liveOrdersForCounts.filter((o) => getOrderDateKey(o) === yesterdayStr).length, [liveOrdersForCounts, yesterdayStr]);
  const tomorrowCount = useMemo(() => liveOrdersForCounts.filter((o) => getOrderDateKey(o) === tomorrowStr).length, [liveOrdersForCounts, tomorrowStr]);
  const allCount = liveOrdersForCounts.length;

  const dateAndTimeFilteredOrders = useMemo(() => {
    return baseBranchOrders.filter((o) => {
      if (dateFilter !== "ALL" && dateFilter !== "PICK_DATE") {
        const key = getOrderDateKey(o);
        const target =
          dateFilter === "TODAY" ? todayStr :
          dateFilter === "YESTERDAY" ? yesterdayStr :
          tomorrowStr;
        if (key !== target) return false;
      }
      if (timeSlot !== "ALL") {
        const mins = getISTMinutes(o.timeTarget || (o as any).targetDate || o.createdAt);
        if (mins === null) return false;
        if (timeSlot === "MORNING" && !(mins >= 360 && mins < 720)) return false;
        if (timeSlot === "AFTERNOON" && !(mins >= 720 && mins < 1020)) return false;
        if (timeSlot === "EVENING" && !(mins >= 1020 && mins < 1260)) return false;
        if (timeSlot === "NIGHT" && !(mins >= 1260 || mins < 360)) return false;
      }
      return true;
    });
  }, [baseBranchOrders, dateFilter, todayStr, yesterdayStr, tomorrowStr, timeSlot]);

  const { totalCollected, pendingBalances, totalBilled, pendingOrdersCount } = useMemo(() => {
    let collected = 0;
    let pending = 0;
    let billed = 0;
    let pendingCount = 0;

    dateAndTimeFilteredOrders.forEach((o) => {
      const grand = Number(o.grandTotal || 0);
      const paid = Number(o.advancePaid || 0);
      const due = Math.max(0, Number(o.pendingBalance || 0));
      billed += grand;
      collected += paid;
      if (due > 0) {
        pending += due;
        pendingCount += 1;
      }
    });

    return {
      totalCollected: collected,
      pendingBalances: pending,
      totalBilled: billed,
      pendingOrdersCount: pendingCount,
    };
  }, [dateAndTimeFilteredOrders]);

  const displayOrders = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^#/, "");
    return dateAndTimeFilteredOrders
      .filter((o) => {
        if (filter === "PENDING" && Number(o.pendingBalance || 0) <= 0) return false;
        if (filter === "PAID" && Number(o.pendingBalance || 0) > 0) return false;
        if (q) {
          const hay = `${o.orderNumber || ""} ${o.id} ${o.customerName || ""} ${o.customerPhone || ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => new Date(a.timeTarget || a.createdAt).getTime() - new Date(b.timeTarget || b.createdAt).getTime());
  }, [dateAndTimeFilteredOrders, filter, search]);

  const dateLabel =
    dateFilter === "TODAY" ? "Today" :
    dateFilter === "YESTERDAY" ? "Yesterday" :
    dateFilter === "TOMORROW" ? "Tomorrow" :
    dateFilter === "ALL" ? "All Active" :
    formatDate(`${pickedDate}T00:00:00+05:30`);

  const handleCollect = async (orderId: string) => {
    const isPendingSelected = paymentMethod === "PENDING";
    const amount = isPendingSelected ? 0 : (parseFloat(paymentAmount || "0") || 0);
    const discount = parseFloat(discountAmount || "0") || 0;
    if (amount <= 0 && discount <= 0) {
      if (isPendingSelected) {
        setCollectingId(null);
        setDiscountAmount("");
        setToastMsg("Order kept as Pending Payment.");
        setTimeout(() => setToastMsg(null), 2500);
        return;
      }
      alert("Please enter a payment amount or discount.");
      return;
    }
    setIsSaving(true);
    try {
      const res = await fetch(`/api/v1/orders/${orderId}/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount, discount, method: isPendingSelected ? "CASH" : paymentMethod }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to record payment");
      setCollectingId(null);
      setPaymentAmount("");
      setDiscountAmount("");
      setPaymentMethod("CASH");
      const msg =
        amount > 0 && discount > 0
          ? `Applied ₹${Math.round(discount)} discount & collected ₹${Math.round(amount)} (${paymentMethod})!`
          : discount > 0
          ? `Applied ₹${Math.round(discount)} discount!`
          : `Collected ₹${Math.round(amount).toLocaleString("en-IN")} (${paymentMethod})!`;
      setToastMsg(msg);
      setTimeout(() => setToastMsg(null), 3500);
      await refetchOrders();
      if (dateFilter === "PICK_DATE") await mutatePickedDate();
    } catch (e: any) {
      alert(e.message || "Failed to record payment");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-5 pb-16">
      {toastMsg && (
        <div className="fixed top-20 right-4 z-[100] bg-emerald-600 text-white px-5 py-3 rounded-2xl shadow-xl font-bold text-xs uppercase tracking-wider flex items-center gap-2">
          <TickCircle color="currentColor" className="w-5 h-5" variant="Bold" />
          {toastMsg}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="mb-2">
            <BackButton fallback={isAdmin ? "/admin" : "/sales"} label={isAdmin ? "Back to Admin" : "Back to Sales"} variant="outline" size="sm" />
          </div>
          <h2 className="text-2xl sm:text-3xl font-black tracking-tight flex items-center gap-2 text-[#3E2723]">
            <Card color="currentColor" className="w-7 h-7 text-primary" /> Payment Tracking
          </h2>
          <p className="text-muted-foreground text-xs sm:text-sm">
            Monitor collected payments, payment modes (Cash / UPI / Card), and pending balances.
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedBranch("all")}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                selectedBranch === "all"
                  ? "bg-[#3E2723] text-white border-[#3E2723]"
                  : "bg-white text-foreground border-border hover:bg-secondary/40"
              }`}
            >
              All Branches
            </button>
            {BRANCHES.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setSelectedBranch(b.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  selectedBranch === b.id
                    ? "bg-[#3E2723] text-white border-[#3E2723]"
                    : "bg-white text-foreground border-border hover:bg-secondary/40"
                }`}
              >
                {b.shortName}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Date & Time Filter Bar (Default: Today) */}
      <div className="bg-card border border-border rounded-2xl p-3.5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1 mr-1">
            <Calendar size={15} color="currentColor" className="text-amber-600" /> Date:
          </span>
          {(
            [
              { id: "TODAY", label: "Today", count: todayCount },
              { id: "YESTERDAY", label: "Yesterday", count: yesterdayCount },
              { id: "TOMORROW", label: "Tomorrow", count: tomorrowCount },
              { id: "ALL", label: "All Active", count: allCount },
            ] as const
          ).map((df) => (
            <button
              key={df.id}
              type="button"
              onClick={() => setDateFilter(df.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border ${
                dateFilter === df.id
                  ? "bg-[#3E2723] text-white border-[#3E2723] shadow-xs"
                  : "bg-[#FAF5EE] text-foreground border-[#E8D5C4] hover:bg-[#F3E9DD]"
              }`}
            >
              <span>{df.label}</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                dateFilter === df.id ? "bg-amber-400 text-[#3E2723] font-black" : "bg-white text-muted-foreground font-bold"
              }`}>
                {df.count}
              </span>
            </button>
          ))}

          <div className={`flex items-center gap-1.5 px-3 py-1 rounded-xl border text-xs font-bold transition-all ${
            dateFilter === "PICK_DATE"
              ? "bg-[#3E2723] text-white border-[#3E2723]"
              : "bg-[#FAF5EE] text-foreground border-[#E8D5C4]"
          }`}>
            <button type="button" onClick={() => setDateFilter("PICK_DATE")} className="cursor-pointer">
              Pick:
            </button>
            <input
              type="date"
              value={pickedDate}
              onChange={(e) => {
                setPickedDate(e.target.value);
                setDateFilter("PICK_DATE");
              }}
              className={`bg-transparent outline-none text-xs font-bold cursor-pointer ${
                dateFilter === "PICK_DATE" ? "text-white [color-scheme:dark]" : "text-[#3E2723]"
              }`}
            />
          </div>
        </div>

        {/* Time Slot Filter */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-border/50">
          <span className="text-[11px] font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1 mr-1">
            <Clock size={14} color="currentColor" className="text-primary" /> Time:
          </span>
          {(
            [
              { id: "ALL", label: "All Times" },
              { id: "MORNING", label: "Morning (6–12)" },
              { id: "AFTERNOON", label: "Afternoon (12–5)" },
              { id: "EVENING", label: "Evening (5–9)" },
              { id: "NIGHT", label: "Night (9+)" },
            ] as const
          ).map((ts) => (
            <button
              key={ts.id}
              type="button"
              onClick={() => setTimeSlot(ts.id)}
              className={`px-3 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                timeSlot === ts.id
                  ? "bg-amber-600 text-white border-amber-600 shadow-xs"
                  : "bg-white text-muted-foreground border-border hover:text-foreground"
              }`}
            >
              {ts.label}
            </button>
          ))}
        </div>
      </div>

      {/* 3 Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-card border border-border p-5 rounded-2xl shadow-xs">
          <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider mb-1">
            Collected ({dateLabel})
          </p>
          <p className="text-3xl font-black text-emerald-600">₹{Math.round(totalCollected).toLocaleString("en-IN")}</p>
        </div>
        <div className="bg-card border border-amber-200 p-5 rounded-2xl shadow-xs">
          <p className="text-[11px] font-bold text-amber-800 uppercase tracking-wider mb-1">
            Pending Balances ({dateLabel})
          </p>
          <p className="text-3xl font-black text-amber-600">₹{Math.round(pendingBalances).toLocaleString("en-IN")}</p>
          <p className="text-[11px] text-muted-foreground font-bold mt-0.5">
            {pendingOrdersCount} {pendingOrdersCount === 1 ? "order" : "orders"} due
          </p>
        </div>
        <div className="bg-card border border-border p-5 rounded-2xl shadow-xs">
          <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider mb-1">
            Total Billed ({dateLabel})
          </p>
          <p className="text-3xl font-black text-blue-600">₹{Math.round(totalBilled).toLocaleString("en-IN")}</p>
          <p className="text-[11px] text-muted-foreground font-bold mt-0.5">
            {dateAndTimeFilteredOrders.length} {dateAndTimeFilteredOrders.length === 1 ? "order" : "orders"}
          </p>
        </div>
      </div>

      {/* Payment Status Log */}
      <div className="bg-card border border-border rounded-2xl shadow-xs overflow-hidden">
        <div className="p-4 border-b border-border bg-secondary/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-black text-foreground flex items-center gap-1.5">
              <Wallet size={18} color="currentColor" className="text-primary" />
              Payment Status Log
            </h3>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-[#3E2723] text-white">
              {dateLabel}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:flex-initial">
              <SearchNormal1 size={14} color="currentColor" className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Order # or customer..."
                className="w-full sm:w-48 pl-8 pr-3 py-1.5 rounded-xl border border-input bg-background text-xs font-medium outline-none"
              />
            </div>

            <div className="flex items-center gap-1 bg-background p-1 rounded-xl border border-input">
              {(
                [
                  { id: "ALL", label: "All" },
                  { id: "PENDING", label: "Pending" },
                  { id: "PAID", label: "Paid" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilter(opt.id)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    filter === opt.id
                      ? opt.id === "PENDING"
                        ? "bg-amber-600 text-white"
                        : opt.id === "PAID"
                        ? "bg-emerald-600 text-white"
                        : "bg-[#3E2723] text-white"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {dateFilter === "PICK_DATE" && isPickedLoading ? (
          <div className="p-10 text-center text-xs font-bold uppercase tracking-widest text-muted-foreground animate-pulse">
            Loading orders for {dateLabel}...
          </div>
        ) : displayOrders.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="font-bold text-sm text-foreground">No orders found for {dateLabel}.</p>
            {dateFilter !== "ALL" && allCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setDateFilter("ALL");
                  setTimeSlot("ALL");
                }}
                className="px-4 py-2 rounded-xl bg-[#3E2723] text-white text-xs font-bold cursor-pointer"
              >
                Show All Active ({allCount})
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-border">
            {displayOrders.map((order) => {
              const isFullyPaid = Number(order.pendingBalance || 0) <= 0;
              const isCollecting = collectingId === order.id;
              const paymentEntries = Array.isArray(order.payments) ? order.payments : [];
              const itemsText = (order.items || [])
                .map((i) => `${i.qty > 1 ? `${i.qty}x ` : ""}${i.name}`)
                .join(", ");
              const orderImages = Array.from(
                new Set(
                  [
                    ...(order.cakeImage ? [order.cakeImage] : []),
                    ...(order.items || []).flatMap((i: any) => [
                      ...(i.referenceImages || []),
                      ...(i.printImages || []),
                      i.image,
                      i.designImageUrl,
                    ]),
                  ].filter(Boolean) as string[]
                )
              );

              return (
                <div key={order.id} className="p-4 sm:p-5 hover:bg-secondary/20 transition-colors space-y-3">
                  {/* Top Row: Order #, Date/Time, Status Badge */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-3 min-w-0">
                      {orderImages.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setZoomedImage(orderImages[0])}
                          className="w-14 h-14 rounded-xl overflow-hidden border border-amber-200 shrink-0 hover:opacity-90 cursor-pointer"
                          title="Tap to view cake photo"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={orderImages[0]} alt="Cake" className="w-full h-full object-cover" />
                        </button>
                      )}
                      <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-black text-base text-[#3E2723]">
                          #{order.orderNumber || order.id.slice(-6)}
                        </span>
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-secondary text-foreground">
                          {toBranchShortName(toBranchId(order.branch))}
                        </span>
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-amber-50 text-amber-900 border border-amber-200">
                          {String(order.status || "").replace(/_/g, " ")}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
                        <span className="font-bold text-foreground">{order.customerName || "Walk-in"}</span>
                        {order.customerPhone && (
                          <a href={`tel:${order.customerPhone}`} className="text-blue-600 hover:underline font-bold inline-flex items-center gap-0.5">
                            <Call size={12} color="currentColor" /> {order.customerPhone}
                          </a>
                        )}
                        {order.timeTarget && (
                          <span>
                            • Due: <strong className="text-foreground">{formatDate(order.timeTarget)}, {formatTime(order.timeTarget)}</strong>
                          </span>
                        )}
                      </div>
                      {itemsText && (
                        <p className="text-xs text-muted-foreground truncate max-w-2xl">
                          🎂 {itemsText}
                        </p>
                      )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isFullyPaid ? (
                        <span className="inline-flex items-center gap-1 text-[10px] bg-emerald-500/10 text-emerald-700 border border-emerald-500/30 px-2.5 py-1 rounded-full font-black uppercase tracking-wider">
                          <TickCircle color="currentColor" className="w-3.5 h-3.5" variant="Bold" /> Fully Paid
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] bg-amber-500/15 text-amber-800 border border-amber-500/30 px-2.5 py-1 rounded-full font-black uppercase tracking-wider">
                          <Warning2 color="currentColor" className="w-3.5 h-3.5" variant="Bold" /> Balance Due
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Middle Row: Payment Numbers + Payment Method Breakdown */}
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 bg-[#FAF5EE]/80 border border-[#E8D5C4]/70 rounded-xl p-3">
                    <div>
                      <p className="text-[10px] font-bold uppercase text-muted-foreground">Total Bill</p>
                      <p className="text-sm sm:text-base font-black text-foreground">
                        ₹{Math.round(order.grandTotal || 0).toLocaleString("en-IN")}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase text-muted-foreground">Paid</p>
                      <p className="text-sm sm:text-base font-black text-emerald-700">
                        ₹{Math.round(order.advancePaid || 0).toLocaleString("en-IN")}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase text-amber-800">Pending</p>
                      <p className={`text-sm sm:text-base font-black ${isFullyPaid ? "text-muted-foreground" : "text-rose-600"}`}>
                        ₹{Math.round(order.pendingBalance || 0).toLocaleString("en-IN")}
                      </p>
                      {Number(order.discount || 0) > 0 && (
                        <p className="text-[10px] font-black text-emerald-700 mt-0.5">
                          🏷️ Disc: -₹{Math.round(Number(order.discount || 0))}
                        </p>
                      )}
                    </div>
                    <div className="col-span-3 sm:col-span-1 pt-2 sm:pt-0 border-t sm:border-t-0 border-[#E8D5C4]/60">
                      <p className="text-[10px] font-bold uppercase text-muted-foreground mb-1">Payment Details</p>
                      {paymentEntries.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {paymentEntries.map((p, idx) => (
                            <span
                              key={idx}
                              className="px-2 py-0.5 rounded-md bg-white border border-border text-[10px] font-bold text-foreground"
                            >
                              ₹{Math.round(Number(p.amount || 0))} {p.method || "CASH"}
                              {p.timestamp ? ` (${formatTime(p.timestamp)})` : ""}
                            </span>
                          ))}
                        </div>
                      ) : Number(order.advancePaid || 0) > 0 ? (
                        <span className="px-2 py-0.5 rounded-md bg-white border border-border text-[10px] font-bold text-foreground">
                          ₹{Math.round(order.advancePaid || 0)} Paid
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-[10px] font-bold text-rose-700">
                          Unpaid (Pending)
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Bottom Row: Collect & Receipt Actions */}
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {!isFullyPaid && (
                      isCollecting ? (
                        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-black text-emerald-800 shrink-0">🏷️ Disc ₹</span>
                            <input
                              type="number"
                              min="0"
                              max={Math.round(order.pendingBalance || 0)}
                              step="1"
                              className="w-28 min-w-[110px] px-2.5 py-1.5 text-sm font-black tabular-nums border border-emerald-300 rounded-lg bg-emerald-50/40"
                              placeholder="0"
                              value={discountAmount}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDiscountAmount(val);
                                if (paymentMethod !== "PENDING") {
                                  const discNum = Math.max(0, Math.min(Number(order.pendingBalance || 0), parseFloat(val) || 0));
                                  setPaymentAmount(String(Math.max(0, Math.round(Number(order.pendingBalance || 0) - discNum))));
                                }
                              }}
                            />
                          </div>
                          {paymentMethod !== "PENDING" && (
                            <input
                              type="number"
                              min="0"
                              step="1"
                              className="w-24 px-2.5 py-1.5 text-xs font-bold border border-amber-300 rounded-lg bg-white"
                              placeholder="Collect ₹"
                              value={paymentAmount}
                              onChange={(e) => setPaymentAmount(e.target.value)}
                            />
                          )}
                          <select
                            value={paymentMethod}
                            onChange={(e) => {
                              const m = e.target.value as "CASH" | "UPI" | "PENDING" | "CARD";
                              setPaymentMethod(m);
                              if (m === "PENDING") {
                                setPaymentAmount("0");
                              } else {
                                const discNum = Math.max(0, Math.min(Number(order.pendingBalance || 0), parseFloat(discountAmount) || 0));
                                setPaymentAmount(String(Math.max(0, Math.round(Number(order.pendingBalance || 0) - discNum))));
                              }
                            }}
                            className="px-2.5 py-1.5 text-xs font-bold border border-amber-300 rounded-lg bg-white"
                          >
                            <option value="CASH">Cash</option>
                            <option value="UPI">UPI</option>
                            <option value="PENDING">Pending</option>
                            <option value="CARD">Card</option>
                          </select>
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => handleCollect(order.id)}
                            className="text-xs bg-emerald-600 text-white px-3.5 py-1.5 rounded-lg font-black hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                          >
                            {isSaving
                              ? "Saving..."
                              : (parseFloat(paymentAmount || "0") || 0) > 0
                              ? "Confirm Paid"
                              : "Apply Discount"}
                          </button>
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => {
                              setCollectingId(null);
                              setDiscountAmount("");
                            }}
                            className="text-xs bg-gray-100 text-gray-700 px-3 py-1.5 rounded-lg font-bold hover:bg-gray-200 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setCollectingId(order.id);
                              setDiscountAmount("");
                              setPaymentAmount(String(Math.round(order.pendingBalance || 0)));
                              setPaymentMethod("CASH");
                            }}
                            className="text-xs bg-[#3E2723] text-white px-4 py-2 rounded-xl font-black uppercase tracking-wider hover:bg-[#2c1c19] cursor-pointer"
                          >
                            Collect ₹{Math.round(order.pendingBalance || 0)}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCollectingId(order.id);
                              setDiscountAmount("");
                              setPaymentAmount("0");
                              setPaymentMethod("PENDING");
                            }}
                            className="text-xs bg-emerald-50 text-emerald-800 border border-emerald-200 px-3 py-2 rounded-xl font-black uppercase tracking-wider hover:bg-emerald-100 cursor-pointer"
                          >
                            🏷️ Discount
                          </button>
                        </>
                      )
                    )}
                    <button
                      type="button"
                      onClick={() => setReceiptId(order.id)}
                      className="text-xs text-foreground font-bold border border-border bg-white hover:bg-secondary/40 px-3.5 py-2 rounded-xl cursor-pointer"
                    >
                      Receipt
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Receipt Modal */}
      {receiptId && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[9999] flex items-center justify-center p-4 overflow-y-auto print:bg-white print:static print:z-auto print:p-0">
          <div className="bg-white p-3 sm:p-4 rounded-2xl shadow-2xl max-w-md w-full relative my-auto max-h-[92vh] overflow-y-auto print:shadow-none print:p-0 print:max-h-none print:overflow-visible">
            <button
              onClick={() => setReceiptId(null)}
              className="absolute top-3 right-3 text-gray-400 hover:text-gray-700 print:hidden font-bold text-xl z-20 bg-gray-100 hover:bg-gray-200 w-8 h-8 rounded-full flex items-center justify-center"
              title="Close"
            >
              &times;
            </button>
            <ReceiptStub orderId={receiptId} onClose={() => setReceiptId(null)} />
          </div>
        </div>
      )}
      {/* Fullscreen Cake Image Preview */}
      {zoomedImage && (
        <div
          onClick={() => setZoomedImage(null)}
          className="fixed inset-0 z-[10000] bg-black/90 backdrop-blur-sm flex items-center justify-center p-4"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={zoomedImage} alt="Cake Preview" className="max-w-full max-h-[90vh] object-contain rounded-2xl shadow-2xl" />
        </div>
      )}
    </div>
  );
}
