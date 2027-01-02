import { useState } from "react";
import { Order, useOrders } from "@/context/OrderContext";
import { CloseSquare, Save2 } from "iconsax-react";
import { motion } from "framer-motion";
import CloudinaryUploader from "@/components/ui/CloudinaryUploader";
import { SearchableFlavourPicker } from "@/components/ui/SearchableFlavourPicker";
import { isPieceOrNonWeightItem } from "@/lib/itemUtils";

interface OrderEditModalProps {
  order: Order;
  onClose: () => void;
  onSuccess: () => void;
}

const ORDER_STATUS_OPTIONS = [
  { value: "NEW", label: "🆕 New (Pending Verification)" },
  { value: "WAITING_FOR_CHEF", label: "⏳ Waiting for Chef (Pending in Kitchen)" },
  { value: "CHEF_ACCEPTED", label: "👨‍🍳 Chef Accepted (Ongoing)" },
  { value: "MAKING", label: "🔥 Making / Baking" },
  { value: "DECORATING", label: "🎨 Decorating" },
  { value: "READY_FOR_PICKUP", label: "✅ Ready for Counter Pickup" },
  { value: "PENDING_ASSIGNMENT", label: "🛵 Ready — Waiting for Driver" },
  { value: "ASSIGNED_TO_DRIVER", label: "🚗 Assigned to Driver" },
  { value: "PICKED_UP", label: "📦 Picked Up by Driver" },
  { value: "ON_THE_WAY", label: "📍 Out for Delivery" },
  { value: "DELIVERED", label: "📬 Delivered" },
  { value: "COMPLETED", label: "🎉 Completed" },
  { value: "CANCELLED", label: "❌ Cancelled" },
] as const;

