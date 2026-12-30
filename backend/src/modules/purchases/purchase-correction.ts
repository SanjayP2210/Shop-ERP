import { type Decimal, ZERO, exact, toMoney, toUnitCost } from "../../common/decimal.ts";

/** The goods of one line of a bill, before or after a correction. */
export interface CostedGoods {
  quantity: Decimal;
  /** After discounts and without GST: what the goods cost. */
  taxableAmount: Decimal;
}

export interface LineCorrection {
  previousQuantity: Decimal;
  newQuantity: Decimal;
  previousUnitCost: Decimal;
  newUnitCost: Decimal;
  remainingQuantity: Decimal;
  /** What the line costs more, or less if negative. */
  costDifference: Decimal;
  /** The part of it that goods still in stock take. The rest belongs to goods that have left, and is posted nowhere. */
  stockAdjustment: Decimal;
  /** How much more all stock of the product is worth, not rounded to money. */
  stockValue: Decimal;
}

/** What one unit cost. The round-off of a bill is no cost of the goods (OQ-13). */
export const unitCostOf = ({ quantity, taxableAmount }: CostedGoods): Decimal =>
  toUnitCost(exact(taxableAmount).dividedBy(quantity));

/**
 * What a correction of a line does to the stock. Goods that were sold or used keep the cost they left with, and the
 * goods that are left get the corrected one.
 *
 * Undefined if more has left the stock than the corrected line brings.
 *
 * @param before Undefined for a line that is added.
 * @param after Undefined for a line that is taken off the bill.
 * @param remaining How many goods of the line are still in stock.
 * @param shortfall What goods that came back after an earlier correction carry too little, because they left before it.
 * It is negative if they carry too much.
 */
export function correctLine(
  before: CostedGoods | undefined,
  after: CostedGoods | undefined,
  remaining: Decimal,
  shortfall: Decimal = ZERO,
): LineCorrection | undefined {
  const [previousQuantity, newQuantity] = [exact(before?.quantity ?? 0), exact(after?.quantity ?? 0)];
  const previousUnitCost = before ? unitCostOf(before) : after ? unitCostOf(after) : ZERO;
  const newUnitCost = after ? unitCostOf(after) : previousUnitCost;
  const used = previousQuantity.minus(remaining);
  const left = newQuantity.minus(used);
  if (left.isNegative()) return undefined;

  const costDifference = exact(after?.taxableAmount ?? 0).minus(before?.taxableAmount ?? 0);
  // Nothing was there and nothing is added, so the difference is only recorded.
  const isHistoryOnly = remaining.isZero() && left.isZero();
  // If nothing has left, the stock takes the difference of the bill exactly, without the rounding of the unit costs.
  const change = used.isZero() ? costDifference : left.times(newUnitCost).minus(remaining.times(previousUnitCost));
  const stockValue = isHistoryOnly ? ZERO : change.plus(shortfall);
  return {
    previousQuantity,
    newQuantity,
    previousUnitCost,
    newUnitCost,
    remainingQuantity: exact(remaining),
    costDifference,
    // What the history says is what is posted.
    stockAdjustment: toMoney(stockValue),
    stockValue,
  };
}
