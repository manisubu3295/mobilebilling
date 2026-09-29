-- Product bill note, printed under the item; copied onto each bill line.
ALTER TABLE "products" ADD COLUMN "bill_note" TEXT;
ALTER TABLE "invoice_items" ADD COLUMN "note" TEXT;
ALTER TABLE "quotation_items" ADD COLUMN "note" TEXT;

-- Typed-in (temporary) technician names.
ALTER TABLE "invoices" ADD COLUMN "technician_name" TEXT;
ALTER TABLE "service_jobs" ADD COLUMN "assigned_to_name" TEXT;

-- Service type becomes a key into the service_types master. Converted in
-- place so saved values (WARRANTY, IRF, …) are kept.
ALTER TABLE "invoices" ALTER COLUMN "service_category" TYPE TEXT USING "service_category"::text;
ALTER TABLE "service_jobs" ALTER COLUMN "service_category" TYPE TEXT USING "service_category"::text;
DROP TYPE "ServiceCategory";

-- Alternate customer phone numbers.
CREATE TABLE "customer_phones" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "label" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "customer_phones_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "customer_phones_phone_key" ON "customer_phones"("phone");
CREATE INDEX "customer_phones_customer_id_idx" ON "customer_phones"("customer_id");
ALTER TABLE "customer_phones" ADD CONSTRAINT "customer_phones_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Service types master, seeded with the previous fixed list for every store.
CREATE TABLE "service_types" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "service_types_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "service_types_store_id_key_key" ON "service_types"("store_id", "key");
ALTER TABLE "service_types" ADD CONSTRAINT "service_types_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "service_types" ("id", "store_id", "key", "name", "sort_order")
SELECT 'st' || md5(s."id" || t."key"), s."id", t."key", t."name", t."sort_order"
FROM "stores" s
CROSS JOIN (VALUES
  ('WARRANTY', 'Warranty', 1),
  ('OUT_OF_WARRANTY', 'Out of Warranty', 2),
  ('OTHER_SERVICE', 'Other Service', 3),
  ('IRF', 'IRF', 4),
  ('AMC', 'AMC', 5)
) AS t("key", "name", "sort_order");
