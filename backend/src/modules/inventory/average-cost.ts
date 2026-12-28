import { type Decimal, exact, toUnitCost } from "../../common/decimal.ts";

/**
 * Moving weighted average cost of a product after goods came in (OQ-13). Goods that leave do so at the
 * average and do not change it.
 *
 * @param stock All stock of the product before, in every batch.
 */
export function averageAfterReceipt(
  stock: { quantity: Decimal; averageCost: Decimal },
  received: { quantity: Decimal; unitCost: Decimal },
): Decimal {
  const value = exact(stock.quantity).times(stock.averageCost).plus(exact(received.quantity).times(received.unitCost));
  return toUnitCost(value.dividedBy(exact(stock.quantity).plus(received.quantity)));
}

/** Averages are rounded to 4 decimals, so the value of all stock can be off by this much for each unit. */
const ROUNDING = exact("0.0001");

/**
 * The average cost after a receipt is taken back at what its goods had cost, as if they had never come in. This is
 * the only way in which goods that leave change the average.
 *
 * Undefined if the stock is not worth that much any more, because goods have left at the cost to be corrected.
 *
 * @param stock All stock of the product before, in every batch.
 */
export function averageAfterReversedReceipt(
  stock: { quantity: Decimal; averageCost: Decimal },
  reversed: { quantity: Decimal; unitCost: Decimal },
): Decimal | undefined {
  const quantity = exact(stock.quantity).minus(reversed.quantity);
  if (quantity.isZero()) return exact(stock.averageCost);
  const value = exact(stock.quantity).times(stock.averageCost).minus(exact(reversed.quantity).times(reversed.unitCost));
  if (!value.isNegative()) return toUnitCost(value.dividedBy(quantity));
  return value.abs().greaterThan(ROUNDING.times(stock.quantity)) ? undefined : exact(0);
}
