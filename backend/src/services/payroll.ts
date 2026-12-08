/**
 * Seller pay: a fixed monthly salary plus a percent of what they sold, or
 * of the profit on it. Pure — `payroll.service.ts` feeds it from the DB.
 */

export type CommissionType = "NONE" | "SALES" | "PROFIT";

export interface PayrollEmployee {
  id: string;
  name: string;
  role: string;
  commissionType: CommissionType;
  commissionPercent: number;
  baseSalary: number;
}

/** One sale made by `employeeId`, with what came back of it. */
export interface PayrollSale {
  employeeId: string;
  total: number;
  costTotal: number;
  returnedTotal: number;
  returnedCost: number;
}

export interface PayrollRow {
  employeeId: string;
  name: string;
  role: string;
  salesCount: number;
  /** Sold, less returns. */
  revenue: number;
  /** Revenue less the cost of what stayed sold. */
  profit: number;
  commissionType: CommissionType;
  commissionPercent: number;
  commission: number;
  baseSalary: number;
  toPay: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function payrollFor(employees: PayrollEmployee[], sales: PayrollSale[]): PayrollRow[] {
  return employees.map((e) => {
    const own = sales.filter((s) => s.employeeId === e.id);
    const revenue = round2(own.reduce((sum, s) => sum + s.total - s.returnedTotal, 0));
    const cost = own.reduce((sum, s) => sum + s.costTotal - s.returnedCost, 0);
    const profit = round2(revenue - cost);
    const base = e.commissionType === "SALES" ? revenue : e.commissionType === "PROFIT" ? Math.max(0, profit) : 0;
    const commission = Math.round((base * e.commissionPercent) / 100);
    return {
      employeeId: e.id,
      name: e.name,
      role: e.role,
      salesCount: own.length,
      revenue,
      profit,
      commissionType: e.commissionType,
      commissionPercent: e.commissionPercent,
      commission,
      baseSalary: e.baseSalary,
      toPay: round2(e.baseSalary + commission),
    };
  });
}
