import { z } from "zod";
import { LIMITS } from "./common";
import { serialUnitUpdateSchema } from "./product.validator";

/** The customer's old device taken as part payment (trade-in). */
export const tradeInSchema = serialUnitUpdateSchema
  .extend({
    // An existing product, or a new one made from name + salePrice.
    productId: z.string().optional().nullable(),
    name: z.string().trim().max(LIMITS.name).optional().nullable(),
    salePrice: z.coerce.number().nonnegative().optional().nullable(),
    // What the shop pays for it (taken off the bill, and its cost price).
    price: z.coerce.number().positive("Trade-in баасын жазыңыз").max(100_000_000),
    serial: z.string().trim().max(LIMITS.short).optional().nullable(),
  })
  .refine((v) => !!v.productId || !!v.name?.trim(), { message: "Аппараттын атын жазыңыз же товарды тандаңыз", path: ["name"] });

export const saleItemSchema = z.object({
  productId: z.string().min(1),
  // In package units when packageId is set, otherwise in the product's unit.
  quantity: z.coerce.number().positive("Саны 0дон чоң болушу керек"),
  // One IMEI / serial number per unit, for products with requiresSerial.
  serialNumbers: z.array(z.string().trim().min(1).max(64)).max(500).optional(),
  packageId: z.string().optional().nullable(),
  // Kit line: index (in `items`) of the main item this accessory goes free with.
  kitOf: z.coerce.number().int().nonnegative().optional().nullable(),
});

export const createSaleSchema = z
  .object({
    items: z.array(saleItemSchema).min(1, "Кеминде бир товар тандаңыз").max(500),
    discount: z.coerce.number().nonnegative().default(0),
    paymentMethod: z.enum(["CASH", "CARD", "QR", "DEBT"]),
    customerId: z.string().optional().nullable(),
    locationId: z.string().optional().nullable(),
    priceLevel: z.enum(["RETAIL", "WHOLESALE"]).default("RETAIL"),
    // The cashier checked the prescription for prescription-only items.
    prescriptionConfirmed: z.boolean().default(false),
    // Paid with the customer's loyalty points (som), on top of the discount.
    bonusUsed: z.coerce.number().nonnegative().max(10_000_000).default(0),
    // Selling a reservation: its held goods are released into this sale.
    reservationId: z.string().optional().nullable(),
    // Added on top of the goods: assembly, setup, a service (the opposite of a discount).
    surcharge: z.coerce.number().nonnegative().max(100_000_000).default(0),
    surchargeNote: z.string().trim().max(200).optional().nullable(),
    tradeIn: tradeInSchema.optional().nullable(),
    // Offline till: rung up without internet, sent when it came back.
    offline: z.boolean().default(false),
    clientRef: z.string().trim().min(1).max(64).optional().nullable(),
    soldAt: z.string().datetime().optional().nullable(),
    // Installment sale (рассрочка): paymentMethod must be DEBT.
    installment: z
      .object({
        months: z.coerce.number().int().min(2, "Кеминде 2 ай").max(36, "Эң көп 36 ай"),
        // Markup on what's financed, % (not per month).
        ratePercent: z.coerce.number().min(0).max(100, "Пайыз 100дөн ашпасын").default(0),
        downPayment: z.coerce.number().nonnegative().default(0),
        downPaymentMethod: z.enum(["CASH", "CARD", "QR"]).default("CASH"),
        // First monthly payment; a month from today by default.
        firstDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Дата туура эмес").optional().nullable(),
      })
      .optional()
      .nullable(),
  })
  .refine((data) => data.paymentMethod !== "DEBT" || !!data.customerId, {
    message: "Карызга сатуу үчүн кардарды тандаңыз",
    path: ["customerId"],
  })
  .refine((data) => !data.offline || !!data.clientRef, { message: "Офлайн сатууга clientRef керек", path: ["clientRef"] })
  .refine(
    (data) => {
      if (!data.offline || !data.soldAt) return true;
      const t = Date.parse(data.soldAt);
      return t <= Date.now() + 10 * 60_000 && t >= Date.now() - 14 * 86_400_000;
    },
    { message: "Офлайн сатуунун убактысы туура эмес", path: ["soldAt"] },
  )
  // Credit, installments, trade-in, reservations and bonuses need the server's
  // checks at the moment of sale — not offline.
  .refine(
    (data) => !data.offline || (data.paymentMethod !== "DEBT" && !data.installment && !data.tradeIn && !data.reservationId && !data.bonusUsed),
    { message: "Офлайн режимде накталай, карта же QR гана", path: ["paymentMethod"] },
  )
  .refine((data) => !data.installment || data.paymentMethod === "DEBT", {
    message: "Рассрочка карыз катары гана жазылат",
    path: ["installment"],
  });

export const saleQuerySchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  // Receipt number or customer name.
  search: z.string().max(LIMITS.name).optional(),
  paymentMethod: z.enum(["CASH", "CARD", "QR", "DEBT"]).optional(),
  locationId: z.string().optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(20),
});

export const createReturnSchema = z.object({
  items: z
    .array(
      z.object({
        saleItemId: z.string().min(1),
        // In the units the line was sold in (packages if it was sold by package).
        quantity: z.coerce.number().positive("Саны 0дон чоң болушу керек"),
        serialNumbers: z.array(z.string().trim().min(1).max(64)).max(500).optional(),
      }),
    )
    .min(1, "Кеминде бир товар тандаңыз")
    .max(500),
  refundMethod: z.enum(["CASH", "CARD", "QR", "DEBT"]),
  reason: z.string().trim().max(300).optional().nullable(),
});

export type CreateSaleInput = z.infer<typeof createSaleSchema>;
export type SaleQuery = z.infer<typeof saleQuerySchema>;
export type CreateReturnInput = z.infer<typeof createReturnSchema>;
