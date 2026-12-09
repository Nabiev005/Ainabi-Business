import { test } from "node:test";
import assert from "node:assert/strict";
import { monthPayroll } from "../../src/services/payroll.service";
import { updateEmployee } from "../../src/services/employee.service";
import { updateEmployeeSchema } from "../../src/validators/employee.validator";
import { newEmployee, newProduct, newShop, prisma, sell } from "./helpers";

test("payroll: a month's sales per seller, returns taken off, other months and shops left out", async () => {
  const shop = await newShop();
  const asan = await newEmployee(shop, "CASHIER");
  await updateEmployee(shop.businessId, asan, updateEmployeeSchema.parse({ commissionType: "PROFIT", commissionPercent: 10, baseSalary: 15_000 }));
  const p = await newProduct(shop, { quantity: 50, purchasePrice: 600, salePrice: 1000 });
  const seller = { id: asan, role: "CASHIER" as const };

  const inMonth = await sell(shop, [{ productId: p.id, quantity: 3 }], {}, seller);
  await prisma.sale.update({ where: { id: inMonth.id }, data: { createdAt: new Date("2026-11-10T08:00:00Z"), returnedTotal: 1000 } });
  await prisma.saleReturn.create({ data: { businessId: shop.businessId, saleId: inMonth.id, employeeId: asan, total: 1000, costTotal: 600, refundMethod: "CASH" } });
  const nextMonth = await sell(shop, [{ productId: p.id, quantity: 5 }], {}, seller);
  await prisma.sale.update({ where: { id: nextMonth.id }, data: { createdAt: new Date("2026-12-01T03:00:00Z") } });
  // The owner's own sale counts for the owner, not for Asan.
  const own = await sell(shop, [{ productId: p.id, quantity: 1 }]);
  await prisma.sale.update({ where: { id: own.id }, data: { createdAt: new Date("2026-11-15T08:00:00Z") } });

  const other = await newShop();
  const op = await newProduct(other, { quantity: 5, salePrice: 9999 });
  const otherSale = await sell(other, [{ productId: op.id, quantity: 1 }]);
  await prisma.sale.update({ where: { id: otherSale.id }, data: { createdAt: new Date("2026-11-15T08:00:00Z") } });

  const report = await monthPayroll(shop.businessId, "2026-11");
  const row = report.rows.find((r) => r.employeeId === asan)!;
  // 3 000 sold − 1 000 returned = 2 000; profit 2 000 − (1 800 − 600) = 800; 10% = 80.
  assert.deepEqual([row.salesCount, row.revenue, row.profit, row.commission, row.toPay], [1, 2000, 800, 80, 15_080]);
  const owner = report.rows.find((r) => r.employeeId === shop.ownerId)!;
  assert.equal(owner.revenue, 1000);
  assert.equal(report.totals.toPay, 15_080);
});

test("payroll: percent over 100 or a negative salary is refused", () => {
  assert.throws(() => updateEmployeeSchema.parse({ commissionPercent: 101 }));
  assert.throws(() => updateEmployeeSchema.parse({ baseSalary: -1 }));
  assert.throws(() => updateEmployeeSchema.parse({ commissionType: "BONUS" }));
});
