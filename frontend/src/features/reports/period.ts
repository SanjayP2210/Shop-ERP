import { formatDate } from "@/lib/format";
import { type Period, dateOf, firstOfMonth, partsOf } from "@/lib/periods";
import { isBusinessDate } from "@/lib/validation";

export type { Period };

/** The filters of every report on some days. `view` is how its figures are divided. */
export const PERIOD_FILTERS = { dateFrom: isBusinessDate, dateTo: isBusinessDate, view: null };

/** The chosen days, or else this month. If only one end is chosen, the other is today or the first of that month. */
export function chosenPeriod({ dateFrom, dateTo }: { dateFrom?: string; dateTo?: string }, today: string): Period {
  const to = dateTo ?? today;
  return { from: dateFrom ?? firstOfMonth(to), to };
}

export const describePeriod = ({ from, to }: Period) =>
  from === to ? formatDate(from) : `${formatDate(from)} to ${formatDate(to)}`;

/** Every day of a period. */
export function daysOf({ from, to }: Period): string[] {
  const { year, month, day } = partsOf(from);
  const days: string[] = [];
  for (let date = from; date <= to; date = dateOf(year, month, day + days.length)) days.push(date);
  return days;
}

export type Interval = "day" | "month";

/** A day, or the days of a month that belong to the period. */
export interface Slot {
  /** `YYYY-MM-DD` or `YYYY-MM`, which every date in it starts with. */
  key: string;
  name: string;
  /** What fits under a column of a chart. */
  shortName: string;
  days: Period;
  /** The days, if they are only a part of the month. */
  note?: string;
}

const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat("en-IN", { ...options, timeZone: "UTC" });
  return (key: string) => formatter.format(new Date(key));
};
const shortDay = format({ day: "numeric", month: "short" });
const monthName = format({ month: "long", year: "numeric" });
const shortMonth = format({ month: "short", year: "2-digit" });

export const keyOf = (interval: Interval, date: string) => (interval === "day" ? date : date.slice(0, 7));

export function slotOf(interval: Interval, key: string, { from, to }: Period): Slot {
  if (interval === "day") return { key, name: formatDate(key), shortName: shortDay(key), days: { from: key, to: key } };
  const { year, month } = partsOf(key);
  const first = `${key}-01`;
  const last = dateOf(year, month + 1, 0);
  const days = { from: from > first ? from : first, to: to < last ? to : last };
  const isWhole = days.from === first && days.to === last;
  return {
    key,
    name: monthName(key),
    shortName: shortMonth(key).replace(" ", " ’"),
    days,
    ...(!isWhole && { note: describePeriod(days) }),
  };
}

/** Every day or month of a period, also those in which nothing happened. */
export const slotsOf = (interval: Interval, period: Period): Slot[] =>
  [...new Set(daysOf(period).map((day) => keyOf(interval, day)))].map((key) => slotOf(interval, key, period));

/** The most columns that a chart has room for. */
export const MOST_COLUMNS = 62;
/** How a period is divided until the user chooses something else. */
export const intervalFor = (period: Period): Interval => (daysOf(period).length > MOST_COLUMNS ? "month" : "day");
