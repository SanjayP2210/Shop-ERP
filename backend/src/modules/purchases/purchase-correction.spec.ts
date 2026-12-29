import { describe, expect, it } from "@jest/globals";
import { exact } from "../../common/decimal.ts";
import { type CostedGoods, correctLine } from "./purchase-correction.ts";

const goods = (quantity: string, taxableAmount: string): CostedGoods => ({
  quantity: exact(quantity),
  taxableAmount: exact(taxableAmount),
});
const correct = (before: CostedGoods | undefined, after: CostedGoods | undefined, remaining: string) => {
  const line = correctLine(before, after, exact(remaining));
  return line && [line.costDifference, line.stockAdjustment, line.stockValue].map((value) => value.toFixed());
};
const HUNDRED = goods("100", "10000");

describe("what a corrected purchase line does to the stock", () => {
  it.each([
    // The example of the business owner: 100 at 100 become 100 at 110, and 60 are sold.
    ["part of the goods sold", HUNDRED, goods("100", "11000"), "40", ["1000", "400", "400"]],
    ["all goods left", HUNDRED, goods("100", "11000"), "100", ["1000", "1000", "1000"]],
    ["all goods sold", HUNDRED, goods("100", "11000"), "0", ["1000", "0", "0"]],
    ["a lower price", HUNDRED, goods("100", "9000"), "40", ["-1000", "-400", "-400"]],
    ["the same line", HUNDRED, HUNDRED, "40", ["0", "0", "0"]],
    ["fewer goods", HUNDRED, goods("90", "9000"), "40", ["-1000", "-1000", "-1000"]],
    // 20 more at the corrected cost, and 10 more for each of the 40.
    ["more goods at a higher price", HUNDRED, goods("120", "13200"), "40", ["3200", "2600", "2600"]],
    ["more goods after all were sold", HUNDRED, goods("110", "12100"), "0", ["2100", "1100", "1100"]],
    ["a line that is added", undefined, goods("5", "50"), "0", ["50", "50", "50"]],
    ["a line that is taken off", HUNDRED, undefined, "100", ["-10000", "-10000", "-10000"]],
  ])("with %s", (_what, before, after, remaining, expected) => {
    expect(correct(before, after, remaining)).toEqual(expected);
  });

  it("is refused if more was sold than the corrected line has", () => {
    expect(correct(HUNDRED, goods("59", "5900"), "40")).toBeUndefined();
    expect(correct(HUNDRED, goods("60", "6000"), "40")).toEqual(["-4000", "-4000", "-4000"]);
    expect(correct(HUNDRED, undefined, "99")).toBeUndefined();
  });

  it("leaves no paisa of rounding behind", () => {
    // 3 for 100.00 cost 33.3333 each.
    expect(correct(goods("3", "99.99"), goods("3", "100"), "3")).toEqual(["0.01", "0.01", "0.0099"]);
    expect(correct(goods("3", "99.99"), goods("3", "100"), "0")).toEqual(["0.01", "0", "0"]);
    expect(correct(goods("3", "90"), goods("3", "100"), "1")).toEqual(["10", "3.33", "3.3333"]);
  });
});
