"use client";

import { BackButton } from "@/components/ui/BackButton";
import { QuickBuyForm } from "@/components/menu/QuickBuyForm";
import { motion } from "framer-motion";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useCart } from "@/context/CartContext";

function CustomPageContent() {
  const searchParams = useSearchParams();
  const editId = searchParams?.get('edit');
  const slugParam = searchParams?.get('slug');
  const weightParam = searchParams?.get('weight') || undefined;
  const flavourParam = searchParams?.get('flavour') || undefined;
  const { items } = useCart();
  const editingCartItem = editId ? items.find(i => i.cartItemId === editId) : undefined;
  const [selectedProduct, setSelectedProduct] = useState<any | null>(null);

  // Hydrate selected cake when arriving from /product/[slug] -> "Order This Cake (Customize)"
  useEffect(() => {
    if (!slugParam || editingCartItem) {
      setSelectedProduct(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/v1/public/products');
        const json = await res.json();
        const list = Array.isArray(json) ? json : (json?.data || []);
        const norm = slugParam.toLowerCase().trim();
        const match = list.find((p: any) =>
          String(p.id || '').toLowerCase() === norm ||
          String(p.slug || '').toLowerCase() === norm ||
          String(p.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-') === norm
        );
        if (!cancelled && match) {
          setSelectedProduct(match);
        }
      } catch {
        // Fallback to custom cake studio if lookup fails
      }
    })();
    return () => { cancelled = true; };
  }, [slugParam, editingCartItem]);

  const customProduct = {
    id: "custom-cake-studio",
    name: "Build Your Custom Cake",
    basePrice: 0,
    category: { name: "Bespoke Creation" },
    thumbnail: null // We will rely on their upload
  };

  const product = editingCartItem ? {
    id: editingCartItem.productId || editingCartItem.designId || "edited-item",
    name: editingCartItem.name,
    basePrice: editingCartItem.basePrice || editingCartItem.price || 600,
    price: editingCartItem.price,
    thumbnail: editingCartItem.image,
    isCustom: Boolean(editingCartItem.isCustom) || editingCartItem.name.toLowerCase().includes("custom"),
    isPhotoCake: Boolean(editingCartItem.isPhotoCake) || editingCartItem.name.toLowerCase().includes("photo"),
    requiredVendors: editingCartItem.requiredVendors,
  } : selectedProduct ? {
    ...selectedProduct,
    basePrice: Number(selectedProduct.basePrice || selectedProduct.price || 600),
  } : customProduct;

  const isActuallyCustom = editingCartItem
    ? (product as any).isCustom
    : selectedProduct
      ? Boolean(selectedProduct.isCustom || String(selectedProduct.name || '').toLowerCase().includes('custom'))
      : true;

  return (
    <div className="min-h-screen bg-background pb-32 pt-28 md:pt-32">
      <div className="max-w-[1200px] mx-auto px-4 md:px-8">
        <BackButton fallback="/menu" label="Back to Catalogue" variant="link" className="mb-6 text-foreground/80 hover:text-primary uppercase tracking-widest text-xs font-bold" />
        
        <div className="mb-12 border-b border-border/40 pb-6">
          <span className="text-[10px] font-sans font-bold text-secondary tracking-[0.3em] uppercase block mb-3">
            {editingCartItem ? "Edit Your Item" : selectedProduct ? "Customize Your Selection" : "Tailored Experience"}
          </span>
          <h1 className="font-serif text-5xl md:text-6xl font-bold text-foreground leading-[1.1]">
            {editingCartItem || selectedProduct ? (
              <>{product.name}</>
            ) : (
              <>Bring your <span className="italic font-light text-secondary">Vision</span> to life</>
            )}
          </h1>
          <p className="mt-4 font-editorial text-foreground/60 max-w-lg">
            {editingCartItem 
              ? "Update your preferences below."
              : selectedProduct
              ? "Confirm your weight, flavour, and custom message below."
              : "Upload your reference design, select your desired weight and flavour, and let our artisans craft your perfect cake."
            }
          </p>
        </div>

        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-md mx-auto border-2 border-border/40 rounded-3xl overflow-hidden shadow-2xl bg-card"
        >
          <QuickBuyForm 
            key={`${product.id}-${weightParam || ''}-${flavourParam || ''}`}
            product={product} 
            isCustom={isActuallyCustom}
            isPhotoCake={(product as any).isPhotoCake}
            editingCartItem={editingCartItem}
            initialWeight={weightParam}
            initialFlavour={flavourParam}
            isModal={false}
            onClose={() => {
              // Scroll to top or show success toast (handled by QuickBuyForm inherently pushing to cart)
            }} 
          />
        </motion.div>
      </div>
    </div>
  );
}

export default function CustomPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-background flex items-center justify-center">Loading...</div>}>
      <CustomPageContent />
    </Suspense>
  );
}
