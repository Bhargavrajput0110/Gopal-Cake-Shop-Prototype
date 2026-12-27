"use client";

import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { useSession } from "next-auth/react";
import { useOrders, Order, IngredientRequest } from "@/context/OrderContext";
import { motion, AnimatePresence } from "framer-motion";
import { BackButton } from "@/components/ui/BackButton";
import { Reserve, Warning2, TickCircle, Clock, CloseSquare, Danger, Bag, Refresh2, User, TruckFast, Location, Call } from "iconsax-react";
import { ChefHat } from "lucide-react";
import { toBranchId, BRANCHES, BranchId, toBranchShortName } from "@/lib/branches";
import { formatTime, formatDate, formatDayLabel, matchesDayFilter, getISTDateKey } from "@/lib/formatTime";
import useSWR from "swr";

const kdsFetcher = (url: string) => fetch(url, { cache: "no-store" }).then((r) => r.json());
import { isPieceOrNonWeightItem } from "@/lib/itemUtils";
import { isHotBakesChefUser } from "@/lib/staffUtils";

// Standard bakery ingredients for the missing ingredients modal
const COMMON_INGREDIENTS = [
  "Chocolate Sponge", "Vanilla Sponge", "Red Velvet Sponge", 
  "Fresh Cream", "Buttercream", "Dark Chocolate Ganache", 
  "White Chocolate", "Fondant (White)", "Fondant (Colors)", 
  "Fresh Strawberries", "Mixed Fruits", "Edible Prints", "Acrylic Topper",
];

// Single shared global tick for all tickets (replaces N separate intervals with 1 single 30s clock)
let sharedKdsClock = typeof Date !== 'undefined' ? Date.now() : 0;
const kdsTickListeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  setInterval(() => {
    sharedKdsClock = Date.now();
    kdsTickListeners.forEach(fn => fn());
  }, 30000);
}

const useSharedTick = () => {
  const [, setTick] = useState(0);
  useEffect(() => {
    const cb = () => setTick(t => t + 1);
    kdsTickListeners.add(cb);
    return () => { kdsTickListeners.delete(cb); };
  }, []);
  return sharedKdsClock;
};

// Optimized SLA Countdown & Progress Hook
const useSLA = (timeTarget: string | undefined, createdAt: string) => {
  const now = useSharedTick();

  return useMemo(() => {
    if (!timeTarget) {
      return { timeLeftStr: "No Deadline", progress: 0, status: "safe" as const };
    }

    const target = new Date(timeTarget).getTime();
    const created = new Date(createdAt).getTime();
    const totalDuration = target - created;
    const elapsed = now - created;

    let p = totalDuration > 0 ? (elapsed / totalDuration) * 100 : 100;
    if (p < 0) p = 0;
    if (p > 100) p = 100;

    const msLeft = target - now;
    let timeLeftStr = "";
    let status: "safe" | "warning" | "danger" = "safe";

    if (msLeft <= 0) {
      timeLeftStr = "OVERDUE";
      status = "danger";
    } else {
      const minLeft = Math.floor(msLeft / 60000);
      if (minLeft < 60) {
        timeLeftStr = `Due in ${minLeft}m`;
      } else {
        const h = Math.floor(minLeft / 60);
        const m = minLeft % 60;
        timeLeftStr = `Due in ${h}h ${m}m`;
      }

      if (p > 85) status = "danger";
      else if (p > 60) status = "warning";
      else status = "safe";
    }

    return { timeLeftStr, progress: p, status };
  }, [timeTarget, createdAt, now]);
};

type TicketCardProps = {
  order: Order;
  isQueue?: boolean;
  isReady?: boolean;
  isUpdating: boolean;
  checkedItems: Record<string, boolean>;
  onToggleCheck: (orderId: string, itemIdx: number) => void;
  onAcceptOrder: (order: Order) => Promise<void>;
  onMarkReady: (order: Order) => Promise<void>;
  onOpenMissingModal: (order: Order) => void;
  onOpenFullscreenImage: (img: string) => void;
};

