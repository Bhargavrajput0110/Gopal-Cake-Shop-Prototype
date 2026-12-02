-- Additive idempotent migration for RawStockTransfer history (Central Warehouse <-> Branches)
CREATE TABLE IF NOT EXISTS "RawStockTransfer" (
    "id" TEXT NOT NULL,
    "fromBranchId" TEXT,
    "toBranchId" TEXT,
    "items" JSONB NOT NULL,
    "totalItemsCount" INTEGER NOT NULL DEFAULT 1,
    "totalValue" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "transferredById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RawStockTransfer_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "RawStockTransfer_fromBranchId_idx" ON "RawStockTransfer"("fromBranchId");
CREATE INDEX IF NOT EXISTS "RawStockTransfer_toBranchId_idx" ON "RawStockTransfer"("toBranchId");
CREATE INDEX IF NOT EXISTS "RawStockTransfer_createdAt_idx" ON "RawStockTransfer"("createdAt");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'RawStockTransfer_fromBranchId_fkey'
    ) THEN
        ALTER TABLE "RawStockTransfer" ADD CONSTRAINT "RawStockTransfer_fromBranchId_fkey"
        FOREIGN KEY ("fromBranchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'RawStockTransfer_toBranchId_fkey'
    ) THEN
        ALTER TABLE "RawStockTransfer" ADD CONSTRAINT "RawStockTransfer_toBranchId_fkey"
        FOREIGN KEY ("toBranchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'RawStockTransfer_transferredById_fkey'
    ) THEN
        ALTER TABLE "RawStockTransfer" ADD CONSTRAINT "RawStockTransfer_transferredById_fkey"
        FOREIGN KEY ("transferredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

