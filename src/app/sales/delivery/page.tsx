"use client";

import { useState, useEffect } from "react";
import { useSession } from "next-auth/react";
import { Car, TickCircle, Location, Box, Danger } from "iconsax-react";
import { useOrders } from "@/context/OrderContext";
import { BackButton } from "@/components/ui/BackButton";
import { toBranchId } from "@/lib/branches";

type DriverWorkload = {
  driverId: string;
  name: string;
  phone: string;
  branch: string;
  activeCount: number;
  deliveredToday: number;
  lateCount: number;
  isOverloaded: boolean;
};

export default function DeliveryCoordinationPage() {
  const { data: session } = useSession();
  const userRole = ((session?.user as any)?.role || "").toUpperCase();
  const isAdmin = userRole === "ADMIN" || userRole === "SUPER_ADMIN";
  const userBranchId = (session?.user as any)?.branchId ? toBranchId((session?.user as any).branchId) : null;
  const matchesUserBranch = (branch: any) => isAdmin || !userBranchId || toBranchId(branch) === userBranchId;

  const branchMap: Record<string, string> = { 'khanderao': 'Khanderao Branch', 'cmswuiita00011su3977ajl1z': 'Khanderao Branch', 'uma': 'Uma Branch', 'cmswuiiu000021su3kv1mr41f': 'Warasiya Branch', 'cmswuiiun00031su3vfrn9eq5': 'Ellora Branch' };
  const currentBranch = branchMap[(session?.user as any)?.branchId] || "Your Branch";
  
  const { orders, assignDriverToOrder } = useOrders();
  const [selectedRider, setSelectedRider] = useState<Record<string, string>>({});
  const [drivers, setDrivers] = useState<DriverWorkload[]>([]);
  const [isLoadingDrivers, setIsLoadingDrivers] = useState(true);
  const [assigningOrderId, setAssigningOrderId] = useState<string | null>(null);

  useEffect(() => {
    const fetchDrivers = async () => {
      try {
        const res = await fetch("/api/v1/admin/drivers/workload");
        const json = await res.json();
        if (Array.isArray(json)) {
          setDrivers(json);
        }
      } catch (e) {
        console.error("Failed to fetch drivers", e);
      } finally {
        setIsLoadingDrivers(false);
      }
    };
    fetchDrivers();
  }, []);

  // Today's date boundaries (local IST)
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);
  const isToday = (dateStr: string | undefined) => {
    if (!dateStr) return false;
    const t = new Date(dateStr).getTime();
    return t >= todayStart.getTime() && t <= todayEnd.getTime();
  };

  // Sort helper
  const sortByTimeTarget = (a: any, b: any) => new Date(a.timeTarget).getTime() - new Date(b.timeTarget).getTime();

  // Fetch pending delivery orders (today only, scoped to branch)
  const pendingDeliveries = orders.filter(o =>
    matchesUserBranch(o.branch) &&
    o.orderType === "delivery" &&
    isToday(o.timeTarget) &&
    ["NEW", "WAITING_FOR_CHEF", "CHEF_ACCEPTED", "MAKING", "DECORATING", "READY_FOR_PICKUP", "PENDING_ASSIGNMENT"].includes(o.status) &&
    // Exclude READY_FOR_PICKUP orders where driver is already doing a vendor pickup
    !(o.status === "READY_FOR_PICKUP" && o.items?.some((i: any) => i.assignedVendorId && !['DELIVERED'].includes(i.status || '')))
  ).sort(sortByTimeTarget);

  // Active customer delivery trips (today only, scoped to branch)
  const activeDeliveries = orders.filter(o =>
    matchesUserBranch(o.branch) &&
    o.orderType === "delivery" &&
    isToday(o.timeTarget) &&
    ["ASSIGNED_TO_DRIVER", "PICKED_UP", "ON_THE_WAY", "OUT_FOR_DELIVERY"].includes(o.status)
  ).sort(sortByTimeTarget);

  // Vendor pickup trips in progress (today only, scoped to branch)
  const vendorPickupTrips = orders.filter(o =>
    matchesUserBranch(o.branch) &&
    isToday(o.timeTarget) &&
    o.items?.some((i: any) => !!i.assignedVendorId && ['READY_FOR_PICKUP'].includes(i.status || ''))
  ).sort(sortByTimeTarget);

  const completedDeliveries = orders.filter(o =>
    matchesUserBranch(o.branch) &&
    o.orderType === "delivery" && isToday(o.timeTarget) && o.status === "DELIVERED"
  ).sort(sortByTimeTarget);

  const handleAssign = async (orderId: string) => {
    const driverId = selectedRider[orderId];
    if (!driverId) {
      alert("Please select a driver first.");
      return;
    }
    const driver = drivers.find(d => d.driverId === driverId);
    if (driver) {
      setAssigningOrderId(orderId);
      await assignDriverToOrder(orderId, driver.driverId, driver.name);
      setAssigningOrderId(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="mb-2">
            <BackButton fallback="/sales" label="Back to Sales" variant="outline" size="sm" />
          </div>
          <div className="flex justify-between items-center bg-card p-4 rounded-xl shadow-sm border border-border mt-6">
            <h2 className="text-lg font-black tracking-tight flex items-center gap-2 text-foreground">
              <Car color="currentColor" className="w-6 h-6 text-primary" /> Delivery Assignment ({currentBranch})
            </h2>
          </div>
          <p className="text-muted-foreground text-sm mt-2">Assign ready cakes to riders (including cross-branch driver overrides during high load).</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        
        {/* Cakes Ready for Pickup */}
        <div className="bg-card border border-border rounded-xl shadow-sm p-5 space-y-4">
          <h3 className="font-bold border-b border-border pb-2 text-foreground flex justify-between items-center">
            <span>Ready for Dispatch</span>
            <span className="text-xs bg-primary/10 text-primary px-2.5 py-0.5 rounded-full font-bold">
              {pendingDeliveries.length} Cake{pendingDeliveries.length !== 1 ? 's' : ''}
            </span>
          </h3>
          
          {pendingDeliveries.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">No pending delivery assignments.</p>
          ) : (
            pendingDeliveries.map((order) => {
              const isOverload = order.branch !== currentBranch;
              return (
                <div key={order.id} className={`border rounded-xl p-4 transition-all ${isOverload ? 'border-amber-300 bg-amber-50/10' : 'border-border bg-secondary/10'}`}>
                  <div className="flex justify-between items-start mb-2">
                    <div>
                      <span className="font-black text-lg text-foreground">{order.orderNumber || order.id}</span>
                      <span className="text-[10px] text-muted-foreground block font-bold">Branch: {order.branch}</span>
                    </div>
                    {isOverload ? (
                      <span className="text-[9px] bg-amber-500/10 text-amber-600 border border-amber-500/20 px-2 py-0.5 rounded font-black uppercase tracking-wider flex items-center gap-1 animate-pulse">
                        <Danger color="currentColor" className="w-3 h-3" /> External Branch Load
                      </span>
                    ) : (
                      <span className="text-[10px] bg-amber-500/10 text-amber-600 border border-amber-500/20 px-2 py-0.5 rounded font-bold uppercase tracking-widest">{order.status.replace(/_/g, " ")}</span>
                    )}
                  </div>
                  <p className="font-medium text-foreground">
                    {order.items.map(i => `${i.qty}x ${i.name}`).join(", ")}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1.5 font-bold">
                    Target: {new Date(order.timeTarget).toLocaleDateString()} {new Date(order.timeTarget).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </p>
                  <p className="text-sm text-muted-foreground mt-1 flex items-center gap-1.5">
                    <Location color="currentColor" className="w-3.5 h-3.5 text-primary" /> Deliver to: {order.delivery?.address || "Address Not Available"}
                  </p>
                  
                  <div className="mt-4 pt-4 border-t border-border flex gap-2">
                    <select 
                      value={selectedRider[order.id] || ""}
                      onChange={(e) => setSelectedRider(prev => ({ ...prev, [order.id]: e.target.value }))}
                      className="flex-1 p-2 rounded-lg border border-input bg-background text-sm font-medium"
                      disabled={isLoadingDrivers || assigningOrderId === order.id}
                    >
                      <option value="">{isLoadingDrivers ? "Loading riders..." : "Select Rider..."}</option>
                      {drivers.map(d => {
                        const isCrossBranch = d.branch !== order.branch;
                        const overloadWarning = d.isOverloaded ? " ⚠️ (Overloaded)" : "";
                        return (
                          <option key={d.driverId} value={d.driverId}>
                            {d.name} &bull; {d.branch} {isCrossBranch ? "(Cross-Branch Override)" : ""}{overloadWarning}
                          </option>
                        );
                      })}
                    </select>
                    <button 
                      onClick={() => handleAssign(order.id)}
                      disabled={assigningOrderId === order.id || isLoadingDrivers}
                      className="bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-bold shadow-sm hover:bg-primary/90 transition-colors disabled:opacity-50"
                    >
                      {assigningOrderId === order.id ? "Assigning..." : "Assign"}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Active Deliveries */}
        <div className="bg-card border border-border rounded-xl shadow-sm p-5 space-y-4">
          <h3 className="font-bold border-b border-border pb-2 text-foreground">Rider Status & Active Trips</h3>
          
          {activeDeliveries.length === 0 && vendorPickupTrips.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center font-bold">No active delivery trips.</p>
          ) : (
            <>
              {/* Vendor Pickup In-Progress */}
              {vendorPickupTrips.flatMap((order) => {
                const activeVendorItems = order.items.filter((i: any) => !!i.assignedVendorId && ['READY_FOR_PICKUP'].includes(i.status || ''));
                return activeVendorItems.map((item: any) => (
                  <div key={`vp-${item.id}`} className="border border-amber-500/30 rounded-xl p-4 bg-amber-50/30 space-y-3">
                    <div className="flex justify-between items-start mb-2">
                      <div>
                        <span className="font-black text-lg text-foreground">{order.orderNumber || order.id}</span>
                        <span className="text-[10px] text-muted-foreground block font-semibold">
                          <span className="font-bold">Branch:</span> {order.branch} {order.orderType === 'pickup' && '(Store Pickup)'}
                        </span>
                      </div>
                      <span className="text-[10px] bg-amber-500/10 text-amber-700 border border-amber-500/30 px-2 py-0.5 rounded font-bold uppercase tracking-widest flex items-center gap-1">
                        🛵 Vendor Pickup
                      </span>
                    </div>
                    
                    <div className="bg-white/50 p-2 rounded-lg border border-amber-500/10">
                      <p className="font-bold text-sm text-foreground">{item.name}</p>
                      <p className="text-[10px] text-amber-700 font-bold uppercase tracking-widest flex items-center gap-1 mt-0.5">
                        🏪 Vendor Component
                      </p>
                    </div>

                    <div className="flex justify-between items-end pt-2 border-t border-amber-500/20">
                      <div>
                        <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1.5 font-bold">
                          Target: {new Date(order.timeTarget).toLocaleDateString()} {new Date(order.timeTarget).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </p>
                        <p className="text-xs text-amber-700 mt-1 font-bold flex items-center gap-1">
                          🏪 Collecting from vendor → bringing to branch 
                          {item.updatedAt && (
                            <span className="text-[10px] bg-amber-500/20 px-1.5 py-0.5 rounded ml-2">
                              Updated: {new Date(item.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          )}
                        </p>
                        <p className="text-xs mt-1.5">
                          Rider:{' '}
                          {item.assignedDriverName || order.assignedDriverName ? (
                            <span className="font-bold text-foreground">{item.assignedDriverName || order.assignedDriverName}</span>
                          ) : (
                            <span className="font-bold text-amber-600 animate-pulse">Waiting for Rider...</span>
                          )}
                        </p>
                      </div>
                    </div>
                  </div>
                ));
              })}

              {/* Customer Delivery Trips */}
              {activeDeliveries.map((order) => (
                <div key={order.id} className="border border-blue-500/20 rounded-xl p-4 bg-blue-500/5">
                  <div className="flex justify-between items-start mb-2">
                    <div>
                      <span className="font-black text-lg text-foreground">{order.orderNumber || order.id}</span>
                      <span className="text-[10px] text-muted-foreground block font-semibold">
                        <span className="font-bold">From:</span> {order.branch} <br/>
                        <span className="font-bold">To:</span> {order.delivery?.address || "Customer Address"}
                      </span>
                    </div>
                    <span className="text-[10px] bg-blue-500/10 text-blue-600 border border-blue-500/20 px-2 py-0.5 rounded font-bold uppercase tracking-widest flex items-center gap-1">
                      <Box color="currentColor" className="w-3 h-3" /> {order.status.replace(/_/g, " ")}
                    </span>
                  </div>
                  <div className="flex justify-between items-end">
                    <div>
                      <p className="font-medium text-foreground">{order.items.map(i => i.name).join(", ")}</p>
                      <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1.5 font-bold">
                        Target: {new Date(order.timeTarget).toLocaleDateString()} {new Date(order.timeTarget).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">Assigned to: <span className="font-bold text-foreground">{order.assignedDriverName || "Unknown"}</span></p>
                    </div>
                  </div>
                </div>
              ))}
            </>
          )}

          {completedDeliveries.length > 0 && (
            <div className="pt-4 border-t border-border space-y-3">
              <h4 className="text-sm font-bold text-muted-foreground uppercase tracking-widest">Delivered Today</h4>
              {completedDeliveries.map((order) => (
                <div key={order.id} className="border border-emerald-500/20 rounded-xl p-3 bg-emerald-500/5 opacity-75 flex justify-between items-center">
                  <div>
                    <span className="font-bold text-sm text-foreground">{order.orderNumber || order.id}</span>
                    <p className="text-[10px] text-muted-foreground line-clamp-1">To: {order.delivery?.address}</p>
                    <p className="text-[10px] text-muted-foreground">Rider: {order.assignedDriverName || "Unknown"}</p>
                  </div>
                  <span className="text-[10px] bg-emerald-500/10 text-emerald-600 px-2 py-0.5 rounded font-bold uppercase tracking-widest flex items-center gap-1">
                    <TickCircle color="currentColor" className="w-3 h-3" /> Delivered
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

      </div>
    </div>
  );
}
