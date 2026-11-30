import { test } from "node:test";
import assert from "node:assert/strict";
import * as crm from "../../src/services/crm.service";
import { activitySchema, createLeadSchema, crmProfileSchema, segmentQuerySchema } from "../../src/validators/crm.validator";
import { crmSettingsSchema } from "../../src/config/crmSettings";
import { newCustomer, newEmployee, newProduct, newShop, prisma, sell } from "./helpers";

const DAY = 86_400_000;
const segment = (businessId: string, q: Record<string, unknown>) => crm.listSegment(businessId, segmentQuerySchema.parse(q));

test("crm: segments come from the sales history", async () => {
  const shop = await newShop({ plan: "MAX" });
  const p = await newProduct(shop, { quantity: 100, salePrice: 1000 });
  const regular = await newCustomer(shop, { name: "Туруктуу" });
  const gone = await newCustomer(shop, { name: "Келбей калган" });
  const fresh = await newCustomer(shop, { name: "Жаңы" });
  const never = await newCustomer(shop, { name: "Сатып ала элек" });

  await sell(shop, [{ productId: p.id, quantity: 3 }], { customerId: regular.id });
  await sell(shop, [{ productId: p.id, quantity: 2 }], { customerId: regular.id });
  const old = await sell(shop, [{ productId: p.id, quantity: 4 }], { customerId: gone.id });
  // Move "gone"'s only purchase 45 days back and make the regular an old customer too.
  await prisma.sale.update({ where: { id: old.id }, data: { createdAt: new Date(Date.now() - 45 * DAY) } });
  const regularSales = await prisma.sale.findMany({ where: { customerId: regular.id }, orderBy: { createdAt: "asc" } });
  await prisma.sale.update({ where: { id: regularSales[0].id }, data: { createdAt: new Date(Date.now() - 90 * DAY) } });
  await sell(shop, [{ productId: p.id, quantity: 1 }], { customerId: fresh.id });

  const lapsed = await segment(shop.businessId, { segment: "lapsed", days: 30 });
  assert.deepEqual(lapsed.map((r) => r.name), ["Келбей калган"]);
  assert.equal(lapsed[0].daysSinceLastPurchase, 45);
  assert.equal(lapsed[0].averageCheck, 4000);

  const top = await segment(shop.businessId, { segment: "top" });
  assert.deepEqual(top.map((r) => r.name), ["Туруктуу", "Келбей калган", "Жаңы"]);
  assert.equal(top[0].purchaseCount, 2);
  assert.equal(top[0].totalSpent, 5000);

  const newcomers = await segment(shop.businessId, { segment: "newcomers" });
  assert.deepEqual(newcomers.map((r) => r.name), ["Жаңы"], "the regular's first purchase was 90 days ago");

  const overview = await crm.overview(shop.businessId, 30);
  assert.equal(overview.customers, 4);
  assert.equal(overview.buyers, 3);
  assert.equal(overview.repeatRate, 33);
  assert.equal(overview.segments.lapsed, 1);
  assert.ok((await segment(shop.businessId, { segment: "all" })).some((r) => r.id === never.id && r.purchaseCount === 0));
});

