"use client"

import * as React from "react"
import { useSession } from "next-auth/react"
import { useQuery } from "@tanstack/react-query"
import { fetchClient } from "@/lib/api/client"
import { ProductGrid } from "./components/ProductGrid"
import { CartPanel } from "./components/CartPanel"
import { CustomerSelector } from "./components/CustomerSelector"
import { PaymentDialog } from "./components/PaymentDialog"
import { ReceiptStub } from "./components/ReceiptStub"
import { RetailerBulkOrderModal } from "./components/RetailerBulkOrderModal"
import { useCart } from "@/context/CartContext"
import { BRANCHES, toBranchId, type BranchId } from "@/lib/branches"
import { isUniversalSalesUser } from "@/lib/staffUtils"
import { TickCircle, ArrowLeft, Reserve, Box, Shop, ScanBarcode, DocumentDownload, Copy } from "iconsax-react"
import Link from "next/link"
import { motion, AnimatePresence } from "framer-motion"
import { BarcodeScannerModal } from "./components/BarcodeScannerModal"

export default function POSPage() {
  const { items: cart, subtotal, clearCart, addItem } = useCart()
  const [isPaymentOpen, setIsPaymentOpen] = React.useState(false)
  const [isMobileCartOpen, setIsMobileCartOpen] = React.useState(false)
  const [successOrder, setSuccessOrder] = React.useState<string | null>(null)
  const [isQuoteOrder, setIsQuoteOrder] = React.useState<boolean>(false)
  const [isBulkModalOpen, setIsBulkModalOpen] = React.useState(false)
  const [isBarcodeScannerOpen, setIsBarcodeScannerOpen] = React.useState(false)
  const [scannedAlert, setScannedAlert] = React.useState<string | null>(null)
  
  const { data: session } = useSession()
  
  const defaultBranch = (session?.user?.branchId as BranchId) || "uma"
  const [activeBranch, setActiveBranch] = React.useState<BranchId>(defaultBranch)
  // Normalize to canonical branch ID so all comparisons work even if session gives a CUID
  const canonicalBranch = toBranchId(activeBranch) as BranchId
  const canSwitchBranch = isUniversalSalesUser(session?.user as any)

  React.useEffect(() => {
    if (session?.user?.branchId) {
      setActiveBranch(session.user.branchId as BranchId)
    }
  }, [session?.user?.branchId])

  // Fetch only active, POS enabled products.
  const { data: products = [], isLoading: isLoadingProducts, error: productsError } = useQuery({
    queryKey: ['pos-products'],
    queryFn: async () => {
      try {
        const res = await fetchClient<any>('/products?limit=500')
        const payload = res.data || res;
        const items = payload.items || payload;
        const filtered = (Array.isArray(items) ? items : []).filter((p: any) => p.availableForSale !== false && !p.isArchived);
        if (filtered.length > 0) return filtered;
      } catch (e) {
        console.warn("API failed for products");
      }
      
      // In production and development: throw so the UI shows a proper error instead of mock data
      throw new Error('Product catalog unavailable. Check database connection.')
    }
  })


  // Fetch only active categories for the POS
  const { data: categories = [], isLoading: isLoadingCategories } = useQuery({
    queryKey: ['pos-categories'],
    queryFn: async () => {
      try {
        const res = await fetchClient<any>('/categories')
        const items = res.data || res;
        const filtered = (Array.isArray(items) ? items : []).filter((c: any) => c.status === 'active');
        if (filtered.length > 0) return filtered;
      } catch (e) {
        console.warn("API failed for categories, falling back to all products:", e);
        return [];
      }
    }
  })

  // Fetch Design Library cakes — these have real Cloudinary images
  const { data: designs = [], isLoading: isLoadingDesigns } = useQuery({
    queryKey: ['pos-designs'],
    queryFn: async () => {
      try {
        const res = await fetchClient<any>('/designs?limit=100&status=ACTIVE')
        const payload = res.data || res;
        const items = payload.items || payload;
        return (Array.isArray(items) ? items : []).filter((d: any) => d.imageUrl && d.status !== 'ARCHIVED');
      } catch (e) {
        console.warn('Failed to load designs', e);
        return [];
      }
    }
  })

  const handleCheckoutSuccess = (orderId: string, isQuote?: boolean) => {
    setIsPaymentOpen(false)
    setIsMobileCartOpen(false)
    setSuccessOrder(orderId)
    setIsQuoteOrder(!!isQuote)
    clearCart() 
  }

  // Success Screen
  if (successOrder) {
    if (isQuoteOrder) {
      const quoteUrl = `${typeof window !== 'undefined' ? window.location.origin : ''}/quote/${successOrder}`
      return (
        <div className="flex flex-col items-center justify-center min-h-[calc(100vh-100px)] animate-in fade-in zoom-in duration-500 p-4 bg-background">
          <div className="relative w-full max-w-md z-10">
            <div className="bg-white border border-border shadow-xl rounded-[2.5rem] p-10 text-center relative overflow-hidden flex flex-col items-center">
              <div className="w-24 h-24 bg-purple-100 rounded-3xl flex items-center justify-center mb-8 border border-purple-200 shadow-sm">
                <DocumentDownload color="currentColor" className="w-12 h-12 text-purple-600" variant="Bold" />
              </div>
              <h1 className="font-display text-4xl font-black text-foreground mb-2">Quote Generated</h1>
              <p className="font-editorial italic text-muted-foreground mb-8 text-xl">Ready to send to customer!</p>
              <div className="flex flex-col gap-4 w-full">
                <div className="flex-1 text-left bg-purple-50 border border-purple-200 rounded-2xl overflow-hidden p-4">
                  <p className="text-[10px] font-bold text-purple-500 uppercase tracking-widest mb-1">Customer Link</p>
                  <p className="font-mono text-xs text-purple-900 break-all">{quoteUrl}</p>
                </div>
                <button
                  className="w-full py-5 bg-purple-600 text-white rounded-2xl font-ui text-[11px] uppercase font-black tracking-[0.2em] hover:opacity-90 transition-all active:scale-[0.98] shadow-lg flex items-center justify-center gap-2"
                  onClick={() => { navigator.clipboard.writeText(quoteUrl); alert('Copied to clipboard!'); }}
                >
                  <Copy color="currentColor" className="w-5 h-5" /> Copy Link
                </button>
                <button
                  className="w-full py-4 bg-white text-muted-foreground border border-border rounded-2xl font-ui text-[11px] uppercase font-black tracking-[0.2em] hover:bg-muted transition-all active:scale-[0.98]"
                  onClick={() => { setSuccessOrder(null); setIsQuoteOrder(false) }}
                >
                  Start New Order
                </button>
              </div>
            </div>
          </div>
        </div>
      )
    }

    return (
      <div className="flex flex-col items-center justify-center min-h-[calc(100vh-100px)] animate-in fade-in zoom-in duration-500 p-4 bg-background">
        <div className="relative w-full max-w-md z-10">
          <div className="bg-white border border-border shadow-xl rounded-[2.5rem] p-10 text-center relative overflow-hidden flex flex-col items-center">
            
            <div className="w-24 h-24 bg-emerald-100 rounded-3xl flex items-center justify-center mb-8 border border-emerald-200 shadow-sm">
              <TickCircle color="currentColor" className="w-12 h-12 text-emerald-600" variant="Bold" />
            </div>
            
            <h1 className="font-display text-4xl font-black text-foreground mb-2">Payment Secured</h1>
            <p className="font-editorial italic text-muted-foreground mb-8 text-xl">
              Order #<span className="font-ui font-black text-[var(--brand-deep-rose)] tracking-widest">{successOrder}</span>
            </p>
            
            <div className="flex flex-col gap-4 w-full">
              <div className="flex-1 text-left bg-muted/50 border border-border rounded-2xl overflow-hidden p-1">
                <ReceiptStub orderId={successOrder} />
              </div>
              <button 
                className="w-full py-5 bg-[var(--brand-deep-rose)] text-white rounded-2xl font-ui text-[11px] uppercase font-black tracking-[0.2em] hover:opacity-90 transition-all active:scale-[0.98] shadow-lg flex items-center justify-center gap-2"
                onClick={() => setSuccessOrder(null)}
              >
                <Reserve color="currentColor" className="w-5 h-5" /> Start New Order
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col min-h-screen lg:h-screen overflow-x-hidden lg:overflow-hidden bg-background text-foreground relative w-full max-w-full">
      
      {/* POS Header */}
      <header className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 sm:gap-4 px-3 sm:px-6 py-3 sm:py-4 border-b border-border bg-white shrink-0 z-20 shadow-sm w-full max-w-full">
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 sm:gap-6 w-full md:w-auto">
          <div className="flex items-center gap-4">
            <Link href="/sales" className="p-3 bg-muted hover:bg-muted/80 border border-border rounded-full text-foreground transition-colors shadow-sm shrink-0">
              <ArrowLeft color="currentColor" className="w-5 h-5 sm:w-6 sm:h-6" />
            </Link>
            <div>
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <h1 className="font-display text-2xl sm:text-3xl font-black text-foreground tracking-tight leading-none">Point of Sale</h1>
                
                {/* Branch Terminal Switcher — editable for Admin & Universal Salespersons, locked otherwise */}
                {canSwitchBranch ? (
                  <div className="flex items-center gap-1.5 bg-amber-50 border border-amber-300 rounded-xl px-2.5 py-1 shadow-xs">
                    <Shop color="currentColor" className="w-4 h-4 text-[var(--brand-deep-rose)] shrink-0" />
                    <select
                      aria-label="Select Order Branch"
                      value={canonicalBranch}
                      onChange={(e) => setActiveBranch(e.target.value as BranchId)}
                      className="bg-transparent font-black text-xs uppercase tracking-wider text-foreground focus:outline-none cursor-pointer pr-1"
                    >
                      {BRANCHES.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.displayName}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 sm:gap-2 bg-muted/50 border border-border rounded-xl px-2 py-1 sm:px-3 sm:py-1">
                    <Shop color="currentColor" className="w-4 h-4 text-primary shrink-0" />
                    <span className="font-black text-xs uppercase tracking-wider text-foreground">
                      {BRANCHES.find(b => b.id === canonicalBranch)?.displayName || 'BRANCH'}
                    </span>
                  </div>
                )}
              </div>
  
              <p className="font-ui text-[10px] font-black text-muted-foreground uppercase tracking-[0.3em] mt-2 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span> Terminal 01 • Active Outlet: {BRANCHES.find(b => b.id === activeBranch)?.shortName}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3 w-full md:w-auto relative z-30">
          {/* CAMERA BARCODE SCANNER BUTTON */}
          <button
            onClick={() => setIsBarcodeScannerOpen(true)}
            className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 sm:py-2.5 rounded-2xl bg-[var(--brand-deep-rose)] hover:bg-[var(--brand-deep-rose)]/90 text-white font-bold text-xs uppercase tracking-wider shadow-md shadow-[var(--brand-deep-rose)]/25 transition-all active:scale-95 shrink-0"
          >
            <ScanBarcode color="currentColor" size={18} variant="Bold" />
            <span className="hidden sm:inline">Scan Cake Barcode</span>
            <span className="sm:hidden">Scan</span>
          </button>

          {/* WARASIYA OUTLET EXCLUSIVE BULK ORDERS BUTTON */}
          {canonicalBranch === 'varasiya' && (
            <motion.button
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.97 }}
              onClick={() => setIsBulkModalOpen(true)}
              className="px-3 sm:px-5 py-2 sm:py-3 rounded-2xl bg-gradient-to-r from-amber-600 via-amber-500 to-[var(--brand-deep-rose)] text-white font-black text-[11px] sm:text-xs uppercase tracking-wider shadow-lg shadow-amber-500/20 hover:shadow-amber-500/40 flex items-center gap-1.5 sm:gap-2 border border-white/20 transition-all cursor-pointer shrink-0"
            >
              <Box color="currentColor" className="w-4 h-4 sm:w-5 sm:h-5 text-white shrink-0" variant="Bold" />
              <span>Retailer Bulk</span>
              <span className="hidden sm:inline text-[9px] bg-white text-amber-950 px-2 py-0.5 rounded-full font-black uppercase tracking-tight shadow-2xs ml-1">
                WARASIYA B2B
              </span>
            </motion.button>
          )}

          <div className="w-full sm:w-72 md:w-80">
            <CustomerSelector />
          </div>
        </div>
      </header>

      {/* POS Body */}
      <main className="flex-1 flex flex-col lg:flex-row overflow-x-hidden overflow-y-auto lg:overflow-hidden p-2 sm:p-4 lg:p-6 gap-4 lg:gap-6 z-10 relative max-w-[1536px] mx-auto w-full pb-36 md:pb-28 lg:pb-6">
        {/* Left Side: Product Grid / Form */}
        <div className="flex-1 w-full min-w-0 lg:h-full lg:min-w-[420px]">
          <ProductGrid products={products} categories={categories} designs={designs} isLoading={isLoadingProducts || isLoadingCategories} />
        </div>

        {/* Right Side: Cart (Persistent split-screen on landscape tablets and desktop) */}
        <div id="pos-cart-panel" className="hidden lg:block w-full lg:w-[380px] xl:w-[420px] shrink-0 lg:h-full">
          <CartPanel onCheckout={() => setIsPaymentOpen(true)} onSuccess={handleCheckoutSuccess} />
        </div>
      </main>

      {/* Floating Mobile/Tablet Order Cart Button (Only on < lg screens) */}
      {cart.length > 0 && (
        <div className="lg:hidden fixed bottom-[78px] md:bottom-6 left-3 right-3 sm:left-4 sm:right-4 z-40 animate-in slide-in-from-bottom duration-300 max-w-lg mx-auto">
          <button
            onClick={() => setIsMobileCartOpen(true)}
            className="w-full py-3.5 px-4 bg-gradient-to-r from-[var(--brand-deep-rose)] to-amber-700 text-white rounded-2xl font-ui font-black text-xs uppercase tracking-widest shadow-2xl flex items-center justify-between border-2 border-white/30 active:scale-[0.98] transition-transform"
          >
            <div className="flex items-center gap-3">
              <div className="w-7 h-7 rounded-full bg-white text-[var(--brand-deep-rose)] font-black text-xs flex items-center justify-center shadow-md">
                {cart.length}
              </div>
              <div className="text-left">
                <p className="font-bold text-[9px] text-pink-100 leading-none">ORDER CART</p>
                <p className="font-black text-xs text-white tracking-wider mt-0.5">REVIEW & CHECKOUT</p>
              </div>
            </div>
            <div className="flex items-center gap-2 bg-black/25 px-3 py-1.5 rounded-xl border border-white/25">
              <span className="font-display font-black text-sm text-white">₹{subtotal.toFixed(2)}</span>
              <span className="text-amber-200 text-sm font-bold">→</span>
            </div>
          </button>
        </div>
      )}

      {/* Mobile / Portrait Tablet Slide-up Cart Drawer */}
      <AnimatePresence>
        {isMobileCartOpen && (
          <motion.div 
            initial={{ opacity: 0 }} 
            animate={{ opacity: 1 }} 
            exit={{ opacity: 0 }} 
            className="lg:hidden fixed inset-0 z-[150] bg-black/60 backdrop-blur-xs flex flex-col justify-end"
          >
            <motion.div 
              initial={{ y: "100%" }} 
              animate={{ y: 0 }} 
              exit={{ y: "100%" }} 
              transition={{ type: "spring", damping: 25, stiffness: 250 }}
              className="bg-white rounded-t-3xl max-h-[88vh] h-[88vh] flex flex-col overflow-hidden shadow-2xl border-t border-border"
            >
              <div className="p-3 bg-muted/40 border-b flex justify-between items-center px-5 shrink-0">
                <span className="font-ui text-xs font-black uppercase tracking-widest text-foreground">
                  Order Cart ({cart.length} items)
                </span>
                <button 
                  onClick={() => setIsMobileCartOpen(false)}
                  className="px-3 py-1.5 rounded-full bg-muted hover:bg-muted/80 text-foreground text-xs font-bold uppercase tracking-wider"
                >
                  ✕ Close
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-2">
                <CartPanel
                  onCheckout={() => {
                    setIsMobileCartOpen(false);
                    setIsPaymentOpen(true);
                  }}
                  onSuccess={handleCheckoutSuccess}
                />
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modals */}
      <AnimatePresence>
        {isPaymentOpen && (
          <PaymentDialog 
            onClose={() => setIsPaymentOpen(false)}
            onSuccess={handleCheckoutSuccess}
            activeBranch={activeBranch}
          />
        )}
      </AnimatePresence>

      {/* Warasiya B2B Retailer Bulk Order Modal */}
      {isBulkModalOpen && (
        <RetailerBulkOrderModal onClose={() => setIsBulkModalOpen(false)} />
      )}

      {/* Toast Alert for Barcode Scan */}
      {scannedAlert && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 z-[200] px-5 py-3 rounded-2xl bg-emerald-600 text-white font-black text-xs uppercase tracking-wider shadow-2xl flex items-center gap-2 animate-in slide-in-from-top duration-200">
          <TickCircle color="currentColor" size={18} variant="Bold" />
          <span>{scannedAlert}</span>
        </div>
      )}

      {/* Camera Barcode Scanner Modal */}
      <BarcodeScannerModal
        isOpen={isBarcodeScannerOpen}
        onClose={() => setIsBarcodeScannerOpen(false)}
        onScanSuccess={(scannedUnit) => {
          const weightNum = (() => {
            const str = String(scannedUnit.variantWeight || '').toLowerCase();
            if (str.includes('kg')) return parseFloat(str) || 1;
            if (str.includes('g')) return (parseFloat(str) || 500) / 1000;
            return 0.5;
          })();

          const barcodeTag = scannedUnit.barcode;

          addItem({
            productId: `barcode-${barcodeTag}`,
            name: scannedUnit.itemTitle,
            price: Number(scannedUnit.sellingPrice),
            basePrice: Number(scannedUnit.sellingPrice),
            quantity: 1,
            weight: weightNum,
            variant: scannedUnit.variantWeight || "500g",
            flavor: scannedUnit.flavor || undefined,
            image: scannedUnit.thumbnail || undefined,
            notes: `[BARCODE:${barcodeTag}]`,
            barcode: barcodeTag,
            inventoryUnitId: scannedUnit.id,
          } as any);

          setIsBarcodeScannerOpen(false);
          setIsMobileCartOpen(true);
          setScannedAlert(`✓ Scanned & Added: ${scannedUnit.itemTitle} (${scannedUnit.variantWeight || "500g"}) - ₹${scannedUnit.sellingPrice}`);
          setTimeout(() => setScannedAlert(null), 4000);
        }}
      />
    </div>
  )
}

