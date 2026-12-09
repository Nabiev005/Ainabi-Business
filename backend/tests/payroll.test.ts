import { test } from "node:test";
import assert from "node:assert/strict";
import { payrollFor, type PayrollEmployee, type PayrollSale } from "../src/services/payroll";

const emp = (e: Partial<PayrollEmployee>): PayrollEmployee => ({
  id: "e1",
  name: "Асан",
  role: "CASHIER",
  commissionType: "NONE",
  commissionPercent: 0,
  baseSalary: 0,
  ...e,
});
const sale = (s: Partial<PayrollSale>): PayrollSale => ({ employeeId: "e1", total: 0, costTotal: 0, returnedTotal: 0, returnedCost: 0, ...s });

test("payroll: percent of sales, after returns, on top of the fixed salary", () => {
  const [row] = payrollFor(
    [emp({ commissionType: "SALES", commissionPercent: 2, baseSalary: 15_000 })],
    [sale({ total: 100_000, costTotal: 80_000 }), sale({ total: 50_000, costTotal: 40_000, returnedTotal: 10_000, returnedCost: 8_000 })],
  );
  assert.deepEqual(
    { count: row.salesCount, revenue: row.revenue, profit: row.profit, commission: row.commission, toPay: row.toPay },
    { count: 2, revenue: 140_000, profit: 28_000, commission: 2800, toPay: 17_800 },
  );
});

test("payroll: percent of profit; a loss earns nothing, not a negative", () => {
  const [good] = payrollFor([emp({ commissionType: "PROFIT", commissionPercent: 10 })], [sale({ total: 45_000, costTotal: 40_000 })]);
  assert.equal(good.commission, 500);
  const [loss] = payrollFor([emp({ commissionType: "PROFIT", commissionPercent: 10, baseSalary: 1000 })], [sale({ total: 30_000, costTotal: 40_000 })]);
  assert.equal(loss.profit, -10_000);
  assert.equal(loss.commission, 0);
  assert.equal(loss.toPay, 1000);
});

test("payroll: each employee gets only their own sales; no percent set means salary only", () => {
  const rows = payrollFor(
    [emp({ id: "a", name: "А", commissionType: "SALES", commissionPercent: 1 }), emp({ id: "b", name: "Б", baseSalary: 20_000 })],
    [sale({ employeeId: "a", total: 10_000 }), sale({ employeeId: "b", total: 99_999 }), sale({ employeeId: "gone", total: 5 })],
  );
  assert.deepEqual(
    rows.map((r) => [r.employeeId, r.revenue, r.commission, r.toPay]),
    [
      ["a", 10_000, 100, 100],
      ["b", 99_999, 0, 20_000],
    ],
  );
});

test("payroll: commission is whole som", () => {
  const [row] = payrollFor([emp({ commissionType: "SALES", commissionPercent: 1.5 })], [sale({ total: 12_345 })]);
  assert.equal(row.commission, 185);
});
