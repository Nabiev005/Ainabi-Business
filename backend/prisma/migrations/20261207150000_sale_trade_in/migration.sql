-- Trade-in: the customer's old device as part payment.
ALTER TABLE "sales"
  ADD COLUMN "tradeInAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN "tradeInProductId" TEXT,
  ADD COLUMN "tradeInSerial" TEXT;