// Kitchen Order Ticket (KOT) Component — hoisted outside ChefDashboardPage so parent re-renders
// never unmount/remount the card or swallow taps on mobile/tablet touchscreens.
const TicketCard = React.memo(function TicketCard({
  order,
  isQueue = false,
  isReady = false,
  isUpdating,
  checkedItems,
  onToggleCheck,
  onAcceptOrder,
  onMarkReady,
  onOpenMissingModal,
  onOpenFullscreenImage,
}: TicketCardProps) {
  const isUrgent = order.priorityLevel === "high" || order.priorityLevel === "vip";
  const { timeLeftStr, progress, status } = useSLA(order.timeTarget, order.createdAt);

  // Theme logic based on KDS standard
  let cardClass = "bg-white border-2 border-gray-200 shadow-md";
  let headerClass = "bg-gray-100 text-gray-800 border-b-2 border-gray-200";

  if (isUrgent && isQueue) {
    cardClass = "bg-white border-2 border-rose-500 shadow-[0_0_15px_rgba(244,63,94,0.3)] animate-pulse-border";
    headerClass = "bg-rose-500 text-white border-b-2 border-rose-600";
  } else if (isReady) {
    cardClass = "bg-emerald-50 border-2 border-emerald-500 shadow-md";
    headerClass = "bg-emerald-500 text-white border-b-2 border-emerald-600";
  }

  return (
    <div className={`rounded-xl flex flex-col overflow-hidden transition-all ${cardClass}`}>

      {/* Ticket Header */}
      <div className={`p-4 flex justify-between items-center ${headerClass}`}>
        <div>
          <h3 className="font-black text-2xl tracking-tighter">#{order.orderNumber ? order.orderNumber : order.id.slice(-6)}</h3>
          <span className="font-bold text-xs uppercase tracking-widest opacity-80">{order.orderType}</span>
        </div>
        <div className="text-right">
          {!isReady && (
            <>
            <div className="flex flex-col items-end">
              <div className="flex items-center justify-end gap-1.5 font-black text-base bg-black/20 px-2.5 py-1 rounded-lg">
                <Clock color="currentColor" className="w-4 h-4 shrink-0" /> {timeLeftStr}
              </div>
              {order.timeTarget && (
                <div className="text-right mt-1.5" suppressHydrationWarning>
                  <div className="text-xs font-black uppercase tracking-wider bg-black/30 text-white px-2 py-0.5 rounded backdrop-blur-xs inline-block">
                    TARGET: {formatTime(order.timeTarget)}
                  </div>
                  <div className="text-[10px] font-extrabold opacity-90 uppercase tracking-widest mt-0.5">
                    📅 {formatDayLabel(order.timeTarget)} ({formatDate(order.timeTarget)})
                  </div>
                </div>
              )}
            </div>
              {order.priorityLevel === "vip" && <span className="bg-black text-white text-[10px] px-2 py-0.5 rounded uppercase font-bold tracking-widest mt-1 inline-block">VIP</span>}
              {order.priorityLevel === "high" && <span className="bg-white text-rose-600 text-[10px] px-2 py-0.5 rounded uppercase font-bold tracking-widest mt-1 inline-block">RUSH</span>}
            </>
          )}
          {isReady && <span className="font-black text-xl uppercase">READY</span>}
        </div>
      </div>

      {/* SLA Progress Bar (Only for active tasks) */}
      {!isQueue && !isReady && (
        <div className="w-full h-2 bg-gray-100">
          <div
            className={`h-full transition-all duration-1000 ${status === 'danger' ? 'bg-rose-500' : status === 'warning' ? 'bg-amber-500' : 'bg-emerald-500'}`}
            style={{ width: `${progress}%` }}
          />
        </div>
      )}

      {/* Ticket Body (Items) */}
      <div className="flex-1 p-4 bg-[url('https://www.transparenttextures.com/patterns/cubes.png')] bg-opacity-10">

        {/* Staff Responsibilities & Stage Strip */}
        <div className="mb-3 p-2.5 bg-gray-50 border border-gray-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {(order.createdByName || order.createdBy) && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 font-bold border border-blue-200 text-[10px]">
                <User color="currentColor" size={11} variant="Bold" /> Sales: {order.createdByName || order.createdBy}
              </span>
            )}
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold border text-[10px] ${
              (order.assignedChefName || order.assignedChef)
                ? 'bg-amber-50 text-amber-900 border-amber-300'
                : 'bg-gray-100 text-gray-600 border-dashed border-gray-300'
            }`}>
              <ChefHat className="w-3 h-3" /> Baker: {order.assignedChefName || order.assignedChef || (order.status === 'WAITING_FOR_CHEF' ? 'Unassigned' : 'Kitchen Staff')}
            </span>
            {order.orderType === 'delivery' && (
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold border text-[10px] ${
                order.assignedDriverName
                  ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                  : 'bg-rose-50 text-rose-700 border-rose-200'
              }`}>
                <TruckFast color="currentColor" size={11} variant="Bold" />
                {order.assignedDriverName ? `Driver: ${order.assignedDriverName}` : 'Driver: Unassigned'}
                {order.deliveryAssignedByName && <span className="text-[9px] opacity-75 font-normal">(by {order.deliveryAssignedByName})</span>}
              </span>
            )}
          </div>
          {order.customerName && (
            <span className="text-[11px] font-bold text-gray-700">
              Customer: <strong>{order.customerName}</strong>
            </span>
          )}
        </div>

        {/* Customer Delivery Address (for Delivery orders) */}
        {order.orderType === 'delivery' && (order.deliveryAddress || (order as any).delivery?.address) && (
          <div className="mb-3 p-2.5 bg-emerald-50 border-2 border-emerald-300 rounded-xl flex items-start gap-2 text-emerald-950">
            <Location color="currentColor" className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between">
                <span className="text-[9px] font-black uppercase tracking-wider text-emerald-800">Delivery Destination</span>
                {order.customerPhone && (
                  <a href={`tel:${order.customerPhone}`} className="text-[10px] font-bold text-blue-600 hover:underline flex items-center gap-1">
                    <Call color="currentColor" className="w-3 h-3" /> {order.customerPhone}
                  </a>
                )}
              </div>
              <p className="text-xs font-bold text-gray-900 mt-0.5 break-words">
                {order.deliveryAddress || (order as any).delivery?.address}
              </p>
            </div>
          </div>
        )}

        {/* Inter-Branch Transfer Origin Indicator */}
        {(order as any).transferHistory && (order as any).transferHistory.length > 0 && (
          <div className="mb-3 p-2.5 bg-amber-50 border-2 border-amber-300 rounded-xl flex items-center justify-between text-amber-900">
            <span className="font-black text-xs uppercase tracking-widest flex items-center gap-1.5">
              🚚 Transferred from {toBranchShortName((order as any).transferHistory[0].from)} Branch
            </span>
            <span className="text-[10px] font-extrabold bg-amber-200 text-amber-900 px-2 py-0.5 rounded uppercase">
              Store Pickup
            </span>
          </div>
        )}

        {(() => {
          const rawImages = [
            ...(order.cakeImage ? [order.cakeImage] : []),
            ...order.items.flatMap(i => [...(i.referenceImages || []), ...(i.printImages || [])])
          ].filter(Boolean) as string[];
          const allImages = Array.from(new Set(rawImages));

          return allImages.length > 0 ? (
            <div className="mb-4 flex gap-2 overflow-x-auto pb-2 custom-scrollbar">
              {allImages.map((img, i) => (
                <div key={i} className="relative group cursor-pointer border-2 border-dashed border-gray-300 p-1 rounded-xl shrink-0 w-32 h-32" onClick={() => onOpenFullscreenImage(img)}>
                  <img src={img} alt="Ref" className="w-full h-full object-cover rounded-lg group-hover:opacity-80" />
                  <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                    <span className="bg-black/70 text-white font-bold text-[10px] px-2 py-1 rounded-full backdrop-blur-sm">ENLARGE</span>
                  </div>
                </div>
              ))}
            </div>
          ) : null;
        })()}

        {order.customerInstructions && (
          <div className="mb-4 p-3 bg-blue-50 border-2 border-blue-300 rounded-xl">
            <p className="font-black text-blue-900 text-[10px] uppercase tracking-widest mb-1">Customer Instructions</p>
            <p className="font-bold text-blue-800 text-sm whitespace-pre-wrap">{order.customerInstructions}</p>
          </div>
        )}

        <div className="space-y-3">
          {order.items.map((item, idx) => {
            const isChecked = checkedItems[`${order.id}-${idx}`] || false;

            return (
              <div
                key={idx}
                onClick={() => !isQueue && !isReady && onToggleCheck(order.id, idx)}
                className={`flex items-start gap-3 p-3 rounded-xl border-2 transition-all ${!isQueue && !isReady ? 'cursor-pointer active:scale-95' : ''} ${isChecked ? 'bg-gray-100 border-gray-200 opacity-60' : 'bg-white border-gray-100 shadow-sm'}`}
              >
                <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-black text-lg shrink-0 ${isChecked ? 'bg-gray-300 text-gray-600' : 'bg-gray-900 text-white'}`}>
                  {item.qty}
                </div>
                <div className="flex-1 min-w-0">
                  <p className={`font-black text-gray-900 text-lg leading-tight ${isChecked ? 'line-through' : ''}`}>{item.name}</p>
                  <div className="flex flex-wrap gap-2 mt-1">
                    {!isPieceOrNonWeightItem(item) && item.weight && (
                       <p className="font-bold text-gray-500 text-xs uppercase bg-gray-100 px-2 py-0.5 rounded">{item.weight}</p>
                     )}
                    {!isPieceOrNonWeightItem(item) && item.flavor && item.flavor !== 'Regular' && (
                       <p className="font-bold text-[var(--brand-champagne-dark,#8B3A52)] text-xs uppercase bg-[var(--brand-champagne,#F6E9D8)] px-2 py-0.5 rounded">{item.flavor}</p>
                     )}
                  </div>
                  {/* 🎂 MESSAGE ON CAKE — huge unmissable banner */}
                  {item.messageOnCake && (
                    <div className="mt-2 bg-rose-600 text-white rounded-xl px-3 py-2.5 flex items-center gap-2.5 shadow-lg">
                      <span className="text-2xl shrink-0">🎂</span>
                      <div>
                        <p className="text-[9px] font-black uppercase tracking-[0.2em] opacity-80 leading-none mb-0.5">Write on Cake</p>
                        <p className="font-black text-base font-mono leading-tight">&quot;{item.messageOnCake}&quot;</p>
                      </div>
                    </div>
                  )}
                  {item.notes && <p className={`mt-2 font-bold text-sm p-2 rounded-lg ${isChecked ? 'bg-gray-200 text-gray-600' : 'bg-amber-100 text-amber-900'}`}>📝 {item.notes}</p>}
                </div>
              </div>
            );
          })}
        </div>

        {/* Pending Vendor Tasks Warning */}
        {(() => {
          const pendingVendors = (order.vendorTasks || []).filter(
            (v: any) => !['READY', 'READY_FOR_PICKUP', 'COMPLETED', 'DELIVERED', 'CANCELLED'].includes(String(v.status || '').toUpperCase())
          );
          if (pendingVendors.length === 0 || isReady) return null;
          return (
            <div className="mt-4 p-3 bg-purple-50 border-2 border-purple-300 rounded-xl">
              <p className="font-black text-purple-900 text-xs uppercase tracking-widest flex items-center gap-1 mb-1">
                ⏳ PENDING VENDOR TASKS ({pendingVendors.length})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {pendingVendors.map((v: any, idx: number) => (
                  <span key={v.id || idx} className="px-2 py-0.5 rounded-md bg-purple-100 text-purple-900 font-bold text-xs">
                    {(v.vendorType || 'Vendor').replace(/^VENDOR_/i, '')}: {v.status || 'PENDING'}
                  </span>
                ))}
              </div>
            </div>
          );
        })()}

        {/* Pending Ingredients Warning */}
        {order.ingredientRequests && order.ingredientRequests.filter(r => String(r.status || '').toUpperCase() === "PENDING").length > 0 && !isReady && (
          <div className="mt-4 p-3 bg-amber-50 border-2 border-amber-400 rounded-xl">
            <p className="font-black text-amber-900 text-xs uppercase tracking-widest flex items-center gap-1 mb-1"><Warning2 color="currentColor" className="w-4 h-4"/> WAITING ON INGREDIENTS</p>
            <p className="font-bold text-amber-800 text-sm">
              {order.ingredientRequests.filter(r => String(r.status || '').toUpperCase() === "PENDING").map(r => r.itemName).join(", ")}
            </p>
          </div>
        )}
      </div>

      {/* Ticket Footer Actions */}
      <div className="p-4 bg-gray-50 border-t-2 border-gray-200 flex gap-2">
        {isQueue ? (
          <button
            type="button"
            disabled={isUpdating}
            onClick={() => onAcceptOrder(order)}
            className={`flex-1 py-4 font-black uppercase tracking-widest text-sm rounded-xl transition-transform active:scale-95 touch-manipulation select-none text-white disabled:opacity-50 disabled:cursor-wait ${isUrgent ? 'bg-rose-600 shadow-[0_4px_15px_rgba(225,29,72,0.4)]' : 'bg-gray-900 shadow-md'}`}>
            {isUpdating ? 'ACCEPTING...' : 'Accept Order'}
          </button>
        ) : !isReady ? (
          <>
            <button type="button" disabled={isUpdating} onClick={() => onOpenMissingModal(order)} className="flex-1 py-4 bg-white border-2 border-rose-200 text-rose-700 font-black uppercase tracking-widest text-xs rounded-xl hover:bg-rose-50 active:scale-95 touch-manipulation select-none flex flex-col items-center justify-center gap-1 disabled:opacity-50 disabled:cursor-wait">
              <Warning2 color="currentColor" className="w-5 h-5" /> Issue
            </button>
            <button
              type="button"
              disabled={isUpdating}
              onClick={() => onMarkReady(order)}
              className="flex-[2] py-4 bg-emerald-500 text-white font-black uppercase tracking-widest text-sm rounded-xl hover:bg-emerald-600 shadow-md active:scale-95 touch-manipulation select-none flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-wait">
              {isUpdating ? <span className="animate-pulse">UPDATING...</span> : <><TickCircle color="currentColor" className="w-6 h-6" /> Mark Ready</>}
            </button>
          </>
        ) : (
          <div className="flex-1 py-3 px-2 bg-emerald-50 rounded-xl border border-emerald-200 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0"></span>
              <span className="font-black text-emerald-800 uppercase tracking-wider text-[11px]">
                Cake Ready
              </span>
              {(order.assignedChefName || order.assignedChef) && (
                <span className="text-emerald-700 font-bold text-[11px]">
                  • Baked by {order.assignedChefName || order.assignedChef}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {order.orderType === 'delivery' ? (
                <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider flex items-center gap-1 ${
                  order.assignedDriverName
                    ? 'bg-indigo-100 text-indigo-800 border border-indigo-200'
                    : 'bg-amber-100 text-amber-800 border border-amber-300'
                }`}>
                  <TruckFast color="currentColor" size={11} variant="Bold" />
                  {order.assignedDriverName ? (
                    <>
                      Driver: {order.assignedDriverName}
                      {order.deliveryAssignedByName && <span className="text-[9px] opacity-75 font-normal"> (by {order.deliveryAssignedByName})</span>}
                    </>
                  ) : (
                    'Needs Driver Assignment'
                  )}
                </span>
              ) : (
                <span className="bg-emerald-100 text-emerald-800 font-black text-[10px] uppercase px-2 py-0.5 rounded border border-emerald-200">
                  🛍️ Ready for Counter Pickup
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});

export default function ChefDashboardPage() {
  const { data: session, status: sessionStatus } = useSession();
  const { orders, updateOrderFields, transitionOrderAction, addIngredientRequest, refetchOrders } = useOrders();
  
  const userRole = ((session?.user as any)?.role || "").toUpperCase();
  const currentUserId = (session?.user as any)?.id as string | undefined;
  const isAdmin = userRole === "ADMIN" || userRole === "SUPER_ADMIN";
  const userBranchId = (session?.user as any)?.branchId || (session?.user as any)?.branch;
  const canonicalUserBranch = userBranchId ? toBranchId(userBranchId) : null;

  const [activeBranch, setActiveBranch] = useState<BranchId | "all">(() => {
    if (userBranchId) {
      return toBranchId(userBranchId);
    }
    const role = ((session?.user as any)?.role || "").toUpperCase();
    if (role === "ADMIN" || role === "SUPER_ADMIN") return "all";
    return "khanderao";
  });
  const [activeTab, setActiveTab] = useState<"queue" | "myTasks" | "ready" | "all">("queue");
  const [dayFilter, setDayFilter] = useState<'YESTERDAY' | 'TODAY' | 'TOMORROW' | 'PICK_DATE' | 'ALL'>('TODAY');
  const [pickedDate, setPickedDate] = useState<string>(() => getISTDateKey(new Date()));
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Fetch exact date from API when chef picks a custom calendar date
  const { data: pickedDateRes, mutate: mutatePickedDate, isLoading: isPickedDateLoading } = useSWR(
    dayFilter === "PICK_DATE" && pickedDate
      ? `/api/v1/orders?startDate=${encodeURIComponent(pickedDate)}&endDate=${encodeURIComponent(pickedDate)}&sortField=targetDate&sortOrder=asc&limit=250`
      : null,
    kdsFetcher
  );

  // Always refresh orders on mount so the chef gets the latest orders immediately
  useEffect(() => {
    refetchOrders();
  }, []);

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      await refetchOrders();
      if (dayFilter === "PICK_DATE") {
        await mutatePickedDate();
      }
      showToast("Tickets refreshed!");
    } finally {
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    if (session?.user) {
      const bId = (session.user as any).branchId || (session.user as any).branch;
      const role = ((session.user as any).role || "").toUpperCase();
      const admin = role === "ADMIN" || role === "SUPER_ADMIN";
      if (!admin) {
        if (bId) {
          setActiveBranch(toBranchId(bId));
        }
      } else {
        if (!bId && activeBranch !== "all") {
          setActiveBranch("all");
        }
      }
    }
  }, [session]);

  // For non-admin chefs: ALWAYS strictly enforce their assigned branch.
  const effectiveBranch: BranchId | "all" = isAdmin
    ? activeBranch
    : (canonicalUserBranch || (activeBranch !== "all" ? activeBranch : "khanderao"));

  // Kitchen KDS only manages approved operational orders:
  // Incoming ('WAITING_FOR_CHEF'), In Production ('CHEF_ACCEPTED', 'MAKING', 'DECORATING'),
  // or Ready/Handed over ('READY_FOR_PICKUP', 'PENDING_ASSIGNMENT', 'ASSIGNED_TO_DRIVER', 'COMPLETED', 'DELIVERED').
  // Unapproved quotes (QUOTE_DRAFT, QUOTE_SENT), drafts (DRAFT), and pending verification (NEW) belong strictly to Sales Desk.
  const KITCHEN_ALLOWED_STATUSES = useMemo(() => new Set([
    'WAITING_FOR_CHEF',
    'CHEF_ACCEPTED',
    'MAKING',
    'DECORATING',
    'READY_FOR_PICKUP',
    'PENDING_ASSIGNMENT',
    'ASSIGNED_TO_DRIVER',
    'COMPLETED',
    'DELIVERED'
  ]), []);

  // Filtering orders for the active branch
  const isHotBakeChef = isHotBakesChefUser(session?.user as any);
  const sourceOrders: Order[] = dayFilter === "PICK_DATE" ? (pickedDateRes?.data || []) : orders;
  const branchOrders = sourceOrders.filter(o => 
    KITCHEN_ALLOWED_STATUSES.has(o.status) &&
    (isHotBakeChef || effectiveBranch === "all" || toBranchId(o.branch) === effectiveBranch)
  );

  const matchesSelectedDay = (timeTarget: string | undefined) => {
    if (dayFilter === 'ALL') return true;
    if (dayFilter === 'PICK_DATE') {
      return Boolean(timeTarget && getISTDateKey(timeTarget) === pickedDate);
    }
    return matchesDayFilter(timeTarget, dayFilter);
  };

  // Pending: ONLY orders waiting for chef for the selected day
  const queueOrders = branchOrders
    .filter(o => {
      if (o.status !== "WAITING_FOR_CHEF") return false;
      return matchesSelectedDay(o.timeTarget);
    })
    .sort((a, b) => new Date(a.timeTarget).getTime() - new Date(b.timeTarget).getTime());
  
  // My Tasks (Ongoing): ONLY orders accepted by THIS chef (admins see all ongoing kitchen orders)
  const myTasksOrders = branchOrders
    .filter(o => {
      if (!["CHEF_ACCEPTED", "MAKING", "DECORATING"].includes(o.status)) return false;
      if (!isAdmin && o.assignedChefId && currentUserId && o.assignedChefId !== currentUserId) {
        return false;
      }
      return matchesSelectedDay(o.timeTarget);
    })
    .sort((a, b) => new Date(a.timeTarget).getTime() - new Date(b.timeTarget).getTime());
    
  // Ready: for non-admin chefs, show orders they prepared (or unassigned legacy orders)
  const readyOrders = branchOrders
    .filter(o => {
      if (!["READY_FOR_PICKUP", "PENDING_ASSIGNMENT", "ASSIGNED_TO_DRIVER"].includes(o.status)) return false;
      if (!isAdmin && o.assignedChefId && currentUserId && o.assignedChefId !== currentUserId) {
        return false;
      }
      return matchesSelectedDay(o.timeTarget);
    })
    .sort((a, b) => new Date(a.timeTarget).getTime() - new Date(b.timeTarget).getTime());

  // Total Orders & Header Stats
  const totalOrders = branchOrders
    .filter(o => {
      if (o.status === 'CANCELLED') return false;
      return matchesSelectedDay(o.timeTarget);
    })
    .sort((a, b) => {
      // Pending orders first so chef sees new tickets to accept immediately
      const aPending = a.status === 'WAITING_FOR_CHEF' ? 0 : 1;
      const bPending = b.status === 'WAITING_FOR_CHEF' ? 0 : 1;
      if (aPending !== bPending) return aPending - bPending;
      return new Date(a.timeTarget).getTime() - new Date(b.timeTarget).getTime();
    });

  const statsTotal = totalOrders.length;
  const statsPending = queueOrders.length;
  const statsActive = myTasksOrders.length;
  const statsCompleted = readyOrders.length;

  // Interactive Checklist State
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});

  const toggleCheck = useCallback((orderId: string, itemIdx: number) => {
    const key = `${orderId}-${itemIdx}`;
    setCheckedItems(prev => ({ ...prev, [key]: !prev[key] }));
  }, []);

  // Modals
  const [showMissingModal, setShowMissingModal] = useState<Order | null>(null);
  const [selectedIngredients, setSelectedIngredients] = useState<string[]>([]);
  const [missingNote, setMissingNote] = useState("");
  const [fullscreenImage, setFullscreenImage] = useState<string | null>(null);

  // Mute preference
  const [isMuted, setIsMuted] = useState(false);
  useEffect(() => {
    if (typeof window !== "undefined") {
      setIsMuted(localStorage.getItem("kds_mute") === "true");
    }
  }, []);
  const toggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    localStorage.setItem("kds_mute", String(next));
  };

  // Global AudioContext singleton
  const getAudioCtx = () => {
    if (typeof window === 'undefined') return null;
    if (!(window as any).kdsAudioCtx) {
      (window as any).kdsAudioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    return (window as any).kdsAudioCtx;
  };

  // Click handler to unlock browser AudioContext autoplay policy
  useEffect(() => {
    const handleGesture = () => {
      const ctx = getAudioCtx();
      if (ctx && ctx.state === "suspended") ctx.resume();
    };
    window.addEventListener("click", handleGesture, { once: true });
    window.addEventListener("touchstart", handleGesture, { once: true });
    return () => {
      window.removeEventListener("click", handleGesture);
      window.removeEventListener("touchstart", handleGesture);
    };
  }, []);

  // Priority Beep
  useEffect(() => {
    const hasPriority = queueOrders.some(o => o.priorityLevel === "high" || o.priorityLevel === "vip");
    if (!hasPriority || isMuted) return;

    const playBeep = () => {
      try {
        const lastPlayed = parseInt(localStorage.getItem("kds_priority_beep_time") || "0");
        if (Date.now() - lastPlayed < 3500) return; // Dedupe cross-tab
        localStorage.setItem("kds_priority_beep_time", Date.now().toString());
        
        const ctx = getAudioCtx();
        if (!ctx) return;
        if (ctx.state === "suspended") ctx.resume();
        const osc = ctx.createOscillator();
        osc.type = "square";
        osc.frequency.setValueAtTime(800, ctx.currentTime);
        osc.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.15); // short sharp beep
      } catch (e) {}
    };

    playBeep();
    const intervalId = setInterval(playBeep, 4000);
    return () => clearInterval(intervalId);
  }, [queueOrders, isMuted]);

  // New Order Popup & Sound
  const [newOrderPopup, setNewOrderPopup] = useState<{count: number, recentId: string} | null>(null);
  const seenQueueIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (queueOrders.length === 0) return;
    
    // On first load, just populate seen
    if (seenQueueIds.current.size === 0) {
      queueOrders.forEach(o => seenQueueIds.current.add(o.id));
      return;
    }

    const newOrders = queueOrders.filter(o => !seenQueueIds.current.has(o.id));
    if (newOrders.length > 0) {
      // Mark seen
      newOrders.forEach(o => seenQueueIds.current.add(o.id));
      
      // Show popup
      setNewOrderPopup({ count: newOrders.length, recentId: newOrders[0].orderNumber || newOrders[0].id.slice(-6) });

      // Play chime
      if (!isMuted) {
        try {
          const lastChime = parseInt(localStorage.getItem("kds_new_order_chime") || "0");
          if (Date.now() - lastChime > 2000) { // Dedupe cross-tab within 2s window
            localStorage.setItem("kds_new_order_chime", Date.now().toString());
            const ctx = getAudioCtx();
            if (!ctx) return;
            if (ctx.state === "suspended") ctx.resume();
            
            // Double pleasant chime
            const playTone = (freq: number, startDelay: number) => {
              const osc = ctx.createOscillator();
              const gain = ctx.createGain();
              osc.connect(gain); gain.connect(ctx.destination);
              osc.frequency.value = freq; osc.type = "sine";
              gain.gain.setValueAtTime(0.3, ctx.currentTime + startDelay);
              gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startDelay + 0.5);
              osc.start(ctx.currentTime + startDelay);
              osc.stop(ctx.currentTime + startDelay + 0.5);
            };
            playTone(523.25, 0); // C5
            playTone(659.25, 0.2); // E5
          }
        } catch(e) {}
      }
      
      // Auto-hide popup after 5s
      setTimeout(() => setNewOrderPopup(null), 5000);
    }
  }, [queueOrders, isMuted]);

  const [updatingOrderIds, setUpdatingOrderIds] = useState<Record<string, boolean>>({});
  const updatingOrderIdsRef = useRef<Set<string>>(new Set());

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  }, []);

  const handleAcceptOrder = useCallback(async (order: Order) => {
    if (updatingOrderIdsRef.current.has(order.id)) return;
    updatingOrderIdsRef.current.add(order.id);
    setUpdatingOrderIds(prev => ({ ...prev, [order.id]: true }));
    try {
      const ok = await transitionOrderAction(order.id, "chef-accept");
      if (ok) {
        if (dayFilter === "PICK_DATE") {
          await mutatePickedDate();
        }
        showToast(`Ticket ${order.orderNumber ? order.orderNumber : order.id.slice(-6)} moved to Ongoing!`);
      }
    } finally {
      updatingOrderIdsRef.current.delete(order.id);
      setUpdatingOrderIds(prev => {
        const next = { ...prev };
        delete next[order.id];
        return next;
      });
    }
  }, [transitionOrderAction, showToast, dayFilter, mutatePickedDate]);

  const handleMarkReady = useCallback(async (order: Order) => {
    if (updatingOrderIdsRef.current.has(order.id)) return;
    updatingOrderIdsRef.current.add(order.id);
    setUpdatingOrderIds(prev => ({ ...prev, [order.id]: true }));
    try {
      const ok = await transitionOrderAction(order.id, "ready");
      if (ok) {
        if (dayFilter === "PICK_DATE") {
          await mutatePickedDate();
        }
        showToast(`Ticket ${order.orderNumber ? order.orderNumber : order.id.slice(-6)} complete!`);
      }
    } finally {
      updatingOrderIdsRef.current.delete(order.id);
      setUpdatingOrderIds(prev => {
        const next = { ...prev };
        delete next[order.id];
        return next;
      });
    }
  }, [transitionOrderAction, showToast, dayFilter, mutatePickedDate]);

  const handleSubmitMissingIngredients = async () => {
    if (!showMissingModal || selectedIngredients.length === 0) return;
    const noteSuffix = missingNote.trim() ? ` — ${missingNote.trim()}` : "";
    await Promise.all(
      selectedIngredients.map(item =>
        addIngredientRequest(showMissingModal.id, `${item}${noteSuffix}`)
      )
    );
    showToast("Missing ingredients reported to store desk!");
    setShowMissingModal(null);
    setSelectedIngredients([]);
    setMissingNote("");
  };

  // --- Render ---

  return (
    <div className="min-h-screen bg-gray-100 pb-20 relative">
      <style dangerouslySetInnerHTML={{__html: `
        @keyframes pulse-border {
          0%, 100% { border-color: #f43f5e; box-shadow: 0 0 15px rgba(244,63,94,0.3); }
          50% { border-color: #fda4af; box-shadow: 0 0 25px rgba(244,63,94,0.6); }
        }
        .animate-pulse-border { animation: pulse-border 2s cubic-bezier(0.4, 0, 0.6, 1) infinite; }
      `}} />

      {/* Toast Notification */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: -50, x: "-50%" }}
            animate={{ opacity: 1, y: 0, x: "-50%" }}
            exit={{ opacity: 0, y: -20, x: "-50%" }}
            className="fixed top-6 left-1/2 z-[100] bg-gray-900 border border-gray-800 shadow-2xl rounded-2xl px-6 py-4 flex items-center gap-3"
          >
            <TickCircle color="currentColor" className="w-6 h-6 text-emerald-400" />
            <span className="font-bold text-sm uppercase tracking-widest text-white">{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>
      
      {/* Top Navigation Bar */}
      <div className="bg-gray-900 text-white sticky top-0 z-40 shadow-xl border-b border-gray-800">
        <div className="px-3 sm:px-6 py-2 flex flex-col md:flex-row justify-between items-start md:items-center gap-2 sm:gap-3">
          <div className="flex items-center justify-between w-full md:w-auto gap-3">
            <h1 className="text-lg sm:text-xl font-black tracking-tight flex items-center gap-2">
              <Reserve color="currentColor" className="w-5 h-5 sm:w-6 sm:h-6 text-amber-400" /> KDS Terminal
            </h1>
            {isAdmin ? (
              <div className="flex items-center gap-2">
                <span className="text-[9px] font-bold text-gray-400 uppercase tracking-widest hidden sm:inline">Station:</span>
                <select 
                  value={activeBranch} 
                  onChange={(e) => setActiveBranch(e.target.value as BranchId | "all")}
                  className="bg-gray-800 text-amber-400 font-bold text-[11px] sm:text-xs uppercase tracking-wider px-2 py-1 rounded-lg border border-gray-700 outline-none cursor-pointer hover:border-gray-500 transition-colors shadow-xs"
                >
                  <option value="all">🌐 ALL KITCHENS</option>
                  {BRANCHES.map(b => (
                    <option key={b.id} value={b.id}>{b.shortName} KITCHEN</option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-[9px] font-bold text-gray-400 uppercase tracking-widest hidden sm:inline">Station:</span>
                <div className="bg-gray-800 text-amber-400 font-bold text-[11px] sm:text-xs uppercase tracking-wider px-2.5 py-1 rounded-lg border border-gray-700 shadow-xs flex items-center gap-1.5 select-none">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                  <span>
                    {sessionStatus === 'loading'
                      ? 'LOADING STATION...'
                      : `${BRANCHES.find(b => b.id === effectiveBranch)?.shortName || 'KITCHEN'} KITCHEN`}
                  </span>
                </div>
              </div>
            )}
          </div>
          
          {/* Header Stats */}
          <div className="flex items-center justify-between gap-1.5 sm:gap-4 bg-gray-800 border border-gray-700 rounded-xl px-2.5 sm:px-4 py-1 overflow-x-auto w-full md:w-auto">
            <button 
              onClick={() => setActiveTab("queue")}
              className="flex flex-col items-center hover:opacity-80 transition-opacity cursor-pointer group px-1"
              title="View Pending Orders"
            >
              <span className="text-[8px] sm:text-[9px] text-rose-300 group-hover:text-rose-200 font-bold uppercase tracking-wider">Pending</span>
              <span className="text-xs sm:text-base font-black text-rose-400">{statsPending}</span>
            </button>
            <div className="w-px h-5 bg-gray-700"></div>
            <button 
              onClick={() => setActiveTab("myTasks")}
              className="flex flex-col items-center hover:opacity-80 transition-opacity cursor-pointer group px-1"
              title="View Ongoing Orders"
            >
              <span className="text-[8px] sm:text-[9px] text-amber-300 group-hover:text-amber-200 font-bold uppercase tracking-wider">Ongoing</span>
              <span className="text-xs sm:text-base font-black text-amber-400">{statsActive}</span>
            </button>
            <div className="w-px h-5 bg-gray-700"></div>
            <button 
              onClick={() => setActiveTab("ready")}
              className="flex flex-col items-center hover:opacity-80 transition-opacity cursor-pointer group px-1"
              title="View Ready Orders"
            >
              <span className="text-[8px] sm:text-[9px] text-emerald-300 group-hover:text-emerald-200 font-bold uppercase tracking-wider">Ready</span>
              <span className="text-xs sm:text-base font-black text-emerald-400">{statsCompleted}</span>
            </button>
            <div className="w-px h-5 bg-gray-700"></div>
            <button 
              onClick={() => setActiveTab("all")}
              className="flex flex-col items-center hover:opacity-80 transition-opacity cursor-pointer group px-1"
              title="View All Day Tickets"
            >
              <span className="text-[8px] sm:text-[9px] text-gray-400 group-hover:text-gray-200 font-bold uppercase tracking-wider">Total</span>
              <span className="text-xs sm:text-base font-black text-white">{statsTotal}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 self-end md:self-auto">
            <button
              onClick={handleManualRefresh}
              disabled={isRefreshing}
              className={`p-1.5 rounded-lg border bg-gray-800 border-gray-700 text-gray-400 hover:text-white hover:border-gray-500 transition-colors ${isRefreshing ? 'animate-spin text-amber-400' : ''}`}
              title="Refresh Tickets"
            >
              <Refresh2 color="currentColor" className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
            <button 
              onClick={toggleMute} 
              className={`p-1.5 rounded-lg border ${isMuted ? 'bg-rose-500/10 border-rose-500 text-rose-500' : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white hover:border-gray-500'} transition-colors`}
              title={isMuted ? "Unmute Notifications" : "Mute Notifications"}
            >
              {isMuted ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"></path><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg>
              )}
            </button>
          </div>
        </div>

        {/* Sub-Header Bar: Day Filters & Status Tabs */}
        <div className="px-3 sm:px-6 py-1.5 bg-gray-950 border-t border-gray-800 flex flex-col md:flex-row justify-between items-stretch md:items-center gap-2">
          
          {/* Day Filters + Custom Date Picker */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
            <span className="text-[9px] font-black uppercase tracking-wider text-amber-400/90 shrink-0 mr-0.5 flex items-center gap-1">
              📅 DATE:
            </span>
            {(['YESTERDAY', 'TODAY', 'TOMORROW', 'ALL'] as const).map(f => (
              <button
                key={f}
                onClick={() => setDayFilter(f)}
                className={`px-2.5 py-1 rounded-lg font-black text-[10px] sm:text-[11px] uppercase tracking-wider transition-all shrink-0 cursor-pointer ${
                  dayFilter === f
                    ? f === 'YESTERDAY' ? 'bg-gray-600 text-white shadow-xs ring-1 ring-gray-400'
                    : f === 'TODAY' ? 'bg-amber-500 text-white shadow-xs ring-1 ring-amber-300'
                    : f === 'TOMORROW' ? 'bg-blue-500 text-white shadow-xs ring-1 ring-blue-300'
                    : 'bg-white text-gray-900 shadow-xs ring-1 ring-gray-200'
                    : 'bg-gray-800/90 text-gray-400 hover:text-white hover:bg-gray-700'
                }`}
              >
                {f === 'ALL' ? 'ALL DATES' : f}
              </button>
            ))}

            {/* Custom Calendar Date Picker */}
            <div className={`flex items-center gap-1 px-2 py-0.5 rounded-lg border shrink-0 transition-all ${
              dayFilter === 'PICK_DATE'
                ? 'bg-emerald-600 text-white border-emerald-400 ring-1 ring-emerald-300'
                : 'bg-gray-800/90 text-gray-300 border-gray-700 hover:border-gray-500'
            }`}>
              <button
                type="button"
                onClick={() => setDayFilter('PICK_DATE')}
                className="text-[10px] font-black uppercase tracking-wider cursor-pointer"
              >
                Pick:
              </button>
              <input
                type="date"
                value={pickedDate}
                onChange={(e) => {
                  if (e.target.value) {
                    setPickedDate(e.target.value);
                    setDayFilter('PICK_DATE');
                  }
                }}
                aria-label="Pick specific date"
                className="bg-transparent outline-none text-[10px] sm:text-[11px] font-black text-white [color-scheme:dark] cursor-pointer"
              />
            </div>
          </div>

          {/* Ticket State Tabs */}
          <div className="flex bg-gray-800 p-0.5 rounded-xl w-full md:w-auto shrink-0 gap-1 overflow-x-auto">
            <button 
              onClick={() => setActiveTab("queue")} 
              className={`flex-1 md:flex-none flex justify-center items-center gap-1.5 px-3 py-1.5 rounded-lg font-black text-[11px] sm:text-xs uppercase tracking-wider transition-all cursor-pointer ${activeTab === 'queue' ? 'bg-rose-600 text-white shadow-xs' : 'text-gray-300 hover:text-white'}`}
            >
              Pending
              <span className={`px-1.5 py-0.2 rounded text-[9px] font-black ${activeTab === 'queue' ? 'bg-white text-rose-700' : queueOrders.length > 0 ? 'bg-rose-500 text-white animate-pulse' : 'bg-gray-700 text-gray-300'}`}>
                {queueOrders.length}
              </span>
            </button>
            <button 
              onClick={() => setActiveTab("myTasks")} 
              className={`flex-1 md:flex-none flex justify-center items-center gap-1.5 px-3 py-1.5 rounded-lg font-black text-[11px] sm:text-xs uppercase tracking-wider transition-all cursor-pointer ${activeTab === 'myTasks' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-300 hover:text-white'}`}
            >
              Ongoing 
              <span className={`px-1.5 py-0.2 rounded text-[9px] font-black ${activeTab === 'myTasks' ? 'bg-gray-900 text-white' : 'bg-gray-700 text-gray-300'}`}>
                {myTasksOrders.length}
              </span>
            </button>
            <button 
              onClick={() => setActiveTab("ready")} 
              className={`flex-1 md:flex-none flex justify-center items-center gap-1.5 px-3 py-1.5 rounded-lg font-black text-[11px] sm:text-xs uppercase tracking-wider transition-all cursor-pointer ${activeTab === 'ready' ? 'bg-emerald-500 text-white shadow-xs' : 'text-gray-300 hover:text-white'}`}
            >
              Ready
              <span className={`px-1.5 py-0.2 rounded text-[9px] font-black ${activeTab === 'ready' ? 'bg-white text-emerald-800' : 'bg-gray-700 text-gray-300'}`}>
                {readyOrders.length}
              </span>
            </button>
            <button 
              onClick={() => setActiveTab("all")} 
              className={`flex-1 md:flex-none flex justify-center items-center gap-1.5 px-3 py-1.5 rounded-lg font-black text-[11px] sm:text-xs uppercase tracking-wider transition-all cursor-pointer ${activeTab === 'all' ? 'bg-gray-700 text-white shadow-xs' : 'text-gray-300 hover:text-white'}`}
            >
              All
              <span className={`px-1.5 py-0.2 rounded text-[9px] font-black ${activeTab === 'all' ? 'bg-gray-900 text-white' : 'bg-gray-700 text-gray-300'}`}>
                {totalOrders.length}
              </span>
            </button>
          </div>

        </div>
      </div>

      {/* Main KDS Board */}
      <div className="p-3 sm:p-5 md:p-8">
        {activeTab === "queue" && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-5 lg:gap-6">
              {queueOrders.length === 0 ? (
                <div className="col-span-full py-32 flex flex-col items-center justify-center text-gray-400">
                  <Reserve color="currentColor" className="w-20 h-20 mb-4 opacity-20" />
                  <h3 className="text-3xl font-black mb-2 text-gray-300">
                    NO PENDING TICKETS
                  </h3>
                  <p className="font-bold text-sm uppercase tracking-widest text-gray-400">
                    All incoming tickets have been accepted and moved to Ongoing.
                  </p>
                </div>
              ) : (
                queueOrders.map(order => (
                  <TicketCard
                    key={order.id}
                    order={order}
                    isQueue={true}
                    isReady={false}
                    isUpdating={!!updatingOrderIds[order.id]}
                    checkedItems={checkedItems}
                    onToggleCheck={toggleCheck}
                    onAcceptOrder={handleAcceptOrder}
                    onMarkReady={handleMarkReady}
                    onOpenMissingModal={setShowMissingModal}
                    onOpenFullscreenImage={setFullscreenImage}
                  />
                ))
              )}
            </div>
          </div>
        )}

        {activeTab === "all" && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-5 lg:gap-6">
              {totalOrders.length === 0 ? (
                <div className="col-span-full py-32 flex flex-col items-center justify-center text-gray-400">
                  <Reserve color="currentColor" className="w-20 h-20 mb-4 opacity-20" />
                  <h3 className="text-3xl font-black mb-2 text-gray-300">NO ORDERS FOUND</h3>
                  <p className="font-bold text-sm uppercase tracking-widest">Waiting for incoming tickets...</p>
                </div>
              ) : (
                totalOrders.map(order => (
                  <TicketCard
                    key={order.id}
                    order={order}
                    isQueue={order.status === "WAITING_FOR_CHEF"}
                    isReady={["READY_FOR_PICKUP", "PENDING_ASSIGNMENT", "ASSIGNED_TO_DRIVER"].includes(order.status)}
                    isUpdating={!!updatingOrderIds[order.id]}
                    checkedItems={checkedItems}
                    onToggleCheck={toggleCheck}
                    onAcceptOrder={handleAcceptOrder}
                    onMarkReady={handleMarkReady}
                    onOpenMissingModal={setShowMissingModal}
                    onOpenFullscreenImage={setFullscreenImage}
                  />
                ))
              )}
            </div>
          </div>
        )}

        {activeTab === "myTasks" && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-5 lg:gap-6">
            {myTasksOrders.length === 0 ? (
              <div className="col-span-full py-32 flex flex-col items-center justify-center text-gray-400">
                <Refresh2 color="currentColor" className="w-20 h-20 mb-4 opacity-20" />
                <h3 className="text-3xl font-black mb-2 text-gray-300">NO ONGOING TICKETS</h3>
                <p className="font-bold text-sm uppercase tracking-widest">Accept an order from the tickets list</p>
              </div>
            ) : (
              myTasksOrders.map(order => (
                <TicketCard
                  key={order.id}
                  order={order}
                  isUpdating={!!updatingOrderIds[order.id]}
                  checkedItems={checkedItems}
                  onToggleCheck={toggleCheck}
                  onAcceptOrder={handleAcceptOrder}
                  onMarkReady={handleMarkReady}
                  onOpenMissingModal={setShowMissingModal}
                  onOpenFullscreenImage={setFullscreenImage}
                />
              ))
            )}
          </div>
        )}

        {activeTab === "ready" && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-5 lg:gap-6">
            {readyOrders.length === 0 ? (
              <div className="col-span-full py-32 flex flex-col items-center justify-center text-gray-400">
                <Bag color="currentColor" className="w-20 h-20 mb-4 opacity-20" />
                <h3 className="text-3xl font-black mb-2 text-gray-300">NO READY ORDERS</h3>
              </div>
            ) : (
              readyOrders.map(order => (
                <TicketCard
                  key={order.id}
                  order={order}
                  isReady={true}
                  isUpdating={!!updatingOrderIds[order.id]}
                  checkedItems={checkedItems}
                  onToggleCheck={toggleCheck}
                  onAcceptOrder={handleAcceptOrder}
                  onMarkReady={handleMarkReady}
                  onOpenMissingModal={setShowMissingModal}
                  onOpenFullscreenImage={setFullscreenImage}
                />
              ))
            )}
          </div>
        )}
      </div>

      {/* Missing Ingredients Modal - KDS Styled */}
      <AnimatePresence>
        {showMissingModal && (
          <motion.div initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} className="fixed inset-0 bg-gray-900/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
            <motion.div initial={{scale:0.95, opacity:0}} animate={{scale:1, opacity:1}} exit={{scale:0.95, opacity:0}} className="bg-white rounded-3xl p-6 md:p-8 max-w-xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[90vh] border-4 border-rose-500">
              
              <div className="flex justify-between items-start mb-6 shrink-0 border-b-2 border-gray-100 pb-4">
                <div>
                  <h3 className="text-3xl font-black text-rose-600 flex items-center gap-3 tracking-tight">
                    <Warning2 color="currentColor" className="w-8 h-8" />
                    REPORT ISSUE
                  </h3>
                  <p className="text-sm font-bold text-gray-500 uppercase tracking-widest mt-2">Ticket #{showMissingModal.orderNumber || showMissingModal.id.slice(-6)}</p>
                </div>
                <button onClick={() => setShowMissingModal(null)} className="p-3 bg-gray-100 rounded-full hover:bg-gray-200"><CloseSquare color="currentColor" className="w-6 h-6"/></button>
              </div>

              <div className="overflow-y-auto flex-1 pr-2 custom-scrollbar space-y-6">
                <div>
                  <p className="text-sm font-black text-gray-900 mb-3 uppercase tracking-widest">Select missing items:</p>
                  <div className="flex flex-wrap gap-2">
                    {COMMON_INGREDIENTS.map(ing => {
                      const isSelected = selectedIngredients.includes(ing);
                      return (
                        <button
                          key={ing}
                          onClick={() => {
                            setSelectedIngredients(prev => prev.includes(ing) ? prev.filter(i => i !== ing) : [...prev, ing]);
                          }}
                          className={`px-4 py-3 rounded-xl text-sm font-black border-2 transition-all ${
                            isSelected 
                              ? 'bg-rose-100 border-rose-500 text-rose-900' 
                              : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'
                          }`}
                        >
                          {ing}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <p className="text-sm font-black text-gray-900 mb-3 uppercase tracking-widest">Additional Notes:</p>
                  <textarea 
                    value={missingNote}
                    onChange={(e) => setMissingNote(e.target.value)}
                    placeholder="Type specific details here..."
                    className="w-full h-24 p-4 rounded-xl border-2 border-gray-200 bg-gray-50 text-sm font-bold focus:outline-none focus:border-rose-400 focus:bg-white transition-all"
                  />
                </div>
              </div>

              <div className="mt-6 pt-6 border-t-2 border-gray-100 flex gap-3 shrink-0">
                <button onClick={() => setShowMissingModal(null)} className="flex-1 py-4 bg-gray-100 text-gray-600 font-black uppercase tracking-widest text-sm rounded-xl hover:bg-gray-200 transition-colors">Cancel</button>
                <button 
                  onClick={handleSubmitMissingIngredients}
                  disabled={selectedIngredients.length === 0}
                  className="flex-[2] py-4 bg-rose-600 text-white font-black uppercase tracking-widest text-sm rounded-xl hover:bg-rose-700 disabled:opacity-50 transition-colors"
                >
                  NOTIFY SALES
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Fullscreen Image Modal */}
      <AnimatePresence>
        {fullscreenImage && (
          <motion.div initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} className="fixed inset-0 bg-black/95 backdrop-blur-md z-[100] flex items-center justify-center p-4">
            <button onClick={() => setFullscreenImage(null)} className="absolute top-6 right-6 p-4 bg-white/10 rounded-full hover:bg-white/20 text-white transition-colors"><CloseSquare color="currentColor" className="w-8 h-8"/></button>
            <motion.img 
              initial={{scale:0.9, opacity:0}} animate={{scale:1, opacity:1}} exit={{scale:0.9, opacity:0}}
              src={fullscreenImage} 
              alt="Cake Fullscreen" 
              className="max-w-full max-h-[90vh] object-contain rounded-xl shadow-2xl" 
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* New Order Popup */}
      <AnimatePresence>
        {newOrderPopup && (
          <motion.div key="new-order-popup" initial={{opacity:0,scale:0.8,y:50}} animate={{opacity:1,scale:1,y:0}} exit={{opacity:0,scale:0.8,y:50}}
            className="fixed bottom-6 right-6 w-80 bg-white shadow-2xl rounded-2xl p-4 z-50 border-4 border-emerald-500 overflow-hidden">
            <div className="absolute top-0 left-0 right-0 h-1 bg-emerald-500 animate-[shrink_5s_linear_forwards]" />
            <style dangerouslySetInnerHTML={{__html: `
              @keyframes shrink { from { width: 100%; } to { width: 0%; } }
            `}} />
            <div className="flex items-start gap-3">
              <div className="p-3 bg-emerald-100 text-emerald-600 rounded-full animate-bounce"><Reserve color="currentColor" className="w-8 h-8" variant="Bold" /></div>
              <div className="flex-1 mt-1">
                <h4 className="font-black text-gray-900 text-xl tracking-tight leading-none uppercase">NEW TICKET!</h4>
                {newOrderPopup.count > 1 ? (
                  <p className="text-sm font-bold text-gray-500 mt-2">{newOrderPopup.count} new orders arrived.</p>
                ) : (
                  <p className="text-sm font-bold text-gray-500 mt-2">Order #{newOrderPopup.recentId} just arrived.</p>
                )}
                <button onClick={() => setNewOrderPopup(null)} className="mt-3 w-full bg-emerald-500 text-white text-xs font-black uppercase tracking-widest py-2.5 rounded-lg hover:bg-emerald-600 transition-transform active:scale-95">
                  Acknowledge
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
