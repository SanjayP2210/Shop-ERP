import type { Decimal } from "decimal.js";
import { parse, sum } from "@/lib/amounts";
import { formatMoney } from "@/lib/format";
import type { OpenDocument } from "./api";

/** What is typed for each document, by type and ID. */
export type Parts = Record<string, { document: OpenDocument; amount: string }>;

/** As many as the API takes in one request. */
const MAX_PARTS = 100;

export const keyOf = ({ type, id }: OpenDocument) => `${type}/${id}`;
const filled = (parts: Parts) => Object.values(parts).filter(({ amount }) => amount.trim() !== "");

const isValid = (text: string) => {
  const value = parse(text);
  return value !== undefined && value.greaterThan(0) && value.decimalPlaces() <= 2;
};

export function problemOf({ document, amount }: Parts[string]): string | undefined {
  if (!isValid(amount)) return "Enter an amount above 0, with at most 2 decimals";
  if (parse(amount)!.greaterThan(document.outstandingAmount)) {
    return `Only ${formatMoney(document.outstandingAmount)} is outstanding`;
  }
  return undefined;
}

export const allocatedOf = (parts: Parts): Decimal =>
  sum(filled(parts).flatMap(({ amount }) => (isValid(amount) ? [parse(amount)!] : [])));

/**
 * Why the allocations cannot be sent, or undefined. The API checks all of it again.
 *
 * @param limit What the payment or credit has, if that is a number already.
 */
export function partsProblem(parts: Parts, limit: string | undefined): string | undefined {
  const entered = filled(parts);
  if (entered.some((part) => problemOf(part))) return "Correct the amounts that are allocated";
  if (entered.length > MAX_PARTS) return `Allocate to at most ${MAX_PARTS} documents at once`;
  if (limit !== undefined && parse(limit) && allocatedOf(parts).greaterThan(limit)) {
    return `More is allocated than the ${formatMoney(limit)} that there is`;
  }
  return undefined;
}

export const targetsOf = (parts: Parts) =>
  filled(parts).map(({ document: { type, id }, amount }) => ({ type, id, amount: amount.trim() }));
