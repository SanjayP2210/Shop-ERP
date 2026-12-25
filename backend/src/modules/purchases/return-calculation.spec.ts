import { describe, expect, it } from "@jest/globals";
import { exact, sum } from "../../common/decimal.ts";
import { calculateReturn } from "./return-calculation.ts";

const original = {
  quantity: exact("3"),
  taxableAmount: exact("100"),
  cgstAmount: exact("2.5"),
  sgstAmount: exact("2.5"),
  igstAmount: exact("0"),
};
const credit = (before: string, quantity: string) => calculateReturn(original, exact(before), exact(quantity));

describe("calculateReturn", () => {
  it("credits the whole line for the whole quantity", () => {
    const { taxableAmount, cgstAmount, sgstAmount, igstAmount, lineTotal } = credit("0", "3");
    expect([taxableAmount, cgstAmount, sgstAmount, igstAmount, lineTotal].map((a) => a.toFixed())).toEqual([
      ...["100", "2.5", "2.5", "0", "105"],
    ]);
  });

  it("leaves no rest when a line goes back in parts", () => {
    const parts = [credit("0", "1"), credit("1", "1"), credit("2", "1")];
    expect(parts.map(({ taxableAmount }) => taxableAmount.toFixed())).toEqual(["33.33", "33.34", "33.33"]);
    expect(parts.map(({ cgstAmount }) => cgstAmount.toFixed())).toEqual(["0.83", "0.84", "0.83"]);
    expect(sum(parts.map(({ lineTotal }) => lineTotal)).toFixed()).toBe("105");
  });

  it("credits a fraction of a unit", () => {
    expect(credit("0", "0.001").taxableAmount.toFixed()).toBe("0.03");
    expect(credit("2.999", "0.001").taxableAmount.toFixed()).toBe("0.03");
  });
});
