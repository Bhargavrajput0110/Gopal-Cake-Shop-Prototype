-- Performance indexes for high-traffic kitchen, payment, vendor, outbox, and notification queries
CREATE INDEX IF NOT EXISTS "OrderItem_status_idx" ON "OrderItem"("status");
CREATE INDEX IF NOT EXISTS "OrderItem_parentItemId_idx" ON "OrderItem"("parentItemId");
CREATE INDEX IF NOT EXISTS "OrderItem_assignedChefId_status_idx" ON "OrderItem"("assignedChefId", "status");
CREATE INDEX IF NOT EXISTS "OrderItem_assignedVendorId_status_idx" ON "OrderItem"("assignedVendorId", "status");
CREATE INDEX IF NOT EXISTS "OrderItemMedia_orderItemId_idx" ON "OrderItemMedia"("orderItemId");
CREATE INDEX IF NOT EXISTS "KitchenNote_orderItemId_idx" ON "KitchenNote"("orderItemId");
CREATE INDEX IF NOT EXISTS "QCRecord_orderItemId_idx" ON "QCRecord"("orderItemId");
CREATE INDEX IF NOT EXISTS "Payment_status_idx" ON "Payment"("status");
CREATE INDEX IF NOT EXISTS "Outbox_status_occurredAt_idx" ON "Outbox"("status", "occurredAt");
CREATE INDEX IF NOT EXISTS "InAppNotification_userId_isRead_isDismissed_createdAt_idx" ON "InAppNotification"("userId", "isRead", "isDismissed", "createdAt");
CREATE INDEX IF NOT EXISTS "VendorTask_orderId_idx" ON "VendorTask"("orderId");
CREATE INDEX IF NOT EXISTS "VendorTask_vendorId_status_idx" ON "VendorTask"("vendorId", "status");
