import { test } from "node:test";
import assert from "node:assert/strict";
import { trustFromDebts, type TrustDebt } from "../src/services/trust";

const TODAY = "2026-12-07";
const debt = (d: Partial<TrustDebt>): TrustDebt => ({ createdAt: "2026-09-01", dueDate: null, totalAmount: 1000, installments: [], payments: [], ...d });

test("trust: no credit history is NEW", () => {
  assert.equal(trustFromDebts([], TODAY).level, "NEW");
  // A debt not due yet says nothing either.
  assert.equal(trustFromDebts([debt({ createdAt: "2026-12-01", dueDate: "2026-12-20" })], TODAY).level, "NEW");
});

test("trust: paid by the due date every time is GOOD", () => {
  const t = trustFromDebts(
    [
      debt({ dueDate: "2026-09-10", payments: [{ day: "2026-09-09", amount: 1000 }] }),
      debt({ dueDate: "2026-10-10", payments: [{ day: "2026-10-12", amount: 1000 }] }), // 2 days is within grace
    ],
    TODAY,
  );
  assert.deepEqual({ level: t.level, checks: t.checks, onTime: t.onTime, late: t.late }, { level: "GOOD", checks: 2, onTime: 2, late: 0 });
});

test("trust: late now and then is WATCH, with the average delay of the late ones", () => {
  const t = trustFromDebts(
    [
      debt({ dueDate: "2026-09-10", payments: [{ day: "2026-09-10", amount: 1000 }] }),
      debt({ dueDate: "2026-09-20", payments: [{ day: "2026-09-25", amount: 1000 }] }),
      debt({ dueDate: "2026-10-01", payments: [{ day: "2026-10-01", amount: 1000 }] }),
    ],
    TODAY,
  );
  assert.equal(t.level, "WATCH");
  assert.equal(t.late, 1);
  assert.equal(t.avgDelayDays, 5);
});

test("trust: late on most payments, or long overdue right now, is RISKY", () => {
  const mostlyLate = trustFromDebts(
    [
      debt({ dueDate: "2026-09-10", payments: [{ day: "2026-09-30", amount: 1000 }] }),
      debt({ dueDate: "2026-10-10", payments: [{ day: "2026-10-30", amount: 1000 }] }),
      debt({ dueDate: "2026-11-01", payments: [{ day: "2026-11-01", amount: 1000 }] }),
    ],
    TODAY,
  );
  assert.equal(mostlyLate.level, "RISKY");
  assert.equal(mostlyLate.avgDelayDays, 20);

  const overdue = trustFromDebts([debt({ dueDate: "2026-10-01", payments: [{ day: "2026-10-05", amount: 300 }] })], TODAY);
  assert.equal(overdue.level, "RISKY");
  assert.equal(overdue.overdueDays, 67);
  assert.equal(overdue.overdueAmount, 700);
});

test("trust: each installment is its own check; partial payments count when they add up", () => {
  const t = trustFromDebts(
    [
      debt({
        totalAmount: 3000,
        installments: [
          { dueDate: "2026-09-10", amount: 1000 },
          { dueDate: "2026-10-10", amount: 1000 },
          { dueDate: "2026-11-10", amount: 1000 },
        ],
        payments: [
          { day: "2026-09-05", amount: 600 },
          { day: "2026-09-10", amount: 400 }, // first installment met on the day
          { day: "2026-10-20", amount: 1000 }, // second 10 days late
          { day: "2026-11-09", amount: 1000 },
        ],
      }),
    ],
    TODAY,
  );
  assert.deepEqual({ checks: t.checks, onTime: t.onTime, late: t.late, maxDelayDays: t.maxDelayDays }, { checks: 3, onTime: 2, late: 1, maxDelayDays: 10 });
});

test("trust: a debt with no date is due 30 days after it was taken", () => {
  const t = trustFromDebts([debt({ createdAt: "2026-09-01", payments: [{ day: "2026-10-11", amount: 1000 }] })], TODAY);
  assert.equal(t.late, 1);
  assert.equal(t.maxDelayDays, 10);
});
