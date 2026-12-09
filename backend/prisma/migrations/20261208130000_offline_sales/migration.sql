-- Offline till: the device's id for a sale (written once) and an offline mark.
ALTER TABLE "sales" ADD COLUMN "clientRef" TEXT, ADD COLUMN "offline" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "sales_businessId_clientRef_key" ON "sales"("businessId", "clientRef");
