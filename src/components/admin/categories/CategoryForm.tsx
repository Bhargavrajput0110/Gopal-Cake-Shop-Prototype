import * as React from "react"
import { Save2, ArrowDown2, Gallery, CloseSquare } from "iconsax-react"
import CloudinaryUploader from "@/components/ui/CloudinaryUploader"
import { MediaGallery } from "@/components/admin/media/MediaGallery"
import { Button } from "@/components/ui/button"

export type CategoryFormData = {
  name: string
  imageUrl: string
  displayOrder: string
  status: "active" | "inactive"
}

interface CategoryFormProps {
  formData: CategoryFormData
  setFormData: React.Dispatch<React.SetStateAction<CategoryFormData>>
  onSubmit: (e: React.FormEvent) => void
  isSaving: boolean
}

export function CategoryForm({ formData, setFormData, onSubmit, isSaving }: CategoryFormProps) {
  const [isGalleryOpen, setIsGalleryOpen] = React.useState(false)

  return (
    <form onSubmit={onSubmit} className="space-y-6 pb-8">
      
      <div className="space-y-4">
        <h3 className="text-sm font-bold text-foreground border-b border-border pb-2">General Information</h3>
        
        <div className="space-y-2">
          <label className="text-sm font-semibold text-foreground">Category Name *</label>
          <input 
            required
            type="text" 
            value={formData.name}
            onChange={e => setFormData({...formData, name: e.target.value})}
            className="w-full px-3 py-2 bg-background border border-input rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/50" 
            placeholder="e.g., Birthday Cakes" 
          />
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-sm font-semibold text-foreground">Category Cover Image</label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsGalleryOpen((v) => !v)}
            >
              <Gallery className="w-4 h-4 mr-1.5" color="currentColor" />
              {isGalleryOpen ? "Hide Library" : "Media Library"}
            </Button>
          </div>

          {formData.imageUrl && (
            <div className="flex items-center gap-3 p-2.5 rounded-xl border border-border bg-muted/30">
              <div className="w-16 h-16 rounded-lg overflow-hidden border border-border bg-[#FAF5EE] shrink-0">
                <img src={formData.imageUrl} alt={formData.name || "Category preview"} className="w-full h-full object-cover" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-foreground truncate">Selected Cover Image</p>
                <p className="text-[11px] text-muted-foreground truncate">{formData.imageUrl}</p>
              </div>
              <button
                type="button"
                onClick={() => setFormData({ ...formData, imageUrl: "" })}
                className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                title="Remove custom cover"
              >
                <CloseSquare className="w-4 h-4" color="currentColor" />
              </button>
            </div>
          )}

          {isGalleryOpen && (
            <div className="border border-border rounded-xl p-3 bg-muted/20 max-h-72 overflow-y-auto">
              <MediaGallery
                selectable={true}
                onSelect={(url) => {
                  setFormData({ ...formData, imageUrl: url })
                  setIsGalleryOpen(false)
                }}
              />
            </div>
          )}

          <CloudinaryUploader
            maxFiles={1}
            folder="gopal-cakes/categories"
            label="Upload Cover Image"
            existingImages={formData.imageUrl ? [formData.imageUrl] : []}
            onUploadSuccess={(urls) => {
              if (urls[0]) setFormData({ ...formData, imageUrl: urls[0] })
            }}
          />

          <input
            type="url"
            value={formData.imageUrl}
            onChange={(e) => setFormData({ ...formData, imageUrl: e.target.value })}
            className="w-full px-3 py-2 bg-background border border-input rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-primary/50"
            placeholder="Or paste an image URL (auto-uses design/product image if blank)"
          />
        </div>

        <div className="space-y-2">
          <label className="text-sm font-semibold text-foreground">Display Order *</label>
          <input 
            required
            type="number" 
            value={formData.displayOrder}
            onChange={e => setFormData({...formData, displayOrder: e.target.value})}
            className="w-full px-3 py-2 bg-background border border-input rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/50" 
          />
          <p className="text-xs text-muted-foreground mt-1">Lower numbers appear first on the website.</p>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-semibold text-foreground">Status</label>
          <div className="relative">
            <select 
              value={formData.status}
              onChange={e => setFormData({...formData, status: e.target.value as any})}
              className="w-full pl-3 pr-9 py-2 bg-background border border-input rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/50 appearance-none cursor-pointer" 
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
            <ArrowDown2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" color="currentColor" />
          </div>
        </div>
      </div>

      <div className="pt-4 flex gap-3">
        <button 
          type="submit" 
          disabled={isSaving}
          className="flex-1 py-2.5 bg-primary text-primary-foreground rounded-lg font-bold text-sm flex items-center justify-center gap-2 hover:bg-primary/90 transition-colors disabled:opacity-50"
        >
          {isSaving ? "Saving..." : <><Save2 className="w-4 h-4" color="currentColor" /> Save Category</>}
        </button>
      </div>
    </form>
  )
}
