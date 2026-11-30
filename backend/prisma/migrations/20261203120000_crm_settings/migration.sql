-- CRM settings per business (templates, rules, tags, fields, seller rights) and customer custom field values. Additive only.
-- AlterTable
ALTER TABLE "businesses" ADD COLUMN     "crmSettings" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "customFields" JSONB NOT NULL DEFAULT '{}';

