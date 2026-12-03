-- Additive idempotent migration for Category.imageUrl cover thumbnail
ALTER TABLE "Category" ADD COLUMN IF NOT EXISTS "imageUrl" TEXT;

