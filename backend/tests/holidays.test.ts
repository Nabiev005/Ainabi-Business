import { test } from "node:test";
import assert from "node:assert/strict";
import { holidayDate, nextHoliday } from "../src/services/holidays";

test("holidays: fixed ones fall on the same day every year", () => {
  assert.equal(holidayDate("NOORUZ", 2026), "2026-03-21");
  assert.equal(holidayDate("WOMEN", 2027), "2027-03-08");
  assert.equal(holidayDate("SCHOOL", 2026), "2026-09-01");
  assert.equal(holidayDate("NEW_YEAR", 2026), "2026-12-31");
});

test("holidays: Orozo and Kurman ait move with the moon", () => {
  assert.equal(holidayDate("OROZO_AIT", 2026), "2026-03-20");
  assert.equal(holidayDate("KURMAN_AIT", 2026), "2026-05-27");
  assert.equal(holidayDate("OROZO_AIT", 2027), "2027-03-10");
  assert.equal(holidayDate("KURMAN_AIT", 2040), null, "no date past the table");
});

test("holidays: the next one, how many days are left, and its date last year", () => {
  const ny = nextHoliday("2026-12-07");
  assert.deepEqual(ny, { key: "NEW_YEAR", date: "2026-12-31", inDays: 24, lastYear: "2025-12-31" });

  // On the day itself it is still "next" (0 days left).
  assert.equal(nextHoliday("2026-03-08")?.key, "WOMEN");
  assert.equal(nextHoliday("2026-03-08")?.inDays, 0);

  // Orozo ait 2026 (Mar 20) comes before Nooruz (Mar 21); last year it was Mar 30.
  assert.deepEqual(nextHoliday("2026-03-15"), { key: "OROZO_AIT", date: "2026-03-20", inDays: 5, lastYear: "2025-03-30" });
});
