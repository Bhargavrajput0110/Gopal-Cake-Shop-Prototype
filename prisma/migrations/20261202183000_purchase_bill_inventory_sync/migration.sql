-- AlterTable: Add optional branch-linked inventory sync metadata to vendor/retailer ledger entries
ALTER TABLE "RetailerLedgerEntry"
  ADD COLUMN IF NOT EXISTS "inventoryBranchId" TEXT,
  ADD COLUMN IF NOT EXISTS "inventorySynced" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "purchaseItems" JSONB;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RetailerLedgerEntry_inventoryBranchId_idx" ON "RetailerLedgerEntry"("inventoryBranchId");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'RetailerLedgerEntry_inventoryBranchId_fkey'
  ) THEN
    ALTER TABLE "RetailerLedgerEntry"
      ADD CONSTRAINT "RetailerLedgerEntry_inventoryBranchId_fkey"
      FOREIGN KEY ("inventoryBranchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

