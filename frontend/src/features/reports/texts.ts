import type { Entry } from "./api";
import type { Decimal } from "decimal.js";
import { formatCount, formatDate, formatMoney } from "@/lib/format";
import type { Period } from "./period";

/** A list with only the records behind a figure. */
export function linkTo(path: string, filters: Record<string, string | undefined>): string {
  const given = Object.entries(filters).filter((filter): filter is [string, string] => filter[1] !== undefined);
  return `${path}?${new URLSearchParams(given).toString()}`;
}

export const REPORTS_CRUMB = { label: "All reports", to: "/reports" };

export const plural = (count: number, noun: string) => `${formatCount(count)} ${noun}${count === 1 ? "" : "s"}`;
export const money = (value: Decimal) => formatMoney(value.toFixed(2));

/** `["sales-report", "By day"]` becomes `sales-report-by-day-2026-12-01-to-2026-12-27`. */
export const fileName = (parts: readonly (string | undefined)[], { from, to }: Period) =>
  [...parts.filter(Boolean), from, "to", to].join(" ").toLowerCase().replaceAll(" ", "-");

/** The same in words that can be sent with a file. Undefined if none was corrected. */
export function correctedText(bills: readonly Entry[]): string | undefined {
  const corrected = bills.filter(({ modifiedDate }) => modifiedDate);
  if (corrected.length === 0) return undefined;
  const names = corrected.map(({ number, modifiedDate }) => `${number} on ${formatDate(modifiedDate!)}`);
  return `Purchase bills of this period that were corrected later, and count with their corrected amounts: ${names.join(", ")}.`;
}
