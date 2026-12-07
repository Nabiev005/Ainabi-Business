/**
 * CRM (Max plan): who to call, who to congratulate, who to win back.
 *
 * Segments are worked out from the sales history every time (a shop has
 * hundreds to a few thousand customers — one grouped query is enough), so
 * they can never drift from what was actually sold.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import { ApiError } from "../utils/ApiError";
import { toNumber } from "../utils/money";
import { dayKey } from "../utils/dateRange";
import { ActivityInput, CreateLeadInput, CrmProfileInput, SegmentQuery } from "../validators/crm.validator";
import { crmConfig, crmSettingsSchema, CrmSettings, SellerAction } from "../config/crmSettings";
import { hasPermission, Role } from "../config/permissions";
import { nextHoliday } from "./holidays";
import { daysBetween } from "./installments";

const DAY = 86_400_000;

// ---------- settings (owner / manager) ----------

export async function getSettings(businessId: string): Promise<CrmSettings> {
  const business = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, select: { crmSettings: true } });
  return crmConfig(business.crmSettings);
}

export async function saveSettings(businessId: string, input: unknown) {
  const settings = crmSettingsSchema.parse(input);
  await prisma.business.update({ where: { id: businessId }, data: { crmSettings: settings as unknown as Prisma.InputJsonValue } });
  return settings;
}

/** Owner and manager may do anything; other roles only what the owner allowed in CRM settings. */
function assertAllowed(role: Role, settings: CrmSettings, action: SellerAction) {
  if (hasPermission(role, "crm.settings")) return;
  if (!settings.sellers[action]) throw ApiError.forbidden("CRM'де бул аракетке ээси уруксат берген эмес.");
}

export interface CrmCustomerRow {
  id: string;
  name: string;
  phone: string | null;
  tags: string[];
  birthday: string | null;
  customFields: Record<string, unknown>;
  purchaseCount: number;
  totalSpent: number;
  averageCheck: number;
  firstPurchaseAt: Date | null;
  lastPurchaseAt: Date | null;
  /** Days since the last purchase (null = never bought). */
  daysSinceLastPurchase: number | null;
  /** Days until the next birthday (0 = today), when it's set. */
  daysToBirthday: number | null;
}