test("crm: tags are cleaned up and filter a segment; birthdays come round each year", async () => {
  const shop = await newShop({ plan: "MAX" });
  const a = await newCustomer(shop, { name: "А" });
  const b = await newCustomer(shop, { name: "Б" });
  const saved = await crm.updateProfile(shop.businessId, a.id, crmProfileSchema.parse({ tags: [" VIP ", "vip", "Оптовик", "  "] }));
  assert.deepEqual(saved.tags, ["VIP", "Оптовик"]);
  await crm.updateProfile(shop.businessId, b.id, crmProfileSchema.parse({ tags: ["оптовик"] }));

  const wholesale = await segment(shop.businessId, { segment: "tag", tag: "ОПТОВИК" });
  assert.deepEqual(wholesale.map((r) => r.name).sort(), ["А", "Б"]);
  const overview = await crm.overview(shop.businessId);
  assert.deepEqual(overview.tags.find((t) => t.tag === "Оптовик")?.count, 1);

  // Birthday in 3 days (any year) → in the birthdays segment; one far away is not.
  const soon = new Date(Date.now() + 3 * DAY);
  const iso = (d: Date) => `1990-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  await crm.updateProfile(shop.businessId, a.id, crmProfileSchema.parse({ tags: ["VIP"], birthday: iso(soon) }));
  await crm.updateProfile(shop.businessId, b.id, crmProfileSchema.parse({ tags: [], birthday: iso(new Date(Date.now() + 100 * DAY)) }));
  const birthdays = await segment(shop.businessId, { segment: "birthdays" });
  assert.deepEqual(birthdays.map((r) => [r.name, r.daysToBirthday]), [["А", 3]]);

  await assert.rejects(crm.updateProfile(shop.businessId, a.id, crmProfileSchema.parse({ tags: [], birthday: "2990-01-01" })), /туура/);
  await assert.rejects(crm.updateProfile(shop.businessId, a.id, crmProfileSchema.parse({ tags: [], birthday: "1990-02-31" })), /туура/);
});

test("crm: daysToBirthday handles today, the year end and 29 February", () => {
  const now = new Date(2026, 11, 30, 15, 0); // 30 Dec 2026, afternoon
  assert.equal(crm.daysToBirthday(new Date("1990-12-30T00:00:00Z"), now), 0);
  assert.equal(crm.daysToBirthday(new Date("1990-01-02T00:00:00Z"), now), 3);
  assert.equal(crm.daysToBirthday(new Date("1992-02-29T00:00:00Z"), new Date(2027, 1, 27)), 1, "28 Feb in a non-leap year");
});

test("crm: notes, follow-ups due today/overdue, and closing them", async () => {
  const shop = await newShop({ plan: "MAX" });
  const c = await newCustomer(shop, { name: "Чалуу керек" });
  const other = await newShop({ plan: "MAX" });

  await crm.addActivity(shop.businessId, shop.ownerId, c.id, activitySchema.parse({ kind: "NOTE", text: "Кара түстү жактырат" }));
  const overdue = await crm.addActivity(shop.businessId, shop.ownerId, c.id, activitySchema.parse({ kind: "FOLLOW_UP", text: "Жаңы партия келгенде чалуу", dueAt: new Date(Date.now() - 2 * DAY) }));
  await crm.addActivity(shop.businessId, shop.ownerId, c.id, activitySchema.parse({ kind: "FOLLOW_UP", text: "Кийинки ай", dueAt: new Date(Date.now() + 20 * DAY) }));
  assert.throws(() => activitySchema.parse({ kind: "FOLLOW_UP", text: "күнү жок" }), /Качан/);

  const due = await crm.listFollowUps(shop.businessId, "due");
  assert.deepEqual(due.map((d) => [d.text, d.overdue, d.customerName]), [["Жаңы партия келгенде чалуу", true, "Чалуу керек"]]);
  assert.equal((await crm.listFollowUps(shop.businessId, "upcoming")).length, 2);
  assert.equal((await crm.overview(shop.businessId)).followUpsDue, 1);

  // Another business can't see or close it.
  await assert.rejects(crm.setFollowUpDone(other.businessId, overdue.id, true), /табылган жок/);
  await assert.rejects(crm.listActivities(other.businessId, c.id), /табылган жок/);

  const closed = await crm.setFollowUpDone(shop.businessId, overdue.id, true);
  assert.ok(closed.doneAt);
  assert.equal((await crm.listFollowUps(shop.businessId, "due")).length, 0);

  const timeline = await crm.listActivities(shop.businessId, c.id);
  assert.equal(timeline.items.length, 3);
  assert.equal(timeline.items[0].employeeName, "Ээси");
});

test("crm leads: waiting for a product lights up when it's in stock, until the customer is told", async () => {
  const shop = await newShop({ plan: "MAX" });
  const iphone = await newProduct(shop, { name: "iPhone 15", quantity: 0, salePrice: 90_000 });
  const known = await newCustomer(shop, { name: "Белгилүү кардар", phone: "+996700000111" });

  const walkIn = await crm.createLead(shop.businessId, shop.ownerId, createLeadSchema.parse({ name: "Көчөдөн келген", phone: "+996555000222", productId: iphone.id, budget: 85_000 }));
  assert.equal(walkIn.wanted, "iPhone 15", "the product name when nothing else is written");
  assert.equal(walkIn.ready, false);
  const fromCustomer = await crm.createLead(shop.businessId, shop.ownerId, createLeadSchema.parse({ customerId: known.id, wanted: "Samsung S24, кара" }));
  assert.equal(fromCustomer.name, "Белгилүү кардар");
  assert.equal(fromCustomer.phone, "+996700000111");
  assert.throws(() => createLeadSchema.parse({ wanted: "x" }), /атын/);
  assert.throws(() => createLeadSchema.parse({ name: "x" }), /күтүп/);

  assert.equal((await crm.alerts(shop.businessId)).leadsReady, 0);
  await prisma.product.update({ where: { id: iphone.id }, data: { quantity: 2 } });
  const open = await crm.listLeads(shop.businessId, "OPEN");
  assert.equal(open[0].id, walkIn.id, "ready ones first");
  assert.equal(open[0].ready, true);
  assert.equal((await crm.alerts(shop.businessId)).leadsReady, 1);

  await crm.updateLead(shop.businessId, walkIn.id, { contacted: true });
  assert.equal((await crm.alerts(shop.businessId)).leadsReady, 0);
  const won = await crm.updateLead(shop.businessId, walkIn.id, { status: "WON" });
  assert.ok(won.closedAt);
  assert.deepEqual((await crm.listLeads(shop.businessId, "OPEN")).map((l) => l.id), [fromCustomer.id]);
  assert.deepEqual((await crm.listLeads(shop.businessId, "CLOSED")).map((l) => l.id), [walkIn.id]);
  const reopened = await crm.updateLead(shop.businessId, walkIn.id, { status: "OPEN" });
  assert.equal(reopened.contactedAt, null);

  const other = await newShop({ plan: "MAX" });
  await assert.rejects(crm.updateLead(other.businessId, walkIn.id, { status: "LOST" }), /табылган жок/);
  await assert.rejects(crm.createLead(other.businessId, other.ownerId, createLeadSchema.parse({ customerId: known.id, wanted: "x" })), /табылган жок/);
});

test("crm alerts and the till card: birthdays today/tomorrow, follow-ups, notes, debt, leads", async () => {
  const shop = await newShop({ plan: "MAX" });
  const p = await newProduct(shop, { quantity: 20, salePrice: 1000 });
  const iso = (d: Date) => `1985-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = await newCustomer(shop, { name: "Бүгүн туулган" });
  const tomorrow = await newCustomer(shop, { name: "Эртең туулган" });
  const later = await newCustomer(shop, { name: "Кийин туулган" });
  await crm.updateProfile(shop.businessId, today.id, crmProfileSchema.parse({ tags: ["VIP"], birthday: iso(new Date()) }));
  await crm.updateProfile(shop.businessId, tomorrow.id, crmProfileSchema.parse({ tags: [], birthday: iso(new Date(Date.now() + DAY)) }));
  await crm.updateProfile(shop.businessId, later.id, crmProfileSchema.parse({ tags: [], birthday: iso(new Date(Date.now() + 5 * DAY)) }));
  await crm.addActivity(shop.businessId, shop.ownerId, today.id, activitySchema.parse({ kind: "FOLLOW_UP", text: "Чалуу", dueAt: new Date() }));

  const a = await crm.alerts(shop.businessId);
  assert.deepEqual(a.birthdays.map((b) => [b.name, b.inDays]), [["Бүгүн туулган", 0], ["Эртең туулган", 1]]);
  assert.equal(a.followUpsDue, 1);

  await sell(shop, [{ productId: p.id, quantity: 3 }], { customerId: today.id });
  await sell(shop, [{ productId: p.id, quantity: 2 }], { customerId: today.id, paymentMethod: "DEBT" });
  await crm.addActivity(shop.businessId, shop.ownerId, today.id, activitySchema.parse({ kind: "NOTE", text: "Кара түстү жактырат" }));
  await crm.createLead(shop.businessId, shop.ownerId, createLeadSchema.parse({ customerId: today.id, wanted: "AirPods" }));

  const card = await crm.brief(shop.businessId, today.id);
  assert.deepEqual(card.tags, ["VIP"]);
  assert.equal(card.purchaseCount, 2);
  assert.equal(card.totalSpent, 5000);
  assert.equal(card.debt, 2000);
  assert.equal(card.daysSinceLastPurchase, 0);
  assert.equal(card.daysToBirthday, 0);
  assert.equal(card.lastNote?.text, "Кара түстү жактырат");
  assert.equal(card.followUp?.text, "Чалуу");
  assert.deepEqual(card.leads.map((l) => l.wanted), ["AirPods"]);
  await assert.rejects(crm.brief((await newShop()).businessId, today.id), /табылган жок/);
});

