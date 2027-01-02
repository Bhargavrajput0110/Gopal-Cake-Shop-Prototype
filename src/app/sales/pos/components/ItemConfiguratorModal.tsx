"use client"

import * as React from "react"
import { CloseSquare, SearchNormal1 } from "iconsax-react"
import { useCart } from "@/context/CartContext"
import { Button } from "@/components/ui/button"
import { useQuery } from "@tanstack/react-query"
import { fetchClient } from "@/lib/api/client"
import { ALL_FLAVOURS, getFlavourSurcharge } from "@/lib/flavours"
import { SearchableFlavourPicker } from "@/components/ui/SearchableFlavourPicker"
import CloudinaryUploader from "@/components/ui/CloudinaryUploader"
import { isFlowerOrBouquetItem, isHotBakeOrSavouriesItem } from "@/lib/itemUtils"

interface ItemConfiguratorModalProps {
  cartItemId: string
  onClose: () => void
}

export function ItemConfiguratorModal({ cartItemId, onClose }: ItemConfiguratorModalProps) {
  const { items: cart, updateItemConfig } = useCart()
  const item = cart.find(i => i.cartItemId === cartItemId)

  const isFlowerOrBouquet = isFlowerOrBouquetItem(item)
  const isHotBake = isHotBakeOrSavouriesItem(item)
  const isMuffin = Boolean(
    item && /\bmuffin\b/i.test(`${item.name || ''}`) && !/tea\s*cake/i.test(`${item.name || ''}`)
  )
  const isPlumCake = Boolean(
    item && /plum\s*cake/i.test(`${item.name || ''}`)
  )
  const isTeaCake = Boolean(
    !isMuffin && !isPlumCake && item && /tea\s*cake|dry\s*cake|mawa\s*cake/i.test(`${item.name || ''} ${item.variant || ''}`)
  )
  const isCake = !isFlowerOrBouquet && !isHotBake

  // Base price per kg — used to auto-recalculate when weight changes
  const basePricePerKg = React.useRef<number>(
    (item?.price || 0) / (parseFloat(String(item?.weight || 1)) || 1)
  )

  const [price, setPrice] = React.useState<number>(item?.price || 0)
  const [weight, setWeight] = React.useState<string>(String(item?.weight || (isCake ? 1 : 0)))
  const [flavor, setFlavor] = React.useState(item?.flavor || "")
  const [messageOnCake, setMessageOnCake] = React.useState(item?.messageOnCake || "")
  const [requiredVendors, setRequiredVendors] = React.useState<string[]>(item?.requiredVendors || [])

  // Design Library state
  const [activeTab, setActiveTab] = React.useState<"config" | "design" | "reference">("config")
  const [search, setSearch] = React.useState("")

  // Design selection
  const [selectedDesign, setSelectedDesign] = React.useState<any>(
    item?.designId ? { id: item.designId, name: item.designName, code: item.designCode, imageUrl: item.designImageUrl } : null
  )

  // Reference Images (max 8)
  const [referenceImages, setReferenceImages] = React.useState<string[]>(item?.referenceImages || [])
  const [isUploadingImage, setIsUploadingImage] = React.useState(false)

  const { data: designsPayload, isLoading: isLoadingDesigns } = useQuery({
    queryKey: ['pos-designs', search],
    queryFn: async () => {
      const res = await fetchClient<any>(`/designs?search=${search}`)
      return res.data || { items: [] }
    },
    enabled: activeTab === 'design'
  })

  const [flavorError, setFlavorError] = React.useState(false)

  if (!item) return null

  // When weight changes → auto-recalculate price based on price-per-kg
  const handleWeightChange = (val: string) => {
    setWeight(val)
    const w = parseFloat(val)
    if (w > 0 && basePricePerKg.current > 0) {
      setPrice(Math.round(basePricePerKg.current * w))
    }
  }

  // If staff manually sets price → update basePricePerKg so future weight changes stay proportional
  const handlePriceChange = (val: number) => {
    setPrice(val)
    const w = parseFloat(weight) || 1
    if (w > 0) basePricePerKg.current = val / w
  }

  const handleSave = () => {
    if (isUploadingImage) return
    if (isCake && !flavor) {
      setFlavorError(true)
      setActiveTab("config")
      return
    }
    if (item.isCustomizable && !selectedDesign && referenceImages.length === 0) {
      setActiveTab("reference")
      return
    }
    updateItemConfig(cartItemId, {
      price,
      weight: isCake ? (parseFloat(weight) || 1) : 0,
      flavor: isCake ? flavor : undefined,
      messageOnCake: isHotBake ? undefined : messageOnCake,
      shape: "",
      boxCount: 1,
      designId: selectedDesign?.id,
      designName: selectedDesign?.name,
      designCode: selectedDesign?.code,
      designImageUrl: selectedDesign?.imageUrl,
      referenceImages,
      requiredVendors
    })
    onClose()
  }

  const flavourSurcharge = flavor ? getFlavourSurcharge(flavor, parseFloat(weight) || 1) : 0
  const totalPrice = price + flavourSurcharge

  return (
    // z-[200] ensures modal sits above the cart bottom bar (which uses z-50)
    <div className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex flex-col">
      <div className="flex-1 flex flex-col bg-card w-full max-w-3xl mx-auto my-auto max-h-[92dvh] rounded-xl border border-border shadow-xl animate-in fade-in zoom-in duration-200 overflow-hidden">

        {/* Header */}
        <div className="p-4 border-b border-border bg-muted/20 flex justify-between items-center shrink-0">
          <div>
            <h2 className="text-lg font-bold">{item.name}</h2>
            <p className="text-xs text-muted-foreground">Configure this item</p>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-muted rounded text-muted-foreground transition-colors">
            <CloseSquare color="currentColor" className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs (only for customizable items) */}
        {item.isCustomizable && (
          <div className="flex border-b border-border bg-muted/10 shrink-0">
            {(["config", "design", "reference"] as const).map(tab => (
              <button
                key={tab}
                className={`flex-1 py-2.5 px-3 font-bold text-xs uppercase tracking-wide ${activeTab === tab ? 'border-b-2 border-primary text-primary' : 'text-muted-foreground'}`}
                onClick={() => setActiveTab(tab)}
              >
                {tab === "config" ? "Config" : tab === "design" ? "Design" : "References"}
              </button>
            ))}
          </div>
        )}

        {/* Scrollable content */}
        <div className="flex-1 overflow-y-auto p-4">

          {/* ── CONFIG TAB ── */}
          {activeTab === 'config' && (
            <div className="space-y-4">

              {/* Price + Weight */}
              <div className="flex gap-3">
                {/* Custom Price */}
                <div className={`${isCake ? 'flex-1' : 'w-full'} space-y-1.5 bg-amber-50 border border-amber-200 p-3 rounded-xl`}>
                  <label className="text-xs font-bold text-amber-900 block">Custom Price (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={price || ''}
                    onChange={e => handlePriceChange(Math.max(0, Number(e.target.value) || 0))}
                    placeholder="Agreed price..."
                    className="w-full p-2 bg-white border border-amber-300 rounded-lg text-lg font-black text-amber-950 focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                  {isCake && <p className="text-[10px] text-amber-700">₹{basePricePerKg.current.toFixed(0)}/kg</p>}
                </div>

                {/* Weight (Fixed for Muffin, 0.25–2kg for Plum Cake, custom presets for Tea Cake & Cakes) */}
                {isCake && (
                  <div className="flex-1 space-y-1.5 bg-background border border-input p-3 rounded-xl">
                    {isMuffin ? (
                      <div className="flex flex-col justify-center h-full space-y-1.5">
                        <label className="text-xs font-bold block">Size</label>
                        <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-sm font-black">
                          Muffin (Fixed Size)
                        </div>
                        <p className="text-[10px] text-muted-foreground">Standard fixed muffin size</p>
                      </div>
                    ) : (
                      <>
                    <div className="flex justify-between items-center">
                      <label className="text-xs font-bold block">Weight (kg)</label>
                      <span className="text-[11px] font-bold text-primary font-mono">
                        {parseFloat(weight) === 0.15 ? 'Muffin' : parseFloat(weight) < 1 ? `${Math.round(parseFloat(weight) * 1000)}g` : `${weight}kg`}
                      </span>
                    </div>
                    <input
                      type="number"
                      step="0.25"
                      min="0.25"
                      max={isPlumCake || isTeaCake ? "2" : "10"}
                      value={weight}
                      onFocus={e => { if (e.target.value === '1') setWeight('') }}
                      onBlur={e => { if (!e.target.value || parseFloat(e.target.value) <= 0) { setWeight('1'); handleWeightChange('1') } }}
                      onChange={e => handleWeightChange(e.target.value)}
                      className="w-full p-2 bg-background border border-input rounded-lg text-lg font-black focus:outline-none focus:ring-2 focus:ring-primary/40"
                    />
                    {/* Preset Pills — Plum Cake: 0.25–2kg; Tea Cake: 250 gm, Muffin (Fixed), 500 gm, 1kg, 1.5 kg, 2kg */}
                    <div className="flex flex-wrap gap-1 pt-1">
                      {(isPlumCake
                        ? [
                            { label: "250 gm", val: "0.25" },
                            { label: "500 gm", val: "0.5" },
                            { label: "750 gm", val: "0.75" },
                            { label: "1kg", val: "1" },
                            { label: "1.5 kg", val: "1.5" },
                            { label: "2kg", val: "2" },
                          ]
                        : isTeaCake
                        ? [
                            { label: "250 gm", val: "0.25" },
                            { label: "Muffin (Fixed)", val: "0.15" },
                            { label: "500 gm", val: "0.5" },
                            { label: "1kg", val: "1" },
                            { label: "1.5 kg", val: "1.5" },
                            { label: "2kg", val: "2" },
                          ]
                        : [
                            { label: "250g", val: "0.25" },
                            { label: "500g", val: "0.5" },
                            { label: "750g", val: "0.75" },
                            { label: "1kg", val: "1" },
                            { label: "1.5kg", val: "1.5" },
                            { label: "2kg", val: "2" },
                            { label: "2.5kg", val: "2.5" },
                            { label: "3kg", val: "3" },
                            { label: "5kg", val: "5" },
                            { label: "10kg", val: "10" },
                          ]
                      ).map(preset => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => handleWeightChange(preset.val)}
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded border transition-colors ${
                            parseFloat(weight) === parseFloat(preset.val)
                              ? 'bg-primary text-primary-foreground border-primary'
                              : 'bg-muted/50 hover:bg-muted text-muted-foreground border-border'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                    <p className="text-[10px] text-muted-foreground">Changes price automatically</p>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Flavor (Only for Cakes) — Searchable so typing e.g. "swiss" filters instantly */}
              {isCake && (
                <div className="space-y-1.5">
                  <label className="text-sm font-bold text-rose-600">Flavor *</label>
                  <SearchableFlavourPicker
                    value={flavor}
                    onChange={(val) => {
                      setFlavor(val);
                      setFlavorError(false);
                    }}
                    hasError={flavorError}
                    placeholder="Type flavour (e.g. Swiss, Truffle, Rasmalai)..."
                  />
                  {flavorError && <p className="text-[10px] text-rose-600 font-bold">Please select a flavor before adding to cart.</p>}
                </div>
              )}

              {/* Message on Cake / Ribbon Note */}
              {isCake && (
                <div className="space-y-1.5">
                  <label className="text-sm font-bold">Message on Cake</label>
                  <input
                    type="text"
                    placeholder="e.g. Happy Birthday Aarav"
                    value={messageOnCake}
                    onChange={e => setMessageOnCake(e.target.value)}
                    className="w-full p-2.5 bg-background border border-input rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
                  />
                </div>
              )}

              {isFlowerOrBouquet && (
                <div className="space-y-1.5">
                  <label className="text-sm font-bold flex items-center gap-1.5">
                    🌸 Ribbon / Greeting Card Note (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Happy Anniversary Mom & Dad 💕"
                    value={messageOnCake}
                    onChange={e => setMessageOnCake(e.target.value)}
                    className="w-full p-2.5 bg-background border border-input rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
                  />
                </div>
              )}

              {/* Required Vendors (custom items only) */}
              {item.isCustomizable && (
                <div className="space-y-2 pt-4 border-t border-border">
                  <label className="text-sm font-bold">Required Vendors</label>
                  <p className="text-xs text-muted-foreground">External dependencies for this custom cake.</p>
                  <div className="flex gap-4 flex-wrap">
                    {[
                      { id: "VENDOR_FLORIST", label: "🌸 Florist" },
                      { id: "VENDOR_ACRYLIC", label: "🔷 Acrylic Toppers" },
                      { id: "VENDOR_PHOTO", label: "📷 Photo Prints" }
                    ].map(v => (
                      <label key={v.id} className="flex items-center gap-2 text-sm cursor-pointer">
                        <input
                          type="checkbox"
                          checked={requiredVendors.includes(v.id)}
                          onChange={e => {
                            if (e.target.checked) setRequiredVendors([...requiredVendors, v.id])
                            else setRequiredVendors(requiredVendors.filter(id => id !== v.id))
                          }}
                          className="rounded border-input text-primary focus:ring-primary"
                        />
                        {v.label}
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── DESIGN TAB ── */}
          {activeTab === 'design' && (
            <div className="space-y-4 flex flex-col h-full">
              <div className="relative">
                <SearchNormal1 color="currentColor" className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <input
                  type="text"
                  placeholder="Search design by name, code, tags..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 bg-background border border-input rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/50"
                />
              </div>
              <div className="flex-1 overflow-y-auto">
                {isLoadingDesigns ? (
                  <div className="flex justify-center py-10">
                    <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                  </div>
                ) : (
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                    {selectedDesign && (
                      <div className="col-span-full mb-2 flex items-center justify-between p-3 bg-primary/10 border border-primary/30 rounded-lg">
                        <div className="flex items-center gap-3">
                          <img src={selectedDesign.imageUrl} className="w-10 h-10 object-cover rounded" alt="Selected" />
                          <div>
                            <p className="font-bold text-primary text-sm">{selectedDesign.name}</p>
                            <p className="font-mono text-xs text-muted-foreground">{selectedDesign.code}</p>
                          </div>
                        </div>
                        <Button variant="outline" size="sm" onClick={() => setSelectedDesign(null)}>Clear</Button>
                      </div>
                    )}
                    {designsPayload?.items?.map((design: any) => (
                      <div
                        key={design.id}
                        onClick={() => setSelectedDesign(design)}
                        className={`cursor-pointer rounded-lg overflow-hidden border-2 transition-all ${selectedDesign?.id === design.id ? 'border-primary ring-2 ring-primary/20' : 'border-border hover:border-primary/50'}`}
                      >
                        <div className="aspect-square bg-muted">
                          <img src={design.imageUrl} className="w-full h-full object-cover" alt={design.name} />
                        </div>
                        <div className="p-2 bg-card">
                          <p className="font-bold text-xs truncate">{design.name}</p>
                          <p className="font-mono text-[10px] text-muted-foreground">{design.code}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ── REFERENCE TAB ── */}
          {activeTab === 'reference' && (
            <div className="space-y-4">
              <div className="p-4 bg-muted/30 border border-border rounded-xl">
                <h3 className="font-bold text-sm mb-1">Upload Customer References</h3>
                <p className="text-xs text-muted-foreground mb-4">Max 8 images. Uploaded securely to Cloudinary.</p>
                <CloudinaryUploader
                  existingImages={referenceImages}
                  maxFiles={8}
                  onUploadSuccess={(urls) => setReferenceImages(urls)}
                  onUploadingChange={setIsUploadingImage}
                  folder="gopal-cakes/references"
                />
              </div>
            </div>
          )}
        </div>

        {/* ── STICKY FOOTER ── */}
        <div className="p-4 border-t border-border bg-muted/20 shrink-0 space-y-3">
          {/* Price summary */}
          <div className="flex items-center justify-between bg-background border border-border rounded-xl px-4 py-3">
            <div>
              <p className="text-xs text-muted-foreground">Base Price</p>
              <p className="font-bold">₹{price.toLocaleString('en-IN')}</p>
            </div>
            {flavourSurcharge > 0 && (
              <div className="text-right">
                <p className="text-xs text-primary">Flavour Surcharge</p>
                <p className="font-bold text-primary">+₹{flavourSurcharge.toLocaleString('en-IN')}</p>
              </div>
            )}
            <div className="text-right">
              <p className="text-xs text-muted-foreground">Total</p>
              <p className="text-xl font-black text-primary">₹{totalPrice.toLocaleString('en-IN')}</p>
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex gap-2">
            {item.isCustomizable && activeTab !== 'config' && (
              <Button variant="outline" className="shrink-0" onClick={() => setActiveTab('config')}>← Config</Button>
            )}
            <Button variant="outline" className="flex-1" onClick={onClose}>Cancel</Button>
            <Button onClick={handleSave} disabled={isUploadingImage} className="flex-1 font-bold bg-primary text-white disabled:opacity-60">
              {isUploadingImage ? "Uploading Photo…" : "✓ Add to Cart"}
            </Button>
          </div>
        </div>

      </div>
    </div>
  )
}
