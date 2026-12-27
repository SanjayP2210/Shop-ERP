import type { Decimal } from "decimal.js";
import { Exact, sum } from "@/lib/amounts";
import type { Entry } from "./api";

export const totalOf = <Row>(rows: readonly Row[], amountOf: (row: Row) => string): Decimal =>
  sum(rows.map((row) => new Exact(amountOf(row))));

export function groupBy<Row>(rows: readonly Row[], keyOf: (row: Row) => string): Map<string, Row[]> {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

/** What bills come to, and what is left after their returns. */
export interface Totals {
  bills: number;
  billed: Decimal;
  returns: number;
  returned: Decimal;
  taxable: Decimal;
  tax: Decimal;
  net: Decimal;
}

export function totalsOf(bills: readonly Entry[], returns: readonly Entry[]): Totals {
  const less = (amountOf: (entry: Entry) => string) => totalOf(bills, amountOf).minus(totalOf(returns, amountOf));
  const billed = totalOf(bills, ({ grandTotal }) => grandTotal);
  const returned = totalOf(returns, ({ grandTotal }) => grandTotal);
  return {
    bills: bills.length,
    billed,
    returns: returns.length,
    returned,
    taxable: less(({ taxableAmount }) => taxableAmount),
    tax: less(({ totalTax }) => totalTax),
    net: billed.minus(returned),
  };
}

/** The same for each day, month or party. */
export function groupTotals(
  bills: readonly Entry[],
  returns: readonly Entry[],
  keyOf: (entry: Entry) => string,
): Map<string, Totals> {
  const billsOf = groupBy(bills, keyOf);
  const returnsOf = groupBy(returns, keyOf);
  const keys = new Set([...billsOf.keys(), ...returnsOf.keys()]);
  return new Map([...keys].map((key) => [key, totalsOf(billsOf.get(key) ?? [], returnsOf.get(key) ?? [])]));
}
