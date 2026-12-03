import * as React from "react"
import { SearchNormal1 } from "iconsax-react"

interface CustomerFiltersProps {
  searchQuery: string
  setSearchQuery: (val: string) => void
}

export function CustomerFilters({
  searchQuery,
  setSearchQuery,
}: CustomerFiltersProps) {
  return (
    <div className="flex flex-col md:flex-row gap-4 w-full">
      <div className="relative flex-1 md:max-w-md">
        <SearchNormal1 className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" color="currentColor" />
        <input 
          type="text" 
          placeholder="Search by customer name, phone, or email..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full pl-10 pr-4 py-2 bg-background border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/40 transition-all"
        />
      </div>
    </div>
  )
}
