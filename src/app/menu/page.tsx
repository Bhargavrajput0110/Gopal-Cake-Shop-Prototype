"use client";

import React, { useEffect, useState } from 'react';
import { useCart } from '@/context/CartContext';
import { ArrowRight2, SearchNormal1 } from "iconsax-react";
import Link from 'next/link';
import Image from 'next/image';
import { motion } from 'framer-motion';
import { BackButton } from "@/components/ui/BackButton";
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";

// Categories are fetched from /api/v1/public/categories

import { QuickBuyForm } from "@/components/menu/QuickBuyForm";

function ProductCard({ product, idx }: { product: any, idx: number }) {
  const { addItem, items, updateQuantity, removeItem } = useCart();
  const [isOpen, setIsOpen] = useState(false);

  // Find if this product is already in cart (simple match, no custom config)
  const cartItem = items.find(
    (i) =>
      i.productId === product.id &&
      (!i.flavor || i.flavor === "Classic") &&
      !i.messageOnCake &&
      !i.designId &&
      !i.notes &&
      !i.referenceImages?.length &&
      !i.printImage
  );
  const qty = cartItem?.quantity ?? 0;

  // Use a consistent aspect ratio for even cards
  const aspectClass = "aspect-[4/5]";

  const hasMultipleOptions = product.variants && product.variants.length > 1;

  return (
    <motion.div
      initial={{ opacity: 0, y: 30 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.7, delay: (idx % 12) * 0.05, ease: [0.16, 1, 0.3, 1] }}
      className="group flex flex-col"
    >
      {/* Image Container */}
      <div
        onClick={() => setIsOpen(true)}
        className={`relative w-full ${aspectClass} rounded-[2rem] overflow-hidden bg-[var(--muted)] mb-4 cursor-pointer block`}
        style={{ willChange: "transform" }}
      >
        {product.thumbnail || product.imageUrl ? (
          <Image
            src={product.thumbnail || product.imageUrl}
            alt={product.name}
            fill
            priority={idx < 4}
            className="object-cover transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.03]"
            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
          />
        ) : (
          <Image
            src="https://images.unsplash.com/photo-1601050690597-df0568a70950?w=600&auto=format&fit=crop&q=80"
            alt={product.name}
            fill
            priority={idx < 4}
            className="object-cover transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.03]"
            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
          />
        )}

        {/* Dark hover overlay */}
        <div className="absolute inset-0 bg-[var(--brand-chocolate)]/0 group-hover:bg-[var(--brand-chocolate)]/30 transition-colors duration-500" />

        {/* Hover text overlay */}
        <div className="absolute inset-x-0 bottom-0 translate-y-4 group-hover:translate-y-0 opacity-0 group-hover:opacity-100 transition-all duration-400 ease-[cubic-bezier(0.16,1,0.3,1)] p-5 pb-6 bg-gradient-to-t from-black/60 to-transparent">
           <span className="font-ui text-[11px] font-bold tracking-[0.1em] uppercase text-white/90">
             Quick Order
           </span>
        </div>

        {/* Inner shadow to soften edges */}
        <div className="absolute inset-0 ring-1 ring-inset ring-black/5 rounded-[2rem] pointer-events-none" />
      </div>

      {/* Info */}
      <div className="flex flex-col px-1 mt-3">
        <div onClick={() => setIsOpen(true)} className="flex flex-col mb-2 cursor-pointer">
          <h3 className="font-display font-bold text-base md:text-lg text-[var(--foreground)] group-hover:text-[var(--brand-deep-rose)] transition-colors duration-300 leading-snug line-clamp-1">
            {product.name}
          </h3>
          {product.category?.name && (
            <p className="font-editorial italic text-[var(--muted-foreground)] text-xs line-clamp-1">
              {product.category.name}
            </p>
          )}
        </div>

        {/* Price row + stepper/add */}
        <div className="flex items-center justify-between mt-auto pt-1">
          <div className="flex flex-col">
            <p className="font-ui text-xs text-[var(--muted-foreground)] uppercase tracking-widest font-semibold mb-0.5">Starting from</p>
            <p className="font-ui text-sm font-bold text-[var(--foreground)]">
              ₹{product.basePrice}
            </p>
          </div>

          {/* Quantity Stepper (if in cart) or ADD button */}
          {qty > 0 ? (
            <motion.div
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="flex items-center gap-0 bg-[var(--brand-deep-rose)]/10 rounded-full border border-[var(--brand-deep-rose)]/30 overflow-hidden"
            >
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  if (qty === 1 && cartItem) removeItem(cartItem.cartItemId);
                  else if (cartItem) updateQuantity(cartItem.cartItemId, qty - 1);
                }}
                className="w-8 h-8 flex items-center justify-center text-[var(--brand-deep-rose)] font-bold text-lg hover:bg-[var(--brand-deep-rose)]/15 transition-colors rounded-l-full"
              >
                −
              </button>
              <span className="w-7 text-center font-ui text-[13px] font-black text-[var(--brand-deep-rose)]">
                {qty}
              </span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setIsOpen(true);
                }}
                className="w-8 h-8 flex items-center justify-center text-[var(--brand-deep-rose)] font-bold text-lg hover:bg-[var(--brand-deep-rose)]/15 transition-colors rounded-r-full"
              >
                +
              </button>
            </motion.div>
          ) : (
            <div className="flex items-center gap-2">
              {(!product.isCustom && !(product.name || "").toLowerCase().includes('custom') && !Boolean(product.isPhotoCake) && !(product.name || "").toLowerCase().includes('photo') && !(product.category?.name || "").toLowerCase().includes('photo')) ? (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    let availableWeights: { value: string, label: string, price?: number }[] = [];
                    let defaultVariant = "500g";
                    if (product.weightConfig) {
                      try {
                        const wc = typeof product.weightConfig === 'string' ? JSON.parse(product.weightConfig) : product.weightConfig;
                        if (wc && typeof wc === 'object' && Object.keys(wc).length > 0) {
                           const keys = Object.keys(wc).map(Number).sort((a,b) => a-b);
                           const k = keys[0];
                           defaultVariant = k >= 1 ? `${k}kg` : `${k*1000}g`;
                           availableWeights = keys.map(k => ({
                             value: k >= 1 ? `${k}kg` : `${k*1000}g`,
                             label: k >= 1 ? `${k} kg` : `${k*1000} g`,
                             price: wc[k]?.price || 0
                           }));
                        }
                      } catch(err) {}
                    }
                    addItem({
                      productId: product.id,
                      name: product.name,
                      price: product.basePrice || 600,
                      basePrice: product.basePrice || 600,
                      quantity: 1,
                      image: product.thumbnail || product.imageUrl || product.image,
                      variant: defaultVariant,
                      flavor: "Classic",
                      isPhotoCake: false,
                      availableWeights: availableWeights.length > 0 ? availableWeights : undefined
                    });
                  }}
                  className="w-9 h-9 flex items-center justify-center bg-primary/10 text-primary hover:bg-primary hover:text-white transition-all rounded-full font-bold shadow-sm"
                  aria-label="Quick Add"
                >
                  <span className="text-lg leading-none mb-0.5">+</span>
                </button>
              ) : null}
              <Sheet open={isOpen} onOpenChange={setIsOpen}>
                <SheetTrigger className="px-3 md:px-5 py-2 bg-[var(--brand-deep-rose)] text-white hover:bg-[var(--brand-deep-rose)]/90 transition-all rounded-full font-ui text-[9px] md:text-[10px] font-bold uppercase tracking-[0.1em] shadow-sm hover:shadow-md hover:-translate-y-0.5">
                  ADD ₹{product.basePrice}
                </SheetTrigger>
                <SheetContent side="right" className="w-full sm:max-w-md p-0 bg-background border-l-0 shadow-2xl">
                  <QuickBuyForm
                    product={product}
                    isCustom={
                      !(Boolean(product.isPhotoCake) || product.name.toLowerCase().includes('photo') || (product.category?.name || "").toLowerCase().includes('photo')) &&
                      (product.isCustom || product.name.toLowerCase().includes('custom'))
                    }
                    isPhotoCake={
                      Boolean(product.isPhotoCake) ||
                      product.name.toLowerCase().includes('photo') ||
                      (product.category?.name || "").toLowerCase().includes('photo')
                    }
                    onClose={() => setIsOpen(false)}
                  />
                </SheetContent>
              </Sheet>
            </div>
          )}
        </div>
      </div>

      {/* QuickBuy Sheet — also opened on image click when qty > 0 */}
      {qty > 0 && (
        <Sheet open={isOpen} onOpenChange={setIsOpen}>
          <SheetContent side="right" className="w-full sm:max-w-md p-0 bg-background border-l-0 shadow-2xl">
            <QuickBuyForm
              product={product}
              isCustom={
                !(Boolean(product.isPhotoCake) || product.name.toLowerCase().includes('photo') || (product.category?.name || "").toLowerCase().includes('photo')) &&
                (product.isCustom || product.name.toLowerCase().includes('custom'))
              }
              isPhotoCake={
                Boolean(product.isPhotoCake) ||
                product.name.toLowerCase().includes('photo') ||
                (product.category?.name || "").toLowerCase().includes('photo')
              }
              onClose={() => setIsOpen(false)}
            />
          </SheetContent>
        </Sheet>
      )}
    </motion.div>
  );
}


function MenuPageContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [categories, setCategories] = useState<any[]>([{ id: "all", name: "All" }]);
  
  // Initialize state from URL
  const [activeCategory, setActiveCategory] = useState(searchParams.get('category') || 'All');
  const [searchQuery, setSearchQuery] = useState(searchParams.get('search') || '');
  const [sort, setSort] = useState(searchParams.get('sort') || 'newest');
  
  const [debouncedSearch, setDebouncedSearch] = useState(searchQuery);
  const [isInitialMount, setIsInitialMount] = useState(true);

  // Sync URL -> State (when clicking links with search params)
  useEffect(() => {
    if (categories.length > 1) {
      const cat = searchParams.get('category');
      if (cat) {
        // Try to find full category name (e.g. "bento" -> "Bento Cakes")
        const lowerCat = cat.toLowerCase();
        const matchedCat = categories.find(c => 
          (c.name || "").toLowerCase() === lowerCat || 
          (c.slug || "").toLowerCase() === lowerCat ||
          (c.name || "").toLowerCase().includes(lowerCat)
        );
        if (matchedCat) {
          setActiveCategory(matchedCat.name || matchedCat.slug);
        } else {
          setActiveCategory(cat);
        }
      }
    }
  }, [searchParams, categories]);

  // Sync state -> URL
  useEffect(() => {
    const params = new URLSearchParams(searchParams.toString());
    
    // When syncing activeCategory to URL, use a lowercased simpler version if possible
    if (activeCategory !== 'All') {
      const simple = activeCategory.toLowerCase().replace(' cakes', '');
      params.set('category', simple);
    } else {
      params.delete('category');
    }
    
    if (debouncedSearch) params.set('search', debouncedSearch);
    else params.delete('search');
    
    if (sort !== 'newest') params.set('sort', sort);
    else params.delete('sort');
    
    const currentQueryString = searchParams.toString();
    const newQueryString = params.toString();
    
    if (currentQueryString !== newQueryString && !isInitialMount) {
      router.replace(`${pathname}?${newQueryString}`, { scroll: false });
    }
  }, [activeCategory, debouncedSearch, sort, pathname, router, searchParams, isInitialMount]);

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery), 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    if (isInitialMount) setIsInitialMount(false);
  }, [isInitialMount]);

  useEffect(() => {
    setLoading(true);
    setError(false);
    
    Promise.all([
      fetch("/api/v1/designs?limit=200").then(res => res.ok ? res.json() : { data: { items: [] } }).catch(() => ({ data: { items: [] } })),
      fetch("/api/v1/public/products?limit=200").then(res => res.ok ? res.json() : []).catch(() => []),
      fetch("/api/v1/public/categories").then(res => res.ok ? res.json() : []).catch(() => [])
    ]).then(([designsRes, productsRes, categoriesRes]) => {
      // Process categories
      const fetchedCats = Array.isArray(categoriesRes) ? categoriesRes : (categoriesRes?.data || []);
      const formattedCats = [{ id: "all", name: "All" }, ...fetchedCats.filter((c: any) => c.name)];
      setCategories(formattedCats);

      let apiDesigns = (designsRes?.data?.items || []);
      
      // Merge with local storage designs
      try {
        const localStr = typeof window !== 'undefined' ? localStorage.getItem('gopal_saved_designs') : null;
        if (localStr) {
          const localDesigns = JSON.parse(localStr);
          if (Array.isArray(localDesigns)) {
            const localMap = new Map(localDesigns.map(d => [d.id || d.code, d]));
            apiDesigns = apiDesigns.map((d: any) => localMap.get(d.id || d.code) || d);
            const apiIds = new Set(apiDesigns.map((d: any) => d.id || d.code));
            localDesigns.forEach(d => {
              if (!apiIds.has(d.id || d.code)) apiDesigns.unshift(d);
            });
          }
        }
      } catch(e) {}

      const allDesigns = apiDesigns.filter((d: any) => !(d.imageUrl || d.thumbnail || "").startsWith("blob:")).map((d: any) => {
        let computedPrice = d.basePrice ? Number(d.basePrice) : 0;
        let hasMultipleOptions = false;
        let wc = d.weightConfig;
        if (typeof wc === 'string') {
          try { wc = JSON.parse(wc); } catch(e) {}
        }
        if (wc && typeof wc === 'object' && Object.keys(wc).length > 0) {
          const weights = Object.keys(wc).map(Number).sort((a,b) => a-b);
          if (weights.length > 0 && wc[weights[0]]?.price) {
            computedPrice = Number(wc[weights[0]].price);
            if (weights.length > 1) hasMultipleOptions = true;
          }
        }
        return {
          ...d,
          isCustom: Boolean(d.isCustom) || (d.name || "").toLowerCase().includes("custom"),
          basePrice: computedPrice,
          hasMultipleOptions
        };
      });

      const fetchedProducts = Array.isArray(productsRes) ? productsRes : (productsRes?.data || []);
      
      setProducts([...allDesigns, ...fetchedProducts]);
      setLoading(false);
    }).catch(err => {
      console.error(err);
      setError(true);
      setLoading(false);
    });
  }, []); // Only run once on mount

  // Filter and sort products client-side
  const filteredProducts = React.useMemo(() => {
    let result = products;
    if (activeCategory !== 'All') {
      const activeLower = activeCategory.toLowerCase();
      result = result.filter(p => {
        const hasCategory = p.category?.name === activeCategory || p.category?.slug === activeCategory || p.categories?.some((c: any) => c.category?.name === activeCategory || c.category?.slug === activeCategory);
        const hasTag = p.tags?.some((t: string) => t.toLowerCase() === activeLower);
        const hasOccasion = p.occasions?.some((o: string) => o.toLowerCase() === activeLower);
        return hasCategory || hasTag || hasOccasion;
      });
    }
    if (debouncedSearch) {
      const search = debouncedSearch.toLowerCase();
      result = result.filter(p => p.name?.toLowerCase().includes(search) || p.description?.toLowerCase().includes(search));
    }
    if (sort === 'price_asc') result.sort((a, b) => (a.basePrice || 0) - (b.basePrice || 0));
    if (sort === 'price_desc') result.sort((a, b) => (b.basePrice || 0) - (a.basePrice || 0));
    if (sort === 'name_asc') result.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    if (sort === 'newest') result.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    return result;
  }, [products, activeCategory, debouncedSearch, sort]);

  return (
    <div className="min-h-screen bg-background text-foreground pt-[90px] md:pt-[116px] pb-32">
      <div className="max-w-[1500px] mx-auto px-6 md:px-12 lg:px-16 mb-4">
        <BackButton fallback="/" label="Back to Home" variant="ghost" />
      </div>
      {/* ── Editorial Hero ── */}
      <section className="relative w-full h-[40vh] min-h-[300px] flex flex-col justify-center items-center text-center px-4 mb-16 overflow-hidden">
        {/* Background ambient glow */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[500px] rounded-full opacity-[0.06] -z-10 blur-3xl pointer-events-none"
          style={{ background: "var(--brand-champagne)" }} />
        
        <motion.div 
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8 }}
          className="flex items-center gap-3 mb-6"
        >
          <span className="block w-8 h-px bg-[var(--brand-champagne)]" />
          <span className="font-ui text-[10px] tracking-[0.35em] uppercase text-[var(--brand-champagne)] font-semibold">
            Bespoke Collection
          </span>
          <span className="block w-8 h-px bg-[var(--brand-champagne)]" />
        </motion.div>

        <div className="overflow-hidden mb-6">
          <motion.h1 
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            transition={{ duration: 1, ease: [0.16, 1, 0.3, 1] }}
            className="font-display font-bold text-[var(--foreground)] leading-[0.9] tracking-tight"
            style={{ fontSize: "clamp(3rem, 7vw, 6rem)" }}
          >
            The
            <span className="font-display italic font-normal text-[var(--brand-deep-rose)] ml-3">
              Catalogue
            </span>
          </motion.h1>
        </div>

        <motion.p 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.3 }}
          className="font-editorial text-[var(--muted-foreground)] text-base md:text-lg max-w-lg leading-relaxed"
        >
          Explore our curated selection of artisanal bakes across 60+ bespoke categories. Handcrafted daily in Vadodara.
        </motion.p>
      </section>

      {/* ── Main Layout ── */}
      <div className="max-w-[1500px] mx-auto px-6 md:px-12 lg:px-16 grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-12 lg:gap-16">
        
        {/* Left Sidebar Taxonomy (Desktop) */}
        <div className="hidden lg:block">
          <div className="sticky top-[130px] max-h-[calc(100vh-160px)] overflow-y-auto pr-6 custom-scrollbar pb-12">
            
            {/* Search */}
            <div className="relative mb-10">
              <SearchNormal1 color="currentColor" className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-foreground/40" />
              <input 
                type="text" 
                placeholder="Search flavours, themes..." 
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-[var(--muted)] border border-[var(--border)] text-sm font-ui rounded-full pl-11 pr-5 py-3 focus:outline-none focus:border-[var(--brand-champagne)]/50 focus:bg-transparent transition-all placeholder:text-[var(--muted-foreground)]/60"
              />
            </div>

            <div className="mb-10">
              <button 
                onClick={() => setActiveCategory('All')}
                className={`w-full text-left flex items-center justify-between py-2 group transition-all duration-300 ${activeCategory === 'All' ? 'text-[var(--brand-deep-rose)]' : 'text-foreground/70 hover:text-foreground'}`}
              >
                <span className="font-ui text-[11px] font-bold uppercase tracking-[0.15em]">
                  View Everything
                </span>
                {activeCategory === 'All' && <span className="w-1.5 h-1.5 rounded-full bg-[var(--brand-deep-rose)]" />}
              </button>
            </div>

            <div className="space-y-10">
              <div>
                <h3 className="font-ui text-[10px] tracking-[0.25em] uppercase text-[var(--brand-champagne)] font-semibold mb-5 flex items-center gap-3">
                  <span className="w-3 h-px bg-[var(--brand-champagne)]/50" />
                  Categories
                </h3>
                <ul className="space-y-1">
                  {categories.filter(c => c.id !== 'all').map(item => (
                    <li key={item.id}>
                      <button
                        onClick={() => setActiveCategory(item.name || item.slug)}
                        className={`w-full text-left py-1.5 font-editorial text-sm md:text-base transition-colors duration-300 ${
                          activeCategory === (item.name || item.slug) 
                            ? "text-[var(--brand-deep-rose)] italic" 
                            : "text-foreground/60 hover:text-[var(--brand-champagne)]"
                        }`}
                      >
                        {item.name}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>

        {/* Mobile Filters / Search */}
        <div className="lg:hidden flex flex-col gap-5">
          <div className="relative">
            <SearchNormal1 color="currentColor" className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-foreground/40" />
            <input 
              type="text" 
              placeholder="Search catalogue..." 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-[var(--muted)] border border-[var(--border)] text-sm font-ui rounded-full pl-11 pr-5 py-3.5 focus:outline-none focus:border-[var(--brand-champagne)]/50 transition-all"
            />
          </div>

          <div className="flex overflow-x-auto pb-4 -mx-6 px-6 hide-scrollbar gap-2">
            <button 
              onClick={() => setActiveCategory('All')}
              className={`flex-shrink-0 px-5 py-2.5 rounded-full font-ui text-[11px] font-bold uppercase tracking-[0.1em] transition-all border ${
                activeCategory === 'All' 
                  ? 'bg-[var(--brand-deep-rose)] border-[var(--brand-deep-rose)] text-white' 
                  : 'bg-transparent border-[var(--border)] text-foreground/60'
              }`}
            >
              All
            </button>
            {categories.filter(c => c.id !== 'all').map(item => (
              <button
                key={item.id}
                onClick={() => setActiveCategory(item.name || item.slug)}
                className={`flex-shrink-0 px-5 py-2.5 rounded-full font-ui text-[11px] font-bold uppercase tracking-[0.1em] transition-all border ${
                  activeCategory === (item.name || item.slug) 
                    ? 'bg-[var(--brand-deep-rose)] border-[var(--brand-deep-rose)] text-white' 
                    : 'bg-transparent border-[var(--border)] text-foreground/60'
                }`}
              >
                {item.name}
              </button>
            ))}
          </div>
        </div>

        {/* Product Grid */}
        <div className="min-h-[500px]">
          {/* Section Header */}
          <div className="flex items-center justify-between mb-8 pb-4 border-b border-[var(--border)]">
            <h2 className="font-display italic text-2xl text-[var(--foreground)]">
              {activeCategory === 'All' ? 'All Bakes' : activeCategory}
            </h2>
            <div className="flex items-center gap-4">
              <select 
                value={sort} 
                onChange={e => setSort(e.target.value)}
                className="bg-transparent text-sm font-ui text-[var(--muted-foreground)] focus:outline-none"
              >
                <option value="newest">Newest</option>
                <option value="price_asc">Price: Low to High</option>
                <option value="price_desc">Price: High to Low</option>
                <option value="name_asc">Name: A-Z</option>
              </select>
              <span className="font-ui text-[10px] tracking-[0.1em] uppercase text-[var(--muted-foreground)]">
                {filteredProducts.length} Items
              </span>
            </div>
          </div>

          {loading ? (
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4 md:gap-5">
              {[...Array(8)].map((_, i) => (
                <div key={i} className="flex flex-col gap-4 break-inside-avoid">
                  <div className="w-full aspect-[4/5] rounded-3xl skeleton" />
                  <div className="px-1">
                    <div className="h-5 w-3/4 rounded-full skeleton mb-2" />
                    <div className="h-4 w-1/3 rounded-full skeleton" />
                  </div>
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <span className="font-display italic text-[var(--brand-deep-rose)] text-6xl mb-4">Oops!</span>
              <h3 className="font-display font-bold text-2xl text-[var(--foreground)] mb-2">Something went wrong</h3>
              <p className="font-editorial text-[var(--muted-foreground)]">
                We couldn't load the products at this time. Please try again.
              </p>
              <button 
                onClick={() => window.location.reload()}
                className="mt-8 btn-primary px-6 py-3 text-[10px]"
              >
                Try Again
              </button>
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <span className="font-display italic text-[var(--brand-champagne)] text-6xl mb-4">?</span>
              <h3 className="font-display font-bold text-2xl text-[var(--foreground)] mb-2">Nothing found</h3>
              <p className="font-editorial text-[var(--muted-foreground)]">
                Try adjusting your filters or searching for something else.
              </p>
              <button 
                onClick={() => {setSearchQuery(''); setActiveCategory('All');}}
                className="mt-8 btn-primary px-6 py-3 text-[10px]"
              >
                Clear Filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4 md:gap-5">
              {filteredProducts.map((product, idx) => (
                <div key={product.id} className="break-inside-avoid">
                  <ProductCard product={product} idx={idx} />
                </div>
              ))}
            </div>
          )}


        </div>
      </div>
    </div>
  );
}

export default function MenuPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="w-10 h-10 border-4 border-[var(--brand-champagne)] border-t-transparent rounded-full animate-spin"></div>
      </div>
    }>
      <MenuPageContent />
    </Suspense>
  );
}
