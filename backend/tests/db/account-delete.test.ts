import { test } from "node:test";
import assert from "node:assert/strict";
import { deleteBusinessAccount } from "../../src/services/accountDeletion.service";
import { newCustomer, newEmployee, newProduct, newShop, prisma, sell, Shop } from "./helpers";

/** A shop with something in every table that points at its goods, people or sales. */
async function busyShop() {
  const shop = await newShop({ trackSerials: true });
  const b = shop.businessId;
  const cashier = await newEmployee(shop, "CASHIER");
  const customer = await newCustomer(shop);
  const category = await prisma.category.create({ data: { businessId: b, name: "Ноутбуктар" } });
  const laptop = await newProduct(shop, { quantity: 5, categoryId: category.id, serialNumbers: ["SN-1"] });
  const bag = await newProduct(shop, { quantity: 5 });
  const [from, to] = await Promise.all([
    prisma.location.create({ data: { businessId: b, name: "Склад" } }),
    prisma.location.create({ data: { businessId: b, name: "Дүкөн" } }),
  ]);

  const sale = await sell(shop, [{ productId: laptop.id, quantity: 1, serialNumbers: ["SN-1"] }, { productId: bag.id, quantity: 1, kitOf: 0 }], {
    paymentMethod: "DEBT",
    customerId: customer.id,
  });
  const saleItem = await prisma.saleItem.findFirstOrThrow({ where: { saleId: sale.id, productId: laptop.id } });
  const ret = await prisma.saleReturn.create({
    data: { businessId: b, saleId: sale.id, employeeId: cashier, total: 0, costTotal: 0, refundMethod: "CASH" },
  });
  await prisma.saleReturnItem.create({ data: { returnId: ret.id, saleItemId: saleItem.id, productId: laptop.id, quantity: 0, total: 0, costTotal: 0 } });

  const supplier = await prisma.supplier.create({ data: { businessId: b, name: "Жеткирүүчү" } });
  await prisma.supplierDebt.create({ data: { businessId: b, supplierId: supplier.id, totalAmount: 100, remainingAmount: 100 } });
  const receipt = await prisma.purchaseReceipt.create({
    data: { businessId: b, number: 1, locationId: from.id, employeeId: cashier, total: 10, supplierId: supplier.id, customerId: customer.id },
  });
  await prisma.purchaseReceiptItem.create({ data: { receiptId: receipt.id, productId: bag.id, quantity: 1, purchasePrice: 10, total: 10 } });
  const count = await prisma.inventoryCount.create({ data: { businessId: b, number: 1, locationId: from.id, employeeId: cashier } });
  await prisma.inventoryCountItem.create({ data: { countId: count.id, productId: bag.id, expectedQty: 1, countedQty: 1, difference: 0, costPrice: 1 } });
  const transfer = await prisma.stockTransfer.create({ data: { businessId: b, fromLocationId: from.id, toLocationId: to.id, employeeId: cashier } });
  await prisma.stockTransferItem.create({ data: { transferId: transfer.id, productId: bag.id, quantity: 1 } });
  const reservation = await prisma.reservation.create({ data: { businessId: b, number: 1, locationId: from.id, employeeId: cashier } });
  await prisma.reservationItem.create({ data: { reservationId: reservation.id, productId: bag.id, quantity: 1 } });
  await prisma.repairOrder.create({ data: { businessId: b, number: 1, customerName: "Асан", device: "HP", problem: "Экран", employeeId: cashier } });
  await prisma.cashShift.create({ data: { businessId: b, employeeId: cashier, openingCash: 0 } });
  await prisma.expense.create({ data: { businessId: b, category: "OTHER", amount: 50, employeeId: cashier } });
  await prisma.task.create({ data: { businessId: b, title: "Тапшырма", assigneeId: cashier, createdById: shop.ownerId } });
  await prisma.stockMovement.create({ data: { businessId: b, productId: bag.id, type: "IN", quantity: 1, supplierId: supplier.id, employeeId: cashier } });
  return { shop, cashier, laptop };
}

async function adminUser() {
  return prisma.user.create({ data: { name: "Админ", email: `admin-${process.pid}-${Math.random()}@test.kg` } });
}

const ownerUserId = async (shop: Shop) => (await prisma.business.findUniqueOrThrow({ where: { id: shop.businessId } })).ownerId;

test("delete account: the business and everything in it goes, with its owner and staff logins", async () => {
  const { shop, cashier } = await busyShop();
  const admin = await adminUser();
  await prisma.subscriptionPayment.create({
    data: { businessId: shop.businessId, plan: "PRO", months: 1, amount: 1000, periodStart: new Date(), periodEnd: new Date(), recordedById: admin.id },
  });
  const ownerId = await ownerUserId(shop);
  const cashierUserId = (await prisma.employee.findUniqueOrThrow({ where: { id: cashier } })).userId;

  const result = await deleteBusinessAccount(admin.id, shop.businessId);

  assert.equal(result.deletedUsers, 2);
  assert.equal(await prisma.business.count({ where: { id: shop.businessId } }), 0);
  assert.equal(await prisma.product.count({ where: { businessId: shop.businessId } }), 0);
  assert.equal(await prisma.sale.count({ where: { businessId: shop.businessId } }), 0);
  assert.equal(await prisma.productSerial.count({ where: { businessId: shop.businessId } }), 0);
  assert.equal(await prisma.user.count({ where: { id: { in: [ownerId, cashierUserId] } } }), 0);
  assert.equal(await prisma.user.count({ where: { id: admin.id } }), 1, "the admin who recorded payments stays");
});

test("delete account: a person who also works in another business keeps their login", async () => {
  const { shop, cashier } = await busyShop();
  const other = await newShop();
  const cashierUserId = (await prisma.employee.findUniqueOrThrow({ where: { id: cashier } })).userId;
  await prisma.employee.create({ data: { userId: cashierUserId, businessId: other.businessId, role: "CASHIER" } });
  const otherProduct = await newProduct(other, { quantity: 2 });

  const result = await deleteBusinessAccount((await adminUser()).id, shop.businessId);

  assert.equal(result.deletedUsers, 1, "only the owner");
  assert.equal(await prisma.user.count({ where: { id: cashierUserId } }), 1);
  assert.equal(await prisma.product.count({ where: { id: otherProduct.id } }), 1, "the other business is untouched");
});

test("delete account: refused for the admin's own business and for an unknown one", async () => {
  const shop = await newShop();
  const ownerId = await ownerUserId(shop);
  await assert.rejects(deleteBusinessAccount(ownerId, shop.businessId), (e: { statusCode?: number }) => e.statusCode === 400);
  await assert.rejects(deleteBusinessAccount((await adminUser()).id, "nope"), (e: { statusCode?: number }) => e.statusCode === 404);
  assert.equal(await prisma.business.count({ where: { id: shop.businessId } }), 1);
});
