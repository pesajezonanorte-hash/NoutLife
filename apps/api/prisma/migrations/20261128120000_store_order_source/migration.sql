-- AlterTable
ALTER TABLE "store_orders" ADD COLUMN "source" TEXT;

-- CreateIndex
CREATE INDEX "store_orders_updatedAt_idx" ON "store_orders"("updatedAt");
