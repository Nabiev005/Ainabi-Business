-- CRM leads: customers waiting for a product the shop does not have yet. Additive only.
-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('OPEN', 'WON', 'LOST');

-- CreateTable
CREATE TABLE "customer_leads" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "customerId" TEXT,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "productId" TEXT,
    "wanted" TEXT NOT NULL,
    "budget" DECIMAL(12,2),
    "note" TEXT,
    "status" "LeadStatus" NOT NULL DEFAULT 'OPEN',
    "contactedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "employeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_leads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_leads_businessId_status_idx" ON "customer_leads"("businessId", "status");

-- CreateIndex
CREATE INDEX "customer_leads_productId_idx" ON "customer_leads"("productId");

-- AddForeignKey
ALTER TABLE "customer_leads" ADD CONSTRAINT "customer_leads_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_leads" ADD CONSTRAINT "customer_leads_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_leads" ADD CONSTRAINT "customer_leads_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_leads" ADD CONSTRAINT "customer_leads_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

