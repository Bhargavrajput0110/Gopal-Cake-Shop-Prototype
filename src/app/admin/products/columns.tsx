import * as React from "react"
import { ColumnDef } from "@/components/ui/data-table"
import { StatusBadge, BadgeStatus } from "@/components/ui/status-badge"
import { Gallery } from "iconsax-react"

export type ProductWithCategory = {
  productId: string
  name: string
  description: string
  price: number
  categoryId: string
  categoryName: string
  images: string[]
  weightOptions?: string[]
  availableFlavors?: string[]

  status: BadgeStatus
}

export const columns: ColumnDef<ProductWithCategory, any>[] = [
  {
    accessorKey: "name",
    header: "Product",
    cell: ({ row }) => {
      const product = row.original
      const image = product.images?.[0]
      
      return (
        <div className="flex items-center gap-3.5 min-w-[200px]">
          <div className="w-12 h-12 rounded-xl bg-[#FAF5EE] border border-[#E8D5C4] overflow-hidden shrink-0 flex items-center justify-center">
            {image ? (
              <img src={image} alt={product.name} className="w-full h-full object-cover" />
            ) : (
              <Gallery className="w-5 h-5 text-muted-foreground" color="currentColor" variant="Bulk" />
            )}
          </div>
          <div className="min-w-0">
            <p className="font-bold text-foreground truncate max-w-[260px]">{product.name}</p>
            <p className="text-xs text-muted-foreground line-clamp-1 max-w-[240px]">
              {product.description || "Catalog item"}
            </p>
          </div>
        </div>
      )
    },
  },
  {
    accessorKey: "categoryId",
    header: "Category",
    cell: ({ row }) => {
      return (
        <span className="inline-flex items-center px-2.5 py-1 bg-[#F5ECE5] border border-[#E8D5C4] rounded-lg text-xs font-bold text-[#4A2E20] whitespace-nowrap">
          {row.original.categoryName}
        </span>
      )
    },
  },
  {
    accessorKey: "price",
    header: "Price",
    cell: ({ row }) => {
      const numericPrice = Number(row.original.price || 0)
      return (
        <div className="font-bold text-foreground tabular-nums whitespace-nowrap">
          ₹{numericPrice.toLocaleString("en-IN")}
        </div>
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
