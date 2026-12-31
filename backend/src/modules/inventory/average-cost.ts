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
 * The average cost after the cost or the quantity of an earlier purchase was corrected. Goods that have left keep the
 * cost they left with, so only the value of what is still there changes.
 *
 * Undefined if the stock would be worth less than nothing, because goods have left at the cost to be corrected.
 *
 * @param stock All stock of the product before, in every batch.
 * @param change Of the quantity, and of the value of all stock.
 */
export function averageAfterCorrection(
  stock: { quantity: Decimal; averageCost: Decimal },
  change: { quantity: Decimal; value: Decimal },
): Decimal | undefined {
  const quantity = exact(stock.quantity).plus(change.quantity);
  if (quantity.isZero()) return exact(stock.averageCost);
  const value = exact(stock.quantity).times(stock.averageCost).plus(change.value);
  if (!value.isNegative()) return toUnitCost(value.dividedBy(quantity));
  return value.abs().greaterThan(ROUNDING.times(stock.quantity)) ? undefined : exact(0);
}
