-- "Ким алып келди": who recommended a customer, and the shop's bonus for it.
ALTER TYPE "BonusTransactionType" ADD VALUE 'REFERRAL';

ALTER TABLE "customers" ADD COLUMN "referredById" TEXT, ADD COLUMN "referralRewardedAt" TIMESTAMP(3);
CREATE INDEX "customers_referredById_idx" ON "customers"("referredById");
ALTER TABLE "customers" ADD CONSTRAINT "customers_referredById_fkey" FOREIGN KEY ("referredById") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "businesses" ADD COLUMN "referralBonus" DECIMAL(12,2) NOT NULL DEFAULT 0;
