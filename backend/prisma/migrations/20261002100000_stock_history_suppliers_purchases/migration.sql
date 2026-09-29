-- CreateEnum
CREATE TYPE "StockMovementType" AS ENUM ('OPENING', 'PURCHASE', 'PURCHASE_CANCEL', 'STOCK_IN', 'SALE', 'SALE_RETURN', 'BILL_CANCEL', 'SERVICE_PART', 'SERVICE_PART_BACK', 'ADJUST_IN', 'ADJUST_OUT');

-- DropForeignKey
ALTER TABLE "purchase_orders" DROP CONSTRAINT "purchase_orders_supplier_id_fkey";

-- AlterTable
ALTER TABLE "suppliers" ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "is_active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "notes" TEXT;

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "created_by_id" TEXT,
ADD COLUMN     "purchase_date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "store_id" TEXT,
ADD COLUMN     "supplier_bill_no" TEXT,
ADD COLUMN     "total_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ALTER COLUMN "supplier_id" DROP NOT NULL,
ALTER COLUMN "status" SET DEFAULT 'RECEIVED';

-- AlterTable
ALTER TABLE "purchase_order_items" ALTER COLUMN "quantity" SET DATA TYPE DECIMAL(10,3);

-- AlterTable
ALTER TABLE "serial_inventory" ADD COLUMN "purchase_order_id" TEXT;

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "sku_id" TEXT NOT NULL,
    "type" "StockMovementType" NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "balance_after" DECIMAL(10,3) NOT NULL,
    "unit_cost" DECIMAL(10,2),
    "reference" TEXT,
    "reason" TEXT,
    "note" TEXT,
    "invoice_id" TEXT,
    "service_job_id" TEXT,
    "purchase_order_id" TEXT,
    "supplier_id" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stock_movements_sku_id_created_at_idx" ON "stock_movements"("sku_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_movements_store_id_created_at_idx" ON "stock_movements"("store_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_movements_purchase_order_id_idx" ON "stock_movements"("purchase_order_id");

-- CreateIndex
CREATE INDEX "purchase_orders_store_id_purchase_date_idx" ON "purchase_orders"("store_id", "purchase_date");

-- CreateIndex
CREATE INDEX "purchase_orders_supplier_id_idx" ON "purchase_orders"("supplier_id");

-- CreateIndex
CREATE INDEX "purchase_order_items_sku_id_idx" ON "purchase_order_items"("sku_id");

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_sku_id_fkey" FOREIGN KEY ("sku_id") REFERENCES "skus"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ─── Backfill the stock history from what is already recorded ───────────────
-- Past bills, returns, cancellations, spares used on visits and stock-ins
-- (from the audit log) become history rows; an OPENING row per product then
-- makes the history add up to today's stock. Service items have no stock.

-- Sales
INSERT INTO "stock_movements" ("id", "store_id", "sku_id", "type", "quantity", "balance_after", "reference", "invoice_id", "note", "created_by_id", "created_at")
SELECT 'bf' || md5('sale' || ii."id"), s."store_id", ii."sku_id", 'SALE', -ii."quantity", 0,
       COALESCE(i."bill_no", i."invoice_number"), i."id", 'From earlier records', i."created_by_id", i."created_at"
FROM "invoice_items" ii
JOIN "invoices" i ON i."id" = ii."invoice_id"
JOIN "skus" s ON s."id" = ii."sku_id"
JOIN "products" p ON p."id" = s."product_id"
WHERE p."type" = 'PHYSICAL';

-- Returns
INSERT INTO "stock_movements" ("id", "store_id", "sku_id", "type", "quantity", "balance_after", "reference", "invoice_id", "note", "created_at")
SELECT 'bf' || md5('return' || ii."id"), s."store_id", ii."sku_id", 'SALE_RETURN', ii."returned_qty", 0,
       COALESCE(i."bill_no", i."invoice_number"), i."id", 'From earlier records', i."updated_at"
FROM "invoice_items" ii
JOIN "invoices" i ON i."id" = ii."invoice_id"
JOIN "skus" s ON s."id" = ii."sku_id"
JOIN "products" p ON p."id" = s."product_id"
WHERE p."type" = 'PHYSICAL' AND ii."returned_qty" > 0;

