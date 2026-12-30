import type { Decimal } from "decimal.js";
import { formatCount, formatMoney } from "@/lib/format";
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
