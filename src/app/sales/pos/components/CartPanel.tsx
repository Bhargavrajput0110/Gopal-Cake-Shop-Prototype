import * as React from "react"
import { Trash, Add, Minus, Bag } from "iconsax-react"
import { useCart } from "@/context/CartContext"
import { ItemConfiguratorModal } from "./ItemConfiguratorModal"
import { OrdersApiClient } from "@/lib/api/orders.api"
import { useSession } from "next-auth/react"
import { isPieceOrNonWeightItem } from "@/lib/itemUtils"

interface CartPanelProps {
  onCheckout: () => void
  onSuccess?: (orderId: string, isQuote?: boolean) => void
}

export function CartPanel({ onCheckout, onSuccess }: CartPanelProps) {
  const { data: session } = useSession()
  const { items: cart, customerId, discountCode, subtotal, updateQuantity, removeItem, clearCart, updateItemConfig } = useCart()
  const [overrideStatus, setOverrideStatus] = React.useState<string | null>(null)
  const [isSavingQuote, setIsSavingQuote] = React.useState(false)
  const [configCartItemId, setConfigCartItemId] = React.useState<string | null>(null)

  React.useEffect(() => {
    setOverrideStatus(window.localStorage.getItem('overrideStatus'))
  }, [])
  
  const tax = 0 // GST removed per user request
  const total = subtotal
  const { totalMrp, totalDiscount } = React.useMemo(() => {
    let mrpSum = 0
    let discSum = 0
    for (const item of cart) {
      const mrp = Number(item.basePrice && item.basePrice > 0 ? item.basePrice : item.price)
      const sell = Number(item.price || 0)
      const qty = Number(item.quantity || 1)
      mrpSum += mrp * qty
      if (mrp > sell) {
        discSum += (mrp - sell) * qty
      }
    }
    return { totalMrp: mrpSum, totalDiscount: discSum }
  }, [cart])

  const handleSaveQuote = async () => {
    setIsSavingQuote(true)
    try {
      const payload = {
        customerId: customerId || 'walk-in',
        customerName: 'Walk-in Customer',
        customerPhone: '9999999999',
        branchId: (session?.user as any)?.branchId || 'uma',
        type: 'QUOTE' as const,
        items: cart.map(i => ({
          productId: i.productId,
          quantity: i.quantity,
          weight: isPieceOrNonWeightItem(i) ? 0 : (i.weight || 1),
          flavor: i.flavor,
          messageOnCake: i.messageOnCake,
          designId: i.designId,
          designCode: i.designCode,
          designName: i.designName,
          designImageUrl: i.designImageUrl,
          shape: i.shape,
          notes: i.notes,
          boxCount: i.boxCount,
          referenceImages: i.referenceImages,
          printImage: i.printImage,
          requiredVendors: i.requiredVendors,
          frontendPrice: i.price,
          overridePrice: i.price
        })),
        payments: [], 
        paymentType: 'FULL' as const,
        notes: "Generated via POS Quote Mode"
      }
      const res = await OrdersApiClient.checkoutPos(payload as any)
      if (onSuccess) onSuccess((res as any).orderNumber || (res as any).orderId || res.id, true)
    } catch (err: any) {
      console.error("Quote generation failed:", err)
      const msg = err?.message || err?.error?.message || (typeof err === 'string' ? err : 'Server returned an error');
      alert("Failed to generate quote: " + msg)
    } finally {
      setIsSavingQuote(false)
    }
  }

  return (
    <div className="flex flex-col h-full bg-white rounded-[2.5rem] border border-border shadow-sm overflow-hidden relative">
      
      {/* Header */}
      <div className="p-6 border-b border-border bg-muted/30 flex items-center justify-between z-10 relative gap-2">
        <h2 className="font-display text-xl font-black text-foreground flex items-center gap-2.5">
          <div className="w-10 h-10 bg-white rounded-full flex items-center justify-center border border-border shadow-sm shrink-0">
            <Bag color="currentColor" className="w-5 h-5 text-[var(--brand-deep-rose)]" variant="Bold" />
          </div>
          <span>Current Order</span>
        </h2>
        <div className="flex items-center gap-2 shrink-0">
          {cart.length > 0 && (
            <button
              onClick={() => {
                if (window.confirm("Are you sure you want to completely remove and clear all items from this order?")) {
                  clearCart();
                }
              }}
              className="px-3 py-1.5 rounded-full border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 font-ui text-[10px] font-black uppercase tracking-wider transition-all flex items-center gap-1.5 shadow-2xs hover:scale-105 active:scale-95"
              title="Discard all items in this order"
            >
              <Trash color="currentColor" className="w-3.5 h-3.5 text-rose-600" variant="Bold" />
              <span>Clear Order</span>
            </button>
          )}
          <div className="bg-[var(--brand-deep-rose)]/10 text-[var(--brand-deep-rose)] font-ui text-[11px] font-black uppercase tracking-widest px-3.5 py-1.5 rounded-full border border-[var(--brand-deep-rose)]/20">
            {cart.length} items
          </div>
        </div>
      </div>

      {/* Cart Items List */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3 z-10 relative custom-scrollbar">
        {cart.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-muted-foreground">
            <Bag color="currentColor" className="w-16 h-16 mb-4 opacity-20" />
            <p className="font-editorial italic text-xl">Cart is empty</p>
          </div>
        ) : (
          cart.map(item => (
            <div key={item.cartItemId} className="bg-white p-4 rounded-2xl border border-border shadow-sm space-y-3 group hover:border-[var(--brand-deep-rose)]/50 transition-colors">
              {/* Row 1: Item Name & Item Total Price */}
              <div className="flex justify-between items-start gap-2">
                <div className="flex-1 min-w-0">
                  <p className="font-display font-bold text-base md:text-lg text-foreground truncate">{item.name}</p>
                  <p className="text-muted-foreground font-ui text-[9px] uppercase tracking-widest font-black truncate">
                    {item.variant ? `${item.variant} ` : (!isPieceOrNonWeightItem(item) && item.weight && item.weight > 0 ? `${item.weight}kg ` : '')}
                    {item.flavor && item.flavor !== 'Regular' ? `• ${item.flavor} ` : ''}
                    {item.shape ? `• ${item.shape}` : ''}
                  </p>
                  {(item.basePrice && item.basePrice > 0 && (item.basePrice !== item.price || item.productId.startsWith('b2b-'))) && (() => {
                    const mrp = Number(item.basePrice)
                    const sell = Number(item.price || 0)
                    const discPerUnit = mrp > sell ? Number((mrp - sell).toFixed(2)) : 0
                    const lineDisc = discPerUnit * item.quantity
                    return (
                      <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] font-bold">
                        <span className={`px-1.5 py-0.5 rounded bg-muted text-muted-foreground ${discPerUnit > 0 ? 'line-through' : ''}`}>
                          MRP ₹{mrp.toFixed(2)}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200">
                          Sell ₹{sell.toFixed(2)}
                        </span>
                        {discPerUnit > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-black">
                            Disc -₹{lineDisc.toFixed(2)}
                          </span>
                        )}
                      </div>
                    )
                  })()}
                  {(item.notes && (item.notes.includes('BARCODE:') || item.notes.includes('Barcode:'))) && (
                    <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-mono font-bold">
                      <span>🏷️</span>
                      <span>{item.notes.match(/(?:\[BARCODE:|Barcode:\s*)([A-Z0-9-]+)/i)?.[1] || item.notes}</span>
                    </span>
                  )}
                  {item.designName && (
                    <p className="text-[var(--brand-deep-rose)] font-ui text-[9px] uppercase tracking-widest font-black mt-0.5 truncate">
                      Design: {item.designName}
                    </p>
                  )}
                </div>
                <div className="text-right shrink-0">
                  <p className="font-display font-black text-lg md:text-xl text-foreground">₹{(item.price * item.quantity).toFixed(2)}</p>
                </div>
              </div>

              {/* Row 2: Price Edit Input & Quantity Stepper */}
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/40 flex-wrap">
                <div className="flex items-center gap-1.5 bg-amber-50 px-2.5 py-1 rounded-xl border border-amber-300">
                  <span className="text-xs font-black text-amber-800">₹</span>
                  <input 
                    type="number"
                    min="0"
                    value={item.price || ''}
                    onChange={(e) => {
                      const newPrice = Math.max(0, Number(e.target.value) || 0);
                      const mrp = Number(item.basePrice || 0);
                      let updatedNotes = item.notes || '';
                      if (mrp > 0 && updatedNotes.includes('[MRP:')) {
                        const newDisc = mrp > newPrice ? Number((mrp - newPrice).toFixed(2)) : 0;
                        updatedNotes = updatedNotes.replace(/\s*\[DISC:[^\]]+\]/gi, '').trim();
                        if (newDisc > 0) {
                          updatedNotes = `${updatedNotes} [DISC:-₹${newDisc}]`.trim();
                        }
                      }
                      updateItemConfig(item.cartItemId, { price: newPrice, ...(updatedNotes !== (item.notes || '') ? { notes: updatedNotes } : {}) });
                    }}
                    placeholder="0"
                    className="w-20 px-1 py-0.5 bg-white border border-amber-300 rounded font-black text-sm text-foreground focus:ring-1 focus:ring-amber-500 outline-none"
                  />
                  <span className="text-[9px] text-amber-800 font-bold uppercase tracking-widest">(Selling Price)</span>
                </div>

                {/* Touch Friendly Quantity Stepper */}
                <div className="flex items-center gap-1 bg-muted/60 border border-border rounded-xl p-1 shrink-0">
                  <button 
                    onClick={() => updateQuantity(item.cartItemId, item.quantity - 1)} 
                    className="w-8 h-8 flex items-center justify-center hover:bg-white rounded-lg text-foreground transition-all active:scale-90"
                  >
                    {item.quantity === 1 ? <Trash color="currentColor" className="w-4 h-4 text-rose-500" variant="Bold" /> : <Minus color="currentColor" className="w-4 h-4" />}
                  </button>
                  <span className="w-6 text-center font-display text-base font-bold text-foreground">{item.quantity}</span>
                  <button 
                    onClick={() => updateQuantity(item.cartItemId, item.quantity + 1)} 
                    className="w-8 h-8 flex items-center justify-center hover:bg-white rounded-lg text-foreground transition-all active:scale-90"
                  >
                    <Add color="currentColor" className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Row 3: Convenient Actions (Edit Config & Remove Item) */}
              <div className="flex items-center justify-between pt-2 border-t border-border/40 text-xs font-bold">
                <button 
                  onClick={() => setConfigCartItemId(item.cartItemId)}
                  className="text-[10px] font-ui uppercase tracking-widest font-black text-indigo-600 hover:text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-lg border border-indigo-200/80 transition-colors"
                >
                  ⚙️ Edit Configuration
                </button>
                <button 
                  onClick={() => removeItem(item.cartItemId)}
                  className="text-[10px] font-ui uppercase tracking-widest font-black text-rose-600 hover:text-rose-700 bg-rose-50 px-2.5 py-1 rounded-lg border border-rose-200/80 transition-colors flex items-center gap-1"
                >
                  <Trash color="currentColor" className="w-3.5 h-3.5 text-rose-600" />
                  <span>Remove Item</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Totals & Checkout */}
      <div className="p-6 border-t border-border bg-white z-10 relative shadow-[0_-4px_20px_rgba(0,0,0,0.02)]">
        <div className="space-y-3 mb-6">
          {totalDiscount > 0 && (
            <>
              <div className="flex justify-between font-ui text-[11px] uppercase tracking-widest font-black text-muted-foreground">
                <span>Total MRP</span>
                <span className="line-through">₹{totalMrp.toFixed(2)}</span>
              </div>
              <div className="flex justify-between font-ui text-[11px] uppercase tracking-widest font-black text-emerald-700">
                <span>Total Discount</span>
                <span>-₹{totalDiscount.toFixed(2)}</span>
              </div>
            </>
          )}
          <div className="flex justify-between font-ui text-[11px] uppercase tracking-widest font-black text-muted-foreground">
            <span>{totalDiscount > 0 ? 'Selling Subtotal' : 'Subtotal'}</span>
            <span className="text-foreground">₹{subtotal.toFixed(2)}</span>
          </div>
          {/* Tax row removed */}
          <div className="flex justify-between pt-4 border-t border-border">
            <span className="font-display text-3xl font-black text-foreground">Total</span>
            <span className="font-display text-3xl font-black text-[var(--brand-deep-rose)]">₹{total.toFixed(2)}</span>
          </div>
        </div>



        {/* Action Buttons */}
        <div className="flex gap-3">
          <button 
            onClick={handleSaveQuote}
            disabled={cart.length === 0 || isSavingQuote}
            className="flex-1 py-5 bg-white hover:bg-muted border border-border text-foreground disabled:opacity-50 disabled:cursor-not-allowed rounded-2xl font-ui text-[10px] uppercase tracking-widest font-black transition-all active:scale-95"
          >
            {isSavingQuote ? 'Saving...' : 'Save Quote'}
          </button>
          <button 
            onClick={onCheckout}
            disabled={cart.length === 0}
            className="flex-[2] py-5 bg-[var(--brand-deep-rose)] hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-2xl font-ui text-[11px] uppercase tracking-widest font-black shadow-lg transition-all active:scale-95 flex items-center justify-center gap-2"
          >
            Proceed to Checkout
          </button>
        </div>
      </div>
      
      {/* Modals */}
      {configCartItemId && (
        <ItemConfiguratorModal 
          cartItemId={configCartItemId} 
          onClose={() => setConfigCartItemId(null)} 
        />
      )}
    </div>
  )
}
