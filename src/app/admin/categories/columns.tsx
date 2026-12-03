import * as React from "react"
import { ColumnDef } from "@/components/ui/data-table"
import { StatusBadge, BadgeStatus } from "@/components/ui/status-badge"
import { FolderConnection } from "iconsax-react"

export type Category = {
  id: string
  categoryId: string
  name: string
  displayOrder: number
  status: string
  updatedAt?: string
}

export const columns: ColumnDef<Category, any>[] = [
  {
    accessorKey: "name",
    header: "Category Name",
    cell: ({ row }) => {
      const category = row.original
      return (
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/15 flex items-center justify-center text-primary shrink-0">
            <FolderConnection className="w-5 h-5" color="currentColor" variant="Bulk" />
          </div>
          <p className="font-bold text-foreground">{category.name}</p>
        </div>
      )
    },
  },
  {
    accessorKey: "categoryId",
    header: "ID / Slug",
    cell: ({ row }) => {
      return (
        <code className="inline-flex items-center px-2.5 py-1 bg-[#F5ECE5] border border-[#E8D5C4] rounded-md text-xs text-[#4A2E20] font-mono font-semibold whitespace-nowrap">
          {row.original.categoryId}
        </code>
      )
    },
  },
  {
    accessorKey: "displayOrder",
    header: "Display Order",
    cell: ({ row }) => {
      return (
        <span className="font-semibold text-foreground tabular-nums">
          {row.original.displayOrder}
        </span>
      )
    }
  },
  {
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) => {
      return <StatusBadge status={row.original.status as BadgeStatus} />
    }
  }
]
