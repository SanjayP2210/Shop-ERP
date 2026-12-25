import { type Decimal, ZERO, exact } from "../../common/decimal.ts";

export const DISPATCH_STATUSES = ["PENDING", "PARTIALLY_DISPATCHED", "FULLY_DISPATCHED"] as const;
export type DispatchState = (typeof DISPATCH_STATUSES)[number];

interface LineQuantities {
  /** What can be dispatched in all: the invoiced quantity, less what came back without having been dispatched. */
  dispatchableQuantity: Decimal;
  /** By active dispatches. */
  dispatchedQuantity: Decimal;
}

/** An active dispatch or a confirmed return, for one line of its invoice. */
export interface LineEvent {
  type: "DISPATCH" | "RETURN";
  documentId: string;
  /** The date of the document. */
  date: Date;
  /** When the dispatch was created, or the draft of the return. */
  enteredAt: Date;
  /** Of the return. A dispatch counts as soon as it is entered. */
  confirmedAt: Date;
  quantity: Decimal;
}

/** What of a line is still to be dispatched (AD-45, AD-52). */
export const pendingQuantity = ({ dispatchableQuantity, dispatchedQuantity }: LineQuantities): Decimal =>
  exact(dispatchableQuantity).minus(dispatchedQuantity);

/**
 * By the dates of the documents, and on one day by when they were entered. The goods of a return came back at some time
 * between its draft and its confirmation, so the caller takes the one that is safe.
 */
const inOrder = (events: readonly LineEvent[], time: "enteredAt" | "confirmedAt"): LineEvent[] =>
  events.toSorted(
    (a, b) =>
      a.date.getTime() - b.date.getTime() ||
      a[time].getTime() - b[time].getTime() ||
      Number(a.type === "RETURN") - Number(b.type === "RETURN"),
  );

/**
 * What came back without having been dispatched, and what is dispatched. A return does not say whether its goods had
 * been dispatched. They are taken to have been, as far as the customer still had any then (AD-53).
 */
function follow(events: readonly LineEvent[], time: "enteredAt" | "confirmedAt") {
  let dispatched = ZERO;
  let returned = ZERO;
  let neverDispatched = ZERO;
  for (const { type, quantity } of inOrder(events, time)) {
    if (type === "DISPATCH") dispatched = dispatched.plus(quantity);
    else returned = returned.plus(quantity);
    neverDispatched = larger(neverDispatched, returned.minus(dispatched));
  }
  return { neverDispatched, dispatched };
}

/**
 * What of a line can be dispatched in all, from its documents (AD-52). Goods that came back without having been
 * dispatched never can be any more: the result never rises, not even when a dispatch is recorded late.
 */
export function dispatchableQuantity(
  line: { quantity: Decimal; dispatchableQuantity: Decimal },
  events: readonly LineEvent[],
): Decimal {
  const { neverDispatched, dispatched } = follow(events, "enteredAt");
  const left = smaller(exact(line.dispatchableQuantity), exact(line.quantity).minus(neverDispatched));
  // If a dispatch of the same day took more than that, some of the goods had been part of it.
  return larger(left, dispatched);
}

/** Whether the dates of the documents cannot all be right: more was dispatched than earlier returns had left. */
export function isContradictory(quantity: Decimal, events: readonly LineEvent[]): boolean {
  const { neverDispatched, dispatched } = follow(events, "confirmedAt");
  return neverDispatched.plus(dispatched).greaterThan(quantity);
}

/**
 * Whether goods of a dispatch may have come back. A return names the line, not the dispatch its goods left with, so
 * every return of the line after the dispatch counts (AD-53).
 */
export function mayBeReturned(dispatchId: string, events: readonly LineEvent[]): boolean {
  const ordered = inOrder(events, "confirmedAt");
  const lastReturn = ordered.findLastIndex(({ type }) => type === "RETURN");
  return lastReturn > ordered.findIndex(({ documentId }) => documentId === dispatchId);
}

/** Of an invoice, from the quantities of each of its lines. */
export function dispatchStatus(items: readonly LineQuantities[]): DispatchState {
  if (items.every(({ dispatchedQuantity }) => dispatchedQuantity.isZero())) return "PENDING";
  return items.every((item) => pendingQuantity(item).isZero()) ? "FULLY_DISPATCHED" : "PARTIALLY_DISPATCHED";
}

const smaller = (a: Decimal, b: Decimal): Decimal => (a.lessThan(b) ? a : b);
const larger = (a: Decimal, b: Decimal): Decimal => (a.greaterThan(b) ? a : b);
