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
