import type { PaymentStatus } from "../generated/prisma/enums.ts";
import { type Decimal, exact } from "./decimal.ts";

/** A document, payment or opening balance with an amount that can be allocated. */
export interface Settleable {
  id: string;
  /** The customer or supplier. */
  partyId: string;
  /** Null for an opening balance. */
  number: string | null;
  date: Date;
  /** What is still owed, or what is left of a credit. */
  available: Decimal;
}

interface Amounts {
  grandTotal: Decimal;
  paidAmount: Decimal;
  creditedAmount: Decimal;
}

/** The amounts and the status of a confirmed document after more of it was settled, or less with negative amounts. */
export function settle({ grandTotal, ...before }: Amounts, paid: Decimal, credited: Decimal) {
  const paidAmount = exact(before.paidAmount).plus(paid);
  const creditedAmount = exact(before.creditedAmount).plus(credited);
  const outstandingAmount = exact(grandTotal).minus(paidAmount).minus(creditedAmount);
  if ([paidAmount, creditedAmount, outstandingAmount].some((amount) => amount.isNegative())) {
    throw new Error("A document cannot be settled by less than nothing or by more than its total");
  }
  let paymentStatus: PaymentStatus = "PARTIALLY_PAID";
  if (outstandingAmount.isZero()) paymentStatus = "PAID";
  else if (paidAmount.plus(creditedAmount).isZero()) paymentStatus = "UNPAID";
  return { paidAmount, creditedAmount, outstandingAmount, paymentStatus };
}
