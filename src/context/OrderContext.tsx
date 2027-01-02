"use client";

import React, { createContext, useContext, useState, useEffect, ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import type { Socket } from "socket.io-client";

export type OrderStatus = 
  | "QUOTE_DRAFT"
  | "QUOTE_SENT"
  | "QUOTE_APPROVED"
  | "QUOTE_EXPIRED"
  | "QUOTE_REJECTED"
  | "QUOTE_CONVERTED"
  | "DRAFT"
  | "NEW" 
  | "WAITING_FOR_CHEF"
  | "CHEF_ACCEPTED" 
  | "MAKING"
  | "DECORATING" 
  | "READY_FOR_PICKUP" 
  | "PENDING_ASSIGNMENT" 
  | "ASSIGNED_TO_DRIVER" 
  | "PICKED_UP" 
  | "ON_THE_WAY" 
  | "OUT_FOR_DELIVERY"
  | "DELIVERED" 
  | "FAILED_DELIVERY"
  | "COMPLETED"
  | "CANCELLED";

export type VendorType = "flower" | "photo" | "acrylic";
export type VendorTask = {
  id?: string;
  vendorId?: string;
  vendorName?: string;
  vendorType: VendorType;
  status: "pending" | "accepted" | "in_progress" | "ready";
  instructions: string;
  referenceImage?: string;
  notes?: { text: string; timestamp: string; read: boolean }[];
};

export type IngredientRequest = {
  id: string;
  itemCode: string;
  itemName: string;
  qty?: number, unit?: string;
  requestedBy: string;
  status: "pending" | "resolved" | "fulfilled" | "cancelled";
  timestamp: string;
};

export type TimelineEvent = {
  event: string;
  actor: string;
  timestamp: string;
};

export type AuditEntry = {
  field: string;
  oldValue: string;
  newValue: string;
  changedBy: string;
  timestamp: string;
};

export type Order = {
  id: string;
  orderType: "delivery" | "pickup" | "walk_in" | "phone";
  status: OrderStatus;
  customerName: string;
  customerPhone: string;
  delivery?: {
    address: string;
    landmark?: string;
    latitude?: number;
    longitude?: number;
  };
  branch: string;
  items: { id?: string; name: string; qty: number; weight?: string; flavor?: string; notes?: string; messageOnCake?: string; productId?: string; referenceImages?: string[]; printImages?: string[] }[];
  subtotal: number;
  discount: number;
  tax: number;
  deliveryCharge: number;
  grandTotal: number;
  advancePaid: number;
  pendingBalance: number;
  priorityLevel: "normal" | "high" | "vip";
  isSurprise: boolean;
  vip: boolean;
  timeTarget: string;
  createdAt: string;
  customerInstructions?: string;
  productionStartTime?: string;
  delayLevel?: "none" | "warning" | "delayed";
  assignedChef?: string;
  assignedChefName?: string;
  assignedChefId?: string;
  assignedDriverId?: string;
  assignedDriverName?: string;
  deliveryAssignedByName?: string;
  createdByName?: string;
  createdById?: string;
  deliveryAddress?: string;
  vendorTasks?: VendorTask[];
  cakeImage?: string;
  ingredientRequests?: IngredientRequest[];
  timeline?: (TimelineEvent | {
    id?: string;
    action?: string;
    status?: string;
    nextState?: string;
    note?: string;
    actorName?: string;
    actorRole?: string;
    createdAt?: string;
  })[];
  transferHistory?: { from: string; to: string; note: string; timestamp: string }[];
  auditLog?: AuditEntry[];
  requestedDiscountOverride?: {
    amount: number;
    isPercent: boolean;
    requestedBy: string;
    status: 'pending' | 'approved' | 'rejected';
    approvedBy?: string;
  };
  payments?: { paymentType: string; amount: number; method: string; timestamp: string }[];
  approvedAt?: string;
  acceptedAt?: string;
  readyAt?: string;
  pickedUpAt?: string;
  deliveredAt?: string;
  updatedAt?: string;
  version?: number;
  deletedAt?: string;
  deletedBy?: string;
  createdBy?: string;
  updatedBy?: string;
  orderNumber?: string;
};

type OrderContextType = {
  orders: Order[];
  updateOrderStatus: (id: string, status: OrderStatus, updateProductionTime?: boolean, assignedChef?: string, payload?: any) => Promise<void>;
  assignDriverToOrder: (orderId: string, driverId: string, driverName: string) => Promise<void>;
  // Mock implementations for remaining functions to satisfy TypeScript temporarily
  updateVendorTaskStatus: (orderId: string, vendorType: VendorType, status: VendorTask["status"], vendorId?: string, vendorName?: string, taskId?: string) => void;
  addVendorNote: (orderId: string, vendorType: VendorType, noteText: string, vendorName?: string, taskId?: string) => void;
  reportIssue: (id: string, issueType: string, severity: "normal" | "urgent", notes: string) => void;
  addIngredientRequest: (orderId: string, itemName: string, qty?: number, unit?: string) => Promise<void>;
  updateIngredientRequestStatus: (orderId: string, requestId: string, status: "pending" | "fulfilled" | "cancelled" | "resolved", supplierName?: string) => Promise<void>;
  updateOrderFields: (orderId: string, fields: Partial<Order>) => Promise<void>;
  transitionOrderAction: (id: string, action: string, note?: string) => Promise<boolean>;
  refetchOrders: () => Promise<void>;
  socket: Socket | null;
};

const OrderContext = createContext<OrderContextType | undefined>(undefined);

export function OrderProvider({ children }: { children: ReactNode }) {
  const [orders, setOrders] = useState<Order[]>([]);
  // socket kept as null — Supabase Realtime is used instead of Socket.io
  const socket: Socket | null = null;

  const isFetchingRef = React.useRef(false);
  const fetchSeqRef = React.useRef(0);
  const mutationSeqRef = React.useRef(0);
  const inFlightMutationsRef = React.useRef(0);
  const abortControllerRef = React.useRef<AbortController | null>(null);

  const refetchOrders = async (force = false) => {
    // Skip background polls while a fetch or mutation is already in flight
    if (!force && (isFetchingRef.current || inFlightMutationsRef.current > 0)) return;
    // If forced (e.g. post-mutation sync), cancel any stale in-flight GET so it cannot overwrite newer state
    if (force && abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    const mySeq = ++fetchSeqRef.current;
    const myMutationSeq = mutationSeqRef.current;
    isFetchingRef.current = true;

    try {
      const res = await fetch(
        `/api/v1/orders?sortField=targetDate&sortOrder=asc&limit=120&liveOnly=true&_t=${Date.now()}`,
        { cache: 'no-store', signal: controller.signal }
      );
      if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) {
        return;
      }
      const data = await res.json();
      // Never let a stale GET overwrite a newer fetch or an active/newer mutation
      if (
        mySeq !== fetchSeqRef.current ||
        myMutationSeq !== mutationSeqRef.current ||
        inFlightMutationsRef.current > 0
      ) {
        return;
      }
      if (data && data.success && data.data) {
        setOrders(data.data);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      console.warn("Could not fetch orders:", err);
    } finally {
      if (mySeq === fetchSeqRef.current) {
        isFetchingRef.current = false;
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }
    }
  };

  // Initialize Supabase Realtime + fetch initial orders + setup fallback polling
  useEffect(() => {
    // Completely bypass on customer storefront — OrderContext is strictly for staff KDS/POS
    if (typeof window !== 'undefined') {
      const p = window.location.pathname;
      const isStaffRoute = p.startsWith('/admin') ||
                           p.startsWith('/chef') ||
                           p.startsWith('/sales') ||
                           p.startsWith('/driver') ||
                           p.startsWith('/delivery') ||
                           p.startsWith('/supplier') ||
                           p.startsWith('/manager');
      if (!isStaffRoute) {
        return;
      }
    }

    // Fetch orders immediately on component mount
    refetchOrders();

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let needsRefreshWhileHidden = false;

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden && needsRefreshWhileHidden) {
        needsRefreshWhileHidden = false;
        refetchOrders();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    // Subscribe to any INSERT or UPDATE on the Order table via Supabase Realtime.
    // Jittered debounce (500-1500ms) avoids thundering-herd DB spikes when dozens of staff screens react at once,
    // and background tabs defer refetch until visible again.
    const channel = supabase
      .channel('orders-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'Order' },
        () => {
          if (typeof document !== 'undefined' && document.hidden) {
            needsRefreshWhileHidden = true;
            return;
          }
          if (debounceTimer) clearTimeout(debounceTimer);
          const jitterMs = 500 + Math.floor(Math.random() * 1000);
          debounceTimer = setTimeout(() => {
            refetchOrders();
          }, jitterMs);
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          console.log('[Realtime] Subscribed to Order changes');
        }
      });

    // Fallback polling: Ensure UI refreshes every 30s only when screen is active
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      refetchOrders();
    }, 30000);

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      supabase.removeChannel(channel);
      clearInterval(interval);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const transitionOrderAction = async (id: string, action: string, note?: string) => {
    mutationSeqRef.current += 1;
    inFlightMutationsRef.current += 1;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      isFetchingRef.current = false;
    }

    const optimisticStatusMap: Record<string, OrderStatus> = {
      "approve": "WAITING_FOR_CHEF",
      "chef-accept": "CHEF_ACCEPTED",
      "start-making": "MAKING",
      "start-decorating": "DECORATING",
      "ready": "READY_FOR_PICKUP",
      "assign-driver": "ASSIGNED_TO_DRIVER",
      "pick-up": "PICKED_UP",
      "on-the-way": "ON_THE_WAY",
      "deliver": "DELIVERED",
      "complete": "COMPLETED",
      "cancel": "CANCELLED"
    };
    if (optimisticStatusMap[action]) {
      setOrders(prev => prev.map(o => o.id === id ? { ...o, status: optimisticStatusMap[action] } : o));
    }

    let ok = false;
    try {
      const response = await fetch(`/api/v1/orders/${id}/actions/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note })
      });
      const data = await response.json();
      
      if (!response.ok || !data.success) {
        alert(data.message || data.error?.message || data.error || "Failed to transition order.");
        ok = false;
      } else {
        ok = true;
      }
    } catch (e) {
      console.error(e);
      alert("Error transitioning order.");
      ok = false;
    } finally {
      inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
      // Force-sync authoritative server state so stale background fetches can never revert the UI
      await refetchOrders(true);
    }
    return ok;
  };

  const updateOrderStatus = async (id: string, status: OrderStatus, updateProductionTime?: boolean, assignedChef?: string, payload?: any) => {
    // Map status enum to the correct action verb for the verified actions endpoint.
    // Ref: src/app/api/v1/orders/[id]/actions/[action]/route.ts
    const statusToAction: Partial<Record<OrderStatus, string>> = {
      QUOTE_SENT:       'send-quote',
      WAITING_FOR_CHEF: 'approve',
      CHEF_ACCEPTED:    'chef-accept',
      MAKING:           'start-making',
      DECORATING:       'start-decorating',
      READY_FOR_PICKUP: 'ready',
      PENDING_ASSIGNMENT: 'auto-queue',
      ASSIGNED_TO_DRIVER: 'assign-driver',
      PICKED_UP:        'pick-up',
      ON_THE_WAY:       'on-the-way',
      OUT_FOR_DELIVERY: 'on-the-way',
      DELIVERED:        'deliver',
      COMPLETED:        'complete',
      CANCELLED:        'cancel',
    };
    const action = statusToAction[status];
    if (!action) {
      console.warn(`[OrderContext] updateOrderStatus: no action mapping for status '${status}'. Skipping.`);
      return;
    }
    mutationSeqRef.current += 1;
    inFlightMutationsRef.current += 1;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      isFetchingRef.current = false;
    }
    // Optimistic update
    setOrders(prev => prev.map(o => o.id === id ? { ...o, status } : o));
    try {
      const response = await fetch(`/api/v1/orders/${id}/actions/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload ? payload : { note: undefined })
      });
      const data = await response.json();
      if (!data.success) {
        const rawMsg = data.error?.message || data.message || '';
        if (data.error?.httpStatus === 409 || response.status === 409 || rawMsg.includes('CONCURRENCY_ERROR')) {
          console.warn('[OrderContext] Concurrency conflict:', rawMsg);
          alert('Order status was recently updated by another team member. Syncing latest updates...');
        } else {
          alert(rawMsg || 'Failed to update order status.');
        }
      }
    } catch (e) {
      console.error('[OrderContext] updateOrderStatus error:', e);
      alert('Network error updating order status. Please refresh.');
    } finally {
      inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
      // Always force-refetch to sync authoritative state
      await refetchOrders(true);
    }
  };

  const assignDriverToOrder = async (orderId: string, driverId: string, driverName: string) => {
    // Optimistic update
    setOrders(prev => prev.map(o => o.id === orderId ? { ...o, status: "ASSIGNED_TO_DRIVER", assignedDriverId: driverId, assignedDriverName: driverName } : o));
    try {
      const response = await fetch(`/api/v1/admin/drivers/assign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, driverId, driverName })
      });
      const data = await response.json();

      if (!data.success) {
        if (data.error?.httpStatus === 409) {
          alert("409 Conflict: " + (data.error.message || "Order already assigned."));
        } else {
          alert("Assignment failed.");
        }
        // Refetch to sync state
        await refetchOrders();
      } else {
        setOrders(prev => prev.map(o => o.id === orderId ? data.order : o));
      }
    } catch (e) {
      console.error(e);
    }
  };

  const updateVendorTaskStatus = async (orderId: string, vendorType: VendorType, status: VendorTask["status"], vendorId?: string, vendorName?: string, taskId?: string) => {
    // Optimistic UI update
    setOrders(prev => prev.map(o => {
      if (o.id !== orderId) return o;
      const updatedTasks = (o.vendorTasks || []).map(t =>
        (taskId ? t.id === taskId : t.vendorType === vendorType) 
          ? { ...t, status, ...(vendorId ? { vendorId } : {}), ...(vendorName ? { vendorName } : {}) } 
          : t
      );
      return { ...o, vendorTasks: updatedTasks };
    }));

    try {
      if (taskId) {
        const response = await fetch(`/api/v1/orders/${orderId}/vendor-tasks`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ taskId, status, vendorId })
        });
        const data = await response.json();
        if (!data.success) throw new Error(data.error);
      }
      // If we don't have a taskId, we might be creating it, but UI uses VendorAssignModal for creation
    } catch (e) {
      console.error(e);
      await refetchOrders();
    }
  };

  const addVendorNote = async (orderId: string, vendorType: VendorType, noteText: string, vendorName?: string, taskId?: string) => {
    if (!taskId) return;
    const newNote = { text: noteText, timestamp: new Date().toISOString(), read: false };
    setOrders(prev => prev.map(o => {
      if (o.id !== orderId) return o;
      const updatedTasks = (o.vendorTasks || []).map(t =>
        t.id === taskId ? { ...t, notes: [...(t.notes || []), newNote] } : t
      );
      return { ...o, vendorTasks: updatedTasks };
    }));

    try {
      const response = await fetch(`/api/v1/orders/${orderId}/vendor-tasks`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, note: noteText })
      });
      const data = await response.json();
      if (!data.success) throw new Error(data.error);
    } catch (e) {
      console.error(e);
      await refetchOrders();
    }
  };
  
  const reportIssue = (id: string, issueType: string, severity: "normal" | "urgent", notes: string) => {};

  const addIngredientRequest = async (orderId: string, item: string, qty?: number, unit?: string) => {
    const optimisticReq: IngredientRequest = {
      id: `tmp-${Date.now()}`,
      itemCode: item.toUpperCase().replace(/\s+/g, '_'),
      itemName: item,
      qty,
      unit,
      requestedBy: 'Chef',
      status: 'pending' as const,
      timestamp: new Date().toISOString()
    };
    
    setOrders(prev => prev.map(o =>
      o.id === orderId
        ? { ...o, ingredientRequests: [...(o.ingredientRequests || []), optimisticReq], delayLevel: 'warning' }
        : o
    ));

    try {
      const response = await fetch(`/api/v1/orders/${orderId}/ingredient-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemCode: optimisticReq.itemCode, itemName: optimisticReq.itemName, qty, unit })
      });
      const data = await response.json();
      if (!data.success) throw new Error(data.error);

      // Re-fetch to get the true database ID
      await refetchOrders();
    } catch (e) {
      console.error(e);
      alert("Failed to submit ingredient request.");
      await refetchOrders();
    }
  };

  const updateIngredientRequestStatus = async (orderId: string, requestId: string, status: 'pending' | 'fulfilled' | 'cancelled' | 'resolved', supplierName?: string) => {
    setOrders(prev => prev.map(o => {
      if (o.id !== orderId) return o;
      const updated = (o.ingredientRequests || []).map(r =>
        r.id === requestId ? { ...r, status } : r
      );
      return { ...o, ingredientRequests: updated };
    }));

    try {
      const response = await fetch(`/api/v1/orders/${orderId}/ingredient-requests`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, status: status.toUpperCase() })
      });
      const data = await response.json();
      if (!data.success) throw new Error(data.error);
    } catch (e) {
      console.error(e);
      await refetchOrders();
    }
  };

  const updateOrderFields = async (orderId: string, fields: Partial<Order>) => {
    mutationSeqRef.current++;
    inFlightMutationsRef.current++;
    // Optimistically update local state (keep timeTarget & targetDate in sync)
    setOrders(prev => prev.map(o => o.id === orderId ? { ...o, ...fields } as Order : o));
    
    try {
      const response = await fetch(`/api/v1/orders/${orderId}/edit`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields)
      });
      const data = await response.json();
      
      if (!response.ok || !data.success) {
        const errMsg = data.error || data.message || "Failed to update order fields";
        alert(errMsg);
        await refetchOrders(true);
        throw new Error(errMsg);
      }
      // Force fresh sync from DB so date filters, totals, and all views reflect the edit immediately
      await refetchOrders(true);
    } catch (e: any) {
      console.error(e);
      if (!e?.message) {
        alert("Failed to update order fields");
      }
      await refetchOrders(true);
      throw e;
    } finally {
      inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
    }
  };

  return (
    <OrderContext.Provider value={{ 
      orders, 
      updateOrderStatus, 
      assignDriverToOrder,
      updateVendorTaskStatus,
      addVendorNote,
      reportIssue,
      addIngredientRequest,
      updateIngredientRequestStatus,
      updateOrderFields,
      transitionOrderAction,
      refetchOrders,
      socket
    }}>
      {children}
    </OrderContext.Provider>
  );
}

export function useOrders() {
  const context = useContext(OrderContext);
  if (context === undefined) {
    throw new Error("useOrders must be used within an OrderProvider");
  }
  return context;
}
