-- Surcharge at the till (the opposite of a discount) and installment sales (рассрочка). Additive only.
-- AlterTable
ALTER TABLE "sales" ADD COLUMN     "downPayment" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "installmentMarkup" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "installmentMonths" INTEGER,
ADD COLUMN     "installmentRate" DECIMAL(5,2),
ADD COLUMN     "surcharge" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "surchargeNote" TEXT;

