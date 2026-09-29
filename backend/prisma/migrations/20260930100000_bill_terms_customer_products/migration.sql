-- AlterTable
ALTER TABLE "stores" ADD COLUMN     "terms_gst_sales" TEXT,
ADD COLUMN     "terms_quotation" TEXT,
ADD COLUMN     "terms_sales" TEXT,
ADD COLUMN     "terms_service" TEXT;

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "terms" TEXT;

-- AlterTable
ALTER TABLE "warranties" ADD COLUMN     "customer_product_id" TEXT;

-- AlterTable
ALTER TABLE "quotations" ADD COLUMN     "terms" TEXT;

-- CreateTable
CREATE TABLE "customer_products" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL DEFAULT 1,
    "purchase_date" TIMESTAMP(3) NOT NULL,
    "price_paid" DECIMAL(10,2),
    "serial_no" TEXT,
    "notes" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_products_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_products_customer_id_idx" ON "customer_products"("customer_id");

-- CreateIndex
CREATE INDEX "customer_products_store_id_idx" ON "customer_products"("store_id");

-- CreateIndex
CREATE INDEX "warranties_customer_product_id_idx" ON "warranties"("customer_product_id");

-- AddForeignKey
ALTER TABLE "customer_products" ADD CONSTRAINT "customer_products_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_products" ADD CONSTRAINT "customer_products_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_products" ADD CONSTRAINT "customer_products_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warranties" ADD CONSTRAINT "warranties_customer_product_id_fkey" FOREIGN KEY ("customer_product_id") REFERENCES "customer_products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

