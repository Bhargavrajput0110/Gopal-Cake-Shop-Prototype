import * as React from "react"
import { ColumnDef } from "@/components/ui/data-table"
import { StatusBadge, BadgeStatus } from "@/components/ui/status-badge"
import { FolderConnection } from "iconsax-react"

export type Category = {
  id: string
  categoryId: string
  name: string
  imageUrl?: string | null
  customImageUrl?: string | null
  designCount?: number
  productCount?: number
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
      const designs = category.designCount || 0
      const products = category.productCount || 0
      const subtitleParts: string[] = []
      if (designs > 0) subtitleParts.push(`${designs} ${designs === 1 ? "design" : "designs"}`)
      if (products > 0) subtitleParts.push(`${products} ${products === 1 ? "product" : "products"}`)
      const subtitle = subtitleParts.length > 0 ? subtitleParts.join(" · ") : "No items linked yet"

      return (
        <div className="flex items-center gap-3.5 min-w-[200px]">
          <div className="w-12 h-12 rounded-xl bg-[#FAF5EE] border border-[#E8D5C4] overflow-hidden flex items-center justify-center text-primary shrink-0">
            {category.imageUrl ? (
              <img
                src={category.imageUrl}
                alt={category.name}
                className="w-full h-full object-cover"
                loading="lazy"
              />
            ) : (
              <FolderConnection className="w-5 h-5" color="currentColor" variant="Bulk" />
            )}
          </div>
          <div className="min-w-0">
            <p className="font-bold text-foreground truncate">{category.name}</p>
            <p className="text-xs text-muted-foreground">{subtitle}</p>
          </div>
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
