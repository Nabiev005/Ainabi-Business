-- Per-unit condition of serial-tracked goods (new / open box / used + details).
CREATE TYPE "UnitCondition" AS ENUM ('NEW', 'OPEN_BOX', 'USED');

ALTER TABLE "product_serials"
  ADD COLUMN "condition" "UnitCondition",
  ADD COLUMN "batteryHealth" INTEGER,
  ADD COLUMN "ssdHealth" INTEGER,
  ADD COLUMN "defects" TEXT,
  ADD COLUMN "photos" TEXT[] DEFAULT ARRAY[]::TEXT[];
