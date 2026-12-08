"use client";

import { useState, useEffect, useMemo } from "react";
import { Add, FolderConnection } from "iconsax-react";
import { BackButton } from "@/components/ui/BackButton";
import { StatusBadge, type BadgeStatus } from "@/components/ui/status-badge";
import { DashboardSection } from "@/components/ui/dashboard-widgets";
import { DataTable } from "@/components/ui/data-table";
import { Button, buttonVariants } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { columns, type Category } from "./columns";
import { CategoryFilters } from "@/components/admin/categories/CategoryFilters";
import { CategoryForm, type CategoryFormData } from "@/components/admin/categories/CategoryForm";

export default function AdminCategories() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  
  // Filters state
  const [searchQuery, setSearchQuery] = useState("");
  
  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [formData, setFormData] = useState<CategoryFormData>({
    name: "",
    imageUrl: "",
    displayOrder: "0",
    status: "active",
  });
  const [isSaving, setIsSaving] = useState(false);

  // Delete State
  const [itemToDelete, setItemToDelete] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/v1/categories");
      if (res.ok) {
        const data = await res.json();
        if (data && data.length > 0) {
          setCategories(data);
          return;
        }
      }
    } catch (error) {
      console.warn("API failed, unable to load categories", error);
      setCategories([]);
    } finally {
      setIsLoading(false);
    }
  };

  const filteredCategories = useMemo(() => {
    return categories.filter(c => 
      c.name.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [categories, searchQuery]);

  const handleOpenModal = (category?: Category) => {
    if (category) {
      setEditingCategory(category);
      setFormData({
        name: category.name,
        imageUrl: category.customImageUrl || category.imageUrl || "",
        displayOrder: category.displayOrder?.toString() || "0",
        status: category.status === "active" ? "active" : "inactive",
      });
    } else {
      setEditingCategory(null);
      setFormData({
        name: "",
        imageUrl: "",
        displayOrder: categories.length.toString(),
        status: "active",
      });
    }
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    
    const payload: any = {
      name: formData.name,
      imageUrl: formData.imageUrl.trim() || null,
      displayOrder: Number(formData.displayOrder),
      status: formData.status,
      ...( !editingCategory && { categoryId: formData.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') } )
    };
    
    if (editingCategory && editingCategory.updatedAt) {
      payload.currentUpdatedAt = editingCategory.updatedAt;
    }

    try {
      const url = editingCategory ? `/api/v1/categories/${editingCategory.categoryId}` : "/api/v1/categories";
      const method = editingCategory ? "PATCH" : "POST";
      
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        setIsModalOpen(false);
        fetchData();
      } else {
        const errorData = await res.json().catch(() => ({}));
        if (errorData.code === 'CONCURRENCY_CONFLICT') {
          alert(errorData.error || "This category was modified by another user. Please refresh and try again.");
        } else {
          alert(errorData.error || "Failed to save category.");
        }
      }
    } catch (error) {
      console.error(error);
      alert("Error saving category.");
    } finally {
      setIsSaving(false);
    }
  };

  const confirmDelete = (categoryId: string, _name?: string) => {
    setItemToDelete(categoryId);
  };

  const executeDelete = async () => {
    if (!itemToDelete) return;
    setIsDeleting(true);
    try {
      const res = await fetch(`/api/v1/categories/${itemToDelete}`, { method: "DELETE" });
      if (res.ok) {
        fetchData();
        setItemToDelete(null);
      } else {
        const errorData = await res.json().catch(() => ({}));
        if (errorData.code === 'CATEGORY_HAS_PRODUCTS') {
          alert(errorData.error || "Cannot delete category because it contains active or archived products. Reassign or delete them first.");
          setItemToDelete(null); // close dialog
        } else {
          alert(errorData.error || "Failed to delete category.");
        }
      }
    } catch (error) {
      console.error(error);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6 pb-16">
      <DashboardSection 
        title="Category Manager"
        description="Organize your product catalog efficiently."
        action={
          <div className="flex gap-3">
            <BackButton fallback="/admin" label="Back" variant="outline" />
            <Button onClick={() => handleOpenModal()}>
              <Add className="w-4 h-4 mr-2" color="currentColor" /> Add Category
            </Button>
          </div>
        }
      />

      <div className="bg-card border border-border rounded-2xl shadow-xs p-4 sm:p-5">
        <DataTable
          label="Categories"
          columns={columns}
          data={filteredCategories}
          isLoading={isLoading}
          persistState={true}
          toolbar={
            <CategoryFilters 
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
            />
          }
          renderMobileCard={(row) => (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-12 h-12 rounded-xl bg-[#FAF5EE] border border-[#E8D5C4] overflow-hidden flex items-center justify-center text-primary shrink-0">
                    {row.imageUrl ? (
                      <img src={row.imageUrl} alt={row.name} className="w-full h-full object-cover" loading="lazy" />
                    ) : (
                      <FolderConnection className="w-5 h-5" color="currentColor" variant="Bulk" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-foreground truncate">{row.name}</p>
                    <p className="text-xs text-muted-foreground">
                      Order: {row.displayOrder}
                      {(row.designCount || 0) > 0 ? ` · ${row.designCount} designs` : ""}
                      {(row.productCount || 0) > 0 ? ` · ${row.productCount} products` : ""}
                    </p>
                  </div>
                </div>
                <StatusBadge status={row.status as BadgeStatus} />
              </div>
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/60">
                <code className="inline-flex items-center px-2.5 py-1 bg-[#F5ECE5] border border-[#E8D5C4] rounded-md text-xs text-[#4A2E20] font-mono font-semibold truncate">
                  {row.categoryId}
                </code>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleOpenModal(categories.find(c => c.categoryId === row.categoryId))}
                  >
                    Edit
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={() => confirmDelete(row.categoryId, row.name)}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            </div>
          )}
          emptyStateNode={
            <div className="flex flex-col items-center justify-center py-6 text-center">
              <p className="text-base font-bold text-foreground mb-1">No categories found</p>
              <p className="text-muted-foreground text-sm max-w-sm">
                Create your first category to organize your products.
              </p>
              {searchQuery && (
                <Button variant="outline" className="mt-4" onClick={() => setSearchQuery("")}>
                  Clear Search
                </Button>
              )}
            </div>
          }
          rowActions={[
            {
              label: "Edit",
              onClick: (row) => handleOpenModal(categories.find(c => c.categoryId === row.categoryId))
            },
            {
              label: "Delete",
              variant: "destructive",
              onClick: (row: any) => confirmDelete(row.categoryId, row.name)
            }
          ]}
        />
      </div>

      <Sheet open={isModalOpen} onOpenChange={setIsModalOpen}>
        <SheetContent className="sm:max-w-md w-full flex flex-col h-full">
          <SheetHeader className="mb-4 shrink-0">
            <SheetTitle>{editingCategory ? "Edit Category" : "New Category"}</SheetTitle>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto pr-2 pb-10 hide-scrollbar">
            <CategoryForm
              formData={formData}
              setFormData={setFormData}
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
        title="Delete Category"
        description="Are you sure you want to delete this category? This action cannot be undone."
        confirmText="Delete Category"
        variant="danger"
        isLoading={isDeleting}
      />
    </div>
  );
}
