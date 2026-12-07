import { z } from "zod";
import { LIMITS } from "./common";
import { BUSINESS_TYPE_IDS } from "../config/businessTemplates";

export const updateBusinessSchema = z.object({
  name: z.string().min(2, "Бизнес атын жазыңыз").max(LIMITS.name),
  phone: z.string().max(LIMITS.phone).optional().nullable(),
  address: z.string().max(LIMITS.comment).optional().nullable(),
  currency: z.string().min(1).max(10).default("KGS"),
  qrPaymentInfo: z.string().max(LIMITS.comment).optional().nullable(),
  maxDiscountPercent: z.coerce.number().int().min(0, "Скидка 0дон 100гө чейин болушу керек").max(100, "Скидка 0дон 100гө чейин болушу керек").optional(),
  bonusEnabled: z.boolean().optional(),
  bonusPercent: z.coerce.number().min(0).max(50, "Бонус 0дон 50 пайызга чейин болушу керек").optional(),
  bonusMaxSpendPercent: z.coerce.number().int().min(0).max(100).optional(),
  referralBonus: z.coerce.number().min(0).max(1_000_000).optional(),
});

export const businessTypeSchema = z.string().refine((v) => BUSINESS_TYPE_IDS.includes(v), "Бизнес түрү туура эмес");

export const productFieldSchema = z
  .object({
    key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/, "Талаа ачкычы туура эмес"),
    label: z.string().trim().min(1, "Талаанын атын жазыңыз").max(60),
    type: z.enum(["text", "number", "select", "boolean", "date"]),
    options: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
    required: z.boolean().default(false),
    showInList: z.boolean().default(false),
  })
  .refine((f) => f.type !== "select" || (f.options?.length ?? 0) > 0, {
    message: "Тизме түрүндөгү талаага кеминде бир вариант кошуңуз",
    path: ["options"],
  });

export const productFieldsSchema = z
  .array(productFieldSchema)
  .max(30, "Эң көп 30 талаа кошууга болот")
  .refine((fields) => new Set(fields.map((f) => f.key)).size === fields.length, "Талаалардын ачкычтары кайталанбашы керек");

export const updateProductConfigSchema = z.object({
  productFields: productFieldsSchema,
  trackSerials: z.boolean(),
  trackWarranty: z.boolean(),
  trackExpiry: z.boolean().optional(),
  enableRepairs: z.boolean().optional(),
  requireShift: z.boolean().optional(),
  weightBarcodes: z.boolean().optional(),
  checkPrescription: z.boolean().optional(),
});

export const locationSchema = z.object({
  name: z.string().trim().min(1, "Филиалдын атын жазыңыз").max(80),
  address: z.string().trim().max(200).optional().nullable(),
});

export const applyTemplateSchema = z.object({
  businessType: businessTypeSchema,
  addCategories: z.boolean().default(true),
  addFields: z.boolean().default(true),
});

export type UpdateBusinessInput = z.infer<typeof updateBusinessSchema>;
export type ProductFieldDef = z.infer<typeof productFieldSchema>;
export type UpdateProductConfigInput = z.infer<typeof updateProductConfigSchema>;
export type ApplyTemplateInput = z.infer<typeof applyTemplateSchema>;
export type LocationInput = z.infer<typeof locationSchema>;

/** Business.productFields is a Json column — read it back defensively so a
 * hand-edited/corrupt value degrades to "no custom fields", never a 500. */
export function parseProductFields(value: unknown): ProductFieldDef[] {
  const parsed = productFieldsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

export const currencySettingsSchema = z.object({
  usdRateAuto: z.boolean(),
  usdRate: z.coerce.number().positive("Курс 0дон чоң болушу керек").max(10000).optional().nullable(),
  priceRounding: z.coerce.number().int().refine((v) => [1, 5, 10, 50, 100].includes(v), "Тегеректөө туура эмес"),
});

export const catalogSettingsSchema = z.object({
  enabled: z.boolean(),
  slug: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{2,39}$/, "Шилтеме 3–40 латын тамга, сан же «-» болушу керек")
    .optional()
    .nullable()
    .or(z.literal("")),
  whatsapp: z.string().trim().max(40).optional().nullable(),
  showStock: z.boolean().default(false),
  note: z.string().trim().max(500).optional().nullable(),
});
export type CatalogSettingsInput = z.infer<typeof catalogSettingsSchema>;
