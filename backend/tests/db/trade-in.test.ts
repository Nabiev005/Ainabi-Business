import { test } from "node:test";
import assert from "node:assert/strict";
import { getSale } from "../../src/services/sale.service";
import { getCurrentShift, openShift } from "../../src/services/shift.service";
import { newCustomer, newProduct, newShop, prisma, sell, stockOf } from "./helpers";

const status = (code: number) => (e: unknown) => (e as { statusCode?: number }).statusCode === code;
const OLD_PHONE = { name: "iPhone 11 (Б/у)", salePrice: 14_000, price: 10_000, serial: "old-1", condition: "USED", batteryHealth: 80, defects: "Экранда сызык" };

test("trade-in: the old phone pays part of the laptop, joins the stock as a used unit, revenue stays whole", async () => {
  const shop = await newShop({ trackSerials: true });
  await openShift(shop.businessId, shop.ownerId, 0);
  const laptop = await newProduct(shop, { quantity: 2, purchasePrice: 40_000, salePrice: 45_000 });

  const sale = await sell(shop, [{ productId: laptop.id, quantity: 1 }], { tradeIn: OLD_PHONE });

  // The sale is still worth 45 000 (that is the revenue); 10 000 of it came as a phone.
  assert.equal(sale.total, 45_000);
  assert.deepEqual(sale.tradeIn && { amount: sale.tradeIn.amount, name: sale.tradeIn.productName, serial: sale.tradeIn.serial }, {
    amount: 10_000,
    name: "iPhone 11 (Б/у)",
    serial: "OLD-1",
  });
  assert.equal(sale.paid, 35_000);

  const phone = await prisma.product.findFirstOrThrow({ where: { businessId: shop.businessId, name: "iPhone 11 (Б/у)" } });
  assert.equal(Number(phone.purchasePrice), 10_000, "what we paid for it is its cost");
  assert.equal(Number(phone.salePrice), 14_000);
  assert.equal(phone.requiresSerial, true);
  assert.equal((await stockOf(phone.id)).total, 1);
  const unit = await prisma.productSerial.findFirstOrThrow({ where: { businessId: shop.businessId, serial: "OLD-1" } });
  assert.deepEqual([unit.productId, unit.status, unit.condition, unit.batteryHealth, unit.defects], [phone.id, "IN_STOCK", "USED", 80, "Экранда сызык"]);
  const move = await prisma.stockMovement.findFirstOrThrow({ where: { productId: phone.id } });
  assert.deepEqual([move.type, Number(move.quantity), Number(move.purchasePrice), move.saleId], ["IN", 1, 10_000, sale.id]);

  // Only the money that was paid is in the drawer.
  const shift = await getCurrentShift(shop.businessId, shop.ownerId);
  assert.equal(shift?.expectedCash, 35_000);
});

test("trade-in: on credit, the debt is what is left after the phone", async () => {
  const shop = await newShop();
  const customer = await newCustomer(shop);
  const laptop = await newProduct(shop, { quantity: 2, salePrice: 45_000 });
  const sale = await sell(shop, [{ productId: laptop.id, quantity: 1 }], {
    paymentMethod: "DEBT",
    customerId: customer.id,
    tradeIn: { ...OLD_PHONE, serial: undefined },
  });
  const debt = await prisma.debt.findUniqueOrThrow({ where: { saleId: sale.id } });
  assert.equal(Number(debt.totalAmount), 35_000);
});

test("trade-in: into an existing product; a unit we once sold comes back", async () => {
  const shop = await newShop({ trackSerials: true });
  const phone = await newProduct(shop, { quantity: 1, serialNumbers: ["IM-9"] });
  const laptop = await newProduct(shop, { quantity: 3, salePrice: 45_000 });
  await sell(shop, [{ productId: phone.id, quantity: 1, serialNumbers: ["IM-9"] }]);
  assert.equal((await stockOf(phone.id)).total, 0);

  await sell(shop, [{ productId: laptop.id, quantity: 1 }], { tradeIn: { productId: phone.id, price: 5000, serial: "IM-9", condition: "USED" } });
  assert.equal((await stockOf(phone.id)).total, 1);
  const unit = await prisma.productSerial.findFirstOrThrow({ where: { businessId: shop.businessId, serial: "IM-9" } });
  assert.deepEqual([unit.status, unit.condition], ["IN_STOCK", "USED"]);
});

test("trade-in: refused when worth more than the purchase, when the unit is already in stock, or with nothing to name it", async () => {
  const shop = await newShop({ trackSerials: true });
  const laptop = await newProduct(shop, { quantity: 3, salePrice: 45_000 });
  await newProduct(shop, { quantity: 1, serialNumbers: ["HERE-1"] });
  await assert.rejects(sell(shop, [{ productId: laptop.id, quantity: 1 }], { tradeIn: { ...OLD_PHONE, price: 50_000 } }), status(400));
  await assert.rejects(sell(shop, [{ productId: laptop.id, quantity: 1 }], { tradeIn: { ...OLD_PHONE, serial: "HERE-1" } }), status(409));
  await assert.rejects(async () => sell(shop, [{ productId: laptop.id, quantity: 1 }], { tradeIn: { price: 100 } }));
  assert.equal((await stockOf(laptop.id)).total, 3, "nothing was sold");
});
