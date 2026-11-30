import { test } from "node:test";
import assert from "node:assert/strict";
import { getSale } from "../../src/services/sale.service";
import { getDebt } from "../../src/services/debt.service";
import { getCurrentShift, openShift } from "../../src/services/shift.service";
import { createSaleSchema } from "../../src/validators/sale.validator";
import { dayKey } from "../../src/utils/dateRange";
import { newCustomer, newEmployee, newProduct, newShop, prisma, sell } from "./helpers";

test("surcharge: a laptop listed at 45 000 sold for 47 000 with setup; a seller may add it", async () => {
  const shop = await newShop();
  const cashier = await newEmployee(shop, "CASHIER");
  const laptop = await newProduct(shop, { quantity: 3, purchasePrice: 40_000, salePrice: 45_000 });

  const sale = await sell(shop, [{ productId: laptop.id, quantity: 1 }], { surcharge: 2000, surchargeNote: "Windows + сумка" }, { id: cashier, role: "CASHIER" });
  assert.equal(sale.subtotal, 45_000);
  assert.equal(sale.surcharge, 2000);
  assert.equal(sale.surchargeNote, "Windows + сумка");
  assert.equal(sale.total, 47_000);
  const row = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } });
  assert.equal(Number(row.total) - Number(row.costTotal), 7000, "the surcharge is profit");

  // With a discount on the same receipt both apply; no note is kept without a surcharge.
  const both = await sell(shop, [{ productId: laptop.id, quantity: 1 }], { discount: 1000, surcharge: 500, surchargeNote: "x" });
  assert.equal(both.total, 44_500);
  const plain = await sell(shop, [{ productId: laptop.id, quantity: 1 }], { surchargeNote: "эч нерсе" });
  assert.equal(plain.surchargeNote, null);
  assert.throws(() => createSaleSchema.parse({ items: [{ productId: "x", quantity: 1 }], paymentMethod: "CASH", surcharge: -5 }));
});

test("installment: down payment, 10% markup on the rest, 6 monthly payments, down payment in the till", async () => {
  const shop = await newShop();
  const customer = await newCustomer(shop, { name: "Рассрочка алуучу" });
  const phone = await newProduct(shop, { quantity: 2, purchasePrice: 38_000, salePrice: 45_000 });
  await openShift(shop.businessId, shop.ownerId, 0);

  const sale = await sell(shop, [{ productId: phone.id, quantity: 1 }], {
    paymentMethod: "DEBT",
    customerId: customer.id,
    installment: { months: 6, ratePercent: 10, downPayment: 5000, downPaymentMethod: "CASH" },
  });
  // 45 000 − 5 000 = 40 000 financed, +10% = 4 000 markup.
  assert.equal(sale.total, 49_000);
  assert.deepEqual(sale.installment && { ...sale.installment, firstDueDate: undefined }, {
    months: 6,
    ratePercent: 10,
    markup: 4000,
    downPayment: 5000,
    monthly: 7333,
    firstDueDate: undefined,
  });

  const debtRow = await prisma.debt.findUniqueOrThrow({ where: { saleId: sale.id } });
  const debt = await getDebt(shop.businessId, debtRow.id);
  assert.equal(debt.totalAmount, 49_000);
  assert.equal(debt.paidAmount, 5000);
  assert.equal(debt.remainingAmount, 44_000);
  assert.equal(debt.status, "PARTIAL");
  const plan = await prisma.debtInstallment.findMany({ where: { debtId: debtRow.id }, orderBy: { position: "asc" } });
  assert.equal(plan.length, 7, "down payment + 6 months");
  assert.equal(plan[0].dueDate, dayKey(new Date()));
  assert.deepEqual(plan.slice(1).map((p) => Number(p.amount)), [7333, 7333, 7333, 7333, 7333, 7335]);
  assert.equal(plan.reduce((s, p) => s + Number(p.amount), 0), 49_000);
  assert.ok(plan[1].dueDate > plan[0].dueDate);

  // Only the down payment is cash in the drawer today.
  const shift = await getCurrentShift(shop.businessId, shop.ownerId);
  assert.equal(shift?.breakdown.debtPaymentsCash, 5000);
  assert.equal(shift?.expectedCash, 5000);

  const detail = await getSale(shop.businessId, sale.id);
  assert.equal(detail.installment?.firstDueDate, plan[1].dueDate);
});

test("installment: no down payment, 0% rate; wrong inputs are refused", async () => {
  const shop = await newShop();
  const customer = await newCustomer(shop);
  const p = await newProduct(shop, { quantity: 5, salePrice: 12_000 });

  const sale = await sell(shop, [{ productId: p.id, quantity: 1 }], { paymentMethod: "DEBT", customerId: customer.id, installment: { months: 3 } });
  assert.equal(sale.total, 12_000);
  const debt = await prisma.debt.findUniqueOrThrow({ where: { saleId: sale.id }, include: { installments: true, payments: true } });
  assert.equal(debt.status, "OPEN");
  assert.equal(debt.installments.length, 3);
  assert.equal(debt.payments.length, 0);

  await assert.rejects(
    sell(shop, [{ productId: p.id, quantity: 1 }], { paymentMethod: "DEBT", customerId: customer.id, installment: { months: 3, downPayment: 12_000 } }),
    /Алгачкы төлөм/,
  );
  assert.throws(() => createSaleSchema.parse({ items: [{ productId: "x", quantity: 1 }], paymentMethod: "CASH", installment: { months: 3 } }), /карыз катары/);
  assert.throws(() => createSaleSchema.parse({ items: [{ productId: "x", quantity: 1 }], paymentMethod: "DEBT", installment: { months: 3 } }), /кардарды/);
  assert.throws(() => createSaleSchema.parse({ items: [{ productId: "x", quantity: 1 }], paymentMethod: "DEBT", customerId: "c", installment: { months: 1 } }), /Кеминде 2/);
  await assert.rejects(
    sell(shop, [{ productId: p.id, quantity: 1 }], { paymentMethod: "DEBT", customerId: customer.id, installment: { months: 3, firstDueDate: dayKey(new Date()) } }),
    /бүгүндөн кийин/,
  );
});
