import { describe, expect, it } from "@jest/globals";
import { exact } from "../../common/decimal.ts";
import { averageAfterReceipt, averageAfterReversedReceipt } from "./average-cost.ts";

const average = (stock: [string, string], received: [string, string]) =>
  averageAfterReceipt(
    { quantity: exact(stock[0]), averageCost: exact(stock[1]) },
    { quantity: exact(received[0]), unitCost: exact(received[1]) },
  ).toFixed();

describe("averageAfterReceipt", () => {
  it.each<[string, [string, string], [string, string], string]>([
    ["is the first cost", ["0", "0"], ["10", "80"], "80"],
    ["ignores the old average once nothing is left", ["0", "55"], ["4", "80"], "80"],
    ["weighs by quantity", ["10", "80"], ["30", "100"], "95"],
    ["rounds half up to four digits", ["1", "1"], ["2", "2"], "1.6667"],
    ["falls with free goods", ["10", "80"], ["10", "0"], "40"],
    ["is exact for the largest values", ["999999999999999", "99999999999999.9999"], ["1", "0"], "99999999999999.8999"],
  ])("%s", (_what, stock, received, expected) => {
    expect(average(stock, received)).toBe(expected);
  });
});

describe("the average cost after a receipt is taken back", () => {
  const stock = (quantity: string, averageCost: string) => ({
    quantity: exact(quantity),
    averageCost: exact(averageCost),
  });
  const goods = (quantity: string, unitCost: string) => ({ quantity: exact(quantity), unitCost: exact(unitCost) });
  const after = (...values: Parameters<typeof averageAfterReversedReceipt>) =>
    averageAfterReversedReceipt(...values)?.toFixed();

  it("is what it would have been without the receipt", () => {
    // 10 at 80, and 10 entered at 800 instead of 80.
    const wrong = averageAfterReceipt(stock("10", "80"), goods("10", "800"));
    expect(wrong.toFixed()).toBe("440");
    expect(after(stock("20", "440"), goods("10", "800"))).toBe("80");
  });

  it("stays when nothing is left", () => {
    expect(after(stock("10", "440"), goods("10", "800"))).toBe("440");
  });

  it("takes a rest from rounding for zero", () => {
    // 1 free and 2 at 1.00 average 0.6667, which is worth 0.0001 more or less.
    expect(after(stock("3", "0.6666"), goods("2", "1"))).toBe("0");
  });

  it("is unknown when the goods have left at the cost that is corrected", () => {
    expect(after(stock("11", "145.4545"), goods("10", "800"))).toBeUndefined();
  });
});
