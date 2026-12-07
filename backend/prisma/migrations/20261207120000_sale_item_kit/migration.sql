-- Kit lines: free accessories sold with a main line of the same sale.
ALTER TABLE "sale_items" ADD COLUMN "kitParentId" TEXT;

CREATE INDEX "sale_items_kitParentId_idx" ON "sale_items"("kitParentId");

ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_kitParentId_fkey" FOREIGN KEY ("kitParentId") REFERENCES "sale_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
