"use client"

import * as React from "react"
import { BRANCHES, toBranchId, toBranchShortName } from "@/lib/branches"
import { type Order } from "@/context/OrderContext"
import { fetchClient } from "@/lib/api/client"
import {
  ArrowSwapHorizontal,
  Card,
  CloseCircle,
  Edit2,
  Eye,
  Receipt21,
  Reserve,
  TickCircle,
} from "iconsax-react"

interface AdminOrderActionModalProps {
  order: Order | null
  onClose: () => void
  onViewDetails: (orderId: string) => void
  onEditOrder: (order: Order) => void
  onCollectPayment: (order: Order) => void
  onPrintBill: (orderId: string) => void
  onCancelOrder: (order: Order) => Promise<void>
  onRefresh: () => Promise<void>
}

const VENDORS: Array<{ name: string; type: "photo" | "flower" | "acrylic"; icon: string; desc: string }> = [
  { name: "Amit Hemrajani", type: "photo", icon: "📷", desc: "Photo Prints" },
  { name: "Vikas Bhai", type: "flower", icon: "🌸", desc: "Fresh Flowers" },
  { name: "Samir", type: "acrylic", icon: "✨", desc: "Acrylic Toppers" },
]

export function AdminOrderActionModal({
  order,
  onClose,
  onViewDetails,
  onEditOrder,
  onCollectPayment,
  onPrintBill,
  onCancelOrder,
  onRefresh,
}: AdminOrderActionModalProps) {
  const [mode, setMode] = React.useState<"MENU" | "TRANSFER" | "VENDOR">("MENU")
  const [destBranchId, setDestBranchId] = React.useState<string>("")
  const [transferReason, setTransferReason] = React.useState<string>("")
  const [selectedVendors, setSelectedVendors] = React.useState<Array<"photo" | "flower" | "acrylic">>([])
  const [vendorNotes, setVendorNotes] = React.useState<Record<string, string>>({})
  const [submitting, setSubmitting] = React.useState(false)
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!order) return
    setMode("MENU")
    setErrorMsg(null)
    setTransferReason("")
    const currentBranch = toBranchId(order.branch)
    const firstOther = BRANCHES.find((b) => b.id !== currentBranch)
    setDestBranchId(firstOther?.id || "")
    const existingTypes: Array<"photo" | "flower" | "acrylic"> = []
    const existingNotes: Record<string, string> = {}
    ;(order.vendorTasks || []).forEach((vt) => {
      if (vt.vendorType === "photo" || vt.vendorType === "flower" || vt.vendorType === "acrylic") {
        if (!existingTypes.includes(vt.vendorType)) existingTypes.push(vt.vendorType)
        if (vt.instructions) existingNotes[vt.vendorType] = vt.instructions
      }
    })
    setSelectedVendors(existingTypes)
    setVendorNotes(existingNotes)
  }, [order])

  if (!order) return null

  const currentBranchId = toBranchId(order.branch)
  const isTerminal = ["DELIVERED", "CANCELLED", "COMPLETED"].includes(order.status as string)
  const canTransfer = [
    "NEW",
    "WAITING_FOR_CHEF",
    "CHEF_ACCEPTED",
    "MAKING",
    "DECORATING",
    "READY_FOR_PICKUP",
    "PENDING_ASSIGNMENT",
  ].includes(order.status as string)

  const handleTransferSubmit = async () => {
    if (!destBranchId) {
      setErrorMsg("Please select a destination branch.")
      return
    }
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const res = await fetch("/api/v1/transfers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: order.id,
          fromBranchId: currentBranchId,
          toBranchId: destBranchId,
          reason: transferReason.trim() || "Admin branch transfer",
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data?.error?.message || data?.error || data?.message || "Branch transfer failed")
      }
      await onRefresh()
      onClose()
      alert(`Order #${order.orderNumber || order.id} transfer requested successfully!`)
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to transfer order.")
    } finally {
      setSubmitting(false)
    }
  }

  const handleVendorSubmit = async () => {
    if (selectedVendors.length === 0) {
      setErrorMsg("Select at least one partner.")
      return
    }
    setSubmitting(true)
    setErrorMsg(null)
    try {
      for (const vType of selectedVendors) {
        const meta = VENDORS.find((v) => v.type === vType)
        const res = (await fetchClient(`/orders/${order.id}/vendor-tasks`, {
          method: "POST",
          body: JSON.stringify({
            vendorType: vType,
            instructions: vendorNotes[vType]?.trim() || `Assigned to ${meta?.name || vType} by Admin`,
            status: "accepted",
          }),
        })) as any
        if (!res?.success) {
          throw new Error(res?.error || `Failed to assign ${meta?.name || vType}`)
        }
      }
      await onRefresh()
      onClose()
      alert(`Assigned ${selectedVendors.length} vendor partner(s) to #${order.orderNumber || order.id}!`)
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to assign vendor.")
    } finally {
      setSubmitting(false)
    }
  }

  const toggleVendor = (type: "photo" | "flower" | "acrylic") => {
    setSelectedVendors((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]
    )
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[9998] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl max-w-md w-full shadow-2xl border border-border overflow-hidden animate-in fade-in zoom-in-95 duration-150"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-border bg-[#FAF5EE] flex items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
              {mode === "MENU" ? "Order Actions" : mode === "TRANSFER" ? "Branch Transfer" : "Assign Vendor Partner"}
            </p>
            <h3 className="text-lg font-black text-foreground">
              #{order.orderNumber || order.id} · {order.customerName}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-black/5 text-muted-foreground cursor-pointer"
          >
            <CloseCircle size={22} color="currentColor" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-2.5 max-h-[75vh] overflow-y-auto">
          {mode === "MENU" && (
            <>
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onViewDetails(order.id)
                }}
                className="w-full flex items-center gap-3 p-3.5 rounded-2xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-left transition-colors cursor-pointer"
              >
                <span className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-700 shrink-0">
                  <Eye size={18} color="currentColor" variant="Bold" />
                </span>
                <div>
                  <div className="text-sm font-black text-slate-900">View Details, Recipe &amp; QC</div>
                  <div className="text-[11px] text-slate-500">Full order specs, photos, timeline &amp; chef QC</div>
                </div>
              </button>

              {canTransfer && (
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null)
                    setMode("TRANSFER")
                  }}
                  className="w-full flex items-center gap-3 p-3.5 rounded-2xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-left transition-colors cursor-pointer"
                >
                  <span className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                    <ArrowSwapHorizontal size={18} color="currentColor" variant="Bold" />
                  </span>
                  <div>
                    <div className="text-sm font-black text-indigo-950">Transfer to Another Branch</div>
                    <div className="text-[11px] text-indigo-700">Currently at {toBranchShortName(order.branch)} → move to another outlet</div>
                  </div>
                </button>
              )}

              {!isTerminal && (
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null)
                    setMode("VENDOR")
                  }}
                  className="w-full flex items-center gap-3 p-3.5 rounded-2xl bg-purple-50 hover:bg-purple-100 border border-purple-200 text-left transition-colors cursor-pointer"
                >
                  <span className="w-9 h-9 rounded-xl bg-purple-600 text-white flex items-center justify-center shrink-0">
                    <Reserve size={18} color="currentColor" variant="Bold" />
                  </span>
                  <div>
                    <div className="text-sm font-black text-purple-950">Assign Vendor Partner</div>
                    <div className="text-[11px] text-purple-700">Photo Print, Fresh Flowers, or Acrylic Toppers</div>
                  </div>
                </button>
              )}

              {!isTerminal && (
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    onEditOrder(order)
                  }}
                  className="w-full flex items-center gap-3 p-3.5 rounded-2xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-left transition-colors cursor-pointer"
                >
                  <span className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                    <Edit2 size={18} color="currentColor" variant="Bold" />
                  </span>
                  <div>
                    <div className="text-sm font-black text-blue-950">Edit Order Details</div>
                    <div className="text-[11px] text-blue-700">Update customer, weight, flavour, message or images</div>
                  </div>
                </button>
              )}

              {order.pendingBalance > 0 && !isTerminal && (
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    onCollectPayment(order)
                  }}
                  className="w-full flex items-center gap-3 p-3.5 rounded-2xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-left transition-colors cursor-pointer"
                >
                  <span className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                    <Card size={18} color="currentColor" variant="Bold" />
                  </span>
                  <div>
                    <div className="text-sm font-black text-amber-950">
                      Collect Balance (₹{order.pendingBalance.toLocaleString("en-IN")})
                    </div>
                    <div className="text-[11px] text-amber-700">Record pending payment on this order</div>
                  </div>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  onClose()
                  onPrintBill(order.id)
                }}
                className="w-full flex items-center gap-3 p-3.5 rounded-2xl bg-[#FAF5EE] hover:bg-[#F3E9DD] border border-[#E8D5C4] text-left transition-colors cursor-pointer"
              >
                <span className="w-9 h-9 rounded-xl bg-[#3E2723] text-[#C5A059] flex items-center justify-center shrink-0">
                  <Receipt21 size={18} color="currentColor" variant="Bold" />
                </span>
                <div>
                  <div className="text-sm font-black text-[#3E2723]">View / Print Bill</div>
                  <div className="text-[11px] text-muted-foreground">Thermal receipt &amp; invoice copy</div>
                </div>
              </button>

              {!isTerminal && (
                <button
                  type="button"
                  onClick={async () => {
                    if (!window.confirm(`Cancel order #${order.orderNumber || order.id}?`)) return
                    onClose()
                    await onCancelOrder(order)
                  }}
                  className="w-full flex items-center gap-3 p-3.5 rounded-2xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-left transition-colors cursor-pointer"
                >
                  <span className="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0">
                    <CloseCircle size={18} color="currentColor" variant="Bold" />
                  </span>
                  <div>
                    <div className="text-sm font-black text-rose-900">Cancel Order</div>
                    <div className="text-[11px] text-rose-700">Cancel this order and notify team</div>
                  </div>
                </button>
              )}
            </>
          )}

          {mode === "TRANSFER" && (
            <div className="space-y-4">
              <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-xs font-bold text-indigo-900">
                Current Branch: <span className="uppercase">{toBranchShortName(order.branch)}</span>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-black uppercase tracking-wider text-muted-foreground block">
                  Select Destination Branch
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {BRANCHES.filter((b) => b.id !== currentBranchId).map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setDestBranchId(b.id)}
                      className={`p-3 rounded-xl border-2 text-left text-xs font-black transition-all cursor-pointer ${
                        destBranchId === b.id
                          ? "bg-indigo-600 text-white border-indigo-600 shadow-sm"
                          : "bg-white text-foreground border-border hover:border-indigo-400"
                      }`}
                    >
                      {b.shortName}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-black uppercase tracking-wider text-muted-foreground block">
                  Reason / Note (Optional)
                </label>
                <input
                  type="text"
                  value={transferReason}
                  onChange={(e) => setTransferReason(e.target.value)}
                  placeholder="e.g. Baked at Warasiya, deliver to Uma..."
                  className="w-full px-3 py-2.5 rounded-xl border border-border text-sm bg-background focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {errorMsg && (
                <p className="text-xs font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-xl p-2.5">
                  {errorMsg}
                </p>
              )}

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setMode("MENU")}
                  className="px-4 py-2.5 rounded-xl border border-border text-xs font-bold text-muted-foreground hover:bg-muted cursor-pointer"
                >
                  ← Back
                </button>
                <button
                  type="button"
                  disabled={submitting || !destBranchId}
                  onClick={handleTransferSubmit}
                  className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black uppercase tracking-wider disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? "Transferring…" : "Confirm Branch Transfer"}
                </button>
              </div>
            </div>
          )}

          {mode === "VENDOR" && (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-2">
                {VENDORS.map((v) => {
                  const active = selectedVendors.includes(v.type)
                  return (
                    <button
                      key={v.type}
                      type="button"
                      onClick={() => toggleVendor(v.type)}
                      className={`p-3 rounded-2xl border-2 flex flex-col items-center gap-1 relative transition-all cursor-pointer ${
                        active
                          ? "bg-purple-50 border-purple-600"
                          : "bg-white border-border hover:bg-slate-50"
                      }`}
                    >
                      <span className="text-2xl">{v.icon}</span>
                      <span className="text-[11px] font-black text-center leading-tight">{v.name}</span>
                      <span className="text-[9px] text-muted-foreground font-bold">{v.desc}</span>
                      {active && (
                        <TickCircle
                          size={16}
                          variant="Bold"
                          color="#9333EA"
                          className="absolute -top-1.5 -right-1.5 bg-white rounded-full"
                        />
                      )}
                    </button>
                  )
                })}
              </div>

              {selectedVendors.length > 0 && (
                <div className="space-y-2">
                  {selectedVendors.map((vType) => {
                    const meta = VENDORS.find((v) => v.type === vType)
                    return (
                      <div key={vType} className="space-y-1">
                        <label className="text-xs font-bold text-foreground">
                          Note for {meta?.name} ({meta?.desc})
                        </label>
                        <textarea
                          rows={2}
                          value={vendorNotes[vType] || ""}
                          onChange={(e) =>
                            setVendorNotes((prev) => ({ ...prev, [vType]: e.target.value }))
                          }
                          placeholder={`Instructions for ${meta?.name}...`}
                          className="w-full p-2.5 rounded-xl border border-border text-xs bg-background focus:outline-none focus:ring-2 focus:ring-purple-500 resize-none"
                        />
                      </div>
                    )
                  })}
                </div>
              )}

              {errorMsg && (
                <p className="text-xs font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-xl p-2.5">
                  {errorMsg}
                </p>
              )}

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setMode("MENU")}
                  className="px-4 py-2.5 rounded-xl border border-border text-xs font-bold text-muted-foreground hover:bg-muted cursor-pointer"
                >
                  ← Back
                </button>
                <button
                  type="button"
                  disabled={submitting || selectedVendors.length === 0}
                  onClick={handleVendorSubmit}
                  className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-black uppercase tracking-wider disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? "Assigning…" : `Assign (${selectedVendors.length})`}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

