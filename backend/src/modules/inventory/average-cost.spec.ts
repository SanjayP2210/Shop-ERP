import { describe, expect, it } from "@jest/globals";
import { exact } from "../../common/decimal.ts";
import { averageAfterReceipt } from "./average-cost.ts";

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