test("crm settings: the shop's own rules, tags, fields and what sellers may do", async () => {
  const shop = await newShop({ plan: "MAX" });
  const cashier = await newEmployee(shop, "CASHIER");
  const p = await newProduct(shop, { quantity: 50, salePrice: 1000 });
  const c = await newCustomer(shop, { name: "Жөндөө кардары" });

  // Defaults until the owner saves anything; junk in the column reads as defaults.
  assert.equal((await crm.getSettings(shop.businessId)).lapsedDays, 30);
  await prisma.business.update({ where: { id: shop.businessId }, data: { crmSettings: { lapsedDays: "oops" } } });
  assert.equal((await crm.getSettings(shop.businessId)).topLimit, 30);

  const saved = await crm.saveSettings(shop.businessId, {
    lapsedDays: 14,
    topLimit: 5,
    templates: { lapsed: "Салам, {name}! {shop} сизди күтөт." },
    tags: [{ name: "VIP", color: "amber" }, { name: "Кредит", color: "red" }],
    onlyPresetTags: true,
    fields: [
      { key: "city", label: "Шаар", type: "select", options: ["Бишкек", "Ош"] },
      { key: "model", label: "Телефон модели", type: "text" },
      { key: "kids", label: "Балдары", type: "number" },
    ],
    sellers: { message: true, leads: false, tags: true, notes: false },
    alerts: { birthdays: false },
  });
  assert.equal(saved.birthdayDays, 7, "untouched values keep their defaults");
  assert.throws(() => crmSettingsSchema.parse({ tags: [{ name: "a" }, { name: "A" }] }), /эки жолу/);
  assert.throws(() => crmSettingsSchema.parse({ fields: [{ key: "x", label: "X", type: "select" }] }), /варианттарын/);

  // The lapsed rule follows the setting (bought 20 days ago → lapsed at 14 days).
  const sale = await sell(shop, [{ productId: p.id, quantity: 1 }], { customerId: c.id });
  await prisma.sale.update({ where: { id: sale.id }, data: { createdAt: new Date(Date.now() - 20 * DAY) } });
  assert.deepEqual((await segment(shop.businessId, { segment: "lapsed" })).map((r) => r.id), [c.id]);
  assert.equal((await crm.overview(shop.businessId)).days, 14);

  // Preset tags only, spelled as in the list; custom fields checked by type.
  const prof = await crm.updateProfile(shop.businessId, c.id, crmProfileSchema.parse({ tags: ["vip"], customFields: { city: "Ош", model: " iPhone 13 ", kids: "2", junk: "x" } }), "CASHIER");
  assert.deepEqual(prof.tags, ["VIP"]);
  assert.deepEqual(prof.customFields, { city: "Ош", model: "iPhone 13", kids: 2 });
  await assert.rejects(crm.updateProfile(shop.businessId, c.id, crmProfileSchema.parse({ tags: ["Жаңы тег"] })), /тизмеде жок/);
  await assert.rejects(crm.updateProfile(shop.businessId, c.id, crmProfileSchema.parse({ tags: [], customFields: { city: "Москва" } })), /тизмедеги/);
  await assert.rejects(crm.updateProfile(shop.businessId, c.id, crmProfileSchema.parse({ tags: [], customFields: { kids: "көп" } })), /сан/);
  assert.equal((await segment(shop.businessId, { segment: "all" })).find((r) => r.id === c.id)?.customFields.city, "Ош");

  // Seller rights: notes and leads are off for the cashier, messages are on; the owner may always.
  await assert.rejects(crm.addActivity(shop.businessId, cashier, c.id, activitySchema.parse({ kind: "NOTE", text: "x" }), "CASHIER"), /уруксат/);
  await crm.addActivity(shop.businessId, cashier, c.id, activitySchema.parse({ kind: "MESSAGE", text: "Салам" }), "CASHIER");
  await assert.rejects(crm.createLead(shop.businessId, cashier, createLeadSchema.parse({ customerId: c.id, wanted: "x" }), "CASHIER"), /уруксат/);
  await crm.createLead(shop.businessId, shop.ownerId, createLeadSchema.parse({ customerId: c.id, wanted: "x" }), "OWNER");
  await crm.addActivity(shop.businessId, shop.ownerId, c.id, activitySchema.parse({ kind: "NOTE", text: "ээси жазды" }), "ADMIN");

  // Birthday reminders switched off.
  const iso = (d: Date) => `1990-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  await crm.updateProfile(shop.businessId, c.id, crmProfileSchema.parse({ tags: [], birthday: iso(new Date()) }));
  assert.deepEqual((await crm.alerts(shop.businessId)).birthdays, []);
});
