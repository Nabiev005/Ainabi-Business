import { daysBetween } from "./installments";

/**
 * Customer trust score for credit (насыя): how this customer has paid their
 * debts before. Pure — `customerTrust` in debt.service feeds it from the DB.
 */

export interface TrustDebt {
  /** Day the debt was taken ("YYYY-MM-DD"). */
  createdAt: string;
  dueDate: string | null;
  totalAmount: number;
  installments: { dueDate: string; amount: number }[];
  payments: { day: string; amount: number }[];
}

export type TrustLevel = "NEW" | "GOOD" | "WATCH" | "RISKY";

export interface TrustScore {
  level: TrustLevel;
  /** Due dates that have come (each installment counts once). */
  checks: number;
  onTime: number;
  late: number;
  avgDelayDays: number;
  maxDelayDays: number;
  /** Unpaid and past due right now. */
  overdueAmount: number;
  overdueDays: number;
}

/** A payment this many days after the date still counts as on time. */
const GRACE_DAYS = 3;
/** A debt taken with no date is expected back within a month. */
const DEFAULT_TERM_DAYS = 30;

function addDays(day: string, days: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function trustFromDebts(debts: TrustDebt[], today: string): TrustScore {
  const delays: number[] = [];
  let checks = 0;
  let overdueAmount = 0;
  let overdueDays = 0;

  for (const debt of debts) {
    const plan = debt.installments.length
      ? [...debt.installments].sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      : [{ dueDate: debt.dueDate ?? addDays(debt.createdAt, DEFAULT_TERM_DAYS), amount: debt.totalAmount }];
    const payments = [...debt.payments].sort((a, b) => a.day.localeCompare(b.day));

    let dueSoFar = 0;
    for (const step of plan) {
      dueSoFar += step.amount;
      // The day the payments first covered everything due up to this step.
      let paid = 0;
      const coveredOn = payments.find((p) => (paid += p.amount) >= dueSoFar - 0.5)?.day;
      if (coveredOn) {
        checks++;
        delays.push(Math.max(0, daysBetween(step.dueDate, coveredOn)));
      } else if (step.dueDate < today) {
        checks++;
        const days = daysBetween(step.dueDate, today);
        delays.push(days);
        overdueDays = Math.max(overdueDays, days);
        const totalPaid = payments.reduce((s, p) => s + p.amount, 0);
        overdueAmount = Math.max(overdueAmount, dueSoFar - totalPaid);
      }
    }
  }

  const lateDelays = delays.filter((d) => d > GRACE_DAYS);
  const late = lateDelays.length;
  const level: TrustLevel =
    checks === 0
      ? "NEW"
      : overdueDays > 30 || (late >= 2 && late / checks >= 0.5)
        ? "RISKY"
        : late > 0
          ? "WATCH"
          : "GOOD";

  return {
    level,
    checks,
    onTime: checks - late,
    late,
    avgDelayDays: late ? Math.round(lateDelays.reduce((s, d) => s + d, 0) / late) : 0,
    maxDelayDays: late ? Math.max(...lateDelays) : 0,
    overdueAmount: Math.round(overdueAmount * 100) / 100,
    overdueDays,
  };
}