/** Same labels regardless of case/spaces; at most 10, no duplicates. */
export function normalizeTags(tags: string[]) {
  const seen = new Map<string, string>();
  for (const raw of tags) {
    const tag = raw.trim().replace(/\s+/g, " ").slice(0, 30);
    if (tag && !seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
  }
  return [...seen.values()].slice(0, 10);
}

/** Midnight today in the server's (= shop's) timezone. */
function startOfToday(now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Days from today until the next time this birthday comes round (0 = today). Feb 29 counts as Feb 28 in other years. */
export function daysToBirthday(birthday: Date, now = new Date()) {
  // Stored as a DATE (UTC midnight): read the calendar day in UTC.
  const month = birthday.getUTCMonth();
  const day = birthday.getUTCDate();
  const today = startOfToday(now);
  const at = (year: number) => {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return new Date(year, month, month === 1 && day === 29 && !leap ? 28 : day);
  };
  let next = at(today.getFullYear());
  if (next < today) next = at(today.getFullYear() + 1);
  return Math.round((next.getTime() - today.getTime()) / DAY);
}

/** Every customer of the business with purchase stats. */
async function customerRows(businessId: string, now = new Date()): Promise<CrmCustomerRow[]> {
  const [customers, stats] = await Promise.all([
    prisma.customer.findMany({
      where: { businessId },
      select: { id: true, name: true, phone: true, tags: true, birthday: true, customFields: true },
    }),
    prisma.sale.groupBy({
      by: ["customerId"],
      where: { businessId, status: "COMPLETED", customerId: { not: null } },
      _sum: { total: true },
      _count: { _all: true },
      _min: { createdAt: true },
      _max: { createdAt: true },
    }),
  ]);
  const byCustomer = new Map(stats.map((s) => [s.customerId!, s]));
  const today = startOfToday(now);
  return customers.map((c) => {
    const s = byCustomer.get(c.id);
    const purchaseCount = s?._count._all ?? 0;
    const totalSpent = toNumber(s?._sum.total ?? 0);
    const last = s?._max.createdAt ?? null;
    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      tags: c.tags,
      birthday: c.birthday ? c.birthday.toISOString().slice(0, 10) : null,
      customFields: (c.customFields as Record<string, unknown>) ?? {},
      purchaseCount,
      totalSpent,
      averageCheck: purchaseCount ? Math.round(totalSpent / purchaseCount) : 0,
      firstPurchaseAt: s?._min.createdAt ?? null,
      lastPurchaseAt: last,
      daysSinceLastPurchase: last ? Math.max(0, Math.floor((today.getTime() - startOfToday(last).getTime()) / DAY)) : null,
      daysToBirthday: c.birthday ? daysToBirthday(c.birthday, now) : null,
    };
  });
}

const isLapsed = (r: CrmCustomerRow, days: number) => r.purchaseCount > 0 && (r.daysSinceLastPurchase ?? 0) >= days;
const isNew = (r: CrmCustomerRow, now: Date, s: CrmSettings) =>
  !!r.firstPurchaseAt && now.getTime() - r.firstPurchaseAt.getTime() <= s.newDays * DAY;
const hasBirthdaySoon = (r: CrmCustomerRow, s: CrmSettings) => r.daysToBirthday !== null && r.daysToBirthday <= s.birthdayDays;

function topCustomers(rows: CrmCustomerRow[], s: CrmSettings) {
  return rows
    .filter((r) => r.purchaseCount > 0)
    .sort((a, b) => b.totalSpent - a.totalSpent)
    .slice(0, s.topLimit);
}

/** One segment of customers, most relevant first. */
export async function listSegment(businessId: string, query: SegmentQuery, now = new Date()) {
  const [settings, all] = await Promise.all([getSettings(businessId), customerRows(businessId, now)]);
  let rows = all;
  const days = query.days ?? settings.lapsedDays;
  if (query.search) {
    const q = query.search.toLowerCase();
    rows = rows.filter((r) => r.name.toLowerCase().includes(q) || (r.phone ?? "").includes(q));
  }
  switch (query.segment) {
    case "lapsed":
      return rows.filter((r) => isLapsed(r, days)).sort((a, b) => b.totalSpent - a.totalSpent);
    case "top":
      return topCustomers(rows, settings);
    case "newcomers":
      return rows.filter((r) => isNew(r, now, settings)).sort((a, b) => b.firstPurchaseAt!.getTime() - a.firstPurchaseAt!.getTime());
    case "birthdays":
      return rows.filter((r) => hasBirthdaySoon(r, settings)).sort((a, b) => a.daysToBirthday! - b.daysToBirthday!);
    case "tag": {
      const tag = (query.tag ?? "").toLowerCase();
      return rows.filter((r) => r.tags.some((t) => t.toLowerCase() === tag)).sort((a, b) => b.totalSpent - a.totalSpent);
    }
    default:
      return rows.sort((a, b) => (b.lastPurchaseAt?.getTime() ?? 0) - (a.lastPurchaseAt?.getTime() ?? 0));
  }
}

/** The CRM page header: how many in each segment, the tags in use, and follow-ups due. */
export async function overview(businessId: string, daysParam?: number, now = new Date()) {
  const [settings, rows, due] = await Promise.all([getSettings(businessId), customerRows(businessId, now), dueFollowUpCount(businessId, now)]);
  const days = daysParam ?? settings.lapsedDays;
  const tags = new Map<string, number>();
  for (const r of rows) for (const t of r.tags) tags.set(t, (tags.get(t) ?? 0) + 1);
  const buyers = rows.filter((r) => r.purchaseCount > 0);
  const repeat = buyers.filter((r) => r.purchaseCount > 1).length;
  return {
    customers: rows.length,
    buyers: buyers.length,
    /** Share of buyers who came back at least once, %. */
    repeatRate: buyers.length ? Math.round((repeat / buyers.length) * 100) : 0,
    segments: {
      lapsed: rows.filter((r) => isLapsed(r, days)).length,
      top: topCustomers(rows, settings).length,
      newcomers: rows.filter((r) => isNew(r, now, settings)).length,
      birthdays: rows.filter((r) => hasBirthdaySoon(r, settings)).length,
    },
    days,
    tags: [...tags.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)),
    followUpsDue: due,
  };
}

