"use client"

import * as React from "react"
import { useCart } from "@/context/CartContext"
import { Box, CloseCircle, Add, Minus, Trash, TickCircle, ArrowLeft, ArrowRight, SearchNormal1 } from "iconsax-react"
import { getHotBakeGroup } from "@/lib/hotBakesGroups"

const HOT_BAKES_CATEGORY_ID = "cmuts899k0000ygu3pigymkyy"

interface Retailer {
  id: string
  name: string
  contact: string
  creditLimit: string
  tier: "Gold" | "Platinum" | "Standard" | "Custom"
}

const WARASIYA_RETAILER_NAMES: string[] = [
  "Toum",
  "Katariya Maharaj",
  "Janta Bakery",
  "Makarpura",
  "Sai Caterers",
  "RK Cloud Kitchen",
  "Nilesh",
  "C.P.M. School",
  "Zam Zam",
  "Pyau",
  "Ambika Center",
  "Waffle",
  "Dairy Waffly",
  "Gayatri Caterers",
  "Parul New",
  "Sumandeep",
  "Mahaveer Hall",
  "Parul",
  "Indian Touch",
  "Uma (Waffly)",
  "Maa Caterers",
  "Urmi (Catering)",
  "Kailash Caterers",
  "Mukesh Maharaj",
  "Golden Bread",
  "Honey Bee",
  "Fortune Foods",
  "Baroda Banquets (Lalubhai)",
  "Baroda Caterers (Divya)",
  "Vinit Cake Shop",
  "Twinkle Caterers",
  "Narsvadi",
  "Savli",
  "Manjusar",
  "Godhra",
  "Tandeja (Rubel)",
]

const DEFAULT_RETAILERS: Retailer[] = WARASIYA_RETAILER_NAMES.map((name, idx) => ({
  id: `war-ret-${String(idx + 1).padStart(2, "0")}`,
  name,
  contact: "",
  creditLimit: "As per account",
  tier: "Standard",
}))

interface HotBakeB2BProduct {
  id: string
  name: string
  category: string
  size: string
  mrp: number
  wholesalePrice: number
  stock: number | null
}

interface RetailerBulkOrderModalProps {
  onClose: () => void
}

const TIER_COLORS: Record<string, string> = {
  Platinum: "bg-purple-100 text-purple-700 border-purple-200",
  Gold: "bg-amber-100 text-amber-700 border-amber-200",
  Standard: "bg-blue-100 text-blue-700 border-blue-200",
  Custom: "bg-gray-100 text-gray-700 border-gray-200",
}

function parseHotBakeProduct(p: any, stockCount: number | null): HotBakeB2BProduct {
  const meta = p.weightVariants && typeof p.weightVariants === "object" && !Array.isArray(p.weightVariants)
    ? p.weightVariants
    : null

  const desc = String(p.description || "")
  const catFromDesc = desc.match(/Category:\s*([^|]+)/i)?.[1]?.trim()
  const sizeFromDesc = desc.match(/Size:\s*([^|]+)/i)?.[1]?.trim()
  const wsFromDesc = desc.match(/Wholesale(?:\s*Ref)?:\s*₹?([0-9.]+)/i)?.[1]

  const category = meta?.sheetCategory || catFromDesc || getHotBakeGroup(p.name, p.description) || "Hot Bakes"
  const size = meta?.size || sizeFromDesc || "1 PC"
  const mrp = Number(p.basePrice ?? meta?.mrp ?? 0) || 0
  const wholesalePrice = Number(meta?.wholesalePrice ?? (wsFromDesc ? parseFloat(wsFromDesc) : 0)) || 0

  return {
    id: p.id,
    name: p.name,
    category,
    size,
    mrp,
    wholesalePrice,
    stock: stockCount,
  }
}

