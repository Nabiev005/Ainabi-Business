import { daysBetween } from "./installments";

/**
 * Gift-buying holidays in Kyrgyzstan, for the CRM's "get ready" card.
 * Pure: dates are "YYYY-MM-DD".
 */

export type HolidayKey = "NEW_YEAR" | "DEFENDERS" | "WOMEN" | "NOORUZ" | "OROZO_AIT" | "KURMAN_AIT" | "SCHOOL";

const FIXED: Partial<Record<HolidayKey, string>> = {
  NEW_YEAR: "12-31",
  DEFENDERS: "02-23",
  WOMEN: "03-08",
  NOORUZ: "03-21",
  SCHOOL: "09-01",
};

// Orozo ait (Eid al-Fitr) and Kurman ait (Eid al-Adha) follow the lunar
// calendar. Expected dates; the Muftiyat announces the exact day (±1).
const LUNAR: Record<"OROZO_AIT" | "KURMAN_AIT", Record<number, string>> = {
  OROZO_AIT: { 2024: "04-10", 2025: "03-30", 2026: "03-20", 2027: "03-10", 2028: "02-27", 2029: "02-15", 2030: "02-05", 2031: "01-25" },
  KURMAN_AIT: { 2024: "06-16", 2025: "06-06", 2026: "05-27", 2027: "05-16", 2028: "05-05", 2029: "04-24", 2030: "04-13", 2031: "04-02" },
};

export const HOLIDAY_KEYS: HolidayKey[] = ["NEW_YEAR", "DEFENDERS", "WOMEN", "NOORUZ", "OROZO_AIT", "KURMAN_AIT", "SCHOOL"];

export function holidayDate(key: HolidayKey, year: number): string | null {
  const md = key === "OROZO_AIT" || key === "KURMAN_AIT" ? LUNAR[key][year] : FIXED[key];
  return md ? `${year}-${md}` : null;
}

export interface UpcomingHoliday {
  key: HolidayKey;
  date: string;
  inDays: number;
  /** The same holiday a year before — what people bought then. */
  lastYear: string | null;
}

/** The nearest holiday from `today` on (today itself counts). */
export function nextHoliday(today: string): UpcomingHoliday | null {
  const year = Number(today.slice(0, 4));
  let best: UpcomingHoliday | null = null;
  for (const y of [year, year + 1]) {
    for (const key of HOLIDAY_KEYS) {
      const date = holidayDate(key, y);
      if (!date || date < today) continue;
      if (!best || date < best.date) best = { key, date, inDays: daysBetween(today, date), lastYear: holidayDate(key, y - 1) };
    }
  }
  return best;
}
