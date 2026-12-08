-- Seller pay: fixed salary + percent of sales or profit.
CREATE TYPE "CommissionType" AS ENUM ('NONE', 'SALES', 'PROFIT');

ALTER TABLE "employees"
  ADD COLUMN "baseSalary" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN "commissionType" "CommissionType" NOT NULL DEFAULT 'NONE',
  ADD COLUMN "commissionPercent" DECIMAL(5,2) NOT NULL DEFAULT 0;
