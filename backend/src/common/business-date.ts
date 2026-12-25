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
