import { prisma } from "../config/prisma";
import { ApiError } from "../utils/ApiError";
import { toNumber } from "../utils/money";
import { CustomerInput } from "../validators/customer.validator";
import { hasPermission, Role } from "../config/permissions";

export async function listCustomers(businessId: string, search?: string) {
  const customers = await prisma.customer.findMany({
    where: {
      businessId,
      ...(search
        ? { OR: [{ name: { contains: search, mode: "insensitive" } }, { phone: { contains: search, mode: "insensitive" } }] }
        : {}),
    },
    include: {
      sales: { select: { total: true, createdAt: true } },
      debts: { select: { remainingAmount: true, status: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return customers.map((c) => {
    const totalSpent = c.sales.reduce((sum, s) => sum + toNumber(s.total), 0);
    const debt = c.debts.filter((d) => d.status !== "PAID").reduce((sum, d) => sum + toNumber(d.remainingAmount), 0);
    const lastPurchase = c.sales.reduce<Date | null>((latest, s) => (!latest || s.createdAt > latest ? s.createdAt : latest), null);
    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      notes: c.notes,
      isWholesale: c.isWholesale,
      referredById: c.referredById,
      bonusBalance: toNumber(c.bonusBalance),
      purchaseCount: c.sales.length,
      totalSpent,
      debt,
      lastPurchaseAt: lastPurchase,
      createdAt: c.createdAt,
    };
  });
}

export async function getCustomer(businessId: string, id: string) {
  const customer = await prisma.customer.findFirst({
    where: { id, businessId },
    include: {
      sales: { orderBy: { createdAt: "desc" }, include: { items: { include: { product: true } } } },
      debts: { orderBy: { createdAt: "desc" }, include: { payments: { orderBy: { createdAt: "desc" } } } },
      bonusTransactions: { orderBy: { createdAt: "desc" }, take: 30, include: { sale: { select: { number: true } } } },
      referredBy: { select: { id: true, name: true } },
      _count: { select: { referrals: true } },
    },
  });
  if (!customer) throw ApiError.notFound("Кардар табылган жок.");

  return {
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    notes: customer.notes,
    isWholesale: customer.isWholesale,
    referredBy: customer.referredBy,
    referralsCount: customer._count.referrals,
    bonusBalance: toNumber(customer.bonusBalance),
    bonusHistory: customer.bonusTransactions.map((b) => ({
      id: b.id,
      type: b.type,
      amount: toNumber(b.amount),
      saleId: b.saleId,
      saleNumber: b.sale?.number ?? null,
      createdAt: b.createdAt,
    })),
    createdAt: customer.createdAt,
    sales: customer.sales.map((s) => ({
      id: s.id,
      total: toNumber(s.total),
      paymentMethod: s.paymentMethod,
      createdAt: s.createdAt,
      items: s.items.map((i) => ({
        productName: i.product.name,
        quantity: toNumber(i.quantity),
        price: toNumber(i.price),
        serialNumbers: i.serialNumbers,
        warrantyUntil: i.warrantyUntil,
      })),
    })),
    debts: customer.debts.map((d) => ({
      id: d.id,
      totalAmount: toNumber(d.totalAmount),
      paidAmount: toNumber(d.paidAmount),
      remainingAmount: toNumber(d.remainingAmount),
      status: d.status,
      comment: d.comment,
      createdAt: d.createdAt,
      payments: d.payments.map((p) => ({ id: p.id, amount: toNumber(p.amount), method: p.method, createdAt: p.createdAt })),
    })),
  };
}

/** The recommender must be another customer of the same shop. */
async function assertReferrer(businessId: string, referredById: string | null | undefined, selfId?: string) {
  if (!referredById) return;
  if (referredById === selfId) throw ApiError.badRequest("Кардар өзүн өзү сунуштай албайт.");
  const found = await prisma.customer.findFirst({ where: { id: referredById, businessId }, select: { id: true } });
  if (!found) throw ApiError.badRequest("Сунуштаган кардар табылган жок.");
}

export async function createCustomer(businessId: string, role: Role, input: CustomerInput) {
  const isWholesale = input.isWholesale && hasPermission(role, "prices.wholesale");
  await assertReferrer(businessId, input.referredById);
  return prisma.customer.create({
    data: { businessId, name: input.name, phone: input.phone || null, notes: input.notes || null, isWholesale, referredById: input.referredById || null },
  });
}

export async function updateCustomer(businessId: string, role: Role, id: string, input: CustomerInput) {
  const existing = await prisma.customer.findFirst({ where: { id, businessId } });
  if (!existing) throw ApiError.notFound("Кардар табылган жок.");
  await assertReferrer(businessId, input.referredById, id);
  return prisma.customer.update({
    where: { id },
    data: {
      ...(input.referredById !== undefined ? { referredById: input.referredById || null } : {}),
      name: input.name,
      phone: input.phone || null,
      notes: input.notes || null,
      // Left as it is for roles that may not change it.
      ...(hasPermission(role, "prices.wholesale") ? { isWholesale: input.isWholesale } : {}),
    },
  });
}

export async function deleteCustomer(businessId: string, id: string) {
  const existing = await prisma.customer.findFirst({ where: { id, businessId } });
  if (!existing) throw ApiError.notFound("Кардар табылган жок.");
  await prisma.customer.delete({ where: { id } });
}
