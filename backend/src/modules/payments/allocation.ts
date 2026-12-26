import { type Decimal, ZERO, exact, sum } from "../../common/decimal.ts";
import { conflict, invalid } from "../../common/errors.ts";
import type { Settleable } from "../../common/settlement.ts";
import type { PartyKind } from "../parties/index.ts";

/** What an allocation takes money from: a receipt or supplier payment, the credit of a return, or an old advance. */
export type SourceType = "PAYMENT" | "SALES_RETURN" | "PURCHASE_RETURN" | "OPENING_BALANCE";
/**
 * What it settles: an invoice, a purchase bill, an old debt or a refund. A refund names its credits when it is recorded.
 * It is owed again as far as one of them was a payment that was reversed since (AD-67).
 */
export type TargetType = "SALE" | "PURCHASE" | "PAYMENT" | "OPENING_BALANCE";

export interface Reference<T extends string = SourceType | TargetType> {
  type: T;
  id: string;
}

/** What users can choose for a customer or for a supplier. As a target, `PAYMENT` is a refund that is owed again. */
export const SOURCES = {
  customer: ["PAYMENT", "SALES_RETURN", "OPENING_BALANCE"],
  supplier: ["PAYMENT", "PURCHASE_RETURN", "OPENING_BALANCE"],
} as const satisfies Record<PartyKind, readonly SourceType[]>;
export const TARGETS = {
  customer: ["SALE", "OPENING_BALANCE", "PAYMENT"],
  supplier: ["PURCHASE", "OPENING_BALANCE", "PAYMENT"],
} as const satisfies Record<PartyKind, readonly TargetType[]>;

/** Every record that an allocation can name on either side. */
export const RECORD_TYPES = [
  "SALE",
  "PURCHASE",
  "SALES_RETURN",
  "PURCHASE_RETURN",
  "PAYMENT",
  "OPENING_BALANCE",
] as const satisfies readonly (SourceType | TargetType)[];

/** A reference with an amount, as a request sends it. */
export interface Part extends Reference {
  amount: string;
}

export const keyOf = ({ type, id }: Reference): string => `${type}/${id}`;

export const total = (parts: readonly Part[]): Decimal => sum(parts.map(({ amount }) => exact(amount)));

/** Names each record once, so that the limit of each is checked against all that is taken from it. */
export function assertDistinct(field: string, parts: readonly Part[]): void {
  const seen = new Set<string>();
  parts.forEach((part, index) => {
    if (seen.has(keyOf(part))) {
      throw invalid("ALLOCATION_REPEATED", `${field}.${index}.id`, "This is named more than once");
    }
    seen.add(keyOf(part));
  });
}

/**
 * Checks that every part names a record of this party, and does not take more than it has.
 *
 * @param locked The locked records by {@link keyOf}. Those that the business does not have are missing.
 */
export function assertAvailable(
  field: string,
  partyId: string,
  parts: readonly Part[],
  locked: ReadonlyMap<string, Settleable>,
): void {
  parts.forEach((part, index) => {
    const record = locked.get(keyOf(part));
    if (record?.partyId !== partyId) {
      const message = "There is no such record in effect for this customer or supplier";
      throw invalid("ALLOCATION_NOT_AVAILABLE", `${field}.${index}.id`, message);
    }
    if (exact(part.amount).greaterThan(record.available)) {
      const message = `Only ${exact(record.available).toFixed(2)} is left`;
      throw conflict("ALLOCATION_TOO_HIGH", `${field}.${index}.amount`, message);
    }
  });
}

/**
 * Checks that nothing is owed for the invoice or bill of each return that a refund pays out. The credit settles that
 * first (AD-48). It can be unpaid again after the return, for example after a bounced cheque.
 *
 * @param owed What is owed for the document of each return, by the ID of the return.
 */
export function assertNotOwed(parts: readonly Part[], owed: ReadonlyMap<string, Decimal>): void {
  parts.forEach((part, index) => {
    const due = owed.get(part.id);
    if (!due || due.isZero()) return;
    const message =
      `${exact(due).toFixed(2)} is still owed for the invoice or bill of this credit. ` +
      "Allocate the credit to it first. Only what is left then can be refunded";
    throw conflict("CREDIT_OWED", `credits.${index}.id`, message);
  });
}

/** The amounts by record, so that each record is changed once. */
export function byRecord<T extends Reference>(
  changes: readonly { record: T; amount: Decimal }[],
): { record: T; amount: Decimal }[] {
  const result = new Map<string, { record: T; amount: Decimal }>();
  for (const { record, amount } of changes) {
    const before = result.get(keyOf(record))?.amount ?? ZERO;
    result.set(keyOf(record), { record, amount: before.plus(amount) });
  }
  return [...result.values()];
}