export function RetailerBulkOrderModal({ onClose }: RetailerBulkOrderModalProps) {
  const { addItem } = useCart()

  // Step: 1 = select retailer, 2 = pick Hot Bakes items, qty & selling price
  const [step, setStep] = React.useState<1 | 2>(1)

  const [retailers, setRetailers] = React.useState<Retailer[]>(DEFAULT_RETAILERS)
  const [retailerSearch, setRetailerSearch] = React.useState("")
  const [selectedRetailer, setSelectedRetailer] = React.useState<Retailer | null>(null)
  const [isAddingCustom, setIsAddingCustom] = React.useState(false)
  const [customName, setCustomName] = React.useState("")

  // Hot Bakes catalog + live stock
  const [hotBakes, setHotBakes] = React.useState<HotBakeB2BProduct[]>([])
  const [loadingItems, setLoadingItems] = React.useState(false)
  const [itemSearch, setItemSearch] = React.useState("")
  const [selectedCategory, setSelectedCategory] = React.useState<string>("All")
  const [showSelectedOnly, setShowSelectedOnly] = React.useState(false)

  // Per-item quantity & manual selling price entered by Warasiya salesperson
  const [quantities, setQuantities] = React.useState<Record<string, number>>({})
  const [sellingPrices, setSellingPrices] = React.useState<Record<string, string>>({})

  const [dispatchDate, setDispatchDate] = React.useState("Tomorrow Morning (6:00 AM Factory Dispatch)")
  const [dispatchNotes, setDispatchNotes] = React.useState("Pack in reusable yellow crates for transport.")
  const [showSuccess, setShowSuccess] = React.useState(false)

  // Sync live Warasiya retailers from Accounts Ledger API (falls back cleanly to DEFAULT_RETAILERS)
  React.useEffect(() => {
    let active = true
    fetch("/api/v1/admin/accounts/retailers?partyType=RETAILER")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.success || !Array.isArray(data.data) || data.data.length === 0) return
        const mapped: Retailer[] = data.data
          .filter((r: any) => r.isActive !== false)
          .map((r: any) => ({
            id: r.id,
            name: r.shopName && r.shopName !== r.name ? `${r.name} (${r.shopName})` : r.name,
            contact: r.phone || "",
            creditLimit: r.creditLimit ? `₹${Number(r.creditLimit).toLocaleString("en-IN")}` : "As per account",
            tier: "Standard",
          }))
        if (mapped.length > 0) setRetailers(mapped)
      })
      .catch(() => {})
    return () => { active = false }
  }, [])

  // Load ALL Hot Bakes products + live inventory stock
  React.useEffect(() => {
    let active = true
    setLoadingItems(true)

    Promise.all([
      fetch(`/api/v1/products?categoryId=${HOT_BAKES_CATEGORY_ID}&limit=500`).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/v1/admin/inventory/catalog-stock").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ])
      .then(([prodData, stockData]) => {
        if (!active) return
        const rawList: any[] = prodData?.data?.items || prodData?.data || (Array.isArray(prodData) ? prodData : [])
        const stockMap: Record<string, { totalInStock: number }> = stockData?.productStock || {}

        const parsed = rawList
          .filter((p) => p && !p.isArchived && p.availableForSale !== false)
          .map((p) => parseHotBakeProduct(p, stockMap[p.id]?.totalInStock ?? null))
          .sort((a, b) => {
            if (a.category !== b.category) return a.category.localeCompare(b.category)
            return a.name.localeCompare(b.name)
          })

        setHotBakes(parsed)
        setSellingPrices((prev) => {
          const next = { ...prev }
          for (const item of parsed) {
            if (next[item.id] === undefined) {
              const defaultPrice = item.wholesalePrice > 0 ? item.wholesalePrice : item.mrp
              next[item.id] = defaultPrice > 0 ? String(defaultPrice) : ""
            }
          }
          return next
        })
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingItems(false)
      })

    return () => { active = false }
  }, [])

  const filteredRetailers = React.useMemo(() => {
    const q = retailerSearch.trim().toLowerCase()
    if (!q) return retailers
    return retailers.filter((r) => r.name.toLowerCase().includes(q) || r.contact.toLowerCase().includes(q))
  }, [retailers, retailerSearch])

  const categories = React.useMemo(() => {
    const set = new Set<string>()
    hotBakes.forEach((p) => set.add(p.category))
    return ["All", ...Array.from(set).sort((a, b) => a.localeCompare(b))]
  }, [hotBakes])

  const filteredHotBakes = React.useMemo(() => {
    const q = itemSearch.trim().toLowerCase()
    return hotBakes.filter((item) => {
      if (showSelectedOnly && !(quantities[item.id] > 0)) return false
      if (selectedCategory !== "All" && item.category !== selectedCategory) return false
      if (!q) return true
      return (
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.size.toLowerCase().includes(q)
      )
    })
  }, [hotBakes, itemSearch, selectedCategory, showSelectedOnly, quantities])

  const activeRetailerName = isAddingCustom ? (customName.trim() || "Custom Retailer") : (selectedRetailer?.name || "")

  const getSellingPrice = (prod: HotBakeB2BProduct): number => {
    const raw = sellingPrices[prod.id]
    if (raw !== undefined && raw !== "") {
      const parsed = parseFloat(raw)
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
    }
    return prod.wholesalePrice > 0 ? prod.wholesalePrice : prod.mrp
  }

  let totalMrp = 0
  let netPayable = 0
  let totalDiscount = 0
  let totalUnits = 0
  let selectedItemCount = 0

  hotBakes.forEach((prod) => {
    const qty = quantities[prod.id] || 0
    if (qty <= 0) return
    const sell = getSellingPrice(prod)
    const effectiveMrp = prod.mrp > 0 ? prod.mrp : sell
    const perUnitDisc = effectiveMrp > sell ? effectiveMrp - sell : 0

    selectedItemCount += 1
    totalUnits += qty
    totalMrp += effectiveMrp * qty
    netPayable += sell * qty
    totalDiscount += perUnitDisc * qty
  })

  const handleQtyChange = (id: string, val: number) => {
    setQuantities((prev) => ({ ...prev, [id]: Math.max(0, val) }))
  }

  const handleSellingPriceChange = (id: string, rawVal: string) => {
    if (rawVal === "") {
      setSellingPrices((prev) => ({ ...prev, [id]: "" }))
      return
    }
    const num = parseFloat(rawVal)
    if (!Number.isFinite(num) || num < 0) return
    setSellingPrices((prev) => ({ ...prev, [id]: rawVal }))
  }

  const handleTransferToCart = () => {
    let addedCount = 0
    let missingPriceName: string | null = null

    for (const prod of hotBakes) {
      const qty = quantities[prod.id] || 0
      if (qty <= 0) continue
      const sellingPrice = getSellingPrice(prod)
      if (sellingPrice <= 0) {
        missingPriceName = prod.name
        break
      }
    }

    if (missingPriceName) {
      alert(`Please enter a Selling Price (₹) for "${missingPriceName}" before adding to cart.`)
      return
    }

    hotBakes.forEach((prod) => {
      const qty = quantities[prod.id] || 0
      if (qty <= 0) return

      const sellingPrice = getSellingPrice(prod)
      const mrp = prod.mrp > 0 ? prod.mrp : sellingPrice
      const discountPerUnit = mrp > sellingPrice ? Number((mrp - sellingPrice).toFixed(2)) : 0

      const noteParts = [
        `[HOT_BAKE:${prod.name}]`,
        `[MRP:₹${mrp}]`,
      ]
      if (discountPerUnit > 0) {
        noteParts.push(`[DISC:-₹${discountPerUnit}]`)
      }
      noteParts.push(`B2B Retailer: ${activeRetailerName} | Size: ${prod.size} | ${dispatchNotes}`)

      addItem({
        productId: `b2b-${prod.id}-${Date.now()}`,
        name: `📦 [B2B] ${prod.name} (${activeRetailerName})`,
        price: sellingPrice,
        basePrice: mrp,
        quantity: qty,
        weight: 0,
        variant: prod.size,
        flavor: `B2B: ${prod.size} | Dispatch: ${dispatchDate}`,
        notes: noteParts.join(" "),
      })
      addedCount++
    })

    if (addedCount > 0) {
      setShowSuccess(true)
      setTimeout(() => onClose(), 1600)
    } else {
      alert("Please add quantity for at least one Hot Bakes item.")
    }
  }

  const canProceedStep1 = isAddingCustom ? customName.trim().length > 0 : selectedRetailer !== null

  return (
    <div className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white w-full sm:max-w-2xl sm:rounded-[2rem] rounded-t-[2rem] max-h-[95vh] flex flex-col shadow-2xl border border-border overflow-hidden">

        {/* Header */}
        <div className="px-5 py-4 border-b border-border bg-gradient-to-r from-[var(--brand-deep-rose)]/10 via-amber-500/10 to-amber-50 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--brand-deep-rose)] text-white flex items-center justify-center shadow-md">
              <Box color="currentColor" className="w-5 h-5" variant="Bold" />
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-amber-800">Warasiya B2B Portal</p>
              <h2 className="text-base font-black font-display text-foreground leading-tight">Retailer Bulk Order</h2>
            </div>
          </div>
          <button onClick={onClose} className="w-9 h-9 rounded-full bg-white border border-border flex items-center justify-center text-muted-foreground hover:bg-muted transition-all shadow-sm">
            <CloseCircle color="currentColor" className="w-5 h-5" />
          </button>
        </div>

        {/* Step Indicator */}
        <div className="flex border-b border-border shrink-0">
          {[{ n: 1, label: "Select Retailer" }, { n: 2, label: "Add Hot Bakes Items" }].map(({ n, label }) => (
            <div
              key={n}
              className={`flex-1 py-2.5 text-center text-[11px] font-black uppercase tracking-wider transition-colors ${
                step === n
                  ? "text-[var(--brand-deep-rose)] border-b-2 border-[var(--brand-deep-rose)] bg-[var(--brand-deep-rose)]/5"
                  : step > n
                  ? "text-emerald-600 bg-emerald-50/50"
                  : "text-muted-foreground"
              }`}
            >
              {step > n ? "✓ " : `${n}. `}{label}
            </div>
          ))}
        </div>

        {/* Step 1: Select Retailer */}
        {step === 1 && (
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            <p className="text-xs text-muted-foreground font-semibold">
              Tap a Warasiya retailer ({retailers.length}) to select them, then tap <strong>Continue →</strong>
            </p>

            {/* Quick Search */}
            <div className="relative">
              <SearchNormal1 color="currentColor" className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={retailerSearch}
                onChange={(e) => setRetailerSearch(e.target.value)}
                placeholder="Search retailer (e.g. Toum, Parul, Caterers)..."
                className="w-full pl-10 pr-4 py-2.5 bg-muted/40 border border-border rounded-xl text-xs font-bold text-foreground focus:outline-none focus:border-[var(--brand-deep-rose)] focus:bg-white"
              />
            </div>

            {/* Existing Retailers (No direct automatic discount) */}
            {filteredRetailers.map((ret) => {
              const isSelected = !isAddingCustom && selectedRetailer?.id === ret.id
              return (
                <div
                  key={ret.id}
                  onClick={() => { setSelectedRetailer(ret); setIsAddingCustom(false) }}
                  className={`p-4 rounded-2xl border-2 cursor-pointer transition-all active:scale-[0.98] ${
                    isSelected
                      ? "border-[var(--brand-deep-rose)] bg-[var(--brand-deep-rose)]/5 shadow-md ring-2 ring-[var(--brand-deep-rose)]/10"
                      : "border-border bg-white hover:border-primary/30 hover:bg-muted/20"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="font-black text-sm text-foreground block">{ret.name}</span>
                      {ret.contact && (
                        <span className="text-[11px] text-muted-foreground font-semibold">{ret.contact}</span>
                      )}
                    </div>
                    <span className={`text-[10px] font-black px-2.5 py-0.5 rounded-full border shrink-0 ${TIER_COLORS[ret.tier]}`}>
                      {ret.tier}
                    </span>
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground font-semibold">
                    <span>Pricing: Custom Selling Price per item</span>
                    <span>Credit: {ret.creditLimit}</span>
                  </div>
                  {isSelected && (
                    <div className="mt-2 pt-2 border-t border-[var(--brand-deep-rose)]/20 text-[11px] font-black text-[var(--brand-deep-rose)] flex items-center gap-1">
                      <TickCircle color="currentColor" className="w-4 h-4" variant="Bold" /> Selected — tap Continue below
                    </div>
                  )}
                </div>
              )
            })}

            {/* Add Custom Retailer */}
            <div
              onClick={() => { setIsAddingCustom(true); setSelectedRetailer(null) }}
              className={`p-4 rounded-2xl border-2 border-dashed cursor-pointer transition-all text-center active:scale-[0.98] ${
                isAddingCustom
                  ? "border-[var(--brand-deep-rose)] bg-[var(--brand-deep-rose)]/5"
                  : "border-border hover:border-primary/50 bg-white/40 text-muted-foreground hover:bg-muted/20"
              }`}
            >
              <span className={`font-black text-sm ${isAddingCustom ? "text-[var(--brand-deep-rose)]" : ""}`}>
                ➕ Add New / Custom Retailer
              </span>
            </div>

            {/* Custom Retailer Form */}
            {isAddingCustom && (
              <div className="p-4 rounded-2xl bg-white border-2 border-[var(--brand-deep-rose)]/30 space-y-3 shadow-sm animate-in fade-in slide-in-from-top-2 duration-200">
                <div>
                  <label className="text-xs font-black text-foreground block mb-1.5">Retailer / Catering Name *</label>
                  <input
                    type="text"
                    placeholder="e.g. Mahavir Sweets & Bakers"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl border-2 border-border focus:border-[var(--brand-deep-rose)] bg-background text-sm font-bold outline-none transition-colors"
                    autoFocus
                  />
                </div>
                <p className="text-[11px] text-muted-foreground font-semibold">
                  You can see each Hot Bakes item&apos;s MRP and enter your custom selling price in the next step.
                </p>
              </div>
            )}

            {/* Continue Button */}
            <div className="pt-2">
              <button
                onClick={() => setStep(2)}
                disabled={!canProceedStep1}
                className="w-full py-4 rounded-2xl bg-[var(--brand-deep-rose)] text-white font-black text-sm uppercase tracking-wider shadow-lg shadow-[var(--brand-deep-rose)]/25 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-all active:scale-[0.98]"
              >
                Continue — Select Hot Bakes Items
                <ArrowRight color="currentColor" className="w-5 h-5" />
              </button>
            </div>
          </div>
        )}

        {/* Step 2: All Hot Bakes Items with MRP, Quantity & Custom Selling Price */}
        {step === 2 && (
          <>
            {/* Selected Retailer Banner */}
            <div className="px-4 py-3 bg-amber-50 border-b border-amber-200/70 flex items-center justify-between gap-2 shrink-0">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-amber-800">Ordering for Retailer</p>
                <p className="font-black text-sm text-foreground">{activeRetailerName}</p>
              </div>
              <div className="text-right">
                <p className="text-[10px] font-black uppercase tracking-widest text-amber-800">Hot Bakes Catalog</p>
                <p className="font-black text-xs text-foreground">{hotBakes.length} items • Manual Selling Price</p>
              </div>
            </div>

            {/* Search & Category Filter Bar */}
            <div className="px-4 py-3 border-b border-border bg-white space-y-2.5 shrink-0">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <SearchNormal1 color="currentColor" className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={itemSearch}
                    onChange={(e) => setItemSearch(e.target.value)}
                    placeholder="Search Hot Bakes (Khari, Puff, Bread, Toast, Cookies, Cake...)"
                    className="w-full pl-9 pr-3 py-2 bg-muted/40 border border-border rounded-xl text-xs font-bold text-foreground focus:outline-none focus:border-[var(--brand-deep-rose)] focus:bg-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowSelectedOnly((v) => !v)}
                  className={`px-3 py-2 rounded-xl text-[11px] font-black border whitespace-nowrap transition-all ${
                    showSelectedOnly
                      ? "bg-[var(--brand-deep-rose)] text-white border-[var(--brand-deep-rose)]"
                      : "bg-white text-foreground border-border hover:bg-muted/40"
                  }`}
                >
                  Selected ({selectedItemCount})
                </button>
              </div>

              {/* Category Filter Pills */}
              <div className="flex gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider whitespace-nowrap border transition-all ${
                      selectedCategory === cat
                        ? "bg-[#3E2723] text-white border-[#3E2723]"
                        : "bg-muted/30 text-muted-foreground border-border hover:bg-amber-50 hover:text-foreground"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {/* Hot Bakes Items List */}
            <div className="flex-1 overflow-y-auto divide-y divide-border/40">
              {loadingItems ? (
                <div className="py-12 text-center text-xs font-bold text-muted-foreground animate-pulse">
                  Loading all Hot Bakes inventory items...
                </div>
              ) : filteredHotBakes.length === 0 ? (
                <div className="py-12 text-center text-xs font-bold text-muted-foreground">
                  No Hot Bakes items match your filter.
                </div>
              ) : (
                filteredHotBakes.map((prod) => {
                  const qty = quantities[prod.id] || 0
                  const sellingRaw = sellingPrices[prod.id] ?? ""
                  const sellingPrice = getSellingPrice(prod)
                  const hasMrp = prod.mrp > 0
                  const perUnitDisc = hasMrp && sellingPrice < prod.mrp ? Number((prod.mrp - sellingPrice).toFixed(2)) : 0
                  const discPct = hasMrp && perUnitDisc > 0 ? Math.round((perUnitDisc / prod.mrp) * 100) : 0
                  const lineTotal = sellingPrice * qty
                  const lineMrp = (hasMrp ? prod.mrp : sellingPrice) * qty
                  const lineDisc = perUnitDisc * qty

                  return (
                    <div
                      key={prod.id}
                      className={`px-4 py-3.5 transition-colors ${qty > 0 ? "bg-emerald-50/40" : "bg-white"}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 mb-1">
                            <span className="text-[9px] font-black text-amber-900 uppercase tracking-wider bg-amber-100/80 border border-amber-200 px-1.5 py-0.5 rounded">
                              {prod.category}
                            </span>
                            <span className="text-[9px] font-bold text-muted-foreground uppercase bg-muted px-1.5 py-0.5 rounded">
                              {prod.size}
                            </span>
                            {prod.stock !== null && (
                              <span className="text-[9px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                Stock: {prod.stock}
                              </span>
                            )}
                          </div>
                          <p className="text-sm font-black text-foreground leading-snug">{prod.name}</p>

                          {/* MRP & Selling Price Input Row */}
                          <div className="flex flex-wrap items-center gap-2 mt-2">
                            <div className="px-2 py-1 rounded-lg bg-muted/60 border border-border text-[11px] font-bold text-foreground">
                              MRP:{" "}
                              <span className="font-black">
                                {hasMrp ? `₹${prod.mrp}` : "Custom"}
                              </span>
                            </div>

                            <div className="flex items-center gap-1 bg-amber-50 border-2 border-amber-300 rounded-lg px-2 py-0.5">
                              <span className="text-[10px] font-black uppercase text-amber-900">Sell ₹</span>
                              <input
                                type="number"
                                min="0"
                                step="0.5"
                                value={sellingRaw}
                                placeholder={hasMrp ? String(prod.mrp) : "0"}
                                onChange={(e) => handleSellingPriceChange(prod.id, e.target.value)}
                                className="w-16 bg-white border border-amber-300 rounded px-1.5 py-0.5 text-xs font-black text-foreground text-right focus:outline-none focus:ring-1 focus:ring-[var(--brand-deep-rose)]"
                              />
                            </div>

                            {perUnitDisc > 0 && (
                              <span className="text-[10px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-1 rounded-lg">
                                Disc: -₹{perUnitDisc} ({discPct}% OFF)
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Qty Control */}
                        <div className="flex items-center border-2 border-border rounded-xl overflow-hidden bg-white shadow-sm shrink-0">
                          <button
                            type="button"
                            onClick={() => handleQtyChange(prod.id, qty - 1)}
                            className="w-9 h-9 flex items-center justify-center hover:bg-muted active:bg-muted/80 transition-colors"
                          >
                            {qty <= 0 ? (
                              <Trash color="currentColor" className="w-4 h-4 text-muted-foreground opacity-40" />
                            ) : (
                              <Minus color="currentColor" className="w-4 h-4 text-foreground" />
                            )}
                          </button>
                          <input
                            type="number"
                            min="0"
                            value={qty || ""}
                            placeholder="0"
                            onChange={(e) => handleQtyChange(prod.id, parseInt(e.target.value, 10) || 0)}
                            className="w-11 text-center text-sm font-black bg-transparent border-none focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleQtyChange(prod.id, qty + 1)}
                            className="w-9 h-9 flex items-center justify-center hover:bg-muted active:bg-muted/80 transition-colors"
                          >
                            <Add color="currentColor" className="w-4 h-4 text-[var(--brand-deep-rose)]" />
                          </button>
                        </div>
                      </div>

                      {qty > 0 && (
                        <div className="mt-2 pt-2 border-t border-emerald-200/60 flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold">
                          <div className="flex items-center gap-2 text-muted-foreground">
                            <span>MRP Total: ₹{lineMrp.toLocaleString("en-IN")}</span>
                            {lineDisc > 0 && (
                              <span className="text-emerald-700 font-black">
                                • Discount: -₹{lineDisc.toLocaleString("en-IN")}
                              </span>
                            )}
                          </div>
                          <span className="font-black text-emerald-700">
                            Selling Total: ₹{lineTotal.toLocaleString("en-IN")} ({qty} × ₹{sellingPrice})
                          </span>
                        </div>
                      )}
                    </div>
                  )
                })
              )}

              {/* Dispatch Notes */}
              <div className="px-4 py-4 space-y-3 bg-muted/10">
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-foreground block mb-1.5">🚚 Dispatch Schedule</label>
                  <input
                    type="text"
                    value={dispatchDate}
                    onChange={(e) => setDispatchDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-border bg-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-foreground block mb-1.5">📦 Packing Notes</label>
                  <textarea
                    rows={2}
                    value={dispatchNotes}
                    onChange={(e) => setDispatchNotes(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-medium rounded-xl border border-border bg-white resize-none"
                  />
                </div>
              </div>
            </div>

            {/* Footer Summary + Action */}
            <div className="p-4 border-t border-border bg-white shrink-0 shadow-[0_-8px_24px_rgba(0,0,0,0.06)]">
              {totalUnits > 0 && (
                <div className="flex items-center justify-between mb-3 px-1 gap-2">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                      MRP ({selectedItemCount} items / {totalUnits} qty)
                    </p>
                    <p className={`text-sm font-black ${totalDiscount > 0 ? "text-muted-foreground line-through" : "text-foreground"}`}>
                      ₹{totalMrp.toLocaleString("en-IN")}
                    </p>
                  </div>
                  <div className="text-center">
                    <p className="text-[10px] font-black uppercase tracking-widest text-emerald-600">Total Discount</p>
                    <p className="text-base font-black text-emerald-600">
                      -₹{totalDiscount.toLocaleString("en-IN")}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] font-black uppercase tracking-widest text-[var(--brand-deep-rose)]">Selling Total</p>
                    <p className="text-2xl font-black text-[var(--brand-deep-rose)]">₹{netPayable.toLocaleString("en-IN")}</p>
                  </div>
                </div>
              )}

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="px-4 py-3.5 rounded-xl border-2 border-border bg-white font-bold text-xs uppercase tracking-wider text-foreground flex items-center gap-1.5 hover:bg-muted transition-all active:scale-[0.97]"
                >
                  <ArrowLeft color="currentColor" className="w-4 h-4" /> Back
                </button>
                <button
                  type="button"
                  onClick={handleTransferToCart}
                  disabled={totalUnits === 0}
                  className="flex-1 py-3.5 rounded-xl bg-[var(--brand-deep-rose)] text-white font-black text-sm uppercase tracking-wider shadow-lg disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-all active:scale-[0.97]"
                >
                  🛒 Add to Cart ({totalUnits} units)
                </button>
              </div>
            </div>
          </>
        )}

        {/* Success Overlay */}
        {showSuccess && (
          <div className="absolute inset-0 z-50 bg-black/60 backdrop-blur-md flex items-center justify-center p-6 animate-in fade-in duration-200">
            <div className="bg-white rounded-3xl p-8 text-center max-w-sm w-full shadow-2xl border border-border animate-in zoom-in-95 duration-200">
              <div className="w-20 h-20 bg-emerald-100 text-emerald-600 rounded-3xl flex items-center justify-center mx-auto mb-5 border border-emerald-200">
                <TickCircle color="currentColor" className="w-12 h-12" variant="Bold" />
              </div>
              <h3 className="text-2xl font-black text-foreground mb-2">Bulk Order Loaded!</h3>
              <p className="text-sm text-muted-foreground font-medium mb-4">
                <strong>{totalUnits} Hot Bakes units</strong> added for{" "}
                <strong>{activeRetailerName}</strong>
                {totalDiscount > 0 && (
                  <>
                    {" "}with <strong className="text-emerald-600">₹{totalDiscount.toLocaleString("en-IN")} discount</strong>
                  </>
                )}
              </p>
              <div className="p-3 rounded-xl bg-muted/50 text-xs font-extrabold text-[var(--brand-deep-rose)]">
                Taking you back to POS Terminal...
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
