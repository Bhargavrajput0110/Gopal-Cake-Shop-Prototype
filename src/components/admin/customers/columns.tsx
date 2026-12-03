import * as React from "react"
import { ColumnDef } from "@/components/ui/data-table"
import { Profile2User } from "iconsax-react"
import { CustomerResponseDTO } from "@/dtos/CustomerSchemas"
import { StatusBadge } from "@/components/ui/status-badge"

export const columns: ColumnDef<CustomerResponseDTO, any>[] = [
  {
    accessorKey: "name",
    header: "Customer",
    cell: ({ row }) => {
      const customer = row.original
      return (
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-primary/10 border border-primary/15 flex items-center justify-center text-primary shrink-0">
            <Profile2User className="w-5 h-5" color="currentColor" variant="Bulk" />
          </div>
          <div className="min-w-0">
            <p className="font-bold text-foreground truncate">{customer.name}</p>
            <p className="text-xs text-muted-foreground font-mono tracking-tight">{customer.phone}</p>
          </div>
        </div>
      )
    },
  },
  {
    accessorKey: "email",
    header: "Email",
    cell: ({ row }) => {
      return (
        <div className="text-sm">
          {row.original.email ? (
            <a href={`mailto:${row.original.email}`} className="text-primary font-medium hover:underline">
              {row.original.email}
            </a>
          ) : (
            <span className="text-muted-foreground/70 text-xs">—</span>
          )}
        </div>
      )
    }
  },
  {
    accessorKey: "address",
    header: "Address",
    cell: ({ row }) => {
      return (
        <div className="text-sm text-muted-foreground max-w-[220px] truncate" title={row.original.address || undefined}>
          {row.original.address || <span className="text-muted-foreground/70 text-xs">—</span>}
        </div>
      )
    }
  },
  {
    accessorKey: "totalOrders",
    header: "Total Orders",
    cell: ({ row }) => {
      const count = Number(row.original.totalOrders || 0)
      return (
        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold tabular-nums ${
          count > 0 ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
        }`}>
          {count} {count === 1 ? "order" : "orders"}
        </span>
      )
    }
  },
  {
    accessorKey: "isActive",
    header: "Status",
    cell: ({ row }) => {
      return (
        <StatusBadge status={row.original.isActive ? "active" : "inactive"} />
      )
    }
  }
]
