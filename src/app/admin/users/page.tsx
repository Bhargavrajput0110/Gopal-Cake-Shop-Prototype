"use client";

import { useState, useMemo } from "react";
import { Add } from "iconsax-react";
import { BackButton } from "@/components/ui/BackButton";
import { DashboardSection } from "@/components/ui/dashboard-widgets";
import { DataTable } from "@/components/ui/data-table";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { getUserColumns } from "@/components/admin/users/columns";
import { UserFilters } from "@/components/admin/users/UserFilters";
import { UserForm } from "@/components/admin/users/UserForm";
import { useUsers } from "@/hooks/useUsers";
import { useBranches } from "@/hooks/useBranches";
import { UserResponseDTO, InviteUserDTO } from "@/dtos/UserSchemas";
import { AccountStatus } from "@prisma/client";

export default function AdminUsers() {
  const { users, isLoading, inviteUser, updateRole, updateStatus } = useUsers();
  const { branches } = useBranches();

  // Branch map for looking up human-readable branch names
  const branchMap = useMemo(() => {
    const map: Record<string, string> = {};
    if (branches?.length) {
      for (const b of branches) {
        map[b.id] = b.name;
        if (b.code) map[b.code.toLowerCase()] = b.name;
      }
    }
    return map;
  }, [branches]);

  // Filters state
  const [searchQuery, setSearchQuery] = useState("");

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserResponseDTO | null>(null);
  const [formData, setFormData] = useState<InviteUserDTO>({
    name: "",
    email: "",
    phone: "",
    pin: "",
    role: "SALESPERSON",
    branchId: "",
  });
  const [isSaving, setIsSaving] = useState(false);
  const [newPin, setNewPin] = useState("");
  const [isResettingPin, setIsResettingPin] = useState(false);

  const handleResetPin = async () => {
    if (!editingUser) return;
    if (!/^\d{4}$/.test(newPin.trim())) {
      alert("Please enter exactly 4 numeric digits for the new PIN.");
      return;
    }
    setIsResettingPin(true);
    try {
      const res = await fetch(`/api/v1/users/${editingUser.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: newPin.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        alert(data.error || "Failed to update PIN.");
        return;
      }
      setNewPin("");
      alert(`✓ New private 4-digit PIN saved for ${editingUser.name}!`);
    } catch (err: any) {
      alert(err?.message || "Network error updating PIN.");
    } finally {
      setIsResettingPin(false);
    }
  };

  // Status Action State
  const [statusAction, setStatusAction] = useState<{ id: string, action: 'SUSPEND' | 'ACTIVATE' | 'DEACTIVATE' | null }>({ id: '', action: null });
  const [isStatusChanging, setIsStatusChanging] = useState(false);

  const filteredUsers = useMemo(() => {
    return users.filter(u => 
      u.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
      (u.email && u.email.toLowerCase().includes(searchQuery.toLowerCase())) ||
      u.role.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [users, searchQuery]);

  const handleOpenModal = (user?: UserResponseDTO) => {
    if (user) {
      setEditingUser(user);
      // Auto-detect delivery scope for drivers if not explicitly set
      let initialScope = user.deliveryScope || "";
      if (user.role === "DELIVERY" && !initialScope) {
        if (!user.branchId || user.email?.includes("global")) {
          initialScope = "ALL_BRANCHES";
        } else {
          initialScope = user.branchId;
        }
      }

      setFormData({
        name: user.name,
        email: user.email || "",
        phone: user.phone || "",
        pin: "",
        role: user.role,
        branchId: user.branchId || "",
        deliveryScope: initialScope,
        customPermissions: user.customPermissions || "",
      });
    } else {
      setEditingUser(null);
      setFormData({
        name: "",
        email: "",
        phone: "",
        pin: "",
        role: "SALESPERSON",
        branchId: "",
        deliveryScope: "",
        customPermissions: "",
      });
    }
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) {
      if (!formData.name?.trim()) {
        alert("Please enter the staff member's full name.");
        return;
      }
      if (!/^\d{4}$/.test((formData.pin || "").trim())) {
        alert("Please enter a valid 4-digit numeric Login PIN.");
        return;
      }
    }
    setIsSaving(true);
    
    try {
      const isDelivery = formData.role === 'DELIVERY';
      const isGlobalDelivery = isDelivery && (formData.deliveryScope === 'ALL_BRANCHES' || !formData.deliveryScope);
      
      const payload: InviteUserDTO = {
        ...formData,
        name: formData.name.trim(),
        email: formData.email?.trim() ? formData.email.trim().toLowerCase() : null,
        phone: formData.phone?.trim() ? formData.phone.trim() : null,
        pin: formData.pin?.trim() ? formData.pin.trim() : null,
        branchId: formData.role === 'ADMIN' || isGlobalDelivery ? null : (formData.branchId || null),
        deliveryScope: isDelivery ? (formData.deliveryScope || 'ALL_BRANCHES') : null,
        customPermissions: formData.customPermissions?.trim() ? formData.customPermissions.trim() : null,
      };

      if (editingUser) {
        await updateRole(editingUser.id, { 
          role: payload.role, 
          branchId: payload.branchId,
          deliveryScope: payload.deliveryScope,
          customPermissions: payload.customPermissions,
        });
      } else {
        await inviteUser(payload);
      }
      setIsModalOpen(false);
    } catch (error: any) {
      console.error(error);
      alert(error?.data?.error?.message || error?.message || "Error saving user.");
    } finally {
      setIsSaving(false);
    }
  };

  const executeStatusChange = async () => {
    if (!statusAction.action || !statusAction.id) return;
    setIsStatusChanging(true);
    try {
      let targetStatus: AccountStatus = 'ACTIVE';
      if (statusAction.action === 'SUSPEND') targetStatus = 'SUSPENDED';
      if (statusAction.action === 'DEACTIVATE') targetStatus = 'DEACTIVATED';
      
      await updateStatus(statusAction.id, { status: targetStatus });
    } catch (error: any) {
      console.error(error);
      alert(error.message || "Failed to change user status.");
    } finally {
      setIsStatusChanging(false);
      setStatusAction({ id: '', action: null });
    }
  };

  const handleDirectActivate = async (id: string) => {
    try {
      await updateStatus(id, { status: 'ACTIVE' });
    } catch (error: any) {
      console.error(error);
      alert(error.message || "Failed to activate user.");
    }
  };

  // Generate customized table columns with direct action triggers and dynamic branch mapping
  const columns = useMemo(() => {
    return getUserColumns({
      onEdit: (user) => handleOpenModal(user),
      onStatusChange: (id, action) => {
        if (action === 'ACTIVATE') {
          handleDirectActivate(id);
        } else {
          setStatusAction({ id, action });
        }
      },
      branchMap,
    });
  }, [branchMap]);

  return (
    <div className="space-y-6 pb-16">
      <DashboardSection 
        title="Users & Roles"
        description="Manage employee accounts, role capabilities, and branch assignments."
        action={
          <div className="flex gap-3">
            <BackButton fallback="/admin" label="Back" variant="outline" />
            <Button onClick={() => handleOpenModal()}>
              <Add className="w-4 h-4 mr-2" color="currentColor" /> Add User
            </Button>
          </div>
        }
      />

      <div className="bg-card border border-border rounded-2xl shadow-xs p-4 sm:p-5">
        <DataTable
          label="Users"
          columns={columns}
          data={filteredUsers}
          isLoading={isLoading}
          persistState={false}
          onRowClick={(user) => handleOpenModal(user)}
          toolbar={
            <UserFilters 
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
            />
          }
        />
        {!isLoading && filteredUsers.length === 0 && (
          <div className="flex flex-col items-center justify-center p-12 text-center">
            <p className="text-lg font-bold text-foreground mb-1">No users yet</p>
            <p className="text-muted-foreground text-sm max-w-sm">
              Invite your first employee to grant them access to the ERP.
            </p>
            {searchQuery && (
              <Button variant="outline" className="mt-4" onClick={() => setSearchQuery("")}>
                Clear Search
              </Button>
            )}
          </div>
        )}
      </div>

      <Sheet open={isModalOpen} onOpenChange={setIsModalOpen}>
        <SheetContent className="sm:max-w-2xl w-full overflow-y-auto p-4 sm:p-6 bg-card border-l border-border shadow-2xl">
          <SheetHeader className="mb-6">
            <SheetTitle>
              {editingUser ? `Edit Role & Access — ${editingUser.name}` : "Add New User"}
            </SheetTitle>
          </SheetHeader>
          <UserForm
            formData={formData}
            setFormData={setFormData}
            onSubmit={handleSave}
            isSaving={isSaving}
            isEditing={!!editingUser}
            availableBranches={branches}
          />
          {editingUser && (
            <div className="mt-6 pt-5 border-t border-border space-y-3">
              <div>
                <h4 className="text-sm font-bold text-foreground">Reset Private 4-Digit Login PIN</h4>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Set a private 4-digit PIN for {editingUser.name}. Admin &amp; Manager accounts can only log in with their private PIN (phone last-4 shortcut is disabled).
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="Enter 4-digit PIN"
                  className="flex-1 px-3 py-2 rounded-xl border border-border bg-background text-sm font-mono tracking-widest"
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={isResettingPin || newPin.length !== 4}
                  onClick={handleResetPin}
                >
                  {isResettingPin ? "Saving..." : "Set New PIN"}
                </Button>
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* Confirmation Dialogs for Status Transitions */}
      <ConfirmationDialog 
        isOpen={statusAction.action === 'SUSPEND'}
        onClose={() => setStatusAction({ id: '', action: null })}
        onConfirm={executeStatusChange}
        title="Suspend User Account"
        description="This will temporarily lock the user out of the system. Existing sessions will be revoked. You can reactivate them later."
        confirmText="Suspend User"
        variant="warning"
        isLoading={isStatusChanging}
      />
      
      <ConfirmationDialog 
        isOpen={statusAction.action === 'DEACTIVATE'}
        onClose={() => setStatusAction({ id: '', action: null })}
        onConfirm={executeStatusChange}
        title="Deactivate User Account"
        description="Deactivating represents a permanent departure (e.g. employee left company). History is preserved, but they cannot login. Their active sessions will be revoked."
        confirmText="Deactivate User"
        variant="danger"
        isLoading={isStatusChanging}
      />
    </div>
  );
}
