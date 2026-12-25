import { describe, expect, it } from "@jest/globals";
import { BadRequestException } from "@nestjs/common";
import { type Decimal, exact, sum } from "../../common/decimal.ts";
import type { SupplyType } from "../../generated/prisma/enums.ts";
import { apportion } from "../../common/document-calculation.ts";
import { calculatePurchase } from "./purchase-calculation.ts";

const line = (quantity: string, unitPrice: string, gstRate = "5", lineDiscountAmount = "0") => ({
  quantity: exact(quantity),
  unitPrice: exact(unitPrice),
  gstRate: exact(gstRate),
  lineDiscountAmount: exact(lineDiscountAmount),
});
interface Options {
  discount?: string;
  roundOff?: string;
  supplyType?: SupplyType;
}
const calculate = (
  lines: ReturnType<typeof line>[],
  { discount = "0", roundOff = "0", supplyType = "INTRA_STATE" }: Options = {},
) => calculatePurchase(supplyType, lines, exact(discount), exact(roundOff));
/** Amounts as text. */
const texts = (values: object) =>
  Object.fromEntries(Object.entries(values).map(([name, value]: [string, Decimal]) => [name, value.toFixed()]));
const refusal = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    const { code, errors } = (error as BadRequestException).getResponse() as {
      code: string;
      errors: { field: string }[];
    };
    return [code, errors[0]?.field];
  }
  return undefined;
};

describe("calculatePurchase", () => {
  it("follows the example of business-rules.md", () => {
    const { lines, totals } = calculate([line("10", "125", "5", "125")], { roundOff: "-0.26" });
    expect(texts(lines[0]!)).toEqual({
      grossAmount: "1250",
      invoiceDiscountShare: "0",
      taxableAmount: "1125",
      cgstAmount: "28.13",
      sgstAmount: "28.13",
      igstAmount: "0",
      lineTotal: "1181.26",
    });
    expect(texts(totals)).toEqual({
      subtotal: "1250",
      invoiceDiscountAmount: "0",
      discountAmount: "125",
      taxableAmount: "1125",
      cgstAmount: "28.13",
      sgstAmount: "28.13",
      igstAmount: "0",
      totalTax: "56.26",
      roundOff: "-0.26",
      grandTotal: "1181",
    });
  });

  it("charges only IGST between states", () => {
    const { totals } = calculate([line("10", "125", "5", "125")], { supplyType: "INTER_STATE" });
    expect(texts(totals)).toMatchObject({
      cgstAmount: "0",
      sgstAmount: "0",
      igstAmount: "56.25",
      grandTotal: "1181.25",
    });
  });

  it("rounds each line, not the total", () => {
    // 0.125 of each tax per line: three lines have 0.39, one line of the same goods 0.38.
    const three = calculate([line("1", "2.5", "10"), line("1", "2.5", "10"), line("1", "2.5", "10")]);
    expect(three.totals.cgstAmount.toFixed()).toBe("0.39");
    expect(calculate([line("3", "2.5", "10")]).totals.cgstAmount.toFixed()).toBe("0.38");
  });

  it("taxes what is left after both discounts, at the rate of each line", () => {
    const { lines, totals } = calculate([line("1", "100", "18", "10"), line("1", "60", "5")], { discount: "15" });
    expect(lines.map((l) => texts(l))).toMatchObject([
      { invoiceDiscountShare: "9", taxableAmount: "81", cgstAmount: "7.29", sgstAmount: "7.29", lineTotal: "95.58" },
      { invoiceDiscountShare: "6", taxableAmount: "54", cgstAmount: "1.35", sgstAmount: "1.35", lineTotal: "56.7" },
    ]);
    expect(texts(totals)).toMatchObject({
      subtotal: "160",
      discountAmount: "25",
      taxableAmount: "135",
      grandTotal: "152.28",
    });
  });

  it("accepts goods that are free or exempt from GST", () => {
    expect(texts(calculate([line("5", "0", "18")]).totals)).toMatchObject({ totalTax: "0", grandTotal: "0" });
    expect(texts(calculate([line("5", "10", "0")]).totals)).toMatchObject({ totalTax: "0", grandTotal: "50" });
    expect(texts(calculate([line("1", "10", "5", "10")]).totals)).toMatchObject({
      taxableAmount: "0",
      grandTotal: "0",
    });
  });

  it.each<[string, () => unknown, [string, string]]>([
    [
      "a line discount above the line",
      () => calculate([line("1", "10"), line("1", "10", "5", "10.01")]),
      ["DISCOUNT_TOO_HIGH", "items.1.discountAmount"],
    ],
    [
      "a bill discount above the bill",
      () => calculate([line("1", "10")], { discount: "10.01" }),
      ["DISCOUNT_TOO_HIGH", "invoiceDiscountAmount"],
    ],
    [
      "a round-off above 1.00",
      () => calculate([line("1", "10")], { roundOff: "1.01" }),
      ["ROUND_OFF_TOO_HIGH", "roundOff"],
    ],
    [
      "a round-off below -1.00",
      () => calculate([line("1", "10")], { roundOff: "-1.01" }),
      ["ROUND_OFF_TOO_HIGH", "roundOff"],
    ],
    [
      "a total below zero",
      () => calculate([line("1", "0.5", "0")], { roundOff: "-0.51" }),
      ["ROUND_OFF_TOO_HIGH", "roundOff"],
    ],
    [
      "a line too high to save",
      () => calculate([line("999999999999999", "99999999999999")]),
      ["AMOUNT_TOO_HIGH", "items.0.unitPrice"],
    ],
    [
      "a total too high to save",
      () => calculate([line("9999999", "999999999", "0"), line("9999999", "999999999", "0")]),
      ["AMOUNT_TOO_HIGH", "items"],
    ],
  ])("refuses %s", (_what, work, expected) => {
    expect(refusal(work)).toEqual(expected);
  });

  it("accepts a round-off of exactly 1.00", () => {
    expect(calculate([line("1", "10", "0")], { roundOff: "1.00" }).totals.grandTotal.toFixed()).toBe("11");
  });
});

describe("apportion", () => {
  const shares = (discount: string, ...amounts: string[]) =>
    apportion(exact(discount), amounts.map(exact)).map((part) => part.toFixed());

  it("gives the paise left over to the lines that lost most by rounding down", () => {
    expect(shares("10", "100", "100", "100")).toEqual(["3.34", "3.33", "3.33"]);
    expect(shares("0.02", "1", "1", "1")).toEqual(["0.01", "0.01", "0"]);
    expect(shares("1", "1", "5", "1")).toEqual(["0.14", "0.72", "0.14"]);
  });

  it("gives nothing to lines without an amount, and everything if the bill is free", () => {
    expect(shares("5", "0", "10")).toEqual(["0", "5"]);
    expect(shares("0", "0", "0")).toEqual(["0", "0"]);
    expect(shares("12.34", "10", "2.34")).toEqual(["10", "2.34"]);
  });

  it("always adds up, without a part above its line", () => {
    // A fixed series, so that a failure can be repeated.
    let seed = 7;
    const random = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
    for (let round = 0; round < 500; round++) {
      const amounts = Array.from({ length: 1 + random(12) }, () => exact(random(100_000)).dividedBy(100));
      const discount = sum(amounts).times(random(101)).dividedBy(100).toDecimalPlaces(2, 1);
      const parts = apportion(discount, amounts);
      expect(sum(parts).toFixed()).toBe(discount.toFixed());
      expect(parts.every((part, i) => !part.isNegative() && part.lessThanOrEqualTo(amounts[i]!))).toBe(true);
    }
  });
});
