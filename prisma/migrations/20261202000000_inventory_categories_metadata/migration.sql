-- Additive metadata columns for structured inventory categorization & counter MRP display
ALTER TABLE "RawIngredient" ADD COLUMN IF NOT EXISTS "subCategory" TEXT;
ALTER TABLE "RawIngredient" ADD COLUMN IF NOT EXISTS "variantLabel" TEXT;
ALTER TABLE "RawIngredient" ADD COLUMN IF NOT EXISTS "sellingPrice" DECIMAL(65,30);

CREATE INDEX IF NOT EXISTS "RawIngredient_subCategory_idx" ON "RawIngredient"("subCategory");