-- Cancelled bills (stock put back as it was then: the full quantity for
-- counted items, the units still on the bill for serial-tracked ones)
INSERT INTO "stock_movements" ("id", "store_id", "sku_id", "type", "quantity", "balance_after", "reference", "invoice_id", "note", "created_at")
SELECT 'bf' || md5('cancel' || ii."id"), s."store_id", ii."sku_id", 'BILL_CANCEL',
       CASE WHEN s."is_serialized" THEN ii."quantity" - ii."returned_qty" ELSE ii."quantity" END, 0,
       COALESCE(i."bill_no", i."invoice_number"), i."id", 'From earlier records', i."updated_at"
FROM "invoice_items" ii
JOIN "invoices" i ON i."id" = ii."invoice_id"
JOIN "skus" s ON s."id" = ii."sku_id"
JOIN "products" p ON p."id" = s."product_id"
WHERE p."type" = 'PHYSICAL' AND i."status" = 'CANCELLED';

-- Spares used on / taken off service visits
INSERT INTO "stock_movements" ("id", "store_id", "sku_id", "type", "quantity", "balance_after", "service_job_id", "note", "created_by_id", "created_at")
SELECT 'bf' || md5('part' || a."id"), s."store_id", s."id",
       CASE WHEN a."action" = 'STOCK_OUT' THEN 'SERVICE_PART'::"StockMovementType" ELSE 'SERVICE_PART_BACK'::"StockMovementType" END,
       CASE WHEN a."action" = 'STOCK_OUT' THEN -1 ELSE 1 END * (a."new_values"->>'quantity')::numeric, 0,
       COALESCE(a."new_values"->>'usedInServiceJob', a."new_values"->>'removedFromServiceJob'), 'From earlier records', a."user_id", a."created_at"
FROM "audit_logs" a
JOIN "skus" s ON s."id" = a."entity_id"
WHERE a."entity_type" = 'SKU'
  AND ((a."action" = 'STOCK_OUT' AND a."new_values" ? 'usedInServiceJob') OR (a."action" = 'STOCK_IN' AND a."new_values" ? 'removedFromServiceJob'))
  AND a."new_values"->>'quantity' IS NOT NULL;

-- "Add stock" entries
INSERT INTO "stock_movements" ("id", "store_id", "sku_id", "type", "quantity", "balance_after", "note", "created_by_id", "created_at")
SELECT 'bf' || md5('in' || a."id"), s."store_id", s."id", 'STOCK_IN',
       CASE WHEN a."entity_type" = 'SKU' THEN (a."new_values"->>'addedQty')::numeric ELSE (a."new_values"->>'count')::numeric END, 0,
       'From earlier records', a."user_id", a."created_at"
FROM "audit_logs" a
JOIN "skus" s ON s."id" = a."entity_id"
WHERE a."action" = 'STOCK_IN'
  AND ((a."entity_type" = 'SKU' AND a."new_values" ? 'addedQty') OR (a."entity_type" = 'SerialInventory' AND a."new_values" ? 'count'));

-- Opening balance so each product's history adds up to its stock today
INSERT INTO "stock_movements" ("id", "store_id", "sku_id", "type", "quantity", "balance_after", "note", "created_at")
SELECT 'bf' || md5('open' || s."id"), s."store_id", s."id", 'OPENING', cur."stock" - COALESCE(m."total", 0), 0,
       'Stock before history began', LEAST(s."created_at", COALESCE(m."first", s."created_at")) - INTERVAL '1 second'
FROM "skus" s
JOIN "products" p ON p."id" = s."product_id"
CROSS JOIN LATERAL (
  SELECT CASE WHEN s."is_serialized"
    THEN (SELECT COUNT(*) FROM "serial_inventory" si WHERE si."sku_id" = s."id" AND si."status" = 'IN_STOCK')::numeric
    ELSE s."stock_qty" END AS "stock"
) cur
LEFT JOIN (
  SELECT "sku_id", SUM("quantity") AS "total", MIN("created_at") AS "first" FROM "stock_movements" GROUP BY "sku_id"
) m ON m."sku_id" = s."id"
WHERE p."type" = 'PHYSICAL' AND cur."stock" - COALESCE(m."total", 0) <> 0;

-- Running balance
UPDATE "stock_movements" sm SET "balance_after" = x."bal"
FROM (
  SELECT "id", SUM("quantity") OVER (PARTITION BY "sku_id" ORDER BY "created_at", "id" ROWS UNBOUNDED PRECEDING) AS "bal"
  FROM "stock_movements"
) x
WHERE sm."id" = x."id";
