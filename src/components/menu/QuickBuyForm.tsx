"use client";

import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { useCart } from '@/context/CartContext';
import { WEIGHT_OPTIONS, getFlavourSurcharge } from '@/lib/flavours';
import { useActiveFlavours } from '@/hooks/useActiveFlavours';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import Image from 'next/image';
import { NotificationToast } from '@/components/ui/NotificationToast';
import CloudinaryUploader from "@/components/ui/CloudinaryUploader";
import { GalleryAdd, ArrowLeft } from "iconsax-react";

export function QuickBuyForm({ product, onClose, isCustom = false, isPhotoCake = false, editingCartItem, initialWeight, initialFlavour, isPOSMode = false, isModal = true }: { product: any, onClose?: () => void, isCustom?: boolean, isPhotoCake?: boolean, editingCartItem?: any, initialWeight?: string, initialFlavour?: string, isPOSMode?: boolean, isModal?: boolean }) {
  const { addItem, updateItemConfig, setIsCartOpen } = useCart();
  const flavours = useActiveFlavours();
  
  const catName = (product?.category?.name || "").toLowerCase();
  const catSlug = (product?.category?.slug || "").toLowerCase();
  const prodName = (product?.name || "").toLowerCase();
  const reqVendors: string[] = Array.isArray(product?.requiredVendors) ? product.requiredVendors : [];

  const isFlowerOrBouquet = Boolean(
    product?.categoryId === 'cmv9h4efd0000a0u3u8yom3qt' ||
    catSlug === 'bouquets' ||
    catName.includes('bouquet') ||
    catName.includes('flower') ||
    prodName.includes('bouquet') ||
    prodName.includes('rose') ||
    reqVendors.includes('VENDOR_FLORIST')
  );

  const isHotBake = Boolean(
    product?.categoryId === 'cmuts899k0000ygu3pigymkyy' || 
    catName.includes('hot bakes') ||
    catName.includes('savouries') ||
    catName.includes('puff') ||
    prodName.includes('puff') ||
    (!catName.includes('cake') && !prodName.includes('cake') && (
      catName.includes('bread') || catName.includes('biscuit') || catName.includes('bun') || catName.includes('pizza') ||
      prodName.includes('bread') || prodName.includes('biscuit') || prodName.includes('bun') || prodName.includes('pizza')
    ))
  );

  const isMuffin = Boolean(
    (catName.includes('muffin') || prodName.includes('muffin')) &&
    !catName.includes('tea cake') && !prodName.includes('tea cake')
  );

  const isPlumCake = Boolean(
    catName.includes('plum cake') ||
    catSlug.includes('plum-cake') ||
    prodName.includes('plum cake')
  );

  const isTeaCake = Boolean(
    !isMuffin && !isPlumCake && (
      catName.includes('tea cake') ||
      catSlug.includes('tea-cake') ||
      catName.includes('dry cake') ||
      prodName.includes('tea cake') ||
      prodName.includes('dry cake') ||
      prodName.includes('mawa cake')
    )
  );

  const isMerchandiseOrAccessory = Boolean(
    catName.includes('accessory') ||
    catName.includes('accessories') ||
    catName.includes('merchandise') ||
    catName.includes('candle') ||
    catName.includes('topper')
  );

  const isCake = !isFlowerOrBouquet && !isHotBake && !isMerchandiseOrAccessory;

  useEffect(() => {
    if (!isModal) return;
    // Prevent touchpad scroll bleeding to the background webpage when rendered in modal
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [isModal]);
  
  const TEA_CAKE_WEIGHT_OPTIONS = [
    { value: "250 gm", label: "250 gm" },
    { value: "Muffin", label: "Muffin (Fixed)" },
    { value: "500 gm", label: "500 gm" },
    { value: "1kg", label: "1kg" },
    { value: "1.5 kg", label: "1.5 kg" },
    { value: "2kg", label: "2kg" },
  ];

  const PLUM_CAKE_WEIGHT_OPTIONS = [
    { value: "250 gm", label: "250 gm (0.25 kg)" },
    { value: "500 gm", label: "500 gm (0.5 kg)" },
    { value: "750 gm", label: "750 gm (0.75 kg)" },
    { value: "1kg", label: "1kg" },
    { value: "1.5 kg", label: "1.5 kg" },
    { value: "2kg", label: "2kg" },
  ];

  let initialAvailableWeights = isMuffin
    ? [{ value: "Muffin", label: "Muffin (Fixed Size)" }]
    : isPlumCake
      ? [...PLUM_CAKE_WEIGHT_OPTIONS]
      : isTeaCake
        ? [...TEA_CAKE_WEIGHT_OPTIONS]
        : isCake 
          ? [...WEIGHT_OPTIONS] 
          : [{ value: isFlowerOrBouquet ? '1 Bouquet' : isHotBake ? 'Piece' : 'Unit', label: isFlowerOrBouquet ? 'Fresh Arrangement' : isHotBake ? '1 Piece' : '1 Unit' }];
  let initialDefaultWeight = isMuffin
    ? "Muffin"
    : (isPlumCake || isTeaCake)
      ? "250 gm"
      : isCake
        ? "500g"
        : (isFlowerOrBouquet ? "1 Bouquet" : isHotBake ? "Piece" : "Unit");
  let wc: any = null;
  
  // Parse weight utility
  const parseWeight = (w: string) => {
    if (!w) return 0;
    const lower = String(w).toLowerCase();
    if (lower.includes('muffin')) return 0.15;
    if (lower.includes('kg')) return parseFloat(lower) || 0;
    if (lower.includes('g')) return (parseFloat(lower) || 0) / 1000;
    const num = parseFloat(lower);
    if (!isNaN(num)) return num;
    return 0;
  };
  
  if (product?.weightConfig) {
    try {
      wc = typeof product.weightConfig === 'string' ? JSON.parse(product.weightConfig) : product.weightConfig;
      if (wc && typeof wc === 'object' && Object.keys(wc).length > 0) {
        const keys = Object.keys(wc).map(Number).sort((a,b) => a-b);
        // For keys like 1.5, we want value to be "1.5kg", for 0.5 we want "500g"
        initialAvailableWeights = keys.map(k => {
            const valStr = k >= 1 ? `${k}kg` : `${k*1000}g`;
            return {
                value: valStr,
                label: k >= 1 ? `${k} kg` : `${k*1000} g`,
                price: wc[k]?.price || 0
            };
        });
        initialDefaultWeight = initialAvailableWeights[0].value;
      }
    } catch(e) {}
  } else if (Array.isArray(product?.availableWeights) && product.availableWeights.length > 0 && isCake) {
    initialAvailableWeights = product.availableWeights;
    initialDefaultWeight = initialAvailableWeights[0].value;
  } else if (Array.isArray(editingCartItem?.availableWeights) && editingCartItem.availableWeights.length > 0 && isCake) {
    initialAvailableWeights = editingCartItem.availableWeights;
    initialDefaultWeight = initialAvailableWeights[0].value;
  }

  const normalizeWeightOption = (raw: string | undefined, opts: any[]) => {
    if (!raw) return undefined;
    const direct = opts.find((w: any) => w.value === raw);
    if (direct) return direct.value;
    const norm = String(raw).toLowerCase().replace(/\s+/g, '');
    const fuzzy = opts.find(
      (w: any) =>
        String(w.value || '').toLowerCase().replace(/\s+/g, '') === norm ||
        String(w.label || '').toLowerCase().replace(/\s+/g, '') === norm
    );
    return fuzzy ? fuzzy.value : raw;
  };
    
  // Apply minimum weight filtering for products with minWeight (like Design Cakes)
  const effectiveMinWeight = product?.minWeight || product?.recommendedWeight;
  if (effectiveMinWeight) {
    const minW = parseWeight(effectiveMinWeight);
    if (minW > 0) {
       initialAvailableWeights = initialAvailableWeights.filter((w: any) => parseWeight(w.value) >= minW);
       if (initialAvailableWeights.length > 0) {
           initialDefaultWeight = initialAvailableWeights[0].value;
       }
    }
  }

  const getInitialState = (key: string, fallback: any) => {
    if (editingCartItem) {
      if (key === 'selectedWeight' && editingCartItem.variant) {
        return normalizeWeightOption(editingCartItem.variant, initialAvailableWeights) || editingCartItem.variant;
      }
      if (key === 'selectedFlavour' && editingCartItem.flavor) {
        return editingCartItem.flavor;
      }
      if (key === 'isPhotoCakeOption' && editingCartItem.isPhotoCake !== undefined) {
        return Boolean(editingCartItem.isPhotoCake);
      }
      if (editingCartItem[key] !== undefined) {
        return editingCartItem[key];
      }
    }
    if (isCustom && typeof window !== 'undefined') {
      try {
        const saved = sessionStorage.getItem('gcs_custom_cake_draft');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed[key] !== undefined) {
            return key === 'selectedWeight'
              ? (normalizeWeightOption(parsed[key], initialAvailableWeights) || parsed[key])
              : parsed[key];
          }
        }
      } catch(e) {}
    }
    
    return fallback;
  };

  const [availableWeights, setAvailableWeights] = useState<any[]>(initialAvailableWeights);
  const [selectedWeight, setSelectedWeight] = useState(() =>
    normalizeWeightOption(initialWeight, initialAvailableWeights) || getInitialState('selectedWeight', initialDefaultWeight)
  );
  const [selectedFlavour, setSelectedFlavour] = useState(() => initialFlavour || getInitialState('selectedFlavour', ''));
  const [flavourDropdownOpen, setFlavourDropdownOpen] = useState(false);
  const [flavourSearch, setFlavourSearch] = useState('');
  const flavourContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!flavourDropdownOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (flavourContainerRef.current && !flavourContainerRef.current.contains(e.target as Node)) {
        setFlavourDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [flavourDropdownOpen]);
  const [messageOnCake, setMessageOnCake] = useState(() => getInitialState('messageOnCake', ''));
  const [notes, setNotes] = useState(() => getInitialState('notes', ''));
  const [toast, setToast] = useState<{ id: string; title: string; message: string; variant: 'info' | 'success' | 'warning' } | null>(null);
  const [referenceImages, setReferenceImages] = useState<string[]>(() => getInitialState('referenceImages', []));
  const [printImage, setPrintImage] = useState<string>(() => getInitialState('printImage', ''));
  const [uploadingCount, setUploadingCount] = useState(0);
  const isUploadingImage = uploadingCount > 0;
  const handleUploadingChange = React.useCallback((uploading: boolean) => {
    setUploadingCount((c) => Math.max(0, c + (uploading ? 1 : -1)));
  }, []);
  // Safely parse stored printImage list without splitting Cloudinary transform commas (e.g. f_auto,q_auto,w_1200)
  const parsedPrintImages = React.useMemo(() => {
    if (!printImage) return [];
    return printImage
      .split(/\||,(?=https?:\/\/|\/)/)
      .map((u) => u.trim())
      .filter(Boolean);
  }, [printImage]);
  const [isPhotoCakeOption, setIsPhotoCakeOption] = useState<boolean>(() => Boolean(isPhotoCake || editingCartItem?.isPhotoCake || getInitialState('isPhotoCakeOption', false)));
  const [tierConfig, setTierConfig] = useState<string>("");
  const [overridePrice, setOverridePrice] = useState<string>("");



  useEffect(() => {
    if (isCustom && typeof window !== 'undefined') {
      const stateToSave = {
        selectedWeight,
        selectedFlavour,
        messageOnCake,
        notes,
        referenceImages,
        printImage,
        isPhotoCakeOption
      };
      sessionStorage.setItem('gcs_custom_cake_draft', JSON.stringify(stateToSave));
    }
  }, [isCustom, selectedWeight, selectedFlavour, messageOnCake, notes, referenceImages, printImage, isPhotoCakeOption]);

  const handleFlavourChange = (val: string) => {
    setSelectedFlavour(val);
    const weightVal = parseFloat(selectedWeight || "0");
    const weightKg = (selectedWeight || "").toLowerCase().includes("kg") ? weightVal : ((selectedWeight || "").toLowerCase().includes("g") ? weightVal / 1000 : weightVal);
    const surcharge = val ? getFlavourSurcharge(val, weightKg) : 0;
    
    if (surcharge > 0) {
      setToast({
        id: Date.now().toString(),
        title: 'Premium Flavour Selected',
        message: `${val} is a premium flavour and will cost extra depending on the size of the cake.`,
        variant: 'info'
      });
    }
  };

  // Calculate dynamic price based on weight
  let currentPrice = Number(product?.basePrice || product?.price || 600);
  
  if (isCake && !isMuffin) {
    const selectedOption = availableWeights.find((w: any) => w.value === selectedWeight);
    if (selectedOption && Number(selectedOption.price) > 0) {
      currentPrice = Number(selectedOption.price);
    } else if (!(wc && typeof wc === 'object' && Object.keys(wc).length > 0)) {
      const basePrices: Record<string, number> = {
        "muffin": 100,
        "250g": 350, "250gm": 350, "500g": 600, "500gm": 600, "750g": 850, "1kg": 1100,
        "1.5kg": 1600, "2kg": 2100, "2.5kg": 2600, "3kg": 3000,
        "3.5kg": 3500, "4kg": 4000, "4.5kg": 4400, "5kg": 4800,
        "5.5kg": 5250, "6kg": 5700, "6.5kg": 6150, "7kg": 6600,
        "7.5kg": 7000, "8kg": 7450, "8.5kg": 7900, "9kg": 8300, "9.5kg": 8750, "10kg": 9200,
      };
      const normSelectedWeight = String(selectedWeight || "").toLowerCase().replace(/\s+/g, '');
      if (normSelectedWeight && basePrices[normSelectedWeight]) {
        const scale = basePrices[normSelectedWeight] / basePrices["500g"];
        currentPrice = Math.round(currentPrice * scale);
      }
    }
  }

  // Add flavour surcharge (ONLY for cakes)
  const weightVal = parseFloat(selectedWeight || "0");
  const weightKg = (selectedWeight || "").toLowerCase().includes("kg") ? weightVal : ((selectedWeight || "").toLowerCase().includes("g") ? weightVal / 1000 : weightVal);
  const surcharge = (isCake && selectedFlavour) ? getFlavourSurcharge(selectedFlavour, weightKg) : 0;
  
  let finalPrice = currentPrice + surcharge;
  if ((isCustom || (isPOSMode && isPhotoCake)) && overridePrice && !isNaN(Number(overridePrice))) {
    finalPrice = Number(overridePrice);
  }

  const handleAddToCart = () => {
    if (isUploadingImage) {
      setToast({
        id: Date.now().toString(),
        title: 'Photo Still Uploading',
        message: 'Please wait for your photo to finish uploading and loading before adding to cart.',
        variant: 'warning'
      });
      return;
    }
    if (isCake && !selectedWeight) {
      setToast({
        id: Date.now().toString(),
        title: 'Selection Required',
        message: 'Please select a cake weight.',
        variant: 'warning'
      });
      return;
    }
    if (isCake && !selectedFlavour) {
      setToast({
        id: Date.now().toString(),
        title: 'Selection Required',
        message: 'Please select a cake flavour.',
        variant: 'warning'
      });
      return;
    }

    if ((isPhotoCake || isPhotoCakeOption) && parsedPrintImages.length === 0) {
      setToast({
        id: Date.now().toString(),
        title: 'Photo Print Image Required',
        message: 'Please upload the photo for edible sugar sheet printing before adding to cart.',
        variant: 'warning'
      });
      return;
    }

    const isDesignCakeProduct = product.categoryId === 'design' || Boolean(product.designId) || product.category?.name === 'Design Cake';
    if (isCustom && !isDesignCakeProduct && referenceImages.length === 0) {
      setToast({
        id: Date.now().toString(),
        title: 'Reference Photo Required',
        message: 'Please upload at least 1 reference photo for Customize Cake before adding to cart.',
        variant: 'warning'
      });
      return;
    }

    const itemPayload = {
      productId: product.id,
      name: product.name,
      price: (isCustom && product.id === 'custom-cake-studio' && !overridePrice) ? 0 : finalPrice,
      basePrice: Number(product.basePrice || product.price || finalPrice),
      quantity: editingCartItem ? editingCartItem.quantity : 1,
      image: product.thumbnail || product.imageUrl || product.image,
      variant: isFlowerOrBouquet ? '1 Bouquet' : isHotBake ? 'Piece' : isCake ? selectedWeight : 'Unit',
      flavor: isCake ? selectedFlavour : undefined,
      messageOnCake: messageOnCake.trim() || undefined,
      notes: notes.trim() || undefined,
      referenceImages: referenceImages.length > 0 ? referenceImages : undefined,
      printImage: printImage || undefined,
      isPhotoCake: Boolean(isPhotoCake || isPhotoCakeOption),
      designId: product.designId,
      isCustom: isCustom, // Flag to indicate this requires a quote
      requiredVendors: product.requiredVendors,
      availableWeights: isCake ? availableWeights.map((w: any) => ({ value: w.value, label: w.label, price: w.price })) : undefined,
    };

    if (editingCartItem) {
      updateItemConfig(editingCartItem.cartItemId, itemPayload);
      setIsCartOpen(true);
    } else {
      addItem(itemPayload);
    }
    
    // Clear draft if it was successfully added/updated
    if (isCustom && typeof window !== 'undefined') {
      sessionStorage.removeItem('gcs_custom_cake_draft');
    }

    if (onClose) onClose();
  };

  return (
    <div 
      className="flex flex-col flex-1 min-h-0 h-full w-full max-h-full overflow-hidden bg-background"
      data-lenis-prevent="true"
      data-lenis-prevent-wheel="true"
      data-lenis-prevent-touch="true"
    >
      {/* 1. FIXED TOP HEADER CAKE PHOTO (Hidden on embedded /custom page when there is no image) */}
      {(isModal || Boolean(product.thumbnail || product.imageUrl || product.image)) && (
        <div className="relative w-full h-[120px] md:h-[180px] shrink-0 bg-black/95 flex items-center justify-center overflow-hidden">
          {isModal && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="absolute top-3 left-3 z-30 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/60 hover:bg-black/80 backdrop-blur-md text-white text-xs font-bold border border-white/20 transition-all shadow-lg active:scale-95"
              aria-label="Back / Close"
            >
              <ArrowLeft color="currentColor" size={16} />
              <span>Back</span>
            </button>
          )}
          {(product.thumbnail || product.imageUrl || product.image) ? (
            <>
              <Image src={product.thumbnail || product.imageUrl || product.image} alt={product.name} fill className="object-cover opacity-25 blur-md scale-110" />
              <Image src={product.thumbnail || product.imageUrl || product.image} alt={product.name} fill className="object-contain p-2 z-10" />
            </>
          ) : (
            <div className="w-full h-full flex items-center justify-center text-muted-foreground font-editorial italic">No Image</div>
          )}
          <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/90 via-black/50 to-transparent z-10 pointer-events-none" />
          <div className="absolute bottom-3 left-4 right-4 z-20">
            <h2 className="text-xl font-display font-bold text-white leading-tight drop-shadow-md">{product.name}</h2>
            <p className="text-[var(--brand-champagne)] font-editorial italic text-xs drop-shadow-md">
              {isFlowerOrBouquet ? 'Bouquets' : isHotBake ? 'Hot Bakes' : (product.category?.name || 'Cake')}
            </p>
          </div>
        </div>
      )}

      {/* 2. ONLY MIDDLE RED SECTION SCROLLS UP AND DOWN */}
      <div 
        className="flex-1 min-h-0 overflow-y-auto p-5 space-y-6"
        data-lenis-prevent="true"
        data-lenis-prevent-wheel="true"
        data-lenis-prevent-touch="true"
      >
        {/* If it's a Cake: Show Weight & Flavour Selection */}
        {isCake && (
          <>
            {/* Weight Selection (Fixed badge for Muffin, dropdown for Cakes/Tea Cakes/Plum Cakes) */}
            {isMuffin ? (
              <div className="p-3.5 bg-amber-50/70 border border-amber-200/80 rounded-xl flex items-center justify-between">
                <span className="font-ui text-xs font-bold uppercase tracking-wider text-amber-900">Size</span>
                <span className="px-3 py-1 rounded-full bg-amber-600 text-white text-xs font-black">Muffin (Fixed Size)</span>
              </div>
            ) : (
            <div className="space-y-3">
              <label className="font-ui text-xs font-bold uppercase tracking-wider text-foreground">
                Select Weight
              </label>
              <Select value={selectedWeight} onValueChange={setSelectedWeight}>
                <SelectTrigger className="w-full h-14 text-lg bg-background border-2 border-primary/30 rounded-xl px-4 focus:border-primary transition-all">
                  <SelectValue placeholder="Choose weight" />
                </SelectTrigger>
                <SelectContent side="bottom" position="popper" className="z-[200]">
                  <SelectGroup>
                    {availableWeights.map((w: any) => (
                      <SelectItem key={w.value} value={w.value} className="text-base py-3 cursor-pointer">
                        {w.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            )}

            {/* Dedicated Photo Cake Upload (Only when item is explicitly a Photo Cake) */}
            {isPhotoCake && (
              <div className="space-y-3">
                <label className="font-ui text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2">
                  <GalleryAdd color="currentColor" className="w-4 h-4 text-primary" />
                  Photo for Edible Print
                  <span className="text-primary normal-case text-[10px]">Required (Max 10)</span>
                </label>
                <div className="bg-primary/5 border border-primary/20 rounded-xl p-4">
                  <CloudinaryUploader
                    maxFiles={10}
                    folder="edible_prints"
                    existingImages={parsedPrintImages}
                    onUploadSuccess={(urls) => setPrintImage(urls.join('|'))}
                    onUploadingChange={handleUploadingChange}
                  />
                </div>
              </div>
            )}

            {/* Flavour Selection (Searchable) */}
            <div className="space-y-3" ref={flavourContainerRef}>
              <label className="font-ui text-xs font-bold uppercase tracking-wider text-foreground">
                Select Flavour
              </label>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setFlavourDropdownOpen((prev) => !prev)}
                  className="w-full h-14 text-lg bg-background border-2 border-primary/30 rounded-xl px-4 focus:border-primary transition-all flex items-center justify-between text-left"
                >
                  <span className={selectedFlavour ? 'text-foreground font-medium truncate' : 'text-muted-foreground'}>
                    {selectedFlavour || 'Select a Flavour'}
                  </span>
                  <svg
                    className={`w-5 h-5 text-muted-foreground shrink-0 transition-transform ${flavourDropdownOpen ? 'rotate-180' : ''}`}
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>

                {flavourDropdownOpen && (
                  <div className="mt-2 w-full bg-white border-2 border-primary/30 rounded-xl shadow-xl overflow-hidden z-[200]">
                    <div className="p-2.5 border-b border-border bg-muted/30 flex items-center gap-2">
                      <input
                        type="text"
                        value={flavourSearch}
                        onChange={(e) => setFlavourSearch(e.target.value)}
                        placeholder="Search flavour (e.g. White Truffle, Belgian...)"
                        autoFocus
                        className="w-full px-3 py-2 text-sm bg-white border border-border rounded-lg focus:outline-none focus:border-primary font-medium"
                      />
                      {flavourSearch && (
                        <button
                          type="button"
                          onClick={() => setFlavourSearch('')}
                          className="px-2 py-1 text-xs font-bold text-muted-foreground hover:text-foreground"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                    <div className="max-h-64 overflow-y-auto divide-y divide-border/30">
                      {(!flavourSearch.trim() || 'classic'.includes(flavourSearch.trim().toLowerCase())) && (
                        <button
                          type="button"
                          onClick={() => {
                            handleFlavourChange('Classic');
                            setFlavourDropdownOpen(false);
                            setFlavourSearch('');
                          }}
                          className={`w-full text-left px-4 py-3 text-base font-semibold transition-colors flex items-center justify-between ${
                            selectedFlavour === 'Classic'
                              ? 'bg-amber-400/90 text-foreground'
                              : 'text-primary hover:bg-muted/50'
                          }`}
                        >
                          <span>Classic</span>
                          {selectedFlavour === 'Classic' && <span className="text-xs font-black">✓</span>}
                        </button>
                      )}
                      {(() => {
                        const q = flavourSearch.trim().toLowerCase();
                        const filtered = flavours.filter((f) => !q || f.name.toLowerCase().includes(q));
                        if (filtered.length === 0 && q && !'classic'.includes(q)) {
                          return (
                            <div className="px-4 py-6 text-center text-sm text-muted-foreground">
                              No flavour found for &ldquo;{flavourSearch}&rdquo;
                            </div>
                          );
                        }
                        const wVal = parseFloat(selectedWeight || "0");
                        const itemWeightKg = (selectedWeight || "").toLowerCase().includes("kg")
                          ? wVal
                          : ((selectedWeight || "").toLowerCase().includes("g") ? wVal / 1000 : wVal);
                        return filtered.map((f) => {
                          const surcharge = getFlavourSurcharge(f.name, itemWeightKg);
                          const isSel = selectedFlavour === f.name;
                          return (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => {
                                handleFlavourChange(f.name);
                                setFlavourDropdownOpen(false);
                                setFlavourSearch('');
                              }}
                              className={`w-full text-left px-4 py-3 text-base transition-colors flex items-center justify-between ${
                                isSel
                                  ? 'bg-amber-400/90 font-bold text-foreground'
                                  : 'text-foreground hover:bg-muted/50'
                              }`}
                            >
                              <span>
                                {f.name} {surcharge > 0 ? <span className="text-xs font-bold text-amber-700 ml-1">(+₹{surcharge})</span> : null}
                              </span>
                              {isSel && <span className="text-xs font-black">✓</span>}
                            </button>
                          );
                        });
                      })()}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {/* If it's a Flower Bouquet: Show Informational Florist Badge */}
        {isFlowerOrBouquet && (
          <div className="p-4 bg-rose-50/70 border border-rose-200/80 rounded-2xl flex items-center gap-3 shadow-sm">
            <span className="text-3xl">💐</span>
            <div>
              <p className="text-xs font-black text-rose-950 font-ui uppercase tracking-wider">Fresh Florist Bouquet</p>
              <p className="text-[11px] text-rose-800 font-ui font-medium mt-0.5">
                Handcrafted freshly by partner florist Vikas Bhai. Ready for celebration delivery or store pickup.
              </p>
            </div>
          </div>
        )}

        {/* If it's a Hot Bake: Show Fresh Bake Badge */}
        {isHotBake && (
          <div className="p-4 bg-amber-50/70 border border-amber-200/80 rounded-2xl flex items-center gap-3 shadow-sm">
            <span className="text-3xl">🔥</span>
            <div>
              <p className="text-xs font-black text-amber-950 font-ui uppercase tracking-wider">Hot Fresh Bake</p>
              <p className="text-[11px] text-amber-800 font-ui font-medium mt-0.5">
                Baked daily at Central Kitchen. Sold per piece.
              </p>
            </div>
          </div>
        )}

        {/* Extra Fields (Always Visible) */}
        <div className="space-y-6 pt-2 pb-6">
          {/* Message on Cake (Only for Cakes) */}
          {isCake && (
            <div className="space-y-3">
              <label className="font-ui text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2">
                🎂 Message on Cake
              </label>
              <input
                type="text"
                value={messageOnCake}
                onChange={(e) => setMessageOnCake(e.target.value)}
                placeholder='e.g. Happy Birthday Rahul 🎉'
                maxLength={60}
                className="w-full rounded-xl border-2 border-primary/20 bg-background px-4 py-3 h-14 text-sm font-ui text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:border-primary transition-colors"
              />
              <p className="text-right text-[11px] text-muted-foreground">{messageOnCake.length}/60</p>
            </div>
          )}

          {/* Greeting Card / Ribbon Message (For Flowers/Bouquets) */}
          {isFlowerOrBouquet && (
            <div className="space-y-3">
              <label className="font-ui text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2">
                🌸 Greeting Card / Ribbon Note (Optional)
              </label>
              <input
                type="text"
                value={messageOnCake}
                onChange={(e) => setMessageOnCake(e.target.value)}
                placeholder='e.g. Happy Anniversary Mom & Dad, with love 💕'
                maxLength={80}
                className="w-full rounded-xl border-2 border-primary/20 bg-background px-4 py-3 h-14 text-sm font-ui text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:border-primary transition-colors"
              />
              <p className="text-right text-[11px] text-muted-foreground">{messageOnCake.length}/80</p>
            </div>
          )}

          {/* Special Instructions / Notes */}
          <div className="space-y-3">
            <label className="font-ui text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2">
              <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-primary/10 text-primary text-[10px] font-black">✎</span>
              Special Instructions
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Mention allergies, delivery timing preferences, etc..."
              rows={3}
              maxLength={300}
              className="w-full resize-none rounded-xl border-2 border-primary/20 bg-background px-4 py-3 text-sm font-ui text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:border-primary transition-colors"
            />
            <p className="text-right text-[11px] text-muted-foreground">{notes.length}/300</p>
          </div>

          {/* POS Custom Price Input for Photo Cakes */}
          {isPOSMode && isPhotoCake && !isCustom && (
            <div className="space-y-4 pt-2 border-t border-border/40">
              <div className="space-y-2 bg-amber-500/10 p-4 rounded-2xl border border-amber-500/30">
                <label className="font-ui text-xs font-bold uppercase tracking-wider text-amber-900 flex items-center justify-between">
                  <span>💰 Photo Cake Price (₹)</span>
                  <span className="text-[10px] font-bold text-amber-700 uppercase tracking-widest">(Optional POS Override)</span>
                </label>
                <input
                  type="number"
                  min="0"
                  value={overridePrice}
                  onChange={(e) => setOverridePrice(e.target.value)}
                  placeholder={`Default ₹${currentPrice + surcharge} — enter agreed price...`}
                  className="w-full rounded-xl border-2 border-amber-500/40 bg-background px-4 py-3 h-12 text-lg font-black text-foreground focus:outline-none focus:border-amber-600 transition-colors"
                />
              </div>

              <div className="space-y-3">
                <label className="font-ui text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2">
                  <GalleryAdd color="currentColor" className="w-4 h-4 text-primary" />
                  Cake Design Reference Images
                  <span className="text-muted-foreground normal-case text-[10px]">(Optional - Max 3)</span>
                </label>
                <div className="bg-primary/5 border border-primary/20 rounded-xl p-4">
                  <CloudinaryUploader
                    maxFiles={3}
                    folder="custom_references"
                    existingImages={referenceImages}
                    onUploadSuccess={(urls) => setReferenceImages(urls)}
                  />
                  {referenceImages.length > 0 && (
                    <p className="text-xs text-emerald-600 font-bold mt-2">{referenceImages.length} image(s) uploaded</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Custom Cake Fields */}
          {isCustom && (
            <div className="space-y-6 pt-2 border-t border-border/40">
              {/* Price Input — ONLY visible in Sales POS, never shown to customers */}
              {isPOSMode && (
                <div className="space-y-2 bg-amber-500/10 p-4 rounded-2xl border border-amber-500/30">
                  <label className="font-ui text-xs font-bold uppercase tracking-wider text-amber-900 flex items-center justify-between">
                    <span>💰 Custom Cake Price (₹)</span>
                    <span className="text-[10px] font-bold text-amber-700 uppercase tracking-widest">(Sales / POS Input)</span>
                  </label>
                  <input 
                    type="number"
                    min="0"
                    value={overridePrice}
                    onChange={(e) => setOverridePrice(e.target.value)}
                    placeholder="Enter agreed price (e.g. 1850)..."
                    className="w-full rounded-xl border-2 border-amber-500/40 bg-background px-4 py-3 h-12 text-lg font-black text-foreground focus:outline-none focus:border-amber-600 transition-colors"
                  />
                  <p className="text-[11px] font-medium text-amber-900/80">
                    Enter the price quoted to the customer. Leave blank if submitting an online quote request.
                  </p>
                </div>
              )}

              {/* Custom Order & Quote Info Notice */}
              <div className="p-4 bg-primary/5 border border-primary/20 rounded-2xl">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-primary font-bold text-xs uppercase tracking-wider">🍰 Custom Cake Design Request</span>
                </div>
                <p className="text-xs text-muted-foreground font-medium leading-relaxed">
                  {isPOSMode
                    ? "Select weight & flavour, upload reference photo, and enter the agreed price above or submit for chef approval."
                    : "Select your desired weight & flavour, upload your reference design photo, and submit your request for our chefs to confirm pricing."}
                </p>
              </div>

              {/* Photo Cake Edible Print Section */}
              <div className="space-y-3 bg-purple-500/10 p-4 rounded-2xl border border-purple-500/30">
                <label className="font-ui text-xs font-bold uppercase tracking-wider text-purple-950 flex items-center justify-between cursor-pointer">
                  <span className="flex items-center gap-2">
                    <GalleryAdd color="currentColor" className="w-4 h-4 text-purple-600" />
                    Include Edible Photo Print? (Photo Cake)
                  </span>
                  <input 
                    type="checkbox" 
                    checked={isPhotoCakeOption} 
                    onChange={(e) => setIsPhotoCakeOption(e.target.checked)} 
                    className="w-5 h-5 rounded text-purple-600 focus:ring-purple-500 cursor-pointer"
                  />
                </label>
                {isPhotoCakeOption && (
                  <div className="mt-2 pt-2 border-t border-purple-500/20">
                    <p className="text-[11px] text-purple-900 font-bold mb-2">
                      {isPOSMode ? "Upload Customer Photo for Sugar Sheet Printing:" : "Upload your photo for edible sugar sheet printing:"}
                    </p>
                    <CloudinaryUploader
                      maxFiles={3}
                      folder="edible_prints"
                      existingImages={parsedPrintImages}
                      onUploadSuccess={(urls) => setPrintImage(urls.join('|'))}
                      onUploadingChange={handleUploadingChange}
                    />
                    {printImage && (
                      <p className="text-xs text-purple-700 font-bold mt-2">✓ Photo attached for sugar sheet print</p>
                    )}
                  </div>
                )}
              </div>

              {/* Reference Images (Hidden for Design Cakes since they already have a design) */}
              {!(product.categoryId === 'design' || product.designId || product.category?.name === 'Design Cake') && (
                <div className="space-y-3">
                  <label className="font-ui text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2">
                    <GalleryAdd color="currentColor" className="w-4 h-4 text-primary" />
                    Cake Design Reference Images
                    {isCustom ? (
                      <span className="text-rose-600 normal-case text-[10px] font-black">(Required - Min 1, Max 3)</span>
                    ) : (
                      <span className="text-muted-foreground normal-case text-[10px]">(Optional - Max 3)</span>
                    )}
                  </label>
                  <div className="bg-primary/5 border border-primary/20 rounded-xl p-4">
                    <CloudinaryUploader
                      maxFiles={3}
                      folder="custom_references"
                      existingImages={referenceImages}
                      onUploadSuccess={(urls) => setReferenceImages(urls)}
                      onUploadingChange={handleUploadingChange}
                    />
                    {referenceImages.length > 0 && (
                      <p className="text-xs text-emerald-600 font-bold mt-2">{referenceImages.length} image(s) uploaded</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 3. FIXED CHECKOUT BUTTON BAR */}
      <div className="shrink-0 h-[84px] bg-background border-t border-border/40 flex items-center justify-center p-3 px-4 z-30 sticky bottom-0 mt-auto">
        <Button 
          onClick={handleAddToCart}
          disabled={isUploadingImage}
          className="w-full h-13 py-3 rounded-2xl bg-[var(--brand-deep-rose)] hover:bg-[var(--brand-deep-rose)]/90 text-white font-ui font-bold text-sm tracking-widest uppercase shadow-lg shadow-[var(--brand-deep-rose)]/20 hover:-translate-y-1 transition-all disabled:opacity-60 disabled:cursor-wait"
        >
          {isUploadingImage ? (
            "Uploading Photo… Please Wait"
          ) : editingCartItem ? (
            isCustom ? "Update Custom Request" : `Update Cart — ₹${finalPrice}`
          ) : isCustom ? (
            overridePrice && !isNaN(Number(overridePrice)) && Number(overridePrice) > 0 ? (
              `Add Custom Cake to Cart — ₹${Number(overridePrice)}`
            ) : (
              "Submit Custom Cake Request"
            )
          ) : (
            `Add to Cart — ₹${finalPrice}`
          )}
        </Button>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div className="absolute bottom-24 left-1/2 -translate-x-1/2 z-[300] w-max max-w-[90vw]">
          <NotificationToast
            id={toast.id}
            title={toast.title}
            message={toast.message}
            variant={toast.variant}
            duration={4000}
            onClose={() => setToast(null)}
          />
        </div>
      )}
    </div>
  );
}
