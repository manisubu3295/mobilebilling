-- AlterTable
ALTER TABLE "staff_pay_profiles" ADD COLUMN     "hourly_rate" DECIMAL(10,2),
ADD COLUMN     "per_visit_rate" DECIMAL(10,2),
ADD COLUMN     "service_bill_percent" DECIMAL(5,2);

-- AlterTable
ALTER TABLE "attendance" ADD COLUMN     "hours" DECIMAL(4,2);
