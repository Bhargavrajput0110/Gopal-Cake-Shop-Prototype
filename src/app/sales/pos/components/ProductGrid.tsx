// POS ProductGrid - Verified Custom Cake & No Fixed Price Tag
import * as React from "react"
import { SearchNormal1, Flash } from "iconsax-react"
import { useSession } from "next-auth/react"
import { QuickBuyForm } from "@/components/menu/QuickBuyForm"
import { useCart } from "@/context/CartContext"
import { toBranchId } from "@/lib/branches"
import { HOT_BAKE_GROUPS, HotBakeGroup, getHotBakeGroup, getHotBakeIcon } from "@/lib/hotBakesGroups"
import { getOptimizedImageUrl } from "@/lib/media/optimizeMedia"

type Product = {
  id: string
  name: string
  price?: number
  basePrice?: number
  categoryId: string
  images?: string[]
  thumbnail?: string | null
  mediumImage?: string | null
  largeImage?: string | null
  webpImage?: string | null
  imageUrl?: string | null
  sku?: string
  isCustomizable?: boolean
  category?: { name: string }
}

type Category = {
  categoryId: string
  name: string
  slug: string
  status: string
}

interface ProductGridProps {
  products: Product[]
  categories?: Category[]
  designs?: any[]
  isLoading: boolean
}

