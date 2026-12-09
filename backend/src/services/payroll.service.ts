import { prisma } from "../config/prisma";
import { ApiError } from "../utils/ApiError";
import { toNumber } from "../utils/money";
import { payrollFor } from "./payroll";

/** "2026-11" → local start of that month and of the next one. */
function monthRange(month: string) {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) throw ApiError.badRequest("Ай туура эмес.");
  const from = new Date(Number(m[1]), Number(m[2]) - 1, 1);
  const to = new Date(Number(m[1]), Number(m[2]), 1);
  return { from, to };
}

/** Who gets how much for `month`: salary + commission on that month's sales. */
export async function monthPayroll(businessId: string, month: string) {
  const { from, to } = monthRange(month);
  const [employees, sales] = await Promise.all([
    prisma.employee.findMany({ where: { businessId }, include: { user: { select: { name: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.sale.findMany({
      where: { businessId, status: "COMPLETED", createdAt: { gte: from, lt: to } },
      select: { id: true, employeeId: true, total: true, costTotal: true, returnedTotal: true },
    }),
  ]);
  const returned = await prisma.saleReturn.groupBy({
    by: ["saleId"],
    where: { businessId, saleId: { in: sales.map((s) => s.id) } },
    _sum: { costTotal: true },
  });
  const returnedCost = new Map(returned.map((r) => [r.saleId, toNumber(r._sum.costTotal ?? 0)]));

  // Inactive people stay in the list only if they sold this month.
  const sellers = new Set(sales.map((s) => s.employeeId));
  const rows = payrollFor(
    employees
      .filter((e) => e.status === "ACTIVE" || sellers.has(e.id))
      .map((e) => ({
        id: e.id,
        name: e.user.name,
        role: e.role,
        commissionType: e.commissionType,
        commissionPercent: toNumber(e.commissionPercent),
        baseSalary: toNumber(e.baseSalary),
      })),
    sales.map((s) => ({
      employeeId: s.employeeId,
      total: toNumber(s.total),
      costTotal: toNumber(s.costTotal),
      returnedTotal: toNumber(s.returnedTotal),
      returnedCost: returnedCost.get(s.id) ?? 0,
    })),
  );
  const sum = (k: "revenue" | "commission" | "baseSalary" | "toPay") => Math.round(rows.reduce((s, r) => s + r[k], 0) * 100) / 100;
  return { month, rows, totals: { revenue: sum("revenue"), commission: sum("commission"), baseSalary: sum("baseSalary"), toPay: sum("toPay") } };
}
