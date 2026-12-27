/** A calendar date as `YYYY-MM-DD`. It has no time and no time zone, and sorts as text. */
export type BusinessDate = string;

/** For a `date` column. Prisma takes the date in UTC. */
export const toDate = (date: BusinessDate): Date => new Date(`${date}T00:00:00.000Z`);

export const fromDate = (date: Date): BusinessDate => date.toISOString().slice(0, 10);

export function addDays(date: BusinessDate, days: number): BusinessDate {
  const result = toDate(date);
  result.setUTCDate(result.getUTCDate() + days);
  return fromDate(result);
}

/** The date in a business right now. */
export function today(timezone: string, now = new Date()): BusinessDate {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/**
 * The moment a day starts in a business. This is not midnight where the clocks are put forward at that time,
 * and the earlier of the two midnights where they are put back to it.
 */
export function startOfDay(timezone: string, date: BusinessDate): Date {
  const midnight = toDate(date).getTime();
  const DAY = 86_400_000;
  // The offsets before and after a change of the clocks. Without one, both are the same.
  const starts = [midnight - DAY, midnight + DAY].map((near) => midnight - offsetAt(timezone, near));
  const [first, last] = [Math.min(...starts), Math.max(...starts)];
  return new Date(today(timezone, new Date(first)) >= date ? first : last);
}

/** How far the clocks of a time zone are ahead of UTC at a moment, in milliseconds. */
function offsetAt(timezone: string, time: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    ...{ timeZone: timezone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric" },
    ...{ hour: "numeric", minute: "numeric", second: "numeric" },
  }).formatToParts(time);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const local = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
  return local - time;
}
