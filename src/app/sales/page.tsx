"use client";

import { Clock, TruckFast, Danger, TickCircle, TaskSquare, Reserve, Flash, Box, Message, ExportSquare, Cake, Calendar, Wallet, Call } from "iconsax-react";
import { useOrders, Order } from "@/context/OrderContext";
import { motion } from "framer-motion";
import { BackButton } from "@/components/ui/BackButton";
import NumberTicker from "@/components/magicui/NumberTicker";
import { toBranchId, toBranchShortName } from "@/lib/branches";
import { checkOrderVendorSla } from "@/lib/vendorSla";
import { getISTDateKey, shiftISTDateKey, formatTime, formatDate } from "@/lib/formatTime";
import { OrderEditModal } from "@/components/sales/OrderEditModal";
import { useState, useMemo } from "react";
import { useSession } from "next-auth/react";
import useSWR from "swr";

const fetcher = (url: string) => fetch(url, { cache: "no-store" }).then(r => r.json());

const NON_BILLABLE_STATUSES = new Set([
  "CANCELLED",
  "DRAFT",
  "QUOTE_DRAFT",
  "QUOTE_SENT",
  "QUOTE_EXPIRED",
  "QUOTE_REJECTED",
]);

export default function SalesOverviewPage() {
  const { orders, updateIngredientRequestStatus, refetchOrders } = useOrders();
  const { data: session } = useSession();

  const todayStr = getISTDateKey(new Date());
  const yesterdayStr = shiftISTDateKey(todayStr, -1);
  const tomorrowStr = shiftISTDateKey(todayStr, 1);

  const [dateFilter, setDateFilter] = useState<"TODAY" | "YESTERDAY" | "TOMORROW" | "ALL" | "PICK_DATE">("TODAY");
  const [pickedDate, setPickedDate] = useState<string>(todayStr);

  // Inline payment & discount collection state
  const [collectingId, setCollectingId] = useState<string | null>(null);
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [paymentAmount, setPaymentAmount] = useState<string>("");
  const [discountAmount, setDiscountAmount] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "UPI" | "PENDING" | "CARD">("CASH");
  const [isSavingPayment, setIsSavingPayment] = useState(false);
  const [paymentToast, setPaymentToast] = useState<string | null>(null);
  const [zoomedImage, setZoomedImage] = useState<string | null>(null);

  const rawPerms = (session?.user as any)?.customPermissions;
  const customPerms: Record<string, boolean> = useMemo(() => {
    if (!rawPerms) return {};
    try {
      return typeof rawPerms === 'string' ? JSON.parse(rawPerms) : rawPerms;
    } catch {
      return {};
    }
  }, [rawPerms]);
  const hasChefPower = customPerms['kds_screen'] === true || customPerms['cake_prep_stages'] === true;

  const userRole = ((session?.user as any)?.role || "").toUpperCase();
  const isAdmin = userRole === "ADMIN" || userRole === "SUPER_ADMIN";
  const activeBranch = toBranchId(session?.user?.branchId || "khanderao");

  // When a specific date is picked, fetch directly from the API so any historical/future day works
  const { data: pickedDateResponse, mutate: mutatePickedDate, isLoading: isPickedDateLoading } = useSWR(
    dateFilter === "PICK_DATE" && pickedDate
      ? `/api/v1/orders?startDate=${encodeURIComponent(pickedDate)}&endDate=${encodeURIComponent(pickedDate)}&sortField=targetDate&sortOrder=asc&limit=200`
      : null,
    fetcher
  );

  const liveBranchOrders = useMemo(() => {
    if (isAdmin && !session?.user?.branchId) return orders;
    return orders.filter(o => toBranchId(o.branch) === activeBranch);
  }, [orders, isAdmin, session?.user?.branchId, activeBranch]);

  const getOrderDateKey = (o: Order) => {
    const ts = o.timeTarget || (o as any).targetDate || o.createdAt;
    return ts ? getISTDateKey(ts) : "";
  };

  const todayCount = useMemo(() => liveBranchOrders.filter(o => getOrderDateKey(o) === todayStr).length, [liveBranchOrders, todayStr]);
  const yesterdayCount = useMemo(() => liveBranchOrders.filter(o => getOrderDateKey(o) === yesterdayStr).length, [liveBranchOrders, yesterdayStr]);
  const tomorrowCount = useMemo(() => liveBranchOrders.filter(o => getOrderDateKey(o) === tomorrowStr).length, [liveBranchOrders, tomorrowStr]);
  const allActiveCount = liveBranchOrders.length;

  const branchOrders = useMemo(() => {
    if (dateFilter === "PICK_DATE") {
      const fetched: Order[] = pickedDateResponse?.data || [];
      if (isAdmin && !session?.user?.branchId) return fetched;
      return fetched.filter(o => toBranchId(o.branch) === activeBranch);
    }
    if (dateFilter === "ALL") return liveBranchOrders;
    const targetKey =
      dateFilter === "TODAY" ? todayStr :
      dateFilter === "YESTERDAY" ? yesterdayStr :
      tomorrowStr;
    return liveBranchOrders.filter(o => getOrderDateKey(o) === targetKey);
  }, [dateFilter, pickedDateResponse, liveBranchOrders, todayStr, yesterdayStr, tomorrowStr, isAdmin, session?.user?.branchId, activeBranch]);

  const pendingPaymentOrders = useMemo(() => {
    return branchOrders
      .filter(o => !NON_BILLABLE_STATUSES.has(String(o.status || "").toUpperCase()) && Number(o.pendingBalance || 0) > 0)
      .sort((a, b) => new Date(a.timeTarget || a.createdAt).getTime() - new Date(b.timeTarget || b.createdAt).getTime());
  }, [branchOrders]);

  const totalPendingPaymentAmount = useMemo(() => {
    return pendingPaymentOrders.reduce((sum, o) => sum + Number(o.pendingBalance || 0), 0);
  }, [pendingPaymentOrders]);

  const handleCollectPayment = async (orderId: string) => {
    const isPendingSelected = paymentMethod === "PENDING";
    const amt = isPendingSelected ? 0 : (parseFloat(paymentAmount || "0") || 0);
    const disc = parseFloat(discountAmount || "0") || 0;
    if (amt <= 0 && disc <= 0) {
      if (isPendingSelected) {
        setCollectingId(null);
        setDiscountAmount("");
        setPaymentToast("Order kept as Pending Payment.");
        setTimeout(() => setPaymentToast(null), 2500);
        return;
      }
      alert("Please enter a payment amount or discount.");
      return;
    }
    setIsSavingPayment(true);
    try {
      const res = await fetch(`/api/v1/orders/${orderId}/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: amt, discount: disc, method: isPendingSelected ? "CASH" : paymentMethod }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || data.message || "Failed to record payment");
      }
      setCollectingId(null);
      setPaymentAmount("");
      setDiscountAmount("");
      setPaymentMethod("CASH");
      const msg =
        amt > 0 && disc > 0
          ? `Applied ₹${Math.round(disc)} discount & collected ₹${Math.round(amt)} (${paymentMethod})!`
          : disc > 0
          ? `Applied ₹${Math.round(disc)} discount!`
          : `Recorded ₹${Math.round(amt)} (${paymentMethod}) payment!`;
      setPaymentToast(msg);
      setTimeout(() => setPaymentToast(null), 3500);
      await refetchOrders();
      if (dateFilter === "PICK_DATE") {
        await mutatePickedDate();
      }
    } catch (err: any) {
      alert(err?.message || "Failed to record payment");
    } finally {
      setIsSavingPayment(false);
    }
  };

  const pendingVerification = branchOrders.filter(o => o.status === "NEW").length;
  const waitingForChef = branchOrders.filter(o => o.status === "WAITING_FOR_CHEF").length;
  const delayedOrders = branchOrders.filter(o => o.delayLevel === "delayed").length;
  const inProduction = branchOrders.filter(o => ["CHEF_ACCEPTED","MAKING","DECORATING"].includes(o.status)).length;
  const readyOrders = branchOrders.filter(o => o.status === "READY_FOR_PICKUP").length;
  const deliveryPool = branchOrders.filter(o => o.status === "PENDING_ASSIGNMENT").length;
  const activeDeliveries = branchOrders.filter(o => ["PICKED_UP","ON_THE_WAY"].includes(o.status)).length;
  const completedOrders = branchOrders.filter(o => o.status === "DELIVERED" || o.status === "COMPLETED").length;
  const ingredientRequests = branchOrders.reduce((acc,o) => acc + (o.ingredientRequests?.filter(r=>r.status==="pending").length || 0), 0);
  const ordersToday = branchOrders.length;
  const pendingSwap = branchOrders.filter(o => o.transferHistory?.length).length; // Approximated
  const unreadVendorNotes = branchOrders.reduce((acc, order) => {
    return acc + (order.vendorTasks?.reduce((taskAcc: number, task: any) => {
      return taskAcc + (Array.isArray(task.notes) ? task.notes.filter((n: any) => !n.read).length : 0);
    }, 0) || 0);
  }, 0);
  const vendorSlaBreaches = branchOrders.filter(o => checkOrderVendorSla(o).isBreached).length;

  const dateFilterLabel =
    dateFilter === "TODAY" ? "Today" :
    dateFilter === "YESTERDAY" ? "Yesterday" :
    dateFilter === "TOMORROW" ? "Tomorrow" :
    dateFilter === "ALL" ? "All Active" :
    formatDate(`${pickedDate}T00:00:00+05:30`);


  const containerVariants = { hidden:{opacity:0}, show:{opacity:1,transition:{staggerChildren:0.08}} };
  const itemVariants: import("framer-motion").Variants = { hidden:{opacity:0,y:20}, show:{opacity:1,y:0,transition:{type:"spring",stiffness:200,damping:20}} };

  return (
    <motion.div className="space-y-12 pb-20 pt-8 relative" variants={containerVariants} initial="hidden" animate="show">
      
      <div className="absolute top-2 left-0 z-50">
        <BackButton fallback="/login" label="Back to Login" variant="ghost" className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]" />
      </div>

      {/* Editorial Header */}
      <motion.div variants={itemVariants} className="flex flex-col md:flex-row justify-between items-start md:items-end gap-6 border-b border-[var(--border)] pb-8 pt-8">
        <div>
          <div className="flex items-center gap-1 bg-[#4A3B35] text-white px-3 py-1.5 rounded-[1rem] w-fit mb-4">
            <span className="font-ui text-[9px] font-black uppercase tracking-[0.2em] text-[var(--brand-champagne)] pr-2">{toBranchShortName(activeBranch)} Branch</span>
          </div>
          <h2 className="text-4xl md:text-5xl font-black tracking-tight font-display text-[var(--foreground)] leading-[1.1]">Sales Overview</h2>
          <p className="font-editorial italic text-[var(--muted-foreground)] text-lg mt-2">Real-time operational status of your artisan branch.</p>
        </div>
        <div className="flex gap-3 w-full md:w-auto flex-wrap">
          <a href="/sales/orders" className="px-5 py-3 bg-[var(--muted)] hover:bg-[var(--border)] text-[var(--muted-foreground)] rounded-full font-ui text-[10px] uppercase tracking-[0.2em] font-bold transition-colors border border-[var(--border)]">
            All Orders
          </a>
          <a href="/sales/payments" className="px-5 py-3 bg-amber-50 hover:bg-amber-100 text-amber-800 rounded-full font-ui text-[10px] uppercase tracking-[0.2em] font-bold transition-colors border border-amber-200 flex items-center gap-1.5">
            <Wallet color="currentColor" className="w-4 h-4" /> Payments
          </a>
          <a href="/sales/purchases" className="px-5 py-3 bg-[#FFF9ED] hover:bg-[#F7EEDB] text-[#78462A] rounded-full font-ui text-[10px] uppercase tracking-[0.2em] font-bold transition-colors border border-[#E8D5C4]">
            🧾 Purchase Bill
          </a>
          {hasChefPower && (
            <a href="/chef" className="px-5 py-3 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white rounded-full font-ui text-[10px] uppercase tracking-[0.2em] font-extrabold shadow-lg transition-transform hover:scale-105 flex items-center justify-center gap-2">
              <Cake color="currentColor" className="w-4 h-4" variant="Bold" /> Kitchen KDS
            </a>
          )}
          <a href="/sales/pos" className="px-5 py-3 btn-primary rounded-full font-ui text-[10px] uppercase tracking-[0.2em] font-bold shadow-lg transition-transform hover:scale-105 flex items-center justify-center gap-2">
            New Order <ExportSquare color="currentColor" className="w-4 h-4" />
          </a>
        </div>
      </motion.div>

      {/* Today & Daily Date Filter Bar */}
      <motion.div variants={itemVariants} className="bg-white/75 backdrop-blur-md p-3.5 rounded-2xl border border-[var(--border)] shadow-xs flex flex-wrap items-center gap-2 -mt-6">
        <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-[var(--muted-foreground)] mr-1">
          <Calendar color="currentColor" size={16} className="text-[var(--brand-champagne)]" />
          <span>Date:</span>
        </div>
        {(
          [
            { id: "TODAY", label: "Today", count: todayCount },
            { id: "YESTERDAY", label: "Yesterday", count: yesterdayCount },
            { id: "TOMORROW", label: "Tomorrow", count: tomorrowCount },
            { id: "ALL", label: "All Active", count: allActiveCount },
          ] as const
        ).map((df) => (
          <button
            key={df.id}
            type="button"
            onClick={() => setDateFilter(df.id)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
              dateFilter === df.id
                ? "bg-[#4A3B35] text-white shadow-sm"
                : "bg-white text-[#4A3B35]/80 hover:bg-[#FFF8F0] border border-[var(--border)]"
            }`}
          >
            <span>{df.label}</span>
            <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
              dateFilter === df.id ? "bg-[var(--brand-champagne)] text-[#4A3B35] font-black" : "bg-black/10 text-gray-700 font-bold"
            }`}>
              {df.count}
            </span>
          </button>
        ))}

        <div className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border transition-all ${
          dateFilter === "PICK_DATE"
            ? "bg-[#4A3B35] text-white border-[#4A3B35] shadow-sm"
            : "bg-white text-[#4A3B35]/80 hover:bg-[#FFF8F0] border border-[var(--border)]"
        }`}>
          <button
            type="button"
            onClick={() => setDateFilter("PICK_DATE")}
            className="text-xs font-bold cursor-pointer"
          >
            Daily:
          </button>
          <input
            type="date"
            value={pickedDate}
            onChange={(e) => {
              setPickedDate(e.target.value);
              setDateFilter("PICK_DATE");
            }}
            className={`text-xs font-bold bg-transparent outline-none cursor-pointer ${
              dateFilter === "PICK_DATE" ? "text-white [color-scheme:dark]" : "text-[#4A3B35]"
            }`}
          />
          {dateFilter === "PICK_DATE" && (
            <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono bg-[var(--brand-champagne)] text-[#4A3B35] font-black">
              {isPickedDateLoading ? "…" : branchOrders.length}
            </span>
          )}
        </div>
      </motion.div>

      {/* Payment Toast */}
      {paymentToast && (
        <div className="fixed top-20 right-4 z-[100] bg-emerald-600 text-white px-5 py-3 rounded-2xl shadow-xl font-bold text-xs uppercase tracking-wider flex items-center gap-2">
          <TickCircle color="currentColor" className="w-5 h-5" variant="Bold" />
          {paymentToast}
        </div>
      )}

      {/* Pending Payments Panel (Directly on Overview) */}
      <motion.div
        id="pending-payments"
        variants={itemVariants}
        className={`rounded-[2.25rem] p-5 sm:p-7 border transition-all ${
          pendingPaymentOrders.length > 0
            ? "bg-amber-50/70 border-amber-300/70 shadow-[0_8px_32px_0_rgba(245,158,11,0.1)]"
            : "bg-white/60 border-[var(--border)] shadow-xs"
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-amber-200/70 pb-4 mb-5">
          <div className="flex items-center gap-3">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border ${
              pendingPaymentOrders.length > 0
                ? "bg-amber-500/15 text-amber-700 border-amber-300"
                : "bg-emerald-500/10 text-emerald-600 border-emerald-200"
            }`}>
              <Wallet color="currentColor" className="w-6 h-6" variant="Bold" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-display text-xl sm:text-2xl font-black text-[var(--foreground)]">
                  Pending Payments
                </h3>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-[#4A3B35] text-white">
                  {dateFilterLabel}
                </span>
                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                  pendingPaymentOrders.length > 0
                    ? "bg-amber-200 text-amber-900"
                    : "bg-emerald-100 text-emerald-800"
                }`}>
                  {pendingPaymentOrders.length} {pendingPaymentOrders.length === 1 ? "Order" : "Orders"} Due
                </span>
              </div>
              <p className="text-xs text-[var(--muted-foreground)] font-medium mt-0.5">
                Orders with remaining balance to collect for {dateFilterLabel.toLowerCase()}.
              </p>
            </div>
          </div>
          <div className="flex items-center justify-between sm:justify-end gap-4">
            <div className="text-left sm:text-right">
              <p className="text-[10px] font-black uppercase tracking-widest text-amber-800/80">Total Due</p>
              <p className={`text-2xl sm:text-3xl font-display font-black ${
                totalPendingPaymentAmount > 0 ? "text-amber-700" : "text-emerald-600"
              }`}>
                ₹{Math.round(totalPendingPaymentAmount).toLocaleString("en-IN")}
              </p>
            </div>
            <a
              href="/sales/payments"
              className="px-4 py-2 bg-white hover:bg-amber-100/70 text-[#4A3B35] border border-amber-300 rounded-xl text-xs font-bold transition-colors shrink-0"
            >
              Full Log →
            </a>
          </div>
        </div>

        {dateFilter === "PICK_DATE" && isPickedDateLoading ? (
          <div className="py-8 text-center text-xs font-bold uppercase tracking-widest text-[var(--muted-foreground)] animate-pulse">
            Loading orders for {dateFilterLabel}...
          </div>
        ) : pendingPaymentOrders.length === 0 ? (
          <div className="py-6 text-center flex flex-col items-center justify-center gap-1.5">
            <TickCircle color="currentColor" className="w-8 h-8 text-emerald-500" variant="Bold" />
            <p className="font-bold text-sm text-emerald-800">All orders for {dateFilterLabel} are fully paid!</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {pendingPaymentOrders.map((order) => {
              const isCollecting = collectingId === order.id;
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
                <div
                  key={order.id}
                  className="bg-white rounded-2xl p-4 border border-amber-200/80 shadow-xs flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <div>
                        <span className="font-display font-black text-base text-[#4A3B35]">
                          #{order.orderNumber || order.id.slice(-6)}
                        </span>
                        <span className="ml-2 px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider bg-amber-100 text-amber-900">
                          {String(order.status || "").replace(/_/g, " ")}
                        </span>
                      </div>
                      {order.timeTarget && (
                        <span className="text-[10px] font-bold text-[var(--muted-foreground)] shrink-0">
                          {formatTime(order.timeTarget)}
                        </span>
                      )}
                    </div>

                    {orderImages.length > 0 && (
                      <div className="flex gap-2 overflow-x-auto pb-2 mb-2">
                        {orderImages.slice(0, 4).map((img, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setZoomedImage(img)}
                            className="w-16 h-16 rounded-xl overflow-hidden border border-amber-200 shrink-0 hover:opacity-90 cursor-pointer"
                            title="Tap to view cake photo"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={img} alt="Cake" className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 text-xs mb-3">
                      <span className="font-bold text-foreground truncate">{order.customerName || "Walk-in"}</span>
                      {order.customerPhone && (
                        <a
                          href={`tel:${order.customerPhone}`}
                          className="text-blue-600 hover:underline font-bold flex items-center gap-1 shrink-0"
                        >
                          <Call color="currentColor" className="w-3.5 h-3.5" />
                          {order.customerPhone}
                        </a>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2 bg-[#FFF9F2] border border-amber-100 rounded-xl p-2.5 text-center">
                      <div>
                        <p className="text-[9px] font-bold uppercase text-[var(--muted-foreground)]">Total</p>
                        <p className="text-xs font-black text-foreground">₹{Math.round(order.grandTotal || 0)}</p>
                      </div>
                      <div>
                        <p className="text-[9px] font-bold uppercase text-[var(--muted-foreground)]">Paid</p>
                        <p className="text-xs font-black text-emerald-700">₹{Math.round(order.advancePaid || 0)}</p>
                      </div>
                      <div>
                        <p className="text-[9px] font-bold uppercase text-amber-800">Pending</p>
                        <p className="text-sm font-black text-rose-600">₹{Math.round(order.pendingBalance || 0)}</p>
                      </div>
                    </div>
                    {Number(order.discount || 0) > 0 && (
                      <div className="mt-2 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-black">
                        🏷️ Discount Given: -₹{Math.round(Number(order.discount || 0))}
                      </div>
                    )}
                  </div>

                  {isCollecting ? (
                    <div className="space-y-2 pt-2 border-t border-amber-100">
                      <div className="flex items-center gap-2">
                        <label className="text-[10px] font-black uppercase text-emerald-800 shrink-0">🏷️ Discount ₹</label>
                        <input
                          type="number"
                          min="0"
                          max={Math.round(order.pendingBalance || 0)}
                          step="1"
                          value={discountAmount}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDiscountAmount(val);
                            if (paymentMethod !== "PENDING") {
                              const discNum = Math.max(0, Math.min(Number(order.pendingBalance || 0), parseFloat(val) || 0));
                              setPaymentAmount(String(Math.max(0, Math.round(Number(order.pendingBalance || 0) - discNum))));
                            }
                          }}
                          placeholder="0"
                          className="flex-1 px-2.5 py-1.5 text-xs font-bold border border-emerald-300 rounded-lg bg-emerald-50/40 outline-none focus:ring-2 focus:ring-emerald-400"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        {paymentMethod !== "PENDING" && (
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={paymentAmount}
                            onChange={(e) => setPaymentAmount(e.target.value)}
                            placeholder="Collect ₹"
                            className="flex-1 px-3 py-1.5 text-xs font-bold border border-amber-300 rounded-lg bg-white outline-none focus:ring-2 focus:ring-amber-400"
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
                          className={`${paymentMethod === "PENDING" ? "flex-1" : ""} px-2.5 py-1.5 text-xs font-bold border border-amber-300 rounded-lg bg-white outline-none`}
                        >
                          <option value="CASH">Cash</option>
                          <option value="UPI">UPI</option>
                          <option value="PENDING">Pending</option>
                          <option value="CARD">Card</option>
                        </select>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={isSavingPayment}
                          onClick={() => handleCollectPayment(order.id)}
                          className="flex-1 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black uppercase tracking-wider disabled:opacity-50 cursor-pointer"
                        >
                          {isSavingPayment
                            ? "Saving..."
                            : (parseFloat(paymentAmount || "0") || 0) > 0
                            ? "Confirm Paid"
                            : "Apply Discount"}
                        </button>
                        <button
                          type="button"
                          disabled={isSavingPayment}
                          onClick={() => {
                            setCollectingId(null);
                            setDiscountAmount("");
                          }}
                          className="px-3 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setCollectingId(order.id);
                          setDiscountAmount("");
                          setPaymentAmount(String(Math.round(order.pendingBalance || 0)));
                          setPaymentMethod("CASH");
                        }}
                        className="flex-1 py-2.5 rounded-xl bg-[#4A3B35] hover:bg-[#382b26] text-white text-xs font-black uppercase tracking-wider transition-colors cursor-pointer"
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
                        className="px-3 py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-black uppercase tracking-wider transition-colors cursor-pointer shrink-0"
                        title="Edit / Add Discount"
                      >
                        🏷️ Disc
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingOrder(order)}
                        className="px-3 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-black uppercase tracking-wider transition-colors cursor-pointer shrink-0"
                        title="Edit Order (Date, Time, Flavour, Weight, Notes)"
                      >
                        ✏️ Edit
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </motion.div>

      {/* Granted Chef Capability Banner */}
      {hasChefPower && (
        <motion.div variants={itemVariants} className="p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-amber-500/10 via-orange-500/10 to-amber-500/5 border border-amber-500/30 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-amber-500/20 text-amber-600 flex items-center justify-center text-2xl shrink-0 border border-amber-500/30">
              👨‍🍳
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-ui text-xs font-black uppercase tracking-wider text-amber-900 dark:text-amber-300">
                  Chef & Kitchen Display System (KDS) Authority Active
                </span>
                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/20 text-amber-800 dark:text-amber-200 uppercase border border-amber-500/30">
                  Admin Granted
                </span>
              </div>
              <p className="text-xs text-muted-foreground font-medium mt-0.5">
                Admin has given you full kitchen authority to accept incoming tickets, track prep timers, and advance cake stages.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
            <a 
              href="/chef"
              className="px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition-all shadow-md flex items-center justify-center gap-2 w-full sm:w-auto cursor-pointer"
            >
              Open Kitchen Display Terminal →
            </a>
          </div>
        </motion.div>
      )}

      {/* High-Urgency Vendor SLA Breach Banner */}
      {vendorSlaBreaches > 0 && (
        <motion.div variants={itemVariants} className="p-4 sm:p-5 rounded-2xl bg-rose-50 border border-rose-300 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-100 border border-rose-200 flex items-center justify-center text-xl shrink-0">
              🚨
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-ui text-xs font-black uppercase tracking-wider text-rose-950">
                  {vendorSlaBreaches} Vendor SLA {vendorSlaBreaches === 1 ? 'Breach' : 'Breaches'} Detected
                </span>
                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-200 text-rose-900 uppercase">
                  Pending &gt; 60 Min / Rejected
                </span>
              </div>
              <p className="text-xs text-rose-800 font-medium mt-0.5">
                External partners (Photo Print / Florist / Acrylic) have not confirmed tasks within 60 min. Kitchen cannot finish cake decoration!
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
            <a 
              href="/sales/orders?hasIssues=true"
              className="px-4 py-2 bg-rose-700 hover:bg-rose-800 text-white rounded-xl text-xs font-bold transition-all shadow-xs text-center flex-1 sm:flex-initial"
            >
              View Orders
            </a>
            <a 
              href="/sales/vendors"
              className="px-4 py-2 bg-white border border-rose-300 text-rose-900 hover:bg-rose-100 rounded-xl text-xs font-bold transition-all shadow-xs text-center flex-1 sm:flex-initial"
            >
              Vendor Desk
            </a>
          </div>
        </motion.div>
      )}

      {/* Priority Alerts */}
      <motion.div variants={itemVariants} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        
        <a href="/sales/orders?hasIssues=true" className={`block rounded-[2.5rem] p-6 border transition-all duration-300 hover:scale-[1.02] ${delayedOrders > 0 ? "bg-rose-50/80 border-[var(--brand-deep-rose)]/20 shadow-[0_8px_32px_0_rgba(139,58,82,0.1)]" : "bg-white/40 backdrop-blur-md border-[var(--border)] shadow-[0_8px_32px_0_rgba(74,59,53,0.05)]"}`}>
          <div className="flex items-center justify-between mb-4">
            <h3 className={`font-ui text-[10px] font-bold uppercase tracking-[0.2em] flex items-center gap-2 ${delayedOrders > 0 ? "text-[var(--brand-deep-rose)]" : "text-[var(--muted-foreground)]"}`}>
              <Danger color="currentColor" className="w-5 h-5" variant="Bold" /> Delayed
            </h3>
            <span className={`text-4xl font-display font-black ${delayedOrders > 0 ? "text-[var(--brand-deep-rose)]" : "text-[var(--foreground)]"}`}>{delayedOrders}</span>
          </div>
          <p className={`font-editorial italic text-sm ${delayedOrders > 0 ? "text-[var(--brand-deep-rose)]/80" : "text-[var(--muted-foreground)]"}`}>Immediate attention required.</p>
        </a>

        <a href="/sales/orders?status=Pending+Verification" className="block rounded-[2.5rem] p-6 border bg-[var(--brand-champagne)]/10 border-[var(--brand-champagne)]/30 shadow-[0_8px_32px_0_rgba(200,169,126,0.15)] hover:scale-[1.02] transition-transform">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-ui text-[10px] font-bold uppercase tracking-[0.2em] flex items-center gap-2 text-[var(--brand-champagne)]">
              <Clock color="currentColor" className="w-5 h-5" variant="Bold" /> Unverified
            </h3>
            <span className="text-4xl font-display font-black text-[var(--brand-champagne)]">{pendingVerification}</span>
          </div>
          <p className="font-editorial italic text-sm text-[var(--brand-champagne)]/80">New online orders awaiting approval.</p>
        </a>

        <div className={`rounded-[2.5rem] p-6 border transition-all duration-300 ${ingredientRequests > 0 ? "bg-amber-50/80 border-amber-200 shadow-[0_8px_32px_0_rgba(245,158,11,0.1)]" : "bg-white/40 backdrop-blur-md border-[var(--border)] shadow-[0_8px_32px_0_rgba(74,59,53,0.05)]"}`}>
          <div className="flex items-center justify-between mb-4">
            <h3 className={`font-ui text-[10px] font-bold uppercase tracking-[0.2em] flex items-center gap-2 ${ingredientRequests > 0 ? "text-amber-700" : "text-[var(--muted-foreground)]"}`}>
              <Box color="currentColor" className="w-5 h-5" /> Ingredients
            </h3>
            <span className={`text-4xl font-display font-black ${ingredientRequests > 0 ? "text-amber-700" : "text-[var(--foreground)]"}`}>{ingredientRequests}</span>
          </div>
          <p className={`font-editorial italic text-sm ${ingredientRequests > 0 ? "text-amber-700/80" : "text-[var(--muted-foreground)]"}`}>Pending requests from kitchen.</p>
        </div>

        <a href="/sales/orders?hasIssues=true" className={`block rounded-[2.5rem] p-6 border transition-all duration-300 hover:scale-[1.02] ${unreadVendorNotes > 0 ? "bg-blue-50/80 border-blue-200 shadow-[0_8px_32px_0_rgba(59,130,246,0.1)]" : "bg-white/40 backdrop-blur-md border-[var(--border)] shadow-[0_8px_32px_0_rgba(74,59,53,0.05)]"}`}>
          <div className="flex items-center justify-between mb-4">
            <h3 className={`font-ui text-[10px] font-bold uppercase tracking-[0.2em] flex items-center gap-2 ${unreadVendorNotes > 0 ? "text-blue-700" : "text-[var(--muted-foreground)]"}`}>
              <Message color="currentColor" className="w-5 h-5" /> Vendor Notes
            </h3>
            <span className={`text-4xl font-display font-black ${unreadVendorNotes > 0 ? "text-blue-700" : "text-[var(--foreground)]"}`}>{unreadVendorNotes}</span>
          </div>
          <p className={`font-editorial italic text-sm ${unreadVendorNotes > 0 ? "text-blue-700/80" : "text-[var(--muted-foreground)]"}`}>Unread messages from partners.</p>
        </a>
      </motion.div>

      {/* Ingredient Request Panel */}
      {ingredientRequests > 0 && (
        <motion.div variants={itemVariants} className="bg-amber-50/50 border border-amber-200/60 rounded-[2.5rem] p-8 mt-8">
          <h3 className="font-display text-2xl font-bold text-amber-900 border-b border-amber-200 pb-4 mb-6 flex items-center gap-3">
            <Box color="currentColor" className="w-6 h-6 text-amber-600" /> Active Ingredient Requests
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {branchOrders.map(order => 
              order.ingredientRequests?.filter(r => r.status === "pending").map((req, idx) => (
                <div key={`${order.id}-${idx}`} className="bg-white/80 rounded-[2rem] p-6 shadow-sm border border-amber-100 flex flex-col justify-between">
                  <div>
                    <div className="flex justify-between items-start mb-4">
                      <span className="font-ui text-[9px] font-bold text-amber-700 bg-amber-100 px-3 py-1 rounded-full uppercase tracking-[0.2em]">{order.orderNumber || order.id}</span>
                      <span className="font-ui text-[10px] text-[var(--muted-foreground)] font-bold uppercase tracking-[0.2em]">{new Date(req.timestamp || Date.now()).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })}</span>
                    </div>
                    <p className="font-display font-black text-2xl text-[var(--foreground)] mb-2">{req.itemName}</p>
                    {(req as any).note && <p className="font-editorial italic text-[var(--muted-foreground)] text-sm border-l-2 border-amber-200 pl-4 py-1">{(req as any).note}</p>}
                  </div>
                  <div className="mt-8 flex justify-end">
                    <button 
                      onClick={() => updateIngredientRequestStatus(order.id, req.id, "fulfilled")}
                      className="px-6 py-3 font-ui text-[9px] font-bold uppercase tracking-[0.2em] text-amber-800 bg-amber-100 hover:bg-amber-200 rounded-full transition-colors"
                    >
                      Mark Resolved
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </motion.div>
      )}

      {/* Kitchen Pipeline */}
      <motion.div variants={itemVariants} className="mt-12">
        <h3 className="font-display text-2xl font-bold text-[var(--foreground)] border-b border-[var(--border)] pb-4 mb-6">Kitchen Pipeline</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
          <a href="/sales/orders?status=Waiting+for+Chef" className={`block rounded-[2.5rem] p-6 border flex flex-col justify-between h-44 transition-all duration-300 hover:scale-[1.02] ${waitingForChef > 0 ? "bg-rose-50/80 border-[var(--brand-deep-rose)]/20 shadow-[0_8px_32px_0_rgba(139,58,82,0.1)]" : "bg-white/40 backdrop-blur-md border-[var(--border)] shadow-[0_8px_32px_0_rgba(74,59,53,0.05)]"}`}>
            <div className="flex justify-between items-start">
              <h3 className={`font-ui text-[10px] font-bold uppercase tracking-[0.2em] pr-2 leading-tight ${waitingForChef > 0 ? "text-[var(--brand-deep-rose)]" : "text-[var(--muted-foreground)]"}`}>Pending Orders</h3>
              <div className="w-10 h-10 rounded-full bg-white flex items-center justify-center shadow-sm">
                <Reserve color="currentColor" className={`w-5 h-5 ${waitingForChef > 0 ? "text-[var(--brand-deep-rose)]" : "text-[var(--muted-foreground)]"}`} variant="Bold" />
              </div>
            </div>
            <p className={`text-5xl font-display font-black drop-shadow-sm ${waitingForChef > 0 ? "text-[var(--brand-deep-rose)]" : "text-[var(--foreground)]"}`}>{waitingForChef}</p>
          </a>
          
          <a href="/sales/orders?status=In+Kitchen" className="block">
            <KPICard title="Active Orders" value={inProduction} icon={<Flash color="currentColor" className="w-6 h-6 text-orange-500" />} />
          </a>
          
          <a href="/sales/orders?status=Ready" className={`block rounded-[2.5rem] p-6 border flex flex-col justify-between h-44 transition-all duration-300 hover:scale-[1.02] ${readyOrders > 0 ? "bg-emerald-50 border-emerald-200 shadow-[0_8px_32px_0_rgba(16,185,129,0.1)]" : "bg-white/40 backdrop-blur-md border-[var(--border)] shadow-[0_8px_32px_0_rgba(74,59,53,0.05)]"}`}>
            <div className="flex justify-between items-start">
              <h3 className={`font-ui text-[10px] font-bold uppercase tracking-[0.2em] pr-2 leading-tight ${readyOrders > 0 ? "text-emerald-700" : "text-[var(--muted-foreground)]"}`}>Ready Orders</h3>
              <div className="w-10 h-10 rounded-full bg-white flex items-center justify-center shadow-sm">
                <TickCircle color="currentColor" className={`w-5 h-5 ${readyOrders > 0 ? "text-emerald-600" : "text-[var(--muted-foreground)]"}`} variant="Bold" />
              </div>
            </div>
            <p className={`text-5xl font-display font-black drop-shadow-sm ${readyOrders > 0 ? "text-emerald-600" : "text-[var(--foreground)]"}`}>{readyOrders}</p>
          </a>

          <a href="/sales/orders?status=All" className="block">
            <KPICard title="Total Orders" value={ordersToday} icon={<TaskSquare color="currentColor" className="w-6 h-6 text-[var(--muted-foreground)]" />} />
          </a>
        </div>
      </motion.div>

      {/* Logistics */}
      <motion.div variants={itemVariants} className="mt-12">
        <h3 className="font-display text-2xl font-bold text-[var(--foreground)] border-b border-[var(--border)] pb-4 mb-6">Logistics & Delivery</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          <a href="/sales/orders?status=Delivery" className={`block rounded-[2.5rem] p-6 border flex flex-col justify-between h-44 transition-all duration-300 hover:scale-[1.02] ${deliveryPool > 0 ? "bg-amber-50/80 border-amber-200 shadow-[0_8px_32px_0_rgba(245,158,11,0.1)]" : "bg-white/40 backdrop-blur-md border-[var(--border)] shadow-[0_8px_32px_0_rgba(74,59,53,0.05)]"}`}>
            <div className="flex justify-between items-start">
              <h3 className={`font-ui text-[10px] font-bold uppercase tracking-[0.2em] ${deliveryPool > 0 ? "text-amber-700" : "text-[var(--muted-foreground)]"}`}>Pending Delivery</h3>
              <div className="w-10 h-10 rounded-full bg-white flex items-center justify-center shadow-sm">
                <TruckFast color="currentColor" className={`w-5 h-5 ${deliveryPool > 0 ? "text-amber-700" : "text-[var(--muted-foreground)]"}`} variant="Bold" />
              </div>
            </div>
            <p className={`text-5xl font-display font-black drop-shadow-sm ${deliveryPool > 0 ? "text-amber-700" : "text-[var(--foreground)]"}`}>{deliveryPool}</p>
          </a>
          <a href="/sales/orders?status=Delivery" className="block">
            <KPICard title="Active Deliveries" value={activeDeliveries} icon={<TruckFast color="currentColor" className="w-6 h-6 text-[var(--muted-foreground)]" />} />
          </a>
          <a href="/sales/orders?status=All" className="block">
            <KPICard title="Pending Swap" value={pendingSwap} icon={<Box color="currentColor" className="w-6 h-6 text-[var(--brand-champagne)]" />} />
          </a>
          <a href="/sales/orders?status=All" className="block">
            <KPICard title="Completed Orders" value={completedOrders} icon={<TickCircle color="currentColor" className="w-6 h-6 text-[var(--muted-foreground)]" />} />
          </a>
        </div>
      </motion.div>

      {/* Full Order Edit Modal */}
      {editingOrder && (
        <OrderEditModal
          order={editingOrder}
          onClose={() => setEditingOrder(null)}
          onSuccess={async () => {
            setEditingOrder(null);
            setPaymentToast("Order updated successfully!");
            setTimeout(() => setPaymentToast(null), 3000);
            await refetchOrders();
            if (dateFilter === "PICK_DATE") {
              await mutatePickedDate();
            }
          }}
        />
      )}

      {/* Fullscreen Cake Image Preview */}
      {zoomedImage && (
        <div
          onClick={() => setZoomedImage(null)}
          className="fixed inset-0 z-[120] bg-black/90 backdrop-blur-sm flex items-center justify-center p-4"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={zoomedImage} alt="Cake Preview" className="max-w-full max-h-[90vh] object-contain rounded-2xl shadow-2xl" />
        </div>
      )}

    </motion.div>
  );
}

function KPICard({ title, value, icon, highlight=false }: { title: string; value: number; icon: React.ReactNode; highlight?: boolean }) {
  return (
    <div className={`relative rounded-[2.5rem] p-6 flex flex-col justify-between h-44 group overflow-hidden border transition-all duration-500 bg-white/40 backdrop-blur-md shadow-[0_8px_32px_0_rgba(74,59,53,0.02)] hover:shadow-[0_16px_48px_0_rgba(74,59,53,0.08)] ${highlight ? "border-[var(--brand-champagne)]/40 bg-[var(--brand-champagne)]/10" : "border-[var(--border)] hover:border-[var(--brand-champagne)]/30"}`}>
      <div className="relative z-10 flex justify-between items-start">
        <h3 className="font-ui text-[10px] font-bold text-[var(--muted-foreground)] uppercase tracking-[0.2em] pr-2 leading-tight group-hover:text-[var(--foreground)] transition-colors">{title}</h3>
        <div className="w-10 h-10 bg-white rounded-full flex items-center justify-center shadow-sm group-hover:scale-110 group-hover:-rotate-6 transition-transform duration-500">{icon}</div>
      </div>
      <div className="relative z-10 text-5xl font-display font-black text-[var(--foreground)] drop-shadow-sm group-hover:text-[var(--brand-champagne)] transition-colors">
        <NumberTicker value={value} />
      </div>
    </div>
  );
}