/** The shop's own field values, checked against its CRM settings; unknown keys are dropped. */
export function cleanCustomFields(settings: CrmSettings, values: Record<string, unknown>) {
  const out: Record<string, string | number> = {};
  for (const field of settings.fields) {
    const raw = values[field.key];
    if (raw === undefined || raw === null || raw === "") continue;
    if (field.type === "number") {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw ApiError.badRequest(`«${field.label}» сан болушу керек.`);
      out[field.key] = n;
    } else if (field.type === "date") {
      const s = String(raw);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw ApiError.badRequest(`«${field.label}» датасын туура жазыңыз.`);
      out[field.key] = s;
    } else if (field.type === "select") {
      const s = String(raw);
      if (!field.options.includes(s)) throw ApiError.badRequest(`«${field.label}» үчүн тизмедеги вариантты тандаңыз.`);
      out[field.key] = s;
    } else {
      out[field.key] = String(raw).trim().slice(0, 200);
    }
  }
  return out;
}

/** Tags, birthday and the shop's own fields of one customer. */
export async function updateProfile(businessId: string, customerId: string, input: CrmProfileInput, role: Role = "OWNER") {
  const [customer, settings] = await Promise.all([
    prisma.customer.findFirst({ where: { id: customerId, businessId }, select: { id: true, customFields: true } }),
    getSettings(businessId),
  ]);
  if (!customer) throw ApiError.notFound("Кардар табылган жок.");
  assertAllowed(role, settings, "tags");
  let tags = normalizeTags(input.tags);
  if (settings.onlyPresetTags && settings.tags.length > 0) {
    // Spelled as in the preset list; anything not in it is refused.
    const preset = new Map(settings.tags.map((t) => [t.name.toLowerCase(), t.name]));
    const unknown = tags.filter((t) => !preset.has(t.toLowerCase()));
    if (unknown.length) throw ApiError.badRequest(`Бул тег тизмеде жок: ${unknown.join(", ")}. Тегдерди ээси CRM жөндөөлөрүнөн кошот.`);
    tags = tags.map((t) => preset.get(t.toLowerCase())!);
  }
  if (input.birthday) {
    const d = new Date(`${input.birthday}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== input.birthday || d > new Date()) {
      throw ApiError.badRequest("Туулган күндү туура жазыңыз.");
    }
  }
  const updated = await prisma.customer.update({
    where: { id: customerId },
    data: {
      tags,
      ...(input.birthday !== undefined ? { birthday: input.birthday ? new Date(`${input.birthday}T00:00:00Z`) : null } : {}),
      ...(input.customFields !== undefined ? { customFields: cleanCustomFields(settings, input.customFields) } : {}),
    },
    select: { id: true, tags: true, birthday: true, customFields: true },
  });
  return {
    id: updated.id,
    tags: updated.tags,
    birthday: updated.birthday ? updated.birthday.toISOString().slice(0, 10) : null,
    customFields: updated.customFields as Record<string, unknown>,
  };
}

// ---------- timeline ----------

const activityInclude = { employee: { select: { user: { select: { name: true } } } } } as const;

function toActivity(a: {
  id: string;
  customerId: string;
  kind: string;
  text: string;
  dueAt: Date | null;
  doneAt: Date | null;
  createdAt: Date;
  employee: { user: { name: string } } | null;
}) {
  return {
    id: a.id,
    customerId: a.customerId,
    kind: a.kind,
    text: a.text,
    dueAt: a.dueAt,
    doneAt: a.doneAt,
    createdAt: a.createdAt,
    employeeName: a.employee?.user.name ?? null,
  };
}

export async function listActivities(businessId: string, customerId: string) {
  const customer = await prisma.customer.findFirst({ where: { id: customerId, businessId }, select: { id: true, tags: true, birthday: true, customFields: true } });
  if (!customer) throw ApiError.notFound("Кардар табылган жок.");
  const items = await prisma.customerActivity.findMany({
    where: { businessId, customerId },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: activityInclude,
  });
  return {
    tags: customer.tags,
    birthday: customer.birthday ? customer.birthday.toISOString().slice(0, 10) : null,
    customFields: customer.customFields as Record<string, unknown>,
    items: items.map(toActivity),
  };
}

export async function addActivity(businessId: string, employeeId: string, customerId: string, input: ActivityInput, role: Role = "OWNER") {
  const [customer, settings] = await Promise.all([
    prisma.customer.findFirst({ where: { id: customerId, businessId }, select: { id: true } }),
    getSettings(businessId),
  ]);
  if (!customer) throw ApiError.notFound("Кардар табылган жок.");
  assertAllowed(role, settings, input.kind === "MESSAGE" ? "message" : "notes");
  const created = await prisma.customerActivity.create({
    data: {
      businessId,
      customerId,
      employeeId,
      kind: input.kind,
      text: input.text,
      dueAt: input.kind === "FOLLOW_UP" ? input.dueAt : null,
    },
    include: activityInclude,
  });
  return toActivity(created);
}

/** Close a follow-up (or reopen it with done = false). */
export async function setFollowUpDone(businessId: string, activityId: string, done: boolean) {
  const activity = await prisma.customerActivity.findFirst({ where: { id: activityId, businessId, kind: "FOLLOW_UP" } });
  if (!activity) throw ApiError.notFound("Эскертме табылган жок.");
  const updated = await prisma.customerActivity.update({
    where: { id: activityId },
    data: { doneAt: done ? new Date() : null },
    include: activityInclude,
  });
  return toActivity(updated);
}

export async function deleteActivity(businessId: string, activityId: string) {
  const { count } = await prisma.customerActivity.deleteMany({ where: { id: activityId, businessId } });
  if (!count) throw ApiError.notFound("Жазуу табылган жок.");
}

function endOfToday(now: Date) {
  return new Date(startOfToday(now).getTime() + DAY);
}

function dueFollowUpCount(businessId: string, now: Date) {
  return prisma.customerActivity.count({ where: { businessId, kind: "FOLLOW_UP", doneAt: null, dueAt: { lt: endOfToday(now) } } });
}

/** Open follow-ups: due today or overdue ("due"), or all of them ("upcoming"), soonest first. */
export async function listFollowUps(businessId: string, when: "due" | "upcoming", now = new Date()) {
  const items = await prisma.customerActivity.findMany({
    where: { businessId, kind: "FOLLOW_UP", doneAt: null, ...(when === "due" ? { dueAt: { lt: endOfToday(now) } } : {}) },
    orderBy: { dueAt: "asc" },
    take: 200,
    include: { ...activityInclude, customer: { select: { name: true, phone: true } } },
  });
  const today = dayKey(now);
  return items.map((a) => ({
    ...toActivity(a),
    customerName: a.customer.name,
    customerPhone: a.customer.phone,
    overdue: !!a.dueAt && dayKey(a.dueAt) < today,
  }));
}

// ---------- leads: customers waiting for a product ----------

const leadInclude = {
  product: { select: { id: true, name: true, quantity: true, salePrice: true } },
  customer: { select: { id: true, name: true, phone: true } },
  employee: { select: { user: { select: { name: true } } } },
} as const;

type LeadRow = Prisma.CustomerLeadGetPayload<{ include: typeof leadInclude }>;

function toLead(l: LeadRow) {
  const inStock = !!l.product && toNumber(l.product.quantity) > 0;
  return {
    id: l.id,
    customerId: l.customerId,
    name: l.customer?.name ?? l.name,
    phone: l.customer?.phone ?? l.phone,
    productId: l.productId,
    productName: l.product?.name ?? null,
    productPrice: l.product ? toNumber(l.product.salePrice) : null,
    wanted: l.wanted,
    budget: l.budget === null ? null : toNumber(l.budget),
    note: l.note,
    status: l.status,
    /** The product it's linked to is on the shelf again. */
    inStock,
    /** In stock and nobody has told the customer yet. */
    ready: l.status === "OPEN" && inStock && !l.contactedAt,
    contactedAt: l.contactedAt,
    closedAt: l.closedAt,
    createdAt: l.createdAt,
    employeeName: l.employee?.user.name ?? null,
    daysWaiting: Math.max(0, Math.floor((Date.now() - l.createdAt.getTime()) / DAY)),
  };
}

/** Open leads, ready ones (product arrived, customer not told yet) first. */
export async function listLeads(businessId: string, status: "OPEN" | "CLOSED" | "ALL") {
  const rows = await prisma.customerLead.findMany({
    where: { businessId, ...(status === "OPEN" ? { status: "OPEN" } : status === "CLOSED" ? { status: { in: ["WON", "LOST"] } } : {}) },
    include: leadInclude,
    orderBy: { createdAt: "desc" },
    take: 300,
  });
  return rows.map(toLead).sort((a, b) => Number(b.ready) - Number(a.ready));
}

export async function createLead(businessId: string, employeeId: string, input: CreateLeadInput, role: Role = "OWNER") {
  assertAllowed(role, await getSettings(businessId), "leads");
  const [customer, product] = await Promise.all([
    input.customerId ? prisma.customer.findFirst({ where: { id: input.customerId, businessId }, select: { id: true, name: true, phone: true } }) : null,
    input.productId ? prisma.product.findFirst({ where: { id: input.productId, businessId }, select: { id: true, name: true } }) : null,
  ]);
  if (input.customerId && !customer) throw ApiError.notFound("Кардар табылган жок.");
  if (input.productId && !product) throw ApiError.notFound("Товар табылган жок.");
  const created = await prisma.customerLead.create({
    data: {
      businessId,
      employeeId,
      customerId: customer?.id ?? null,
      name: customer?.name ?? input.name!.trim(),
      phone: customer?.phone ?? (input.phone || null),
      productId: product?.id ?? null,
      wanted: input.wanted || product!.name,
      budget: input.budget ?? null,
      note: input.note || null,
    },
    include: leadInclude,
  });
  return toLead(created);
}

export async function updateLead(businessId: string, id: string, input: { status?: "OPEN" | "WON" | "LOST"; contacted?: boolean }, role: Role = "OWNER") {
  assertAllowed(role, await getSettings(businessId), "leads");
  const lead = await prisma.customerLead.findFirst({ where: { id, businessId } });
  if (!lead) throw ApiError.notFound("Лид табылган жок.");
  const updated = await prisma.customerLead.update({
    where: { id },
    data: {
      ...(input.status
        ? { status: input.status, closedAt: input.status === "OPEN" ? null : new Date(), ...(input.status === "OPEN" ? { contactedAt: null } : {}) }
        : {}),
      ...(input.contacted !== undefined ? { contactedAt: input.contacted ? new Date() : null } : {}),
    },
    include: leadInclude,
  });
  return toLead(updated);
}

export async function deleteLead(businessId: string, id: string, role: Role = "OWNER") {
  assertAllowed(role, await getSettings(businessId), "leads");
  const { count } = await prisma.customerLead.deleteMany({ where: { id, businessId } });
  if (!count) throw ApiError.notFound("Лид табылган жок.");
}

async function readyLeadCount(businessId: string) {
  const open = await prisma.customerLead.findMany({
    where: { businessId, status: "OPEN", contactedAt: null, productId: { not: null } },
    select: { product: { select: { quantity: true } } },
  });
  return open.filter((l) => l.product && toNumber(l.product.quantity) > 0).length;
}

// ---------- alerts for the bell and Telegram ----------

/** What needs doing today: follow-ups due, birthdays today/tomorrow, leads whose product arrived. */
export async function alerts(businessId: string, now = new Date()) {
  const settings = await getSettings(businessId);
  // A reminder the owner switched off in CRM settings counts as nothing.
  const [followUpsDue, withBirthday, leadsReady] = await Promise.all([
    settings.alerts.followUps ? dueFollowUpCount(businessId, now) : 0,
    settings.alerts.birthdays
      ? prisma.customer.findMany({ where: { businessId, birthday: { not: null } }, select: { id: true, name: true, birthday: true } })
      : [],
    settings.alerts.leads ? readyLeadCount(businessId) : 0,
  ]);
  const birthdays = withBirthday
    .map((c) => ({ id: c.id, name: c.name, inDays: daysToBirthday(c.birthday!, now) }))
    .filter((c) => c.inDays <= 1)
    .sort((a, b) => a.inDays - b.inDays);
  return { followUpsDue, birthdays, leadsReady };
}

// ---------- the customer at the till ----------

/** Short card for the seller: who this is, what they like, what's pending. */
export async function brief(businessId: string, customerId: string, now = new Date()) {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, businessId },
    select: { id: true, tags: true, birthday: true, notes: true },
  });
  if (!customer) throw ApiError.notFound("Кардар табылган жок.");
  const [stats, debts, lastNote, followUp, leads] = await Promise.all([
    prisma.sale.aggregate({
      where: { businessId, customerId, status: "COMPLETED" },
      _sum: { total: true },
      _count: { _all: true },
      _max: { createdAt: true },
    }),
    prisma.debt.aggregate({ where: { businessId, customerId, status: { not: "PAID" } }, _sum: { remainingAmount: true } }),
    prisma.customerActivity.findFirst({
      where: { businessId, customerId, kind: { in: ["NOTE", "CALL"] } },
      orderBy: { createdAt: "desc" },
      select: { text: true, createdAt: true },
    }),
    prisma.customerActivity.findFirst({
      where: { businessId, customerId, kind: "FOLLOW_UP", doneAt: null },
      orderBy: { dueAt: "asc" },
      select: { text: true, dueAt: true },
    }),
    prisma.customerLead.findMany({ where: { businessId, customerId, status: "OPEN" }, include: leadInclude, take: 5 }),
  ]);
  const last = stats._max.createdAt;
  return {
    tags: customer.tags,
    notes: customer.notes,
    purchaseCount: stats._count._all,
    totalSpent: toNumber(stats._sum.total ?? 0),
    lastPurchaseAt: last,
    daysSinceLastPurchase: last ? Math.max(0, Math.floor((startOfToday(now).getTime() - startOfToday(last).getTime()) / DAY)) : null,
    debt: toNumber(debts._sum.remainingAmount ?? 0),
    daysToBirthday: customer.birthday ? daysToBirthday(customer.birthday, now) : null,
    lastNote: lastNote ? { text: lastNote.text, createdAt: lastNote.createdAt } : null,
    followUp: followUp ? { text: followUp.text, dueAt: followUp.dueAt } : null,
    leads: leads.map(toLead),
  };
}

// ---------- opportunities: holidays, warranties ----------

/** Local midnight of a "YYYY-MM-DD" day, shifted by `days`. */
function dayStart(day: string, days = 0) {
  const d = new Date(`${day}T00:00:00`);
  d.setDate(d.getDate() + days);
  return d;
}

/**
 * The next gift holiday: who bought in the two weeks before it last year
 * (to invite them back) and what sold then that stock may not cover now.
 */
export async function holidayPrep(businessId: string, now = new Date()) {
  const holiday = nextHoliday(dayKey(now));
  if (!holiday?.lastYear) return { holiday, customers: [], products: [] };
  const window = { gte: dayStart(holiday.lastYear, -14), lt: dayStart(holiday.lastYear, 1) };
  const where = { businessId, status: "COMPLETED" as const, createdAt: window };

  const [byCustomer, byProduct] = await Promise.all([
    prisma.sale.groupBy({ by: ["customerId"], where: { ...where, customerId: { not: null } }, _sum: { total: true } }),
    prisma.saleItem.groupBy({ by: ["productId"], where: { sale: where }, _sum: { quantity: true }, orderBy: { _sum: { quantity: "desc" } }, take: 8 }),
  ]);
  const [people, goods] = await Promise.all([
    prisma.customer.findMany({ where: { businessId, id: { in: byCustomer.map((c) => c.customerId!) } }, select: { id: true, name: true, phone: true } }),
    prisma.product.findMany({ where: { businessId, id: { in: byProduct.map((p) => p.productId) } }, select: { id: true, name: true, quantity: true } }),
  ]);
  const person = new Map(people.map((c) => [c.id, c]));
  const good = new Map(goods.map((p) => [p.id, p]));

  return {
    holiday,
    customers: byCustomer
      .filter((c) => person.has(c.customerId!))
      .map((c) => ({ ...person.get(c.customerId!)!, spent: toNumber(c._sum.total ?? 0) }))
      .sort((a, b) => b.spent - a.spent),
    products: byProduct
      .filter((p) => good.has(p.productId))
      .map((p) => {
        const sold = toNumber(p._sum.quantity ?? 0);
        const inStock = toNumber(good.get(p.productId)!.quantity);
        return { productId: p.productId, name: good.get(p.productId)!.name, soldLastYear: sold, inStock, shortBy: Math.max(0, sold - inStock) };
      }),
  };
}

/** Sold items whose warranty ends within `days` — a reason to call the buyer back. */
export async function warrantyEnding(businessId: string, now = new Date(), days = 30) {
  const today = dayKey(now);
  const items = await prisma.saleItem.findMany({
    where: {
      sale: { businessId, status: "COMPLETED", customerId: { not: null } },
      warrantyUntil: { gte: dayStart(today), lt: dayStart(today, days + 1) },
    },
    include: { product: { select: { name: true } }, sale: { select: { createdAt: true, customer: { select: { id: true, name: true, phone: true } } } } },
    orderBy: { warrantyUntil: "asc" },
    take: 200,
  });
  return items
    .filter((i) => toNumber(i.returnedQuantity) < toNumber(i.quantity))
    .map((i) => ({
      saleItemId: i.id,
      customerId: i.sale.customer!.id,
      customerName: i.sale.customer!.name,
      phone: i.sale.customer!.phone,
      productName: i.product.name,
      serialNumbers: i.serialNumbers,
      soldAt: i.sale.createdAt,
      warrantyUntil: i.warrantyUntil!,
      inDays: daysBetween(today, dayKey(i.warrantyUntil!)),
    }));
}

/** "Ким алып келди": customers who brought the most new ones, and what those spent. */
export async function referralBoard(businessId: string, limit = 20) {
  const referred = await prisma.customer.findMany({
    where: { businessId, referredById: { not: null } },
    select: { id: true, referredById: true },
  });
  if (referred.length === 0) return [];
  const spentBy = await prisma.sale.groupBy({
    by: ["customerId"],
    where: { businessId, status: "COMPLETED", customerId: { in: referred.map((r) => r.id) } },
    _sum: { total: true },
  });
  const spent = new Map(spentBy.map((s) => [s.customerId!, toNumber(s._sum.total ?? 0)]));
  const board = new Map<string, { referred: number; spent: number }>();
  for (const r of referred) {
    const row = board.get(r.referredById!) ?? { referred: 0, spent: 0 };
    row.referred += 1;
    row.spent += spent.get(r.id) ?? 0;
    board.set(r.referredById!, row);
  }
  const people = await prisma.customer.findMany({
    where: { businessId, id: { in: [...board.keys()] } },
    select: { id: true, name: true, phone: true, bonusBalance: true },
  });
  return people
    .map((p) => ({ id: p.id, name: p.name, phone: p.phone, bonusBalance: toNumber(p.bonusBalance), ...board.get(p.id)! }))
    .sort((a, b) => b.referred - a.referred || b.spent - a.spent)
    .slice(0, limit);
}
