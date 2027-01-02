import * as React from "react"
import { useSession } from "next-auth/react"
import { MoneyArchive, Card, Mobile, Calendar2, Clock, Location, User, Tag, Warning2 } from "iconsax-react"
import { useCart } from "@/context/CartContext"
import { OrdersApiClient } from "@/lib/api/orders.api"
import { GoogleAddressPicker } from "@/components/home/GoogleAddressPicker"
import { isPieceOrNonWeightItem } from "@/lib/itemUtils"
import { getISTDateKey } from "@/lib/formatTime"

interface PaymentDialogProps {
  onClose: () => void
  onSuccess: (orderId: string) => void
  activeBranch?: string
}

export function PaymentDialog({ onClose, onSuccess, activeBranch = 'uma' }: PaymentDialogProps) {
  const { items: cart, subtotal, clearCart } = useCart()
  
  // Customer & Delivery State
  const [orderType, setOrderType] = React.useState<'PICKUP' | 'DELIVERY'>('PICKUP')
  const [customer, setCustomer] = React.useState({ name: '', phone: '', email: '' })
  const [address, setAddress] = React.useState({ house: '', street: '', area: '', city: 'Vadodara', pin: '', landmark: '' })
  
  // Fulfillment Time & Location (IST-accurate date)
  const actualNow = new Date()
  const todayStr = getISTDateKey(actualNow)

  // Stable idempotency key per checkout session / cart signature so retries never create duplicate POS orders
  const cartSignature = React.useMemo(
    () => cart.map(i => `${i.productId}:${i.quantity}:${i.price}:${i.variant || ''}`).join('|'),
    [cart]
  )
  const idempotencyKeyRef = React.useRef<string>('')
  React.useEffect(() => {
    const rand = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    idempotencyKeyRef.current = `pos-${rand}`
  }, [cartSignature])

  const [targetDate, setTargetDate] = React.useState<string>(todayStr)
  
  // Custom 12-hour time state
  const currentHour = actualNow.getHours()
  const currentMin = actualNow.getMinutes()
  
  // Round up to next 5 minutes
  const roundedMin = Math.ceil(currentMin / 5) * 5
  let defaultHour12 = currentHour % 12 || 12
  let defaultAmPm = currentHour >= 12 ? 'PM' : 'AM'
  let defaultMinStr = String(roundedMin % 60).padStart(2, '0')
  
  if (roundedMin >= 60) {
    const nextHour = currentHour + 1;
    defaultHour12 = nextHour % 12 || 12;
    defaultAmPm = nextHour >= 12 && nextHour < 24 ? 'PM' : 'AM';
  }

  const [selHour, setSelHour] = React.useState<string>(String(defaultHour12))
  const [selMin, setSelMin] = React.useState<string>(defaultMinStr)
  const [selAmPm, setSelAmPm] = React.useState<string>(defaultAmPm)

  // Delivery distance & pricing
  const [deliveryDistanceKm, setDeliveryDistanceKm] = React.useState<number | undefined>(undefined)
  const [deliveryLatitude, setDeliveryLatitude] = React.useState<number | null>(null)
  const [deliveryLongitude, setDeliveryLongitude] = React.useState<number | null>(null)
  const [isFarDistance, setIsFarDistance] = React.useState<boolean>(false)
  const [calculatingDistance, setCalculatingDistance] = React.useState<boolean>(false)
  
  const deliveryCharge = React.useMemo(() => {
    if (orderType !== 'DELIVERY' || deliveryDistanceKm === undefined) return 0
    if (deliveryDistanceKm <= 5) return 100
    if (deliveryDistanceKm <= 10) return 150
    return 150 + (Math.ceil(deliveryDistanceKm - 10) * 10)
  }, [orderType, deliveryDistanceKm])

  const getBranchDisplayName = (id: string) => {
    if (id === 'uma') return "Uma Char Rasta";
    if (id === 'khanderao') return "Khanderao Market";
    if (id === 'elora' || id === 'ellora') return "Ellora Park";
    if (id === 'varasiya' || id === 'warasiya' || id === 'warashiya') return "Factory Warasiya";
    return "Uma Char Rasta";
  }
  
  // Store Overrides
  const [priority, setPriority] = React.useState<'NORMAL' | 'HIGH' | 'VIP'>('NORMAL')
  const [discountType, setDiscountType] = React.useState<'NONE' | 'PERCENT' | 'FLAT'>('NONE')
  const [discountValue, setDiscountValue] = React.useState<string>('')

  // Role & Discount Validation
  const { data: session } = useSession()
  const userRole = (session?.user as any)?.role || 'SALESPERSON'
  const isSalesperson = userRole === 'SALESPERSON'
  const maxDiscountAmount = (subtotal * 0.25)
  const isDiscountExceeded = isSalesperson && (
    (discountType === 'PERCENT' && (parseFloat(discountValue) || 0) > 25) ||
    (discountType === 'FLAT' && (parseFloat(discountValue) || 0) > maxDiscountAmount)
  )

  // Payment
  const [method, setMethod] = React.useState<'CASH' | 'CARD' | 'UPI' | 'PENDING'>('CASH')
  const [paymentType, setPaymentType] = React.useState<'FULL' | 'PARTIAL'>('FULL')
  const [advanceAmount, setAdvanceAmount] = React.useState<string>('')
  
  const [isSubmitting, setIsSubmitting] = React.useState(false)
  const [checkoutError, setCheckoutError] = React.useState<string | null>(null)

  const bouquetItem = React.useMemo(() => {
    return cart.find(item => 
      item.requiredVendors?.includes('VENDOR_FLORIST') ||
      item.name?.toLowerCase().includes('bouquet') ||
      item.name?.toLowerCase().includes('rose')
    );
  }, [cart]);

  const hasBouquetInCart = Boolean(bouquetItem);

  const cakeItems = React.useMemo(() => {
    return cart.filter(item => 
      !item.requiredVendors?.includes('VENDOR_FLORIST') &&
      !item.name?.toLowerCase().includes('bouquet') &&
      !item.name?.toLowerCase().includes('rose') &&
      !item.name?.toLowerCase().includes('puff') &&
      !item.name?.toLowerCase().includes('bake')
    );
  }, [cart]);

  const hasCakeInCart = cakeItems.length > 0;
  const primaryCake = cakeItems[0] || null;

  const hasPhotoInCart = React.useMemo(() => {
    return cart.some(item => 
      item.isPhotoCake ||
      (item.requiredVendors?.includes('VENDOR_PHOTO') && !item.name?.toLowerCase().includes('bouquet')) ||
      Boolean(item.printImage)
    );
  }, [cart]);

  const hasAcrylicInCart = React.useMemo(() => {
    return cart.some(item => 
      item.requiredVendors?.includes('VENDOR_ACRYLIC') && !item.name?.toLowerCase().includes('bouquet')
    );
  }, [cart]);

  const hasFloralOnCakeInCart = React.useMemo(() => {
    return cakeItems.some(item => item.requiredVendors?.includes('VENDOR_FLORIST'));
  }, [cakeItems]);

  // Vendor Supply Assignments for Custom Designs (Photograph, Acrylic Topper, Florist on Cake)
  const [vendorSupplies, setVendorSupplies] = React.useState<{
    photo: { selected: boolean; note: string };
    acrylic: { selected: boolean; note: string };
    floral: { selected: boolean; note: string };
  }>({
    photo: { selected: hasPhotoInCart, note: hasPhotoInCart ? 'Edible Photo Print' : '' },
    acrylic: { selected: hasAcrylicInCart, note: hasAcrylicInCart ? 'Acrylic Topper' : '' },
    floral: { selected: hasFloralOnCakeInCart, note: '' },
  })

  // Synchronize when cart changes
  React.useEffect(() => {
    setVendorSupplies(prev => ({
      photo: { selected: prev.photo.selected || hasPhotoInCart, note: prev.photo.note || (hasPhotoInCart ? 'Edible Photo Print' : '') },
      acrylic: { selected: prev.acrylic.selected || hasAcrylicInCart, note: prev.acrylic.note || (hasAcrylicInCart ? 'Acrylic Topper' : '') },
      floral: { selected: prev.floral.selected || hasFloralOnCakeInCart, note: prev.floral.note },
    }));
  }, [hasPhotoInCart, hasAcrylicInCart, hasFloralOnCakeInCart]);

  // Math
  const discountAmt = discountType === 'PERCENT' 
    ? (subtotal * (parseFloat(discountValue) || 0)) / 100 
    : discountType === 'FLAT' 
      ? (parseFloat(discountValue) || 0) 
      : 0
      
  const total = Math.max(0, subtotal - discountAmt) + deliveryCharge
  const isPendingPayment = method === 'PENDING'
  const amountToPay = isPendingPayment ? 0 : (paymentType === 'FULL' ? total : (parseFloat(advanceAmount) || 0))
  const balanceDue = total - amountToPay

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])


  const handleCheckout = async () => {
    setCheckoutError(null)

    // Strict Validation: Discount Cap for Salesperson (max 25%)
    if (isDiscountExceeded) {
      const maxFlatMsg = `₹${maxDiscountAmount.toFixed(2)} (25% of ₹${subtotal.toFixed(2)})`;
      setCheckoutError(`Salesperson discount is capped at 25% maximum (${discountType === 'PERCENT' ? '25%' : maxFlatMsg}). For higher discounts, please contact Admin (Rishi Bhai).`)
      return
    }
    
    // Strict Validation: Customer Name & Phone
    if (!customer.name || customer.name.trim().length < 2) {
      setCheckoutError("Customer Full Name is required to place a POS order.")
      return
    }
    if (!customer.phone || customer.phone.replace(/\D/g, '').length !== 10) {
      setCheckoutError("Valid 10-digit Customer Phone Number is required to place a POS order.")
      return
    }

    // Strict Validation: Delivery Address
    if (orderType === 'DELIVERY') {
      if (!address.house || !address.house.trim()) {
        setCheckoutError("House / Flat No. is required for Home Delivery orders.")
        return
      }
      if (!address.street || !address.street.trim()) {
        setCheckoutError("Delivery Location / Street address is required for Home Delivery orders.")
        return
      }
    }

    setIsSubmitting(true)
    
    try {
      // Convert 12-hour format back to 24-hour for the date object
      let h24 = parseInt(selHour, 10);
      if (selAmPm === 'PM' && h24 !== 12) h24 += 12;
      if (selAmPm === 'AM' && h24 === 12) h24 = 0;
      
      const targetTimeStr = `${String(h24).padStart(2, '0')}:${selMin}:00`;
      const finalTargetDate = new Date(`${targetDate}T${targetTimeStr}`)
      
      // Hard block: never allow a past time to be submitted
      if (finalTargetDate.getTime() < Date.now() - 60000) { // 1 min grace
        setCheckoutError(`Cannot place an order for a past time (${selHour}:${selMin} ${selAmPm}). Please select a future time.`)
        setIsSubmitting(false)
        return
      }

      // Validate PARTIAL payment amount bounds (not applicable when Pending / Pay Later is selected)
      if (!isPendingPayment && paymentType === 'PARTIAL' && (amountToPay <= 0 || amountToPay > total)) {
        setCheckoutError(`Advance amount must be between ₹1 and ₹${total.toFixed(2)}.`)
        setIsSubmitting(false)
        return
      }

      const finalTargetISO = finalTargetDate.toISOString()

      const hasB2bItems = cart.some(i => i.productId.startsWith('b2b-'));

      const payload = {
        idempotencyKey: idempotencyKeyRef.current || `pos-${Date.now()}`,
        customerId: 'walk-in',
        customerName: customer.name.trim(),
        customerPhone: customer.phone.trim(),
        items: cart.map(item => {
          const itemBasePrice = Number(item.basePrice || item.price);
          const itemSellingPrice = Number(item.price);
          const isDiscounted = itemBasePrice > itemSellingPrice;
          const isExplicitlyEdited = item.basePrice !== undefined && itemSellingPrice !== itemBasePrice;
          const discountGiven = isDiscounted ? (itemBasePrice - itemSellingPrice) : 0;

          let itemNotes = item.notes || '';
          if (isDiscounted && !itemNotes.includes('[MRP:')) {
            itemNotes = [itemNotes, `[MRP:₹${itemBasePrice}]`, `[DISC:-₹${discountGiven}]`].filter(Boolean).join(' ');
          }

          return {
            productId: item.productId,
            name: item.name,
            quantity: item.quantity,
            weight: (() => {
              if (isPieceOrNonWeightItem(item)) return 0;
              const w = item.variant || item.weight || "1kg";
              if (typeof w === 'number') return w;
              const str = String(w).toLowerCase();
              if (str.includes('kg')) return parseFloat(str) || 1;
              if (str.includes('g')) return (parseFloat(str) || 1000) / 1000;
              return parseFloat(str) || 1;
            })(),
            flavor: (() => {
              if (isPieceOrNonWeightItem(item)) return undefined;
              if (item.flavor === 'Regular' || !item.flavor) return undefined;
              return item.flavor || undefined;
            })(),
            messageOnCake: item.messageOnCake,
            // Only pass overridePrice when staff explicitly edited the item price; let backend enforce authoritative barcode/brownie prices otherwise
            overridePrice: isExplicitlyEdited ? itemSellingPrice : undefined,
            isPriceOverridden: isExplicitlyEdited || undefined,
            frontendPrice: itemSellingPrice,
            basePrice: itemBasePrice,
            designId: item.designId || (item.productId.startsWith('custom-') ? item.productId : undefined),
            designName: item.designName || ((item.productId.startsWith('custom-') || item.productId.startsWith('b2b-')) ? item.name : undefined),
            designCode: item.designCode,
            designImageUrl: item.designImageUrl,
            shape: item.shape,
            notes: itemNotes,
            barcode: (item as any).barcode || (item.notes && item.notes.match(/(?:\[BARCODE:|Barcode:\s*)([A-Z0-9-]+)/i)?.[1]) || undefined,
            inventoryUnitId: (item as any).inventoryUnitId,
            boxCount: item.boxCount,
            referenceImages: item.referenceImages,
            printImage: item.printImage,
            requiredVendors: item.requiredVendors,
          };
        }),
        payments: isPendingPayment
          ? []
          : [
              {
                method,
                amount: amountToPay
              }
            ],
        paymentType: isPendingPayment ? 'PENDING' : paymentType,
        targetDate: finalTargetISO,
        branchId: hasB2bItems ? 'varasiya' : activeBranch,
        deliveryType: orderType,
        address: orderType === 'DELIVERY' ? address : undefined,
        deliveryDistanceKm: orderType === 'DELIVERY' ? deliveryDistanceKm : undefined,
        isFarDistance: orderType === 'DELIVERY' ? isFarDistance : undefined,
        isPriority: priority !== 'NORMAL',
        // Do NOT add builtInDiscount here — item-level discounts are already reflected in itemSellingPrice
        overrideDiscount: discountAmt > 0 ? discountAmt : undefined,
        vendorAssignments: {
          photoVendorRequired: vendorSupplies.photo.selected ? (vendorSupplies.photo.note || 'Photo Print Required') : null,
          acrylicVendorRequired: vendorSupplies.acrylic.selected ? (vendorSupplies.acrylic.note || 'Acrylic Topper Required') : null,
          floralVendorRequired: vendorSupplies.floral.selected ? (vendorSupplies.floral.note || 'Fresh Flowers Required') : null,
        },
      }

      const res = await fetch('/api/v1/pos/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })

      if (!res.ok) {
        let errMsg = `Server error (${res.status})`
        try {
          const errData = await res.json()
          errMsg = errData.error?.message || errData.message || errData.error || errMsg
        } catch {}
        // DO NOT generate a fake order ID.
        // DO NOT clear the cart.
        // DO NOT navigate away.
        setCheckoutError(errMsg)
        return
      }

      const data = await res.json()
      if (!data.orderId) {
        setCheckoutError('Order was not confirmed — no order ID returned. Please retry or call the manager.')
        return
      }

      // Only clear cart and navigate on confirmed success with a real order
      clearCart()
      onSuccess(data.orderNumber || data.orderId)
    } catch (err: any) {
      console.error('[POS] Checkout network error:', err)
      // DO NOT silently succeed — DO NOT take payment without confirmation
      setCheckoutError(
        'Cannot reach the server. Check your internet connection and retry. ' +
        'Do NOT take payment until this order is confirmed.'
      )
    } finally {
      setIsSubmitting(false)
    }
  }


  // Ensure targetTime is valid after changing dates


  return (
    <div className="fixed inset-0 z-[200] bg-background/80 backdrop-blur-md flex items-center justify-center p-4 md:p-8">
      <div className="bg-white w-full max-w-5xl rounded-[2.5rem] border border-border/50 shadow-[0_32px_64px_-12px_rgba(74,59,53,0.15)] overflow-hidden flex flex-col h-full max-h-[90vh] animate-in fade-in zoom-in-95 duration-300">
        
        {/* Header */}
        <div className="p-6 md:p-8 border-b border-border/40 bg-[#FCF9F2] flex items-center justify-between shrink-0">
          <div>
            <span className="text-[10px] font-sans font-bold text-primary tracking-[0.3em] uppercase block mb-1">POS Checkout</span>
            <h2 className="text-3xl font-black font-serif text-foreground leading-tight">Complete Order</h2>
          </div>
          <button onClick={onClose} className="px-5 py-2.5 rounded-full bg-white text-[10px] font-bold uppercase tracking-widest hover:bg-secondary/10 transition-colors shadow-sm">
            Cancel (Esc)
          </button>
        </div>
        
        {/* Scrollable Content Area */}
        <div className="flex-1 overflow-y-auto p-6 md:p-8 pb-32 md:pb-8">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-12">
            
            {/* LEFT COLUMN: Customer & Order Details */}
            <div className="space-y-10">
              
              {/* Type & Date */}
              <div className="space-y-6">
                <div className="flex items-center gap-4 border-b border-border/40 pb-4">
                  <button onClick={() => setOrderType('PICKUP')} className={`flex-1 py-3 text-xs font-bold uppercase tracking-widest rounded-full transition-all ${orderType === 'PICKUP' ? 'bg-foreground text-background' : 'bg-secondary/5 text-foreground/50 hover:bg-secondary/10'}`}>Store Pickup</button>
                  <button onClick={() => setOrderType('DELIVERY')} className={`flex-1 py-3 text-xs font-bold uppercase tracking-widest rounded-full transition-all ${orderType === 'DELIVERY' ? 'bg-foreground text-background' : 'bg-secondary/5 text-foreground/50 hover:bg-secondary/10'}`}>Home Delivery</button>
                </div>
                
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
                  <div className="space-y-2">
                    <label className="text-[10px] font-bold text-foreground/50 uppercase tracking-widest flex items-center gap-1"><Calendar2 color="currentColor" className="w-3 h-3"/> Target Date</label>
                    <input type="date" min={todayStr} value={targetDate} onChange={e => setTargetDate(e.target.value)} className="w-full bg-secondary/5 border-0 border-b-2 border-border/40 focus:border-primary focus:ring-0 px-3 py-3 font-serif text-lg transition-colors rounded-t-lg" />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-bold text-foreground/50 uppercase tracking-widest flex items-center gap-1"><Clock color="currentColor" className="w-3 h-3"/> Target Time</label>
                    <div className="flex gap-2">
                      <select 
                        value={selHour} 
                        onChange={e => setSelHour(e.target.value)}
                        className="flex-1 bg-secondary/5 border-0 border-b-2 border-border/40 focus:border-primary focus:ring-0 px-2 py-3 font-serif text-lg transition-colors rounded-t-lg appearance-none text-center"
                      >
                        {[...Array(12)].map((_, i) => (
                          <option key={i+1} value={i+1}>{i+1}</option>
                        ))}
                      </select>
                      <span className="text-xl font-serif font-bold self-center">:</span>
                      <select 
                        value={selMin} 
                        onChange={e => setSelMin(e.target.value)}
                        className="flex-1 bg-secondary/5 border-0 border-b-2 border-border/40 focus:border-primary focus:ring-0 px-2 py-3 font-serif text-lg transition-colors rounded-t-lg appearance-none text-center"
                      >
                        {['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'].map(m => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                      <select 
                        value={selAmPm} 
                        onChange={e => setSelAmPm(e.target.value)}
                        className="flex-1 bg-secondary/5 border-0 border-b-2 border-border/40 focus:border-primary focus:ring-0 px-2 py-3 font-serif text-lg transition-colors rounded-t-lg appearance-none text-center font-bold"
                      >
                        <option value="AM">AM</option>
                        <option value="PM">PM</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>

              {/* Customer Info */}
              <div className="space-y-6">
                <div className="flex items-center justify-between gap-2 border-b border-border/40 pb-2">
                  <h3 className="font-serif text-xl font-bold flex items-center gap-2"><User color="currentColor" className="w-5 h-5 text-primary"/> Customer Details</h3>
                  {orderType === 'PICKUP' && (
                    <button
                      type="button"
                      onClick={() => {
                        setCustomer({ name: 'Walk-in Customer', phone: '9999999999', email: '' });
                        setCheckoutError(null);
                      }}
                      className="px-3 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold uppercase tracking-wider hover:bg-emerald-100 transition-colors"
                    >
                      ⚡ Walk-in Quick Sale
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold text-foreground/50 uppercase tracking-widest">Full Name *</label>
                    <input type="text" value={customer.name} onChange={e => setCustomer({...customer, name: e.target.value})} className="w-full bg-transparent border-0 border-b-2 border-border/40 focus:border-primary focus:ring-0 px-0 py-2 text-lg font-serif transition-colors placeholder:text-foreground/20" placeholder="e.g. Rahul Patel" />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold text-foreground/50 uppercase tracking-widest">Phone Number (10 digits) *</label>
                    <input type="tel" value={customer.phone} onChange={e => {
                      const val = e.target.value.replace(/\D/g, '').slice(0, 10);
                      setCustomer({...customer, phone: val});
                    }} className="w-full bg-transparent border-0 border-b-2 border-border/40 focus:border-primary focus:ring-0 px-0 py-2 text-lg font-serif transition-colors placeholder:text-foreground/20" placeholder="9876543210" />
                  </div>
                </div>
              </div>

              {/* Address (If Delivery) */}
              {orderType === 'DELIVERY' && (
                <div className="space-y-6 animate-in slide-in-from-top-4 fade-in duration-300">
                  <h3 className="font-serif text-xl font-bold border-b border-border/40 pb-2 flex items-center gap-2"><Location color="currentColor" className="w-5 h-5 text-primary"/> Delivery Address</h3>
                  
                  <div className="space-y-4 relative z-50">
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-foreground/50 uppercase tracking-widest">House / Flat No. *</label>
                      <input type="text" value={address.house} onChange={e => setAddress({...address, house: e.target.value})} className="w-full bg-transparent border-0 border-b-2 border-border/40 focus:border-primary focus:ring-0 px-0 py-2 text-lg font-serif transition-colors" />
                    </div>
                    
                    <div className="pt-2 relative z-50">
                      <GoogleAddressPicker
                        onAddressChange={(addr) => setAddress({ ...address, street: addr })}
                        onDistancesCalculated={(distances, error) => {
                          if (error) {
                            setCheckoutError(`Distance Error: ${error}`)
                          } else {
                            const targetName = getBranchDisplayName(activeBranch);
                            const matched = distances.find(d => 
                              d.branch.toLowerCase().includes(targetName.toLowerCase()) || 
                              targetName.toLowerCase().includes(d.branch.toLowerCase())
                            );
                            const dist = matched ? matched.distanceKm : (distances[0]?.distanceKm || 0);
                            setDeliveryDistanceKm(dist);
                            setIsFarDistance(dist > 15);
                          }
                        }}
                        onCalculating={(isCalculating) => {
                          setCalculatingDistance(isCalculating)
                        }}
                        onLocationSelected={(lat, lng) => {
                          setDeliveryLatitude(lat)
                          setDeliveryLongitude(lng)
                        }}
                      />
                    </div>
                    
                    {calculatingDistance && (
                      <p className="text-sm text-foreground/50 animate-pulse">Calculating delivery distance from {getBranchDisplayName(activeBranch)}...</p>
                    )}
                    
                    {!calculatingDistance && deliveryDistanceKm !== undefined && (
                      <div className="pt-2 bg-emerald-50 p-4 rounded-xl border border-emerald-100 flex items-center justify-between">
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-widest text-emerald-800">Calculated Distance</p>
                          <p className="font-serif text-lg text-emerald-950 font-bold">{deliveryDistanceKm} km</p>
                          <p className="text-[9px] font-bold uppercase tracking-widest text-emerald-600/70">From {getBranchDisplayName(activeBranch)}</p>
                        </div>
                        <div className="text-right">
                          <p className="text-[10px] font-bold uppercase tracking-widest text-emerald-800">Delivery Charge</p>
                          <p className="font-serif text-2xl text-emerald-600 font-black">₹{deliveryCharge}</p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Custom Design Vendor Supplies & Dispatch */}
              <div className="space-y-4 pt-2 border-t border-border/20">
                {/* 1. If a Bouquet is in the Cart, show explicit Auto-Dispatched Banner */}
                {hasBouquetInCart && (
                  <div className="p-4 rounded-2xl border-2 border-emerald-500 bg-emerald-50/80 shadow-xs flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="text-2xl">💐</span>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-serif font-bold text-sm text-emerald-950">
                            {bouquetItem?.name || "Fresh Floral Bouquet"}
                          </span>
                          <span className="text-[9px] font-black uppercase tracking-wider bg-emerald-700 text-white px-2 py-0.5 rounded-full">
                            Auto-Assigned
                          </span>
                        </div>
                        <p className="text-xs text-emerald-800 mt-0.5">
                          Dispatched directly to partner florist <strong>Vikas Bhai (9558951977)</strong> upon checkout.
                        </p>
                      </div>
                    </div>
                    <div className="w-6 h-6 rounded-full bg-emerald-600 text-white flex items-center justify-center text-xs font-bold shrink-0">
                      ✓
                    </div>
                  </div>
                )}

                {/* 2. Cake Design Supplies (Photo, Acrylic, Fresh Flowers ON Cake) */}
                {hasCakeInCart && (
                  <>
                    <h3 className="font-serif text-xl font-bold pb-1 flex items-center justify-between">
                      <span className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-[var(--brand-deep-rose)]"></span>
                        {hasBouquetInCart 
                          ? `Supplies for Cake: ${primaryCake?.name || 'Design Cake'}` 
                          : "Design Supplies & Vendor Dispatch"}
                      </span>
                      <span className="text-[10px] font-sans font-semibold uppercase tracking-widest text-[var(--brand-deep-rose)] bg-rose-50 px-2.5 py-1 rounded-full">
                        {hasBouquetInCart ? "Cake Supplies" : "1-Tap Assign"}
                      </span>
                    </h3>
                    <p className="text-xs font-serif italic text-muted-foreground leading-relaxed">
                      {hasBouquetInCart 
                        ? "Select any additional supplies needed specifically for the cake (the bouquet is already auto-assigned to Vikas Bhai above)."
                        : "Tap to assign required custom components. Automatically flags order for Vendor Dispatch."}
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                      {/* Edible Print Partner */}
                      <div 
                        onClick={() => setVendorSupplies(prev => ({ ...prev, photo: { ...prev.photo, selected: !prev.photo.selected } }))}
                        className={`p-4 rounded-2xl border-2 transition-all cursor-pointer select-none flex flex-col justify-between shadow-xs hover:shadow-md ${
                          vendorSupplies.photo.selected 
                            ? 'bg-rose-50/80 border-[var(--brand-deep-rose)] text-[var(--brand-deep-rose)]' 
                            : 'bg-white border-border/50 text-foreground/80 hover:border-[var(--brand-deep-rose)]/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className="text-xl">🖼️</span>
                          <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black border transition-colors ${vendorSupplies.photo.selected ? 'bg-[var(--brand-deep-rose)] border-[var(--brand-deep-rose)] text-white' : 'border-gray-300 bg-gray-50 text-transparent'}`}>✓</span>
                        </div>
                        <div>
                          <span className="font-serif font-bold text-xs block leading-tight">Photograph / Edible Print</span>
                          <span className="font-ui text-[9px] font-extrabold uppercase tracking-wider text-[var(--brand-deep-rose)]/80 block mt-1">Edible Print Partner</span>
                        </div>
                        {vendorSupplies.photo.selected && (
                          <input 
                            type="text"
                            onClick={e => e.stopPropagation()}
                            value={vendorSupplies.photo.note}
                            onChange={e => setVendorSupplies(prev => ({ ...prev, photo: { ...prev.photo, note: e.target.value } }))}
                            placeholder="e.g. Photo on WhatsApp"
                            className="mt-3 text-[11px] font-sans bg-white border border-rose-300 rounded-lg px-2.5 py-1.5 text-foreground focus:outline-none focus:border-[var(--brand-deep-rose)] w-full shadow-inner placeholder:text-muted-foreground/60"
                          />
                        )}
                      </div>

                      {/* Acrylic Topper Vendor */}
                      <div 
                        onClick={() => setVendorSupplies(prev => ({ ...prev, acrylic: { ...prev.acrylic, selected: !prev.acrylic.selected } }))}
                        className={`p-4 rounded-2xl border-2 transition-all cursor-pointer select-none flex flex-col justify-between shadow-xs hover:shadow-md ${
                          vendorSupplies.acrylic.selected 
                            ? 'bg-amber-50/80 border-amber-500 text-amber-950' 
                            : 'bg-white border-border/50 text-foreground/80 hover:border-amber-400'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className="text-xl">✨</span>
                          <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black border transition-colors ${vendorSupplies.acrylic.selected ? 'bg-amber-500 border-amber-500 text-white' : 'border-gray-300 bg-gray-50 text-transparent'}`}>✓</span>
                        </div>
                        <div>
                          <span className="font-serif font-bold text-xs block leading-tight">Acrylic Topper / Name Tag</span>
                          <span className="font-ui text-[9px] font-extrabold uppercase tracking-wider text-amber-600 block mt-1">Laser Cut Vendor</span>
                        </div>
                        {vendorSupplies.acrylic.selected && (
                          <textarea
                            rows={2}
                            onClick={e => e.stopPropagation()}
                            value={vendorSupplies.acrylic.note}
                            onChange={e => setVendorSupplies(prev => ({ ...prev, acrylic: { ...prev.acrylic, note: e.target.value } }))}
                            placeholder="e.g. 'Happy 25th Anniversary' — press Enter for new line"
                            className="mt-3 text-[11px] font-sans bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 text-foreground focus:outline-none focus:border-amber-600 w-full shadow-inner placeholder:text-muted-foreground/60 resize-none"
                          />
                        )}
                      </div>

                      {/* Floral Vendor for Cake Decor */}
                      <div 
                        onClick={() => setVendorSupplies(prev => ({ ...prev, floral: { ...prev.floral, selected: !prev.floral.selected } }))}
                        className={`p-4 rounded-2xl border-2 transition-all cursor-pointer select-none flex flex-col justify-between shadow-xs hover:shadow-md ${
                          vendorSupplies.floral.selected 
                            ? 'bg-emerald-50/80 border-emerald-600 text-emerald-950' 
                            : 'bg-white border-border/50 text-foreground/80 hover:border-emerald-500'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className="text-xl">🌸</span>
                          <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black border transition-colors ${vendorSupplies.floral.selected ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-gray-300 bg-gray-50 text-transparent'}`}>✓</span>
                        </div>
                        <div>
                          <span className="font-serif font-bold text-xs block leading-tight">
                            {hasBouquetInCart ? 'Fresh Flowers on Cake' : 'Fresh Floral Arrangement'}
                          </span>
                          <span className="font-ui text-[9px] font-extrabold uppercase tracking-wider text-emerald-600 block mt-1">
                            {hasBouquetInCart ? 'Florist (For Cake Decor)' : 'Florist Partner'}
                          </span>
                        </div>
                        {vendorSupplies.floral.selected && (
                          <textarea
                            rows={2}
                            onClick={e => e.stopPropagation()}
                            value={vendorSupplies.floral.note}
                            onChange={e => setVendorSupplies(prev => ({ ...prev, floral: { ...prev.floral, note: e.target.value } }))}
                            placeholder="e.g. Red roses & baby breath on cake tiers — press Enter for new line"
                            className="mt-3 text-[11px] font-sans bg-white border border-emerald-300 rounded-lg px-2.5 py-1.5 text-foreground focus:outline-none focus:border-emerald-600 w-full shadow-inner placeholder:text-muted-foreground/60 resize-none"
                          />
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* RIGHT COLUMN: Overrides, Discounts & Payment */}
            <div className="bg-secondary/5 rounded-[2rem] p-6 md:p-8 border border-secondary/10 flex flex-col gap-8">
              
              {/* Internal Overrides */}
              <div className="space-y-4">
                <h3 className="text-[10px] font-bold text-secondary uppercase tracking-[0.2em] flex items-center gap-2"><Warning2 color="currentColor" className="w-3 h-3"/> POS Overrides</h3>
                
                {/* Priority */}
                <div className="flex bg-white rounded-full p-1 border border-border/40 shadow-sm">
                  {['NORMAL', 'HIGH', 'VIP'].map(p => (
                    <button 
                      key={p} 
                      onClick={() => setPriority(p as any)} 
                      className={`flex-1 py-2 text-[10px] font-bold tracking-widest rounded-full transition-all ${priority === p ? 'bg-foreground text-background' : 'text-foreground/50 hover:bg-secondary/10'}`}
                    >
                      {p}
                    </button>
                  ))}
                </div>

                {/* Discount */}
                <div className={`space-y-3 bg-white p-4 rounded-2xl border transition-colors shadow-sm ${isDiscountExceeded ? 'border-amber-400 bg-amber-50/40' : 'border-border/40'}`}>
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[10px] font-bold text-foreground/50 uppercase tracking-widest flex items-center gap-1"><Tag color="currentColor" className="w-3 h-3"/> Discount</label>
                      {isSalesperson && (
                        <span className="text-[9px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-md">Max 25% (Sales)</span>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <button type="button" onClick={() => { setDiscountType('NONE'); setDiscountValue(''); }} className={`py-2 text-[10px] font-bold rounded-xl transition-all ${discountType === 'NONE' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-secondary/10 text-foreground/70'}`}>NONE</button>
                      <button type="button" onClick={() => setDiscountType('PERCENT')} className={`py-2 text-[10px] font-bold rounded-xl transition-all ${discountType === 'PERCENT' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-secondary/10 text-foreground/70'}`}>% OFF</button>
                      <button type="button" onClick={() => setDiscountType('FLAT')} className={`py-2 text-[10px] font-bold rounded-xl transition-all ${discountType === 'FLAT' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-secondary/10 text-foreground/70'}`}>₹ OFF</button>
                    </div>
                  </div>
                  {discountType !== 'NONE' && (
                    <div className="relative w-full animate-in fade-in">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-serif font-black text-lg text-foreground/60 pointer-events-none">
                        {discountType === 'PERCENT' ? '%' : '₹'}
                      </span>
                      <input 
                        type="number" 
                        inputMode="decimal"
                        min="0"
                        max={discountType === 'PERCENT' ? (isSalesperson ? 25 : 100) : (isSalesperson ? maxDiscountAmount : undefined)} 
                        value={discountValue} 
                        onChange={e => setDiscountValue(e.target.value)} 
                        placeholder={discountType === 'PERCENT' ? (isSalesperson ? 'Enter % (Max 25)' : 'Enter %') : `Enter ₹ (Max ₹${maxDiscountAmount.toFixed(0)})`} 
                        className={`w-full bg-secondary/5 border-2 rounded-xl pl-9 pr-4 py-2.5 font-serif text-xl font-black tabular-nums focus:outline-none ${isDiscountExceeded ? 'border-amber-600 text-amber-900 bg-amber-100/50' : 'border-primary/40 focus:border-primary text-foreground'}`} 
                      />
                    </div>
                  )}
                  {isDiscountExceeded && (
                    <div className="text-[10px] font-bold text-amber-900 bg-amber-100 border border-amber-300 p-2.5 rounded-xl flex items-start gap-1.5 animate-in fade-in">
                      <Warning2 color="currentColor" className="w-4 h-4 shrink-0 text-amber-700 mt-0.5" />
                      <span>Salesperson discount is capped at 25% max ({discountType === 'PERCENT' ? '25%' : `₹${maxDiscountAmount.toFixed(2)}`}). For higher discounts, please contact Admin (Rishi Bhai).</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Payment Split (hidden when Pending / Pay Later is selected) */}
              {!isPendingPayment && (
                <div className="space-y-4">
                  <div className="flex bg-white rounded-full p-1 border border-border/40 shadow-sm">
                    <button type="button" onClick={() => setPaymentType('FULL')} className={`flex-1 py-3 text-[10px] font-bold uppercase tracking-widest rounded-full transition-all ${paymentType === 'FULL' ? 'bg-primary text-primary-foreground' : 'text-foreground/50 hover:bg-secondary/10'}`}>Full Payment</button>
                    <button type="button" onClick={() => setPaymentType('PARTIAL')} className={`flex-1 py-3 text-[10px] font-bold uppercase tracking-widest rounded-full transition-all ${paymentType === 'PARTIAL' ? 'bg-primary text-primary-foreground' : 'text-foreground/50 hover:bg-secondary/10'}`}>Advance Payment</button>
                  </div>
                  
                  {paymentType === 'PARTIAL' && (
                    <div className="bg-white p-6 rounded-2xl border border-border/40 shadow-sm flex items-center justify-between animate-in slide-in-from-top-4 fade-in">
                      <span className="text-xs font-bold uppercase tracking-widest text-foreground/60">Advance Amt:</span>
                      <div className="relative w-40">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground font-serif text-2xl">₹</span>
                        <input type="number" autoFocus min="0" max={total} value={advanceAmount} onChange={e => setAdvanceAmount(e.target.value)} className="w-full pl-8 pr-3 py-2 bg-secondary/5 border-0 border-b-2 border-primary focus:ring-0 text-right font-serif text-3xl font-black rounded-t-lg" placeholder="0" />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Payment Method: Cash / UPI / Pending / Card */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <button type="button" onClick={() => setMethod('CASH')} className={`flex flex-col items-center justify-center gap-2 p-3.5 rounded-2xl border-2 transition-all cursor-pointer ${method === 'CASH' ? 'border-primary bg-primary/10 text-primary shadow-sm' : 'border-white bg-white hover:bg-secondary/5 text-foreground/50'}`}>
                  <MoneyArchive color="currentColor" className="w-6 h-6" /> <span className="font-bold text-[10px] uppercase tracking-widest">Cash</span>
                </button>
                <button type="button" onClick={() => setMethod('UPI')} className={`flex flex-col items-center justify-center gap-2 p-3.5 rounded-2xl border-2 transition-all cursor-pointer ${method === 'UPI' ? 'border-primary bg-primary/10 text-primary shadow-sm' : 'border-white bg-white hover:bg-secondary/5 text-foreground/50'}`}>
                  <Mobile color="currentColor" className="w-6 h-6" /> <span className="font-bold text-[10px] uppercase tracking-widest">UPI</span>
                </button>
                <button type="button" onClick={() => setMethod('PENDING')} className={`flex flex-col items-center justify-center gap-2 p-3.5 rounded-2xl border-2 transition-all cursor-pointer ${method === 'PENDING' ? 'border-amber-600 bg-amber-50 text-amber-800 shadow-sm' : 'border-white bg-white hover:bg-amber-50/60 text-foreground/50'}`}>
                  <Clock color="currentColor" className="w-6 h-6" /> <span className="font-bold text-[10px] uppercase tracking-widest">Pending</span>
                </button>
                <button type="button" onClick={() => setMethod('CARD')} className={`flex flex-col items-center justify-center gap-2 p-3.5 rounded-2xl border-2 transition-all cursor-pointer ${method === 'CARD' ? 'border-primary bg-primary/10 text-primary shadow-sm' : 'border-white bg-white hover:bg-secondary/5 text-foreground/50'}`}>
                  <Card color="currentColor" className="w-6 h-6" /> <span className="font-bold text-[10px] uppercase tracking-widest">Card</span>
                </button>
              </div>

              {/* Pending Payment Notice */}
              {isPendingPayment && (
                <div className="bg-amber-50 border-2 border-amber-300 p-4 rounded-2xl text-amber-950 space-y-1 animate-in fade-in">
                  <p className="font-black text-xs uppercase tracking-wider flex items-center gap-1.5">
                    <Clock color="currentColor" className="w-4 h-4 text-amber-700" /> Payment Pending (Pay Later)
                  </p>
                  <p className="text-xs font-medium text-amber-900/80">
                    ₹0 collected now. Full balance of <strong>₹{total.toFixed(2)}</strong> will be tracked under Pending Payments in Sales &amp; Admin.
                  </p>
                </div>
              )}

              {/* UPI QR Scanner Card */}
              {method === 'UPI' && (
                <div className="bg-gradient-to-b from-sky-50 to-blue-50/80 border-2 border-sky-300 p-4 rounded-2xl space-y-3 shadow-md animate-in fade-in zoom-in-95 duration-200">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Mobile color="currentColor" className="w-4 h-4 text-sky-700" />
                      <span className="font-black text-[11px] uppercase tracking-wider text-sky-900">Scan Paytm UPI QR</span>
                    </div>
                    <span className="text-[9px] font-black bg-sky-200 text-sky-900 px-2 py-0.5 rounded-full">GOPAL BAKERY</span>
                  </div>

                  <div className="bg-white p-3 rounded-xl border border-sky-200 shadow-sm flex flex-col items-center text-center space-y-2">
                    <div className="w-56 max-h-80 relative rounded-lg overflow-hidden border border-gray-200 bg-white shadow-inner flex items-center justify-center p-1">
                      <img 
                        src="/images/gopal_bakery_upi_qr.jpg" 
                        alt="Gopal Bakery Paytm UPI QR Code" 
                        className="w-full h-auto max-h-72 object-contain"
                      />
                    </div>
                    <div className="text-xs font-bold text-gray-800">
                      Collect: <span className="text-xl font-black text-emerald-600">₹{amountToPay.toFixed(2)}</span>
                    </div>
                    <div className="text-[9px] font-mono font-bold text-gray-600 bg-gray-100 px-2.5 py-1 rounded-md border border-gray-200">
                      UPI ID: paytmqr69rnay@ptys | 9712632132
                    </div>
                  </div>
                </div>
              )}

              {/* Math Summary */}
              <div className="mt-auto space-y-3 pt-6 border-t border-border/20">
                <div className="flex justify-between text-sm font-serif"><span className="text-foreground/60">Subtotal</span><span>₹{subtotal.toFixed(2)}</span></div>
                {deliveryCharge > 0 && <div className="flex justify-between text-sm font-serif text-emerald-600"><span>Delivery Charge</span><span>+₹{deliveryCharge.toFixed(2)}</span></div>}
                {discountAmt > 0 && <div className="flex justify-between text-sm font-serif text-emerald-600"><span>Discount</span><span>-₹{discountAmt.toFixed(2)}</span></div>}
                <div className="flex justify-between text-2xl font-serif font-black pt-2 border-t border-border/40">
                  <span>Total</span><span>₹{total.toFixed(2)}</span>
                </div>
                {(isPendingPayment || paymentType === 'PARTIAL') && (
                  <div className="flex justify-between text-lg font-serif font-bold text-rose-600 bg-rose-50 p-3 rounded-xl border border-rose-100 mt-2">
                    <span>Balance Due Later</span><span>₹{balanceDue.toFixed(2)}</span>
                  </div>
                )}
              </div>

            </div>
          </div>
        </div>

        {/* Checkout Error Banner — shown when API fails */}
        {checkoutError && (
          <div className="mx-6 md:mx-8 mb-0 p-4 bg-rose-50 border-2 border-rose-500 rounded-2xl flex items-start gap-3">
            <Warning2 color="currentColor" className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-black text-rose-900 text-sm uppercase tracking-wide">Order Not Saved</p>
              <p className="font-bold text-rose-700 text-xs mt-1 leading-relaxed">{checkoutError}</p>
            </div>
            <button onClick={() => setCheckoutError(null)} className="text-rose-400 hover:text-rose-600 font-bold text-lg leading-none shrink-0">X</button>
          </div>
        )}

        {/* Footer Actions */}
        <div className="p-6 md:p-8 border-t border-border/40 bg-white flex justify-end gap-4 shrink-0">
          <button onClick={handleCheckout} disabled={isSubmitting || (!isPendingPayment && paymentType === 'PARTIAL' && amountToPay <= 0)} className={`w-full md:w-auto px-12 py-4 rounded-full text-xs font-bold uppercase tracking-widest transition-all shadow-lg hover:shadow-xl hover:-translate-y-1 disabled:opacity-50 disabled:pointer-events-none cursor-pointer ${isPendingPayment ? 'bg-amber-600 hover:bg-amber-700 text-white' : 'bg-foreground text-background hover:bg-primary'}`}>
            {isSubmitting
              ? 'Saving Order...'
              : isPendingPayment
              ? (checkoutError ? 'Retry - Place Order (Pending)' : 'Place Order (Payment Pending)')
              : checkoutError
              ? `Retry - Accept ₹${amountToPay.toFixed(2)}`
              : `Accept ₹${amountToPay.toFixed(2)}`}
          </button>
        </div>


      </div>
    </div>
  )
}
