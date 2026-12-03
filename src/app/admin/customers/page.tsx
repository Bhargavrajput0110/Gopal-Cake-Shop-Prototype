"use client";

import { useState, useMemo } from "react";
import { Add, Profile2User } from "iconsax-react";
import { BackButton } from "@/components/ui/BackButton";
import { StatusBadge } from "@/components/ui/status-badge";
import { DashboardSection } from "@/components/ui/dashboard-widgets";
import { DataTable } from "@/components/ui/data-table";
import { Button, buttonVariants } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { columns } from "@/components/admin/customers/columns";
import { CustomerFilters } from "@/components/admin/customers/CustomerFilters";
import { CustomerForm, type CustomerFormData } from "@/components/admin/customers/CustomerForm";
import { useCustomers } from "@/hooks/useCustomers";
import { CustomerResponseDTO } from "@/dtos/CustomerSchemas";

export default function AdminCustomers() {
  const { customers, isLoading, createCustomer, updateCustomer } = useCustomers();
  
  // Filters state
  const [searchQuery, setSearchQuery] = useState("");
  
  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerResponseDTO | null>(null);
  const [formData, setFormData] = useState<CustomerFormData>({
    name: "",
    phone: "",
    email: "",
    address: "",
    isActive: true,
  });
  const [isSaving, setIsSaving] = useState(false);

  // Deactivate State
  const [itemToDeactivate, setItemToDeactivate] = useState<string | null>(null);
  const [isDeactivating, setIsDeactivating] = useState(false);

  const filteredCustomers = useMemo(() => {
    return customers.filter(c => 
      c.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
      c.phone.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (c.email && c.email.toLowerCase().includes(searchQuery.toLowerCase()))
    );
  }, [customers, searchQuery]);

  const handleOpenModal = (customer?: CustomerResponseDTO) => {
    if (customer) {
      setEditingCustomer(customer);
      setFormData({
        name: customer.name,
        phone: customer.phone,
        email: customer.email || "",
        address: customer.address || "",
        isActive: customer.isActive,
      });
    } else {
      setEditingCustomer(null);
      setFormData({
        name: "",
        phone: "",
        email: "",
        address: "",
        isActive: true,
      });
    }
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    
    try {
      const payload = {
        ...formData,
        email: formData.email || null,
        address: formData.address || null,
      };

      if (editingCustomer) {
        await updateCustomer(editingCustomer.id, payload);
      } else {
        await createCustomer(payload);
      }
      setIsModalOpen(false);
    } catch (error: any) {
      console.error(error);
      alert(error.message || "Error saving customer.");
    } finally {
      setIsSaving(false);
    }
  };

  const executeDeactivate = async () => {
    if (!itemToDeactivate) return;
    setIsDeactivating(true);
    try {
      await updateCustomer(itemToDeactivate, { isActive: false });
    } catch (error: any) {
      console.error(error);
      alert(error.message || "Failed to deactivate customer.");
    } finally {
      setIsDeactivating(false);
      setItemToDeactivate(null);
    }
  };

  return (
    <div className="space-y-6 pb-16">
      <DashboardSection 
        title="Customer Manager"
        description="View and manage your customer database."
        action={
          <div className="flex gap-3">
            <BackButton fallback="/admin" label="Back" variant="outline" />
            <Button onClick={() => handleOpenModal()}>
              <Add className="w-4 h-4 mr-2" color="currentColor" /> Add Customer
            </Button>
          </div>
        }
      />

      <div className="bg-card border border-border rounded-2xl shadow-xs p-4 sm:p-5">
        <DataTable
          label="Customers"
          columns={columns}
          data={filteredCustomers}
          isLoading={isLoading}
          persistState={true}
          toolbar={
            <CustomerFilters 
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
            />
          }
          renderMobileCard={(row) => (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-primary/10 border border-primary/15 flex items-center justify-center text-primary shrink-0">
                    <Profile2User className="w-5 h-5" color="currentColor" variant="Bulk" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-foreground truncate">{row.name}</p>
                    <p className="text-xs text-muted-foreground font-mono">{row.phone}</p>
                  </div>
                </div>
                <StatusBadge status={row.isActive ? "active" : "inactive"} />
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs bg-muted/40 rounded-xl p-2.5">
                <div className="min-w-0">
                  <span className="text-muted-foreground block">Email</span>
                  <span className="font-medium text-foreground truncate block">{row.email || "—"}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block">Orders</span>
                  <span className="font-bold text-foreground">{row.totalOrders || 0}</span>
                </div>
                {row.address && (
                  <div className="col-span-2">
                    <span className="text-muted-foreground block">Address</span>
                    <span className="font-medium text-foreground line-clamp-1">{row.address}</span>
                  </div>
                )}
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <Button type="button" variant="outline" size="sm" onClick={() => handleOpenModal(row)}>
                  Edit
                </Button>
                <Button type="button" variant="destructive" size="sm" onClick={() => setItemToDeactivate(row.id)}>
                  Deactivate
                </Button>
              </div>
            </div>
          )}
          emptyStateNode={
            <div className="flex flex-col items-center justify-center py-6 text-center">
              <p className="text-base font-bold text-foreground mb-1">No customers found</p>
              <p className="text-muted-foreground text-sm max-w-sm">
                Your customer database will grow as orders are placed.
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
              onClick: (row) => handleOpenModal(row)
            },
            {
              label: "Deactivate",
              variant: "destructive",
              onClick: (row) => setItemToDeactivate(row.id)
            }
          ]}
        />
      </div>

      <Sheet open={isModalOpen} onOpenChange={setIsModalOpen}>
        <SheetContent className="sm:max-w-md w-full overflow-y-auto">
          <SheetHeader className="mb-6">
            <SheetTitle>{editingCustomer ? "Edit Customer" : "New Customer"}</SheetTitle>
          </SheetHeader>
          <CustomerForm
            formData={formData}
            setFormData={setFormData}
            onSubmit={handleSave}
            isSaving={isSaving}
          />
        </SheetContent>
      </Sheet>

      <ConfirmationDialog 
        isOpen={!!itemToDeactivate}
        onClose={() => setItemToDeactivate(null)}
        onConfirm={executeDeactivate}
        title="Deactivate Customer"
        description="Are you sure you want to deactivate this customer? This preserves their order history but prevents them from placing new orders."
        confirmText="Deactivate Customer"
        variant="warning"
        isLoading={isDeactivating}
      />
    </div>
  );
}
