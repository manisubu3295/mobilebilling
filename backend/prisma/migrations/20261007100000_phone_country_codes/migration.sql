-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "country_code" TEXT NOT NULL DEFAULT '91';

-- AlterTable
ALTER TABLE "customer_phones" ADD COLUMN     "country_code" TEXT NOT NULL DEFAULT '91';
