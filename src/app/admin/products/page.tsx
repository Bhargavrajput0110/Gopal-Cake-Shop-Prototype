"use client";

import { useState, useEffect, useMemo } from "react";
import { Add, Cake, Gallery } from "iconsax-react";
import { BackButton } from "@/components/ui/BackButton";
import { StatusBadge, type BadgeStatus } from "@/components/ui/status-badge";
import { DashboardSection } from "@/components/ui/dashboard-widgets";
import { DataTable } from "@/components/ui/data-table";
import { Button, buttonVariants } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { columns, ProductWithCategory } from "./columns";
import { ProductFilters, type Category } from "@/components/admin/products/ProductFilters";
import { ProductForm, type ProductFormData } from "@/components/admin/products/ProductForm";

type Product = {
  id: string;
  name: string;
  description: string;
  basePrice?: number;
  categoryId: string;
  thumbnail?: string;
  images?: string[];
  weightVariants?: any;
  availableForSale?: boolean;
  slug?: string;
  status?: string;
  updatedAt?: string;
  isCustomizable?: boolean;
  requiredVendors?: string[];
};

export default function AdminProducts() {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  
  // Filters state
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [isArchived, setIsArchived] = useState(false);
  
  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [formData, setFormData] = useState<ProductFormData>({
    name: "",
    description: "",
    price: "",
    categoryId: "",
    status: "active",
    images: [],
    weightOptions: "",
    availableFlavors: "",

    isCustomizable: false,
    requiredVendors: [],
  });
  const [isSaving, setIsSaving] = useState(false);

  // Delete State
  const [itemToDelete, setItemToDelete] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Bulk Price Update State
  const [isBulkPriceModalOpen, setIsBulkPriceModalOpen] = useState(false);
  const [selectedBulkRows, setSelectedBulkRows] = useState<ProductWithCategory[]>([]);
  const [bulkPriceValue, setBulkPriceValue] = useState("");
  const [isBulkUpdating, setIsBulkUpdating] = useState(false);

  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalItems, setTotalItems] = useState(0);

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => {
      fetchData(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, selectedCategory, isArchived]);

  const fetchData = async (page = currentPage) => {
    setIsLoading(true);
    try {
      const params = new URLSearchParams({
        page: page.toString(),
        limit: '20'
      });
      if (searchQuery) params.set('search', searchQuery);
      if (selectedCategory && selectedCategory !== 'all') params.set('categoryId', selectedCategory);
      if (isArchived) params.set('isArchived', 'true');

      const [prodRes, catRes] = await Promise.all([
        fetch(`/api/v1/products?${params.toString()}`),
        fetch("/api/v1/categories")
      ]);
      
      if (prodRes.ok && catRes.ok) {
        const prodData = await prodRes.json();
        if (prodData.success) {
          setProducts(prodData.data.items);
          setTotalPages(prodData.data.totalPages);
          setTotalItems(prodData.data.total);
          setCurrentPage(page);
        } else {
          setProducts(prodData); // Fallback if API hasn't updated yet
        }
        
        const catData = await catRes.json();
        setCategories(catData);
      }
    } catch (error) {
      console.error("Failed to fetch data:", error);
    } finally {
      setIsLoading(false);
    }
  };

  const filteredProductsWithCategory = useMemo(() => {
    const categoryMap = new Map<string, string>();
    categories.forEach((c: any) => {
      if (c.id) categoryMap.set(c.id, c.name);
      if (c.slug) categoryMap.set(c.slug, c.name);
      if (c.categoryId) categoryMap.set(c.categoryId, c.name);
    });
    
    return products.map(p => {
      const directCatName = (p as any).category?.name;
      const mappedName = p.categoryId ? categoryMap.get(p.categoryId) : undefined;
      const resolvedName = directCatName || mappedName || "General";

      return {
        ...p,
        productId: p.id,
        price: p.basePrice,
        images: p.thumbnail ? [p.thumbnail] : [],
        categoryName: resolvedName,
        status: p.availableForSale ? 'active' : 'sold-out'
      };
    }) as ProductWithCategory[];
  }, [products, categories]);

  const handleOpenModal = (product?: Product) => {
    if (product) {
      setEditingProduct(product);
      
      let weightOptionsStr = "";
      if (product.weightVariants) {
         try {
           const parsed = typeof product.weightVariants === 'string' ? JSON.parse(product.weightVariants) : product.weightVariants;
           if (Array.isArray(parsed)) weightOptionsStr = parsed.map((w: any) => w.weight).join(", ");
         } catch(e) {}
      }
      
      const matchingCat = categories.find((c: any) => c.id === product.categoryId || c.slug === product.categoryId || c.categoryId === product.categoryId);
      const resolvedCatId: string = (matchingCat ? (matchingCat.categoryId || matchingCat.slug || matchingCat.id) : (product.categoryId || "")) || "";

      setFormData({
        name: product.name,
        description: product.description || "",
        price: (product.basePrice || 0).toString(),
        categoryId: resolvedCatId,
        status: product.availableForSale ? "active" : "out_of_stock",
        images: product.thumbnail ? [product.thumbnail] : [],
        weightOptions: weightOptionsStr,
        availableFlavors: "", // Flavors are not in Prisma model for now

        isCustomizable: product.isCustomizable || false,
        requiredVendors: product.requiredVendors || []
      });
    } else {
      setEditingProduct(null);
      setFormData({
        name: "",
        description: "",
        price: "",
        categoryId: categories.length > 0 ? categories[0].categoryId : "",
        status: "active",
        images: [],
        weightOptions: "",
        availableFlavors: "",

        isCustomizable: false,
        requiredVendors: []
      });
    }
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    
    const payload = {
      name: formData.name,
      description: formData.description,
      basePrice: Number(formData.price),
      categoryId: formData.categoryId,
      availableForSale: formData.status === "active",
      isCustomizable: formData.isCustomizable,
      requiredVendors: formData.requiredVendors,
      thumbnail: formData.images?.[0] || null,
      weightVariants: formData.weightOptions.split(",").map(s => {
        const val = s.trim();
        return val ? { weight: val, price: Number(formData.price) } : null;
      }).filter(Boolean),
      currentUpdatedAt: editingProduct?.updatedAt,
    };

    try {
      const url = editingProduct ? `/api/v1/products/${editingProduct.id}` : "/api/v1/products";
      const method = editingProduct ? "PUT" : "POST";
      
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        setIsModalOpen(false);
        fetchData();
      } else {
        const errorData = await res.json();
        if (res.status === 409 || errorData.code === 'CONCURRENCY_CONFLICT') {
          alert("This product was modified by another user. Please refresh and try again.");
        } else {
          alert(`Failed to save product: ${errorData.error || 'Unknown error'}`);
        }
      }
    } catch (error) {
      console.error(error);
      alert("Error saving product.");
    } finally {
      setIsSaving(false);
    }
  };

  const confirmDelete = (productId: string) => {
    setItemToDelete(productId);
  };

  const executeDelete = async () => {
    if (!itemToDelete) return;
    setIsDeleting(true);
    try {
      const res = await fetch(`/api/v1/products/${itemToDelete}`, { method: "DELETE" });
      if (res.ok) {
        fetchData();
      }
    } catch (error) {
      console.error(error);
    } finally {
      setIsDeleting(false);
      setItemToDelete(null);
    }
  };

  const handleClone = async (productId: string) => {
    try {
      const res = await fetch(`/api/v1/products/${productId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "clone" })
      });
      if (res.ok) fetchData();
    } catch (e) {
      console.error("Failed to clone", e);
    }
  };

  const handleToggleAvailability = async (productId: string, currentStatus: string) => {
    try {
      const res = await fetch(`/api/v1/products/${productId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ availableForSale: currentStatus !== "active" })
      });
      if (res.ok) fetchData();
    } catch (e) {
      console.error("Failed to toggle availability", e);
    }
  };

  const handleBulkUpdatePriceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const newPrice = Number(bulkPriceValue);
    if (!newPrice || newPrice <= 0) return alert("Enter a valid price");
    
    setIsBulkUpdating(true);
    try {
      const updates = selectedBulkRows.map(r => ({ id: r.productId, newPrice }));
      const res = await fetch("/api/v1/products", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "bulk-price-update", updates })
      });
      if (res.ok) {
        setIsBulkPriceModalOpen(false);
        setBulkPriceValue("");
        setSelectedBulkRows([]);
        fetchData();
      }
    } catch (error) {
      console.error(error);
    } finally {
      setIsBulkUpdating(false);
    }
  };

  return (
    <div className="space-y-6 pb-16">
      <DashboardSection 
        title="Product Manager"
        description="Manage storefront catalog items, prices, and availability. Counter stock is tracked in Inventory & Barcode."
        action={
          <div className="flex gap-3">
            <BackButton fallback="/admin" label="Back" variant="outline" />
            <Button variant="default" className="flex-1 font-bold" onClick={() => handleOpenModal()}>
              <Add className="w-4 h-4 mr-2" color="currentColor" /> Add Product
            </Button>
          </div>
        }
      />

      <div className="bg-card border border-border rounded-2xl shadow-xs p-4 sm:p-5">
        <DataTable
          label="Products"
          columns={columns}
          data={filteredProductsWithCategory}
          isLoading={isLoading}
          persistState={true}
          toolbar={
            <ProductFilters 
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              selectedCategory={selectedCategory}
              setSelectedCategory={setSelectedCategory}
              categories={categories}
              isArchived={isArchived}
              setIsArchived={setIsArchived}
            />
          }
          renderMobileCard={(row) => (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-12 h-12 rounded-xl bg-[#FAF5EE] border border-[#E8D5C4] overflow-hidden shrink-0 flex items-center justify-center">
                    {row.images?.[0] ? (
                      <img src={row.images[0]} alt={row.name} className="w-full h-full object-cover" />
                    ) : (
                      <Gallery className="w-5 h-5 text-muted-foreground" color="currentColor" variant="Bulk" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-foreground truncate">{row.name}</p>
                    <p className="text-xs text-muted-foreground line-clamp-1">{row.description || "Catalog item"}</p>
                  </div>
                </div>
                <StatusBadge status={row.status as BadgeStatus} />
              </div>
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/60">
                <span className="inline-flex items-center px-2.5 py-1 bg-[#F5ECE5] border border-[#E8D5C4] rounded-lg text-xs font-bold text-[#4A2E20]">
                  {row.categoryName}
                </span>
                <span className="font-black text-base text-foreground tabular-nums">
                  ₹{Number(row.price || 0).toLocaleString("en-IN")}
                </span>
              </div>
              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleOpenModal(products.find(p => p.id === row.productId))}
                >
                  Edit
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => confirmDelete(row.productId)}
                >
                  Delete
                </Button>
              </div>
            </div>
          )}
          serverPagination={{
            meta: {
              pageIndex: currentPage - 1, // TanStack table is 0-indexed
              pageSize: 20,
              pageCount: totalPages,
              total: totalItems
            },
            onPaginationChange: (pageIndex, pageSize) => {
              fetchData(pageIndex + 1);
            }
          }}
          bulkActions={[
            {
              label: "Bulk Update Price",
              onAction: (rows) => {
                setSelectedBulkRows(rows);
                setIsBulkPriceModalOpen(true);
              }
            }
          ]}
          rowActions={[
            {
              label: "Edit",
              onClick: (row) => handleOpenModal(products.find(p => p.id === row.productId))
            },
            {
              label: "Clone",
              onClick: (row) => handleClone(row.productId)
            },
            {
              label: "Toggle Availability",
              onClick: (row) => handleToggleAvailability(row.productId, row.status)
            },
            {
              label: "Delete",
              variant: "destructive",
              onClick: (row) => confirmDelete(row.productId)
            },
            {
              label: "Restore",
              hidden: (row) => !isArchived,
              onClick: async (row) => {
                await fetch(`/api/v1/products/${row.productId}`, {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ isArchived: false })
                });
                fetchData();
              }
            }
          ]}
        />
      </div>

      <Sheet open={isModalOpen} onOpenChange={setIsModalOpen}>
        <SheetContent className="sm:max-w-2xl w-full flex flex-col h-full p-6 sm:p-8">
          <SheetHeader className="pb-4 border-b border-border shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center font-bold shrink-0">
                <Cake className="w-5 h-5" color="currentColor" variant="Bold" />
              </div>
              <div>
                <SheetTitle className="text-lg font-bold text-foreground">
                  {editingProduct ? `Edit ${editingProduct.name || "Product"}` : "Add New Product"}
                </SheetTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {editingProduct
                    ? "Update pricing, category, flavors, weights, and product images."
                    : "Fill in the details below to add a new handcrafted cake or treat to the catalogue."}
                </p>
              </div>
            </div>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto pt-5 pr-1 pb-6 custom-scrollbar">
            <ProductForm
              formData={formData}
              setFormData={setFormData}
              categories={categories}
              onSubmit={handleSave}
              isSaving={isSaving}
            />
          </div>
        </SheetContent>
      </Sheet>

      <ConfirmationDialog 
        isOpen={!!itemToDelete}
        onClose={() => setItemToDelete(null)}
        onConfirm={executeDelete}
        title="Delete Product"
        description="Are you sure you want to delete this product? This action cannot be undone."
        confirmText="Delete Product"
        variant="danger"
        isLoading={isDeleting}
      />

      {/* Bulk Price Update Modal */}
      <Sheet open={isBulkPriceModalOpen} onOpenChange={setIsBulkPriceModalOpen}>
        <SheetContent className="sm:max-w-md w-full">
          <SheetHeader className="mb-6">
            <SheetTitle>Bulk Update Price</SheetTitle>
          </SheetHeader>
          <form onSubmit={handleBulkUpdatePriceSubmit} className="space-y-6">
            <p className="text-sm text-muted-foreground">
              You are updating the base price for {selectedBulkRows.length} product(s).
            </p>
            <div className="space-y-2">
              <label className="text-sm font-medium">New Base Price (₹)</label>
              <input 
                type="number" 
                value={bulkPriceValue}
                onChange={e => setBulkPriceValue(e.target.value)}
                required
                className="w-full px-4 py-2 bg-background border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary/50"
              />
            </div>
            <Button type="submit" disabled={isBulkUpdating} className="w-full">
              {isBulkUpdating ? "Updating..." : "Update Prices"}
            </Button>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