export function ProductGrid({ products, categories = [], designs = [], isLoading }: ProductGridProps) {
  const { data: session } = useSession()
  const { addItem } = useCart()
  const [search, setSearch] = React.useState("")
  const [selectedCategory, setSelectedCategory] = React.useState<string | null>(null)
  const [activeSection, setActiveSection] = React.useState<"ALL" | "DESIGNS" | "CUSTOM" | "CATALOG" | "HOT_BAKES" | "COUNTER">("ALL")
  const [selectedProduct, setSelectedProduct] = React.useState<any>(null)
  const [addedNotice, setAddedNotice] = React.useState<string | null>(null)
  const [hotBakeGroup, setHotBakeGroup] = React.useState<HotBakeGroup>("All")
  const [hotBakeStockMap, setHotBakeStockMap] = React.useState<Record<string, { total: number; byBranch: Record<string, number> }>>({})

  const activeUserBranchId = (session?.user as any)?.branchId as string | undefined
  const activeCanonBranch = activeUserBranchId ? toBranchId(activeUserBranchId) : null

  React.useEffect(() => {
    let active = true
    const loadStock = async () => {
      try {
        const res = await fetch('/api/v1/admin/inventory/catalog-stock')
        if (!res.ok) return
        const data = await res.json()
        if (!active || !data?.success || !data?.productStock) return
        const nextMap: Record<string, { total: number; byBranch: Record<string, number> }> = {}
        for (const [pId, info] of Object.entries<any>(data.productStock)) {
          const byBranch: Record<string, number> = {}
          if (info?.byBranch && typeof info.byBranch === 'object') {
            for (const [bId, bEntry] of Object.entries<any>(info.byBranch)) {
              const canon = toBranchId(bId)
              byBranch[canon] = (byBranch[canon] || 0) + Number(bEntry?.count || 0)
            }
          }
          nextMap[pId] = {
            total: Number(info?.totalInStock || 0),
            byBranch,
          }
        }
        setHotBakeStockMap(nextMap)
      } catch {}
    }
    loadStock()
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      loadStock()
    }, 20000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [])

  // Extract Hot Bakes products from catalog (/admin/hot-bakes)
  const hotBakeProducts = React.useMemo(() => {
    return products.filter(p => p.categoryId === 'cmuts899k0000ygu3pigymkyy' || (p.category?.name && p.category.name.toLowerCase().includes('hot bakes')))
  }, [products])

  // Instant Counter Bakes: dynamically includes all catalog Hot Bakes items + default puffs/brownie
  // Always uses `hot-bake-*` / `[HOT_BAKE:<Name>]` so checkout deducts ONLY local branch counter inventory & auto-completes (never goes to Warasiya Chef).
  const quickCounterItems = React.useMemo(() => {
    type QuickCounterItem = {
      id: string
      catalogProductId?: string
      name: string
      price: number
      icon: string
      category: string
      variant: string
      notes: string
    }

    const list: QuickCounterItem[] = []
    const seenKeys = new Set<string>()
    const toKey = (n: string) => n.toLowerCase().replace(/\bfreshly\s*baked\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

    for (const p of hotBakeProducts) {
      const k = toKey(p.name)
      seenKeys.add(k)
      const slug = k.replace(/\s+/g, '-') || p.id
      list.push({
        id: `hot-bake-${slug}`,
        catalogProductId: p.id,
        name: p.name,
        price: Number(p.basePrice ?? p.price ?? 0),
        icon: getHotBakeIcon(p.name),
        category: getHotBakeGroup(p.name),
        variant: 'Piece',
        notes: `[HOT_BAKE:${p.name}]`,
      })
    }

    const defaults: QuickCounterItem[] = [
      {
        id: "hot-bake-veg-puff",
        name: "Veg Puff",
        price: 30,
        icon: "🥐",
        category: "Hot Bakes",
        variant: "Piece",
        notes: "[HOT_BAKE:Veg Puff]"
      },
      {
        id: "hot-bake-paneer-puff",
        name: "Paneer Puff",
        price: 45,
        icon: "🥐",
        category: "Hot Bakes",
        variant: "Piece",
        notes: "[HOT_BAKE:Paneer Puff]"
      },
      {
        id: "hot-bake-cheese-garlic-bread",
        name: "Cheese Garlic Bread",
        price: 60,
        icon: "🥖",
        category: "Hot Bakes",
        variant: "Piece",
        notes: "[HOT_BAKE:Cheese Garlic Bread]"
      },
    ]

    for (const d of defaults) {
      const k = toKey(d.name)
      if (!seenKeys.has(k)) {
        seenKeys.add(k)
        list.push(d)
      }
    }

    list.push({
      id: "brownie-piece",
      name: "Walnut Brownie Slice",
      price: 80,
      icon: "🍫",
      category: "Brownie Tray",
      variant: "Piece",
      notes: "[BROWNIE_TRAY_PIECE]"
    })

    return list
  }, [hotBakeProducts])

  const handleQuickAdd = (item: { id: string; name: string; price: number; variant: string; notes: string }) => {
    addItem({
      productId: item.id,
      name: item.name,
      price: item.price,
      basePrice: item.price,
      quantity: 1,
      weight: 0.15,
      variant: item.variant,
      notes: item.notes
    })
    setAddedNotice(`✓ Added 1x ${item.name} (₹${item.price})`)
    setTimeout(() => setAddedNotice(null), 2500)
  }
  
  const filteredProducts = React.useMemo(() => {
    const s = search.toLowerCase()
    return products.filter(p => {
      const matchesSearch = p.name.toLowerCase().includes(s) || (p.sku && p.sku.toLowerCase().includes(s))
      const matchesCategory = selectedCategory ? (p.categoryId === selectedCategory || (categories.find(c => c.categoryId === selectedCategory)?.categoryId === p.categoryId) || (categories.find(c => c.slug === selectedCategory)?.categoryId === p.categoryId)) : true
      const exactMatch = selectedCategory ? p.categoryId === selectedCategory : true
      
      return matchesSearch && (selectedCategory ? (matchesCategory || exactMatch) : true)
    })
  }, [products, search, selectedCategory, categories])

  const filteredDesigns = React.useMemo(() => {
    const s = search.toLowerCase()
    return designs.filter((d: any) => {
      const matchesSearch = d.name.toLowerCase().includes(s) || (d.code && d.code.toLowerCase().includes(s))
      
      let matchesCategory = true;
      if (selectedCategory) {
        const selectedCatName = categories.find(c => c.categoryId === selectedCategory)?.name?.toLowerCase();
        const hasCategory = d.categories?.some((c: any) => c.categoryId === selectedCategory || c.category?.id === selectedCategory || c.category?.name?.toLowerCase() === selectedCatName);
        const hasTag = d.tags?.some((t: string) => t.toLowerCase() === selectedCatName || t.toLowerCase() === selectedCategory.toLowerCase());
        const hasOccasion = d.occasions?.some((o: string) => o.toLowerCase() === selectedCatName || o.toLowerCase() === selectedCategory.toLowerCase());
        
        matchesCategory = hasCategory || hasTag || hasOccasion;
      }

      return matchesSearch && matchesCategory;
    })
  }, [designs, search, selectedCategory, categories])

  // Extract Hot Bakes products moved above so Instant Counter Bakes can reuse them

  if (selectedProduct) {
    return (
      <div className="flex flex-col h-full bg-white rounded-3xl overflow-hidden relative shadow-sm border border-border">
        <div className="p-4 border-b border-border bg-muted/30 flex items-center gap-4">
          <button 
            onClick={() => setSelectedProduct(null)} 
            className="px-4 py-2 bg-white text-muted-foreground border border-border rounded-xl font-ui text-[11px] font-black uppercase tracking-widest hover:text-foreground hover:bg-muted transition-colors shadow-sm"
          >
            ← Back to Products
          </button>
          <span className="font-ui text-[11px] font-black uppercase tracking-widest text-muted-foreground">Configure Item</span>
        </div>
        <div className="flex-1 overflow-y-auto">
          <QuickBuyForm 
            key={selectedProduct.id}
            product={selectedProduct} 
            onClose={() => setSelectedProduct(null)} 
            isPOSMode={true}
            isCustom={
              !(Boolean(selectedProduct.isPhotoCake) || selectedProduct.name.toLowerCase().includes('photo') || (selectedProduct.category?.name || "").toLowerCase().includes('photo')) &&
              (selectedProduct.id === 'custom-cake-studio' || selectedProduct.isCustomizable || selectedProduct.name.toLowerCase().includes('custom'))
            }
            isPhotoCake={
              Boolean(selectedProduct.isPhotoCake) || 
              selectedProduct.name.toLowerCase().includes('photo') || 
              (selectedProduct.category?.name || "").toLowerCase().includes('photo')
            } 
          />
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full bg-white rounded-3xl overflow-hidden relative border border-border shadow-sm">
      
      {/* Search Header */}
      <div className="p-4 sm:p-6 border-b border-border bg-muted/30 space-y-3 relative z-10">
        <div className="relative">
          <SearchNormal1 color="currentColor" className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
          <input 
            type="text" 
            placeholder="Search Designs, Cakes, Hot Bakes, SKU..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-12 pr-10 py-3.5 bg-white border border-border rounded-2xl text-foreground placeholder:text-muted-foreground/60 font-ui text-[11px] font-bold tracking-widest uppercase focus:outline-none focus:border-[var(--brand-deep-rose)] transition-all shadow-sm"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-3.5 top-1/2 -translate-y-1/2 px-2 py-1 rounded-lg bg-muted text-muted-foreground hover:text-foreground text-[10px] font-black"
            >
              ✕
            </button>
          )}
        </div>

        {/* 1-Tap Quick Section Tabs (Zero Scrolling to Design Cakes / Custom / Hot Bakes!) */}
        <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
          {(
            [
              { id: "ALL", label: "All", count: null },
              { id: "DESIGNS", label: "🎨 Design Cakes", count: filteredDesigns.length },
              { id: "CUSTOM", label: "✨ Custom Cake", count: 1 },
              { id: "CATALOG", label: "🎂 Cakes", count: filteredProducts.filter(p => p.categoryId !== 'cmuts899k0000ygu3pigymkyy').length },
              { id: "HOT_BAKES", label: "🔥 Hot Bakes", count: hotBakeProducts.length },
              { id: "COUNTER", label: "⚡ Counter Bakes", count: quickCounterItems.length },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveSection(tab.id)
                if (tab.id !== "ALL") setSelectedCategory(null)
              }}
              className={`px-4 py-2 font-ui text-[11px] font-black uppercase tracking-wider whitespace-nowrap rounded-xl transition-all active:scale-95 border flex items-center gap-1.5 ${
                activeSection === tab.id
                  ? "bg-[#3E2723] text-white border-[#3E2723] shadow-sm"
                  : "bg-white text-foreground/80 border-border hover:bg-amber-50 hover:border-amber-300"
              }`}
            >
              <span>{tab.label}</span>
              {tab.count !== null && (
                <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-mono ${
                  activeSection === tab.id ? "bg-amber-400 text-[#3E2723]" : "bg-muted text-muted-foreground"
                }`}>
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>
        
        {/* Category Pills */}
        {categories.length > 0 && (activeSection === "ALL" || activeSection === "CATALOG" || activeSection === "DESIGNS") && (
          <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
            <button
              onClick={() => setSelectedCategory(null)}
              className={`px-4 py-2 font-ui text-[10px] font-black uppercase tracking-widest whitespace-nowrap rounded-full transition-all active:scale-95 border ${
                selectedCategory === null 
                  ? "bg-[var(--brand-deep-rose)] text-white border-[var(--brand-deep-rose)] shadow-sm" 
                  : "bg-white text-muted-foreground border-border hover:text-foreground hover:bg-muted"
              }`}
            >
              All Categories
            </button>
            {categories.map(category => (
              <button
                key={category.categoryId}
                onClick={() => setSelectedCategory(category.categoryId)}
                className={`px-4 py-2 font-ui text-[10px] font-black uppercase tracking-widest whitespace-nowrap rounded-full transition-all active:scale-95 border ${
                  selectedCategory === category.categoryId 
                    ? "bg-[var(--brand-deep-rose)] text-white border-[var(--brand-deep-rose)] shadow-sm" 
                    : "bg-white text-muted-foreground border-border hover:text-foreground hover:bg-muted"
                }`}
              >
                {category.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Grid */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 relative z-10 custom-scrollbar bg-white">
        {isLoading ? (
          <div className="flex items-center justify-center h-40">
            <div className="w-8 h-8 border-4 border-[var(--brand-deep-rose)] border-t-transparent rounded-full animate-spin"></div>
          </div>
        ) : (
          <div className="space-y-8">
            
            {/* 1. Custom Services Section — Right at the top! */}
            {(activeSection === "ALL" || activeSection === "CUSTOM") && (
              <div>
                <h3 className="font-ui text-[10px] font-black uppercase tracking-[0.3em] text-muted-foreground mb-3 flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--brand-deep-rose)]"></span> Custom Services
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-4">
                  <button 
                    onClick={() => setSelectedProduct({
                      id: 'custom-cake-studio',
                      name: 'Customize Cake',
                      basePrice: 800,
                      thumbnail: 'https://images.unsplash.com/photo-1604147706283-d7119b5b822c?w=500&q=80',
                      isCustomizable: true,
                      category: { name: 'Custom Cakes' }
                    })}
                    className="flex flex-col text-left bg-rose-50 border border-rose-100 hover:bg-rose-100 hover:border-rose-200 rounded-2xl overflow-hidden transition-all duration-300 hover:scale-[1.02] active:scale-[0.98] group shadow-sm"
                  >
                    <div className="h-32 w-full bg-rose-900/10 flex items-center justify-center overflow-hidden relative">
                      <div className="absolute inset-0 bg-[url('https://images.unsplash.com/photo-1604147706283-d7119b5b822c?w=500&q=80')] bg-cover bg-center opacity-40 mix-blend-multiply group-hover:scale-110 transition-transform duration-700" />
                      <span className="relative z-10 font-ui text-[11px] text-white bg-[var(--brand-deep-rose)] px-3.5 py-1.5 rounded-full font-black tracking-widest uppercase shadow-md flex items-center gap-1">
                        ✨ Customize
                      </span>
                    </div>
                    <div className="p-3.5 w-full bg-white">
                      <p className="font-display font-bold text-base text-foreground truncate transition-colors">Customize Cake</p>
                      <p className="font-ui text-[10px] uppercase tracking-wider font-extrabold text-[var(--brand-deep-rose)] mt-0.5">Bespoke Custom Order</p>
                    </div>
                  </button>
                </div>
              </div>
            )}

            {/* 2. Design Library Section — Directly visible at top without scrolling past 180 Hot Bakes! */}
            {(activeSection === "ALL" || activeSection === "DESIGNS") && filteredDesigns.length > 0 && (
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-ui text-[10px] font-black uppercase tracking-[0.3em] text-muted-foreground flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-purple-500"></span> Design Cakes — {filteredDesigns.length} designs
                  </h3>
                  {activeSection === "ALL" && filteredDesigns.length > 8 && !search.trim() && (
                    <button
                      type="button"
                      onClick={() => setActiveSection("DESIGNS")}
                      className="text-[11px] font-black text-purple-700 hover:text-purple-900 bg-purple-50 border border-purple-200 px-3 py-1 rounded-full"
                    >
                      View All {filteredDesigns.length} →
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-4">
                  {(activeSection === "ALL" && !search.trim() ? filteredDesigns.slice(0, 8) : filteredDesigns).map((design: any) => (
                    <button
                      key={design.id}
                      onClick={() => setSelectedProduct({
                        id: design.id,
                        name: design.name,
                        basePrice: Number(design.basePrice || 800),
                        thumbnail: design.imageUrl,
                        isCustomizable: false, // Design cakes have fixed prices — NOT a custom quote order
                        designId: design.id,
                        designCode: design.code,
                        minWeight: design.recommendedWeight,
                        weightConfig: design.weightConfig,
                        category: { name: 'Design Cake' }
                      })}
                      className="flex flex-col text-left bg-purple-50 border border-purple-100 hover:border-purple-300 rounded-2xl overflow-hidden transition-all duration-300 hover:scale-[1.02] hover:shadow-md active:scale-[0.98] group shadow-sm"
                    >
                      <div className="h-36 w-full bg-purple-100 flex items-center justify-center overflow-hidden relative">
                        <img
                          src={getOptimizedImageUrl(design.imageUrl, { width: 360 })}
                          alt={design.name}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-700"
                        />
                        <span className="absolute top-2 right-2 bg-purple-600 text-white text-[8px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full shadow">Design</span>
                      </div>
                      <div className="p-3 w-full bg-white">
                        <p className="font-display font-bold text-sm text-foreground truncate">{design.name}</p>
                        <p className="font-mono text-[9px] text-purple-500 font-bold mt-0.5">{design.code}</p>
                        <p className="font-ui text-[10px] uppercase tracking-widest font-black text-muted-foreground mt-1">from ₹{Number(design.basePrice || 0).toFixed(0)}</p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 3. Standard Catalogue (Non-Hot-Bakes Cakes & Products) */}
            {(activeSection === "ALL" || activeSection === "CATALOG") && (() => {
              const nonHotBakeProducts = filteredProducts.filter(
                (p) => p.categoryId !== 'cmuts899k0000ygu3pigymkyy' && !(p.category?.name || '').toLowerCase().includes('hot bakes')
              );
              const displayedCatalog = activeSection === "ALL" && !search.trim() ? nonHotBakeProducts.slice(0, 8) : nonHotBakeProducts;
              return (
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="font-ui text-[10px] font-black uppercase tracking-[0.3em] text-muted-foreground flex items-center gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-gray-400"></span> Standard Catalogue ({nonHotBakeProducts.length})
                    </h3>
                    {activeSection === "ALL" && nonHotBakeProducts.length > 8 && !search.trim() && (
                      <button
                        type="button"
                        onClick={() => setActiveSection("CATALOG")}
                        className="text-[11px] font-black text-[#3E2723] bg-muted border border-border px-3 py-1 rounded-full"
                      >
                        View All {nonHotBakeProducts.length} →
                      </button>
                    )}
                  </div>
                  {displayedCatalog.length === 0 ? (
                    <div className="text-center text-muted-foreground py-12 font-editorial italic text-lg">No products found matching your search.</div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-4">
                      {displayedCatalog.map(product => (
                        <button 
                          key={product.id}
                          data-testid="standard-product-card"
                          onClick={() => setSelectedProduct({
                            ...product,
                            id: product.id,
                            name: product.name,
                            basePrice: Number(product.basePrice || product.price || 0),
                            thumbnail: product.thumbnail || product.mediumImage || product.largeImage || product.imageUrl || product.images?.[0],
                            isCustomizable: product.isCustomizable,
                            categoryId: product.categoryId,
                            requiredVendors: (product as any).requiredVendors,
                            category: product.category || { 
                              name: categories.find(c => (c as any).id === product.categoryId || c.categoryId === product.categoryId || c.slug === product.categoryId)?.name || 'Standard' 
                            }
                          })}
                          className="flex flex-col text-left bg-white border border-border hover:border-[var(--brand-deep-rose)]/30 rounded-2xl overflow-hidden transition-all duration-300 hover:scale-[1.02] hover:shadow-md active:scale-[0.98] group shadow-sm"
                        >
                          <div className="h-36 w-full bg-muted flex items-center justify-center overflow-hidden relative">
                            {(() => {
                              const img = product.thumbnail || product.mediumImage || product.largeImage || product.imageUrl || product.images?.[0]
                              return img ? (
                                <img
                                  src={getOptimizedImageUrl(img, { width: 360 })}
                                  alt={product.name}
                                  loading="lazy"
                                  decoding="async"
                                  className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-700"
                                />
                              ) : (
                                <span className="font-ui text-[9px] text-muted-foreground uppercase font-bold tracking-widest">No Image</span>
                              )
                            })()}
                          </div>
                          <div className="p-4 w-full bg-white">
                            <p className="font-display font-bold text-lg text-foreground truncate">{product.name}</p>
                            <p className="font-ui text-[11px] uppercase tracking-widest font-black text-muted-foreground mt-1">₹{Number(product.price || product.basePrice || 0).toFixed(2)}</p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* 4. Quick Instant Counter Sale Ribbon */}
            {(activeSection === "ALL" || activeSection === "COUNTER") && (
              <div className="bg-gradient-to-r from-amber-50 to-orange-50/70 border border-amber-200/90 rounded-2xl p-4 shadow-sm relative overflow-hidden">
                <div className="flex items-center justify-between mb-3 gap-2">
                  <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded-lg bg-amber-500 text-white flex items-center justify-center shadow-xs">
                      <Flash color="currentColor" size={14} variant="Bold" />
                    </div>
                    <div>
                      <h3 className="font-ui text-xs font-black uppercase tracking-wider text-amber-950 flex items-center gap-2">
                        Instant Counter Bakes (1-Tap Add)
                      </h3>
                      <p className="text-[10px] text-amber-800/80 font-medium">Breads, Biscuits, Bun, Pizza &amp; Puffs • Branch shelf stock • Never sent to kitchen</p>
                    </div>
                  </div>
                  {addedNotice && (
                    <span className="px-3 py-1 rounded-full bg-emerald-600 text-white font-bold text-[11px] animate-in fade-in zoom-in duration-150 shadow-sm">
                      {addedNotice}
                    </span>
                  )}
                </div>
                
                {/* Easy-Wording Group Pills for Instant Counter Bakes */}
                <div className="flex gap-1.5 overflow-x-auto pb-2 mb-2 scrollbar-hide">
                  {HOT_BAKE_GROUPS.map((grp) => (
                    <button
                      key={grp}
                      type="button"
                      onClick={() => setHotBakeGroup(grp)}
                      className={`px-3 py-1 rounded-full text-[10px] font-black whitespace-nowrap border transition-all ${
                        hotBakeGroup === grp
                          ? "bg-amber-600 text-white border-amber-600 shadow-2xs"
                          : "bg-white text-amber-900 border-amber-200 hover:bg-amber-100"
                      }`}
                    >
                      {grp}
                    </button>
                  ))}
                </div>

                <div className={`grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 ${activeSection === "COUNTER" ? "" : "max-h-[260px] overflow-y-auto pr-1"}`}>
                  {quickCounterItems
                    .filter((item) => {
                      const q = search.trim().toLowerCase()
                      const matchesSearch = !q || item.name.toLowerCase().includes(q)
                      const matchesGrp = hotBakeGroup === "All" || item.category === hotBakeGroup || getHotBakeGroup(item.name) === hotBakeGroup
                      return matchesSearch && matchesGrp
                    })
                    .map((item) => {
                    const stockInfo = item.catalogProductId ? hotBakeStockMap[item.catalogProductId] : undefined
                    const branchStock = stockInfo
                      ? (activeCanonBranch ? (stockInfo.byBranch[activeCanonBranch] || 0) : stockInfo.total)
                      : null
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleQuickAdd(item)}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 sm:p-3 bg-white border border-amber-200 hover:border-amber-500 hover:shadow-md rounded-xl transition-all active:scale-95 group text-left"
                      >
                        <div className="flex items-center gap-2 min-w-0 w-full">
                          <span className="text-xl sm:text-2xl shrink-0 group-hover:scale-110 transition-transform">{item.icon}</span>
                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-xs text-foreground leading-tight line-clamp-2 sm:truncate">{item.name}</p>
                            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                              <span className="text-[11px] text-amber-700 font-black">₹{item.price}</span>
                              {branchStock !== null && branchStock > 0 && (
                                <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  {branchStock} left
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <span className="self-end sm:self-center shrink-0 px-2.5 py-1 rounded-lg bg-amber-500/15 group-hover:bg-amber-500 text-amber-900 group-hover:text-white font-black text-[10px] transition-colors shadow-xs">
                          + Add
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {/* 5. Hot Bakes Section — Warasiya Kitchen Made-to-Order */}
            {(activeSection === "ALL" || activeSection === "HOT_BAKES") && hotBakeProducts.length > 0 && (!selectedCategory || selectedCategory === 'hot-bakes' || categories.find(c => c.categoryId === selectedCategory)?.name?.toLowerCase().includes('hot bakes')) && (() => {
              const filteredHotBakes = hotBakeProducts.filter((p) => {
                const q = search.trim().toLowerCase()
                const matchesSearch = !q || p.name.toLowerCase().includes(q)
                const matchesGrp = hotBakeGroup === "All" || getHotBakeGroup(p.name) === hotBakeGroup
                return matchesSearch && matchesGrp
              });
              const displayedHotBakes = activeSection === "ALL" && !search.trim() ? filteredHotBakes.slice(0, 8) : filteredHotBakes;
              return (
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <h3 className="font-ui text-[10px] font-black uppercase tracking-[0.3em] text-muted-foreground flex items-center gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span> Hot Bakes 🔥 — Bake Fresh at Warasiya ({filteredHotBakes.length})
                    </h3>
                    {activeSection === "ALL" && filteredHotBakes.length > 8 && !search.trim() && (
                      <button
                        type="button"
                        onClick={() => setActiveSection("HOT_BAKES")}
                        className="text-[11px] font-black text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1 rounded-full shrink-0"
                      >
                        View All {filteredHotBakes.length} →
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground mb-3">
                    Sends directly to Warasiya Hot Bakes Chefs (auto driver transfer when Ready) • Does not deduct branch counter inventory
                  </p>
                  {activeSection === "HOT_BAKES" && (
                    <div className="flex gap-1.5 overflow-x-auto pb-2 mb-3 scrollbar-hide">
                      {HOT_BAKE_GROUPS.map((grp) => (
                        <button
                          key={grp}
                          type="button"
                          onClick={() => setHotBakeGroup(grp)}
                          className={`px-3 py-1 rounded-full text-[10px] font-black whitespace-nowrap border transition-all ${
                            hotBakeGroup === grp
                              ? "bg-amber-600 text-white border-amber-600 shadow-2xs"
                              : "bg-white text-amber-900 border-amber-200 hover:bg-amber-100"
                          }`}
                        >
                          {grp}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-4">
                    {displayedHotBakes.map(product => (
                      <button
                        key={product.id}
                        onClick={() => setSelectedProduct({
                          id: product.id,
                          name: product.name,
                          basePrice: product.basePrice,
                          thumbnail: product.thumbnail || product.imageUrl,
                          isCustomizable: false,
                          categoryId: product.categoryId,
                          category: { name: 'Hot Bakes' }
                        })}
                        className="flex flex-col text-left bg-amber-50 border border-amber-100 hover:bg-amber-100 hover:border-amber-200 rounded-2xl overflow-hidden transition-all duration-300 hover:scale-[1.02] active:scale-[0.98] group shadow-sm"
                      >
                        <div className="h-32 w-full bg-amber-900/10 flex items-center justify-center overflow-hidden relative">
                          {product.thumbnail || product.imageUrl ? (
                            <div className="absolute inset-0 bg-cover bg-center opacity-80 group-hover:scale-110 transition-transform duration-700" style={{ backgroundImage: `url(${product.thumbnail || product.imageUrl})` }} />
                          ) : (
                            <div className="absolute inset-0 bg-[url('https://images.unsplash.com/photo-1621236378699-8597faf6a176?w=500&q=80')] bg-cover bg-center opacity-50 mix-blend-multiply group-hover:scale-110 transition-transform duration-700" />
                          )}
                          <span className="relative z-10 font-ui text-[10px] text-amber-900 bg-amber-200/90 px-3 py-1 rounded-full font-black tracking-widest uppercase shadow-md flex items-center gap-1 backdrop-blur-sm">
                            🔥 Bake Fresh
                          </span>
                        </div>
                        <div className="p-3.5 w-full bg-white flex-1 flex flex-col justify-between">
                          <div>
                            <p className="font-display font-bold text-base text-foreground line-clamp-2 transition-colors leading-tight">{product.name}</p>
                            <p className="font-ui text-[9px] uppercase tracking-wider font-extrabold text-amber-600 mt-1">
                              Warasiya Hot Bakes Chefs
                            </p>
                          </div>
                          <p className="font-ui font-black text-sm text-foreground mt-1.5">₹{product.basePrice}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}
            
          </div>
        )}
      </div>
      
      <style dangerouslySetInnerHTML={{__html:`
        .scrollbar-hide::-webkit-scrollbar { display: none; }
        .scrollbar-hide { -ms-overflow-style: none; scrollbar-width: none; }
        .custom-scrollbar::-webkit-scrollbar { width: 6px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(0,0,0,0.1); border-radius: 10px; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: rgba(0,0,0,0.2); }
      `}} />
    </div>
  )
}
