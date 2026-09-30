-- AlterEnum
ALTER TYPE "StockMovementType" ADD VALUE 'BILL_DELETE';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'RECORD_DELETE';
ALTER TYPE "AuditAction" ADD VALUE 'RECORD_EDIT';

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "customer_label" TEXT;

