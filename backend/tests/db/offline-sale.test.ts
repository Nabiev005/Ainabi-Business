import { test } from "node:test";
import assert from "node:assert/strict";
import { createSaleSchema } from "../../src/validators/sale.validator";
import { newProduct, newShop, prisma, sell, stockOf } from "./helpers";

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

test("offline: the same sale sent twice is written once", async () => {
  const shop = await newShop();
  const p = await newProduct(shop, { quantity: 5 });
  const body = { clientRef: "dev1-0001", offline: true, soldAt: minutesAgo(30) };
  const first = await sell(shop, [{ productId: p.id, quantity: 1 }], body);
  const again = await sell(shop, [{ productId: p.id, quantity: 1 }], body);
  assert.equal(again.id, first.id);
  assert.equal((await stockOf(p.id)).total, 4);
  assert.equal(await prisma.sale.count({ where: { businessId: shop.businessId } }), 1);
});

test("offline: keeps the time it was sold, and is marked offline", async () => {
  const shop = await newShop();
  const p = await newProduct(shop, { quantity: 5 });
  const soldAt = minutesAgo(90);
  const sale = await sell(shop, [{ productId: p.id, quantity: 1 }], { clientRef: "dev1-0002", offline: true, soldAt });
  const row = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } });
  assert.equal(row.createdAt.toISOString(), soldAt);
  assert.equal(row.offline, true);
});

test("offline: goods already handed over are recorded even if stock ran out or the shift is closed", async () => {
  const shop = await newShop({ requireShift: true });
  const p = await newProduct(shop, { quantity: 1 });
  const sale = await sell(shop, [{ productId: p.id, quantity: 3 }], { clientRef: "dev1-0003", offline: true, soldAt: minutesAgo(5) });
  assert.equal(sale.total, 300);
  assert.equal((await stockOf(p.id)).total, -2, "stock shows the shortfall");
  // Online, the same would be refused.
  await assert.rejects(sell(shop, [{ productId: p.id, quantity: 1 }]), /сменаны ачыңыз/);
});

test("offline: a time in the future or older than 14 days is refused; no credit offline", () => {
  const base = { items: [{ productId: "x", quantity: 1 }], paymentMethod: "CASH", offline: true, clientRef: "r" };
  assert.throws(() => createSaleSchema.parse({ ...base, soldAt: new Date(Date.now() + 60 * 60_000).toISOString() }));
  assert.throws(() => createSaleSchema.parse({ ...base, soldAt: new Date(Date.now() - 15 * 86_400_000).toISOString() }));
  assert.throws(() => createSaleSchema.parse({ ...base, soldAt: minutesAgo(1), paymentMethod: "DEBT", customerId: "c" }));
  assert.throws(() => createSaleSchema.parse({ ...base, soldAt: minutesAgo(1), clientRef: undefined }), "offline needs a clientRef");
});
