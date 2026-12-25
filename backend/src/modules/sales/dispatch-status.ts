import { type Decimal, exact } from "../../common/decimal.ts";

export const DISPATCH_STATUSES = ["PENDING", "PARTIALLY_DISPATCHED", "FULLY_DISPATCHED"] as const;
export type DispatchState = (typeof DISPATCH_STATUSES)[number];

interface LineQuantities {
  quantity: Decimal;
  dispatchedQuantity: Decimal;
}

/** What of a line is still to be dispatched: its quantity less that of its active dispatches (AD-45). */
export const pendingQuantity = ({ quantity, dispatchedQuantity }: LineQuantities): Decimal =>
  exact(quantity).minus(dispatchedQuantity);

/** Of an invoice, from the quantities of each of its lines. */
export function dispatchStatus(items: readonly LineQuantities[]): DispatchState {
  if (items.every(({ dispatchedQuantity }) => dispatchedQuantity.isZero())) return "PENDING";
  return items.every((item) => pendingQuantity(item).isZero()) ? "FULLY_DISPATCHED" : "PARTIALLY_DISPATCHED";
}
