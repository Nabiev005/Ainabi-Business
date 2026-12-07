import { test } from "node:test";
import assert from "node:assert/strict";
import { holidayPrep, warrantyEnding } from "../../src/services/crm.service";
import { newCustomer, newProduct, newShop, prisma, sell } from "./helpers";

const NOW = new Date("2026-12-07T06:00:00Z"); // New Year is 24 days away
const at = (iso: string) => new Date(iso);

test("holiday prep: who bought before last New Year, and what may run short", async () => {
  const shop = await newShop();
  const aida = await newCustomer(shop, { name: "Айда", phone: "+996700111111" });
  const bolot = await newCustomer(shop, { name: "Болот", phone: "+996700222222" });
  const late = await newCustomer(shop, { name: "Кеч келген" });
  const toy = await newProduct(shop, { quantity: 20, salePrice: 500 });
  const lamp = await newProduct(shop, { quantity: 20, salePrice: 300 });

  const move = async (saleId: string, iso: string) => prisma.sale.update({ where: { id: saleId }, data: { createdAt: at(iso) } });
  await move((await sell(shop, [{ productId: toy.id, quantity: 6 }], { customerId: aida.id })).id, "2025-12-28T10:00:00Z");
  await move((await sell(shop, [{ productId: toy.id, quantity: 2 }, { productId: lamp.id, quantity: 1 }], { customerId: bolot.id })).id, "2025-12-20T10:00:00Z");
  // Outside the two weeks before the holiday: not counted.
  await move((await sell(shop, [{ productId: lamp.id, quantity: 9 }], { customerId: late.id })).id, "2025-11-01T10:00:00Z");
  // Stock now: toy 20 - 8 = 12 → set it low to see the shortfall.
  await prisma.product.update({ where: { id: toy.id }, data: { quantity: 3 } });

  const prep = await holidayPrep(shop.businessId, NOW);
  assert.equal(prep.holiday?.key, "NEW_YEAR");
  assert.equal(prep.holiday?.inDays, 24);
  assert.deepEqual(
    prep.customers.map((c) => [c.name, c.spent]),
    [
      ["Айда", 3000],
      ["Болот", 1300],
    ],
  );
  const toyRow = prep.products.find((p) => p.productId === toy.id)!;
  assert.deepEqual({ sold: toyRow.soldLastYear, stock: toyRow.inStock, short: toyRow.shortBy }, { sold: 8, stock: 3, short: 5 });
  assert.equal(prep.products.find((p) => p.productId === lamp.id)?.shortBy, 0);
});

test("warranty ending: items whose warranty runs out in the next 30 days, with their buyer", async () => {
  const shop = await newShop({ trackWarranty: true });
  const asan = await newCustomer(shop, { name: "Асан", phone: "+996700333333" });
  const laptop = await newProduct(shop, { quantity: 5, warrantyMonths: 12 });
  const sale = await sell(shop, [{ productId: laptop.id, quantity: 1 }], { customerId: asan.id });
  const anon = await sell(shop, [{ productId: laptop.id, quantity: 1 }]);
  const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId: sale.id } });

  await prisma.saleItem.update({ where: { id: item.id }, data: { warrantyUntil: at("2026-12-20T00:00:00Z") } });
  await prisma.saleItem.updateMany({ where: { saleId: anon.id }, data: { warrantyUntil: at("2026-12-20T00:00:00Z") } });
  const list = await warrantyEnding(shop.businessId, NOW);
  assert.deepEqual(
    list.map((i) => [i.customerName, i.phone, i.inDays]),
    [["Асан", "+996700333333", 13]],
    "a sale without a customer has no one to remind",
  );

  // Already over, or far away: not listed. Returned: not listed.
  await prisma.saleItem.update({ where: { id: item.id }, data: { warrantyUntil: at("2027-06-01T00:00:00Z") } });
  assert.equal((await warrantyEnding(shop.businessId, NOW)).length, 0);
  await prisma.saleItem.update({ where: { id: item.id }, data: { warrantyUntil: at("2026-12-20T00:00:00Z"), returnedQuantity: 1 } });
  assert.equal((await warrantyEnding(shop.businessId, NOW)).length, 0);
});
