/** Some days, both included, as `YYYY-MM-DD`. */
export interface Period {
  from: string;
  to: string;
}

/** Months count from 0, and day 0 is the last one of the month before. A day may be outside its month. */
export const dateOf = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
export const partsOf = (date: string) => {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  return { year, month: month - 1, day };
};
export const firstOfMonth = (date: string) => `${date.slice(0, 7)}-01`;
/** From April to March, as in backend/src/modules/settings/financial-year.ts. */
const financialYearOf = (date: string) => Number(date.slice(0, 4)) - (date.slice(5) < "04-01" ? 1 : 0);

/** The financial year of a date as its documents name it, for example `2026-27`. */
export function financialYearName(date: string): string {
  const year = financialYearOf(date);
  return `${year}-${String((year + 1) % 100).padStart(2, "0")}`;
}

const daysBefore = (date: string, days: number) => {
  const { year, month, day } = partsOf(date);
  return dateOf(year, month, day - days);
};

/**
 * What one click chooses, from today in the time zone of the business. These are dates without a time, so no time zone
 * can move them. A period that is not over ends today, because no document has a later date.
 */
export const PRESETS: readonly { value: string; label: string; periodOf: (today: string) => Period }[] = [
  { value: "today", label: "Today", periodOf: (today) => ({ from: today, to: today }) },
  {
    value: "yesterday",
    label: "Yesterday",
    periodOf: (today) => ({ from: daysBefore(today, 1), to: daysBefore(today, 1) }),
  },
  { value: "last-7-days", label: "Last 7 days", periodOf: (today) => ({ from: daysBefore(today, 6), to: today }) },
  { value: "last-15-days", label: "Last 15 days", periodOf: (today) => ({ from: daysBefore(today, 14), to: today }) },
  { value: "this-month", label: "This month", periodOf: (today) => ({ from: firstOfMonth(today), to: today }) },
  {
    value: "last-month",
    label: "Last month",
    periodOf: (today) => {
      const { year, month } = partsOf(today);
      return { from: dateOf(year, month - 1, 1), to: dateOf(year, month, 0) };
    },
  },
  {
    value: "this-year",
    label: "This financial year",
    periodOf: (today) => ({ from: `${financialYearOf(today)}-04-01`, to: today }),
  },
  {
    value: "last-year",
    label: "Last financial year",
    periodOf: (today) => {
      const year = financialYearOf(today);
      return { from: `${year - 1}-04-01`, to: `${year}-03-31` };
    },
  },
];

/** Whether the first day is after the last one. Without one of them, it cannot be. */
export const isReversed = (from: string | undefined, to: string | undefined) =>
  from !== undefined && to !== undefined && from > to;