export function OrderEditModal({ order, onClose, onSuccess }: OrderEditModalProps) {
  const { updateOrderFields } = useOrders();
  const [isSubmitting, setIsSubmitting] = useState(false);

  // ── Order Status / Stage ───────────────────────────────────────────────────
  const [orderStatus, setOrderStatus] = useState<string>(order.status || "WAITING_FOR_CHEF");

  // ── Customer info ──────────────────────────────────────────────────────────
  const [customerName, setCustomerName] = useState(order.customerName);
  const [customerPhone, setCustomerPhone] = useState(order.customerPhone);

  // ── Timing ────────────────────────────────────────────────────────────────
  const formatForInput = (isoString?: string | null) => {
    if (!isoString) return "";
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return "";
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  const [timeTarget, setTimeTarget] = useState(formatForInput(order.timeTarget));
  const [customerInstructions, setCustomerInstructions] = useState(order.customerInstructions || "");

  // ── Delivery Type & Address ───────────────────────────────────────────────
  const [deliveryType, setDeliveryType] = useState<"PICKUP" | "DELIVERY">(
    String(order.orderType || "pickup").toUpperCase() === "DELIVERY" ? "DELIVERY" : "PICKUP"
  );
  const [deliveryAddress, setDeliveryAddress] = useState(
    order.deliveryAddress || order.delivery?.address || ""
  );

  // ── Pricing ───────────────────────────────────────────────────────────────
  const [grandTotal, setGrandTotal] = useState(order.grandTotal || 0);

  // ── Per-item edits (name, qty, weight, flavor, message on cake, notes) ────
  const [itemEdits, setItemEdits] = useState(
    (order.items || []).map(item => ({
      name: item.name || "",
      qty: item.qty || 1,
      weight: (item as any).weight || "",
      flavor: (item as any).flavor || "",
      messageOnCake: (item as any).messageOnCake || "",
      notes: (item as any).notes || "",
    }))
  );

  // ── Images ────────────────────────────────────────────────────────────────
  const [itemImages, setItemImages] = useState(
    (order.items || []).map(item => ({
      referenceImages: item.referenceImages || [],
      printImages: item.printImages || [],
    }))
  );
  const [uploadingCount, setUploadingCount] = useState(0);
  const isUploadingImage = uploadingCount > 0;
  const handleUploadingChange = (uploading: boolean) => {
    setUploadingCount((c) => Math.max(0, c + (uploading ? 1 : -1)));
  };

  const handleSave = async () => {
    setIsSubmitting(true);

    const updates: Partial<Order> = {};

    if (orderStatus && orderStatus !== order.status) updates.status = orderStatus as any;
    if (customerName !== order.customerName) updates.customerName = customerName;
    if (customerPhone !== order.customerPhone) updates.customerPhone = customerPhone;
    if (customerInstructions !== (order.customerInstructions || "")) updates.customerInstructions = customerInstructions;

    const origDeliveryType = String(order.orderType || "pickup").toUpperCase() === "DELIVERY" ? "DELIVERY" : "PICKUP";
    if (deliveryType !== origDeliveryType) (updates as any).deliveryType = deliveryType;
    if (deliveryAddress !== (order.deliveryAddress || order.delivery?.address || "")) {
      updates.deliveryAddress = deliveryAddress;
    }

    if (timeTarget) {
      const parsedNew = new Date(timeTarget);
      const parsedOld = order.timeTarget ? new Date(order.timeTarget) : null;
      if (!isNaN(parsedNew.getTime()) && (!parsedOld || isNaN(parsedOld.getTime()) || parsedNew.getTime() !== parsedOld.getTime())) {
        const newTime = parsedNew.toISOString();
        updates.timeTarget = newTime;
        (updates as any).targetDate = newTime;
      }
    } else if (order.timeTarget) {
      updates.timeTarget = null as any;
    }

    // Price update — recalculate pending balance
    if (grandTotal !== (order.grandTotal || 0)) {
      updates.grandTotal = grandTotal;
      updates.subtotal = grandTotal;
      updates.pendingBalance = Math.max(0, grandTotal - (order.advancePaid || 0));
    }

    // Per-item changes (name, qty, weight, flavor, messageOnCake, notes, images)
    const itemsChanged = order.items?.some((item, idx) => {
      const edit = itemEdits[idx];
      const img = itemImages[idx];
      return (
        item.name !== edit.name ||
        item.qty !== edit.qty ||
        (item as any).weight !== edit.weight ||
        (item as any).flavor !== edit.flavor ||
        (item as any).messageOnCake !== edit.messageOnCake ||
        (item as any).notes !== edit.notes ||
        JSON.stringify(item.referenceImages || []) !== JSON.stringify(img?.referenceImages || []) ||
        JSON.stringify(item.printImages || []) !== JSON.stringify(img?.printImages || [])
      );
    });

    if (itemsChanged && order.items) {
      updates.items = order.items.map((item, idx) => ({
        ...item,
        name: itemEdits[idx]?.name || item.name,
        qty: Math.max(1, Number(itemEdits[idx]?.qty) || item.qty || 1),
        weight: itemEdits[idx]?.weight ?? (item as any).weight,
        flavor: itemEdits[idx]?.flavor ?? (item as any).flavor,
        messageOnCake: itemEdits[idx]?.messageOnCake,
        notes: itemEdits[idx]?.notes,
        referenceImages: itemImages[idx]?.referenceImages || [],
        printImages: itemImages[idx]?.printImages || [],
      })) as any;
    }

    try {
      if (Object.keys(updates).length > 0) {
        await updateOrderFields(order.id, updates);
        onSuccess();
      }
      onClose();
    } catch {
      // Error alert already displayed by updateOrderFields; keep modal open so user can adjust
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        onClick={(e) => e.stopPropagation()}
        className="bg-white w-full max-w-lg rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]"
      >
        {/* Header */}
        <div className="bg-[#3E2723] p-5 flex items-center justify-between text-white shrink-0">
          <div>
            <h3 className="font-black text-lg">Edit Order Details</h3>
            <p className="text-white/70 text-xs mt-0.5">{order.orderNumber || order.id} • {order.status.replace(/_/g, " ")}</p>
          </div>
          <button onClick={onClose} className="text-white/70 hover:text-white p-2 rounded-full hover:bg-white/10 transition-colors">
            <CloseSquare color="currentColor" className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="p-6 space-y-5 overflow-y-auto flex-1">

          {/* ── ORDER STAGE / STATUS ── */}
          <div className="space-y-2 bg-rose-50/60 border border-rose-200/80 rounded-2xl p-4">
            <label className="block text-xs font-black uppercase tracking-widest text-rose-800">
              Order Stage / Status
            </label>
            <select
              value={orderStatus}
              onChange={(e) => setOrderStatus(e.target.value)}
              className="w-full border border-rose-300 rounded-xl px-3.5 py-2.5 text-sm font-black text-foreground bg-white focus:outline-none focus:ring-2 focus:ring-rose-400 cursor-pointer"
            >
              {ORDER_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] font-medium text-rose-900/80">
              Change stage anytime (e.g., move an accidentally completed order back to <strong>Waiting for Chef</strong> or <strong>Ready</strong>).
            </p>
          </div>

          {/* ── CUSTOMER INFO ── */}
          <div className="space-y-4">
            <p className="text-xs font-black uppercase tracking-widest text-[#C5A059]">Customer Info</p>
            <div>
              <label className="block text-xs font-black uppercase tracking-widest text-muted-foreground mb-1">Customer Name</label>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                className="w-full border border-border rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#C5A059] bg-gray-50/50"
              />
            </div>
            <div>
              <label className="block text-xs font-black uppercase tracking-widest text-muted-foreground mb-1">Phone Number</label>
              <input
                type="text"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                className="w-full border border-border rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#C5A059] bg-gray-50/50"
              />
            </div>
          </div>

          {/* ── PRICING ── */}
          <div className="space-y-2 border-t pt-4">
            <p className="text-xs font-black uppercase tracking-widest text-[#C5A059]">Pricing</p>
            <div className="flex gap-3 items-center bg-amber-50 border border-amber-200 rounded-xl p-3">
              <div className="flex-1">
                <label className="block text-xs font-black uppercase tracking-widest text-amber-900 mb-1">Order Total (₹)</label>
                <input
                  type="number"
                  min="0"
                  value={grandTotal || ''}
                  onChange={(e) => setGrandTotal(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full border border-amber-300 rounded-lg px-3 py-2 text-lg font-black text-amber-950 focus:outline-none focus:ring-2 focus:ring-amber-400 bg-white"
                />
              </div>
              <div className="text-right text-xs text-amber-800">
                <p className="font-bold">Advance: ₹{order.advancePaid || 0}</p>
                <p className="font-black text-rose-600">Due: ₹{Math.max(0, grandTotal - (order.advancePaid || 0))}</p>
              </div>
            </div>
          </div>

          {/* ── PER ITEM ── */}
          <div className="space-y-3 border-t pt-4">
            <p className="text-xs font-black uppercase tracking-widest text-[#C5A059]">Cake Details</p>
            {order.items?.map((item, idx) => (
              <div key={idx} className="space-y-3 p-4 border rounded-xl bg-gray-50">
                <div className="flex gap-2 items-end">
                  <div className="flex-1">
                    <label className="block text-[10px] font-black uppercase tracking-widest text-muted-foreground mb-1">Item Name</label>
                    <input
                      type="text"
                      value={itemEdits[idx]?.name || ""}
                      onChange={(e) => {
                        const next = [...itemEdits];
                        next[idx] = { ...next[idx], name: e.target.value };
                        setItemEdits(next);
                      }}
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm font-black text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#C5A059]"
                    />
                  </div>
                  <div className="w-20">
                    <label className="block text-[10px] font-black uppercase tracking-widest text-muted-foreground mb-1">Qty</label>
                    <input
                      type="number"
                      min="1"
                      value={itemEdits[idx]?.qty || 1}
                      onChange={(e) => {
                        const next = [...itemEdits];
                        next[idx] = { ...next[idx], qty: Math.max(1, parseInt(e.target.value, 10) || 1) };
                        setItemEdits(next);
                      }}
                      className="w-full border border-border rounded-lg px-2.5 py-2 text-sm font-black text-center bg-white focus:outline-none focus:ring-2 focus:ring-[#C5A059]"
                    />
                  </div>
                </div>

                {/* Weight + Searchable Flavor (only for cakes) */}
                {!isPieceOrNonWeightItem(item) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-black uppercase tracking-widest text-muted-foreground mb-1">Weight (kg)</label>
                      <input
                        type="text"
                        placeholder="e.g. 0.5, 1, 1.5, 2"
                        value={itemEdits[idx]?.weight || ""}
                        onChange={(e) => {
                          const next = [...itemEdits];
                          next[idx] = { ...next[idx], weight: e.target.value };
                          setItemEdits(next);
                        }}
                        className="w-full border border-border rounded-lg px-3 py-2 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-[#C5A059] bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-black uppercase tracking-widest text-muted-foreground mb-1">Flavor (Search)</label>
                      <SearchableFlavourPicker
                        value={itemEdits[idx]?.flavor || ""}
                        onChange={(val) => {
                          const next = [...itemEdits];
                          next[idx] = { ...next[idx], flavor: val };
                          setItemEdits(next);
                        }}
                        allowEmpty={true}
                        emptyLabel="Standard Flavor"
                        placeholder="Type flavour (e.g. Swiss)..."
                      />
                    </div>
                  </div>
                )}

                {/* Message on Cake */}
                <div>
                  <label className="block text-xs font-black uppercase tracking-widest text-muted-foreground mb-1">Message on Cake</label>
                  <input
                    type="text"
                    placeholder="e.g. Happy Birthday Aarav"
                    value={itemEdits[idx]?.messageOnCake || ""}
                    onChange={(e) => {
                      const next = [...itemEdits];
                      next[idx] = { ...next[idx], messageOnCake: e.target.value };
                      setItemEdits(next);
                    }}
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#C5A059] bg-white"
                  />
                </div>

                {/* Item Notes */}
                <div>
                  <label className="block text-xs font-black uppercase tracking-widest text-muted-foreground mb-1">Item / Kitchen Note</label>
                  <input
                    type="text"
                    placeholder="e.g. Less cream, blue ki jagah pink..."
                    value={itemEdits[idx]?.notes || ""}
                    onChange={(e) => {
                      const next = [...itemEdits];
                      next[idx] = { ...next[idx], notes: e.target.value };
                      setItemEdits(next);
                    }}
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#C5A059] bg-white"
                  />
                </div>

                {/* Reference Images */}
                <div>
                  <label className="block text-xs font-black uppercase tracking-widest text-muted-foreground mb-2">Reference Images (Design)</label>
                  <CloudinaryUploader
                    onUploadSuccess={(urls) => {
                      const next = [...itemImages];
                      next[idx] = { ...next[idx], referenceImages: urls };
                      setItemImages(next);
                    }}
                    onUploadingChange={handleUploadingChange}
                    existingImages={itemImages[idx]?.referenceImages || []}
                    label="Add Reference"
                    folder={`gopal-cakes/orders/${order.id}/references`}
                  />
                </div>

                {/* Print Images */}
                <div>
                  <label className="block text-xs font-black uppercase tracking-widest text-purple-600 mb-2">Printable Photos (Private)</label>
                  <CloudinaryUploader
                    onUploadSuccess={(urls) => {
                      const next = [...itemImages];
                      next[idx] = { ...next[idx], printImages: urls };
                      setItemImages(next);
                    }}
                    onUploadingChange={handleUploadingChange}
                    existingImages={itemImages[idx]?.printImages || []}
                    label="Add Print Photo"
                    folder={`gopal-cakes/orders/${order.id}/prints`}
                  />
                </div>
              </div>
            ))}
          </div>

          {/* ── TIMING & DELIVERY ── */}
          <div className="space-y-4 border-t pt-4">
            <p className="text-xs font-black uppercase tracking-widest text-[#C5A059]">Delivery, Timing & Notes</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDeliveryType("PICKUP")}
                className={`flex-1 py-2 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer ${
                  deliveryType === "PICKUP"
                    ? "bg-[#3E2723] text-white border-[#3E2723]"
                    : "bg-gray-50 text-gray-600 border-border hover:bg-gray-100"
                }`}
              >
                🛍️ Store Pickup
              </button>
              <button
                type="button"
                onClick={() => setDeliveryType("DELIVERY")}
                className={`flex-1 py-2 rounded-xl text-xs font-black uppercase tracking-wider border transition-all cursor-pointer ${
                  deliveryType === "DELIVERY"
                    ? "bg-[#3E2723] text-white border-[#3E2723]"
                    : "bg-gray-50 text-gray-600 border-border hover:bg-gray-100"
                }`}
              >
                🛵 Home Delivery
              </button>
            </div>
            {deliveryType === "DELIVERY" && (
              <div>
                <label className="block text-xs font-black uppercase tracking-widest text-muted-foreground mb-1">Delivery Address</label>
                <textarea
                  value={deliveryAddress}
                  onChange={(e) => setDeliveryAddress(e.target.value)}
                  rows={2}
                  placeholder="Full delivery address..."
                  className="w-full border border-border rounded-lg px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#C5A059] bg-gray-50/50 resize-none"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-black uppercase tracking-widest text-muted-foreground mb-1">Target Delivery / Pickup Time</label>
              <input
                type="datetime-local"
                value={timeTarget}
                onChange={(e) => setTimeTarget(e.target.value)}
                className="w-full border border-border rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#C5A059] bg-gray-50/50"
              />
            </div>
            <div>
              <label className="block text-xs font-black uppercase tracking-widest text-muted-foreground mb-1">Customer Instructions / Notes</label>
              <textarea
                value={customerInstructions}
                onChange={(e) => setCustomerInstructions(e.target.value)}
                rows={3}
                placeholder="Any special instructions for the chef..."
                className="w-full border border-border rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#C5A059] bg-gray-50/50 resize-none"
              />
            </div>
          </div>

          {/* Audit warning */}
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl">
            <p className="text-amber-800 text-xs font-bold flex items-start gap-2">
              <span className="shrink-0 mt-0.5">⚠️</span>
              <span>Any changes saved here will generate an immutable audit log entry and will be visible on the order timeline.</span>
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="p-5 border-t border-border bg-gray-50 flex gap-3 justify-end shrink-0">
          <button
            onClick={onClose}
            className="px-5 py-2.5 text-sm font-bold text-gray-600 hover:text-gray-900 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={isSubmitting || isUploadingImage}
            className="px-6 py-2.5 bg-[#C5A059] text-white text-sm font-bold rounded-xl shadow-md hover:bg-[#b08c48] active:scale-95 transition-all flex items-center gap-2 disabled:opacity-50"
          >
            {isUploadingImage ? "Uploading Photo…" : isSubmitting ? "Saving..." : <><Save2 color="currentColor" className="w-4 h-4" /> Save Changes</>}
          </button>
        </div>
      </motion.div>
    </div>
  );
}
