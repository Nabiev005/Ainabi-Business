/**
 * Per-business CRM setup (Max plan), edited by the owner / manager in
 * Settings → CRM and stored as Business.crmSettings (JSON).
 *
 * Anything missing or invalid in the stored JSON falls back to the
 * defaults below, so old rows and partial saves always read cleanly.
 */
import { z } from "zod";

export const TAG_COLORS = ["blue", "green", "amber", "red", "violet", "gray"] as const;
export const TEMPLATE_KEYS = ["lapsed", "top", "newcomers", "birthdays", "tag", "all", "leadArrived"] as const;
export const FIELD_TYPES = ["text", "number", "date", "select"] as const;

const templateText = z.string().trim().max(1000).nullable().optional();

export const crmSettingsSchema = z
  .object({
    /** "Hasn't bought for N days" counts as lapsed. */
    lapsedDays: z.coerce.number().int().min(7).max(365).default(30),
    /** How many customers the "best customers" list shows. */
    topLimit: z.coerce.number().int().min(5).max(200).default(30),
    /** First purchase within N days = new customer. */
    newDays: z.coerce.number().int().min(7).max(180).default(30),
    /** Birthday within N days shows up in the birthdays list. */
    birthdayDays: z.coerce.number().int().min(1).max(30).default(7),
    /** WhatsApp texts; empty / null = the built-in text. */
    templates: z.object(Object.fromEntries(TEMPLATE_KEYS.map((k) => [k, templateText])) as Record<(typeof TEMPLATE_KEYS)[number], typeof templateText>).default({}),
    /** Preset tags with a colour. */
    tags: z
      .array(z.object({ name: z.string().trim().min(1, "Тегдин атын жазыңыз").max(30), color: z.enum(TAG_COLORS).default("blue") }))
      .max(30, "Эң көп 30 тег")
      .default([]),
    /** Sellers pick tags from the preset list only. */
    onlyPresetTags: z.boolean().default(false),
    /** The shop's own customer fields ("city", "phone model"...). */
    fields: z
      .array(
        z.object({
          key: z.string().regex(/^[a-z0-9_]{1,30}$/),
          label: z.string().trim().min(1, "Талаанын атын жазыңыз").max(40),
          type: z.enum(FIELD_TYPES).default("text"),
          options: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
        }),
      )
      .max(15, "Эң көп 15 талаа")
      .default([]),
    /** What sellers (roles other than owner / manager) may do in CRM. */
    sellers: z
      .object({
        message: z.boolean().default(true),
        leads: z.boolean().default(true),
        tags: z.boolean().default(true),
        notes: z.boolean().default(true),
      })
      .default({}),
    /** Which CRM reminders show in the bell and the Telegram report. */
    alerts: z
      .object({
        followUps: z.boolean().default(true),
        birthdays: z.boolean().default(true),
        leads: z.boolean().default(true),
      })
      .default({}),
  })
  .superRefine((s, ctx) => {
    const tagNames = s.tags.map((t) => t.name.toLowerCase());
    if (new Set(tagNames).size !== tagNames.length) ctx.addIssue({ code: "custom", message: "Бир тег эки жолу жазылган", path: ["tags"] });
    const keys = s.fields.map((f) => f.key);
    if (new Set(keys).size !== keys.length) ctx.addIssue({ code: "custom", message: "Талаалар кайталанып калды", path: ["fields"] });
    s.fields.forEach((f, i) => {
      if (f.type === "select" && f.options.length === 0) {
        ctx.addIssue({ code: "custom", message: `«${f.label}» үчүн тандоо варианттарын жазыңыз`, path: ["fields", i, "options"] });
      }
    });
  });

export type CrmSettings = z.infer<typeof crmSettingsSchema>;
export type SellerAction = keyof CrmSettings["sellers"];

/** The stored JSON, read safely: invalid or missing → defaults. */
export function crmConfig(raw: unknown): CrmSettings {
  const parsed = crmSettingsSchema.safeParse(raw && typeof raw === "object" ? raw : {});
  return parsed.success ? parsed.data : crmSettingsSchema.parse({});
}
