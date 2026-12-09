import { test } from "node:test";
import assert from "node:assert/strict";
import { getSale } from "../../src/services/sale.service";
import { newEmployee, newProduct, newShop, prisma, sell, stockOf } from "./helpers";

const status = (code: number) => (err: unknown) => (err as { statusCode?: number }).statusCode === code;

test("kit: laptop 45 000 + bag + 2 mice go free; stock leaves, cost counts", async () => {
  const shop = await newShop();
  const cashier = await newEmployee(shop, "CASHIER");
  const laptop = await newProduct(shop, { quantity: 3, purchasePrice: 40_000, salePrice: 45_000 });
  const bag = await newProduct(shop, { quantity: 5, purchasePrice: 800, salePrice: 1500 });
  const mouse = await newProduct(shop, { quantity: 5, purchasePrice: 300, salePrice: 700 });

  const sale = await sell(
    shop,
    [
      { productId: laptop.id, quantity: 1 },
      { productId: bag.id, quantity: 1, kitOf: 0 },
      { productId: mouse.id, quantity: 2, kitOf: 0 },
    ],
    {},
    { id: cashier, role: "CASHIER" },
  );

  assert.equal(sale.subtotal, 45_000);
  assert.equal(sale.total, 45_000);
  assert.equal((await stockOf(bag.id)).total, 4);
  assert.equal((await stockOf(mouse.id)).total, 3);
  assert.equal((await stockOf(laptop.id)).total, 2);
  const row = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } });
  assert.equal(Number(row.costTotal), 40_000 + 800 + 2 * 300);

  const detail = await getSale(shop.businessId, sale.id);
  const main = detail.items.find((i) => i.productId === laptop.id)!;
  assert.equal(main.kitParentId, null);
  for (const pid of [bag.id, mouse.id]) {
    const kit = detail.items.find((i) => i.productId === pid)!;
    assert.equal(kit.price, 0);
    assert.equal(kit.total, 0);
    assert.equal(kit.kitParentId, main.id);
  }
});

test("kit: a manager (ADMIN) may not add kit lines", async () => {
  const shop = await newShop();
  const manager = await newEmployee(shop, "ADMIN");
  const laptop = await newProduct(shop, { quantity: 3 });
  const bag = await newProduct(shop, { quantity: 3 });
  await assert.rejects(
    sell(shop, [{ productId: laptop.id, quantity: 1 }, { productId: bag.id, quantity: 1, kitOf: 0 }], {}, { id: manager, role: "ADMIN" }),
    status(403),
  );
});

test("kit: kitOf at itself, at a kit line or out of range is refused", async () => {
  const shop = await newShop();
  const a = await newProduct(shop, { quantity: 9 });
  const b = await newProduct(shop, { quantity: 9 });
  const c = await newProduct(shop, { quantity: 9 });
  await assert.rejects(sell(shop, [{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1, kitOf: 1 }]), status(400));
  await assert.rejects(
    sell(shop, [{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1, kitOf: 0 }, { productId: c.id, quantity: 1, kitOf: 1 }]),
    status(400),
  );
  await assert.rejects(sell(shop, [{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1, kitOf: 5 }]), status(400));
  assert.equal((await stockOf(a.id)).total, 9);
});

test("kit: not enough accessory stock fails the whole sale", async () => {
  const shop = await newShop();
  const laptop = await newProduct(shop, { quantity: 3 });
  const bag = await newProduct(shop, { quantity: 1 });
  await assert.rejects(sell(shop, [{ productId: laptop.id, quantity: 1 }, { productId: bag.id, quantity: 2, kitOf: 0 }]));
  assert.equal((await stockOf(laptop.id)).total, 3);
  assert.equal((await stockOf(bag.id)).total, 1);
});

test("kit: an accessory goes without a serial even if its product asks for one; a serial given is still marked sold", async () => {
  // Owner's call (2026-12-09): kit accessories are counted, not tracked unit by unit.
  const shop = await newShop({ trackSerials: true });
  const laptop = await newProduct(shop, { quantity: 3 });
  const headset = await newProduct(shop, { quantity: 3, serialNumbers: ["HS-001", "HS-002"] });
  assert.equal(headset.requiresSerial, true);
  await sell(shop, [{ productId: laptop.id, quantity: 1 }, { productId: headset.id, quantity: 2, kitOf: 0 }]);
  assert.equal((await stockOf(headset.id)).total, 1);

  const sale = await sell(shop, [
    { productId: laptop.id, quantity: 1 },
    { productId: headset.id, quantity: 1, kitOf: 0, serialNumbers: ["HS-001"] },
  ]);
  const unit = await prisma.productSerial.findFirstOrThrow({ where: { businessId: shop.businessId, serial: "HS-001" } });
  assert.equal(unit.status, "SOLD");
  assert.equal(unit.saleId, sale.id);
  // A sold-as-normal line of the same product still needs its serial.
  await assert.rejects(sell(shop, [{ productId: headset.id, quantity: 1 }]), status(400));
});
