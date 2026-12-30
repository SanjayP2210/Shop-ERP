import { describe, expect, it } from "@jest/globals";
import { exact } from "../../common/decimal.ts";
import { averageAfterCorrection, averageAfterReceipt } from "./average-cost.ts";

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

describe("the average cost after a purchase was corrected", () => {
  const after = (quantity: string, averageCost: string, change: string, value: string) =>
    averageAfterCorrection(
      { quantity: exact(quantity), averageCost: exact(averageCost) },
      { quantity: exact(change), value: exact(value) },
    )?.toFixed();

  it("spreads the value over all stock of the product", () => {
    // 40 of 100 are left, and each cost 10 more.
    expect(after("40", "100", "0", "400")).toBe("110");
    // With 60 others, which cost 100 as well.
    expect(after("100", "100", "0", "400")).toBe("104");
    expect(after("40", "100", "0", "-400")).toBe("90");
  });

  it("counts goods that are added or taken off", () => {
    expect(after("20", "440", "-10", "-8000")).toBe("80");
    expect(after("0", "0", "5", "50")).toBe("10");
  });

  it("stays when nothing is left", () => {
    expect(after("10", "440", "-10", "-8000")).toBe("440");
  });

  it("takes a rest from rounding for zero, and is unknown below that", () => {
    expect(after("3", "0.6666", "-2", "-2")).toBe("0");
    expect(after("11", "145.4545", "-10", "-8000")).toBeUndefined();
  });
});
