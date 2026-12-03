import * as React from "react"
import { SearchNormal1, ArrowDown2 } from "iconsax-react"

export interface Category {
  categoryId: string
  name: string
  id?: string
  slug?: string
  productId?: string // Keeping legacy type structure
}

interface ProductFiltersProps {
  searchQuery: string
  setSearchQuery: (val: string) => void
  selectedCategory: string
  setSelectedCategory: (val: string) => void
  categories: Category[]
  isArchived: boolean
  setIsArchived: (val: boolean) => void
}

export function ProductFilters({
  searchQuery,
  setSearchQuery,
  selectedCategory,
  setSelectedCategory,
  categories,
  isArchived,
  setIsArchived
}: ProductFiltersProps) {
  return (
    <div className="flex flex-col md:flex-row gap-3 w-full items-stretch md:items-center">
      <div className="relative flex-1 w-full">
        <SearchNormal1 className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" color="currentColor" />
        <input 
          type="text" 
          placeholder="Search products by name..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full pl-10 pr-4 py-2 bg-background border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/40 transition-all"
        />
      </div>
      <div className="relative w-full md:w-64">
        <select 
          value={selectedCategory}
          onChange={(e) => setSelectedCategory(e.target.value)}
          className="w-full pl-3.5 pr-9 py-2 bg-background border border-border rounded-lg text-sm font-medium focus:outline-none focus:ring-2 focus:ring-primary/40 appearance-none cursor-pointer"
        >
          <option value="all">All Categories</option>
          {categories.map(c => (
            <option key={c.categoryId} value={c.categoryId}>{c.name}</option>
          ))}
        </select>
        <ArrowDown2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" color="currentColor" />
      </div>
      <label className="flex items-center gap-2 text-sm font-medium whitespace-nowrap cursor-pointer px-1">
        <input 
          type="checkbox" 
          checked={isArchived}
          onChange={(e) => setIsArchived(e.target.checked)}
          className="w-4 h-4 rounded border-border text-primary focus:ring-primary/50"
        />
        Show Archived
      </label>
    </div>
  )
}
