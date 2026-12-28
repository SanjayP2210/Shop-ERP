import { describe, expect, it } from "@jest/globals";
import { BadRequestException } from "@nestjs/common";
import { type Decimal, exact } from "../../common/decimal.ts";
import type { SupplyType } from "../../generated/prisma/enums.ts";
import { dispatchStatus, pendingQuantity } from "./dispatch-status.ts";
import { returnRoundOff } from "./return-round-off.ts";
import { calculateSale, exceedsMrp, isExceptionalDiscount, onPriceBasis } from "./sales-calculation.ts";

const line = (quantity: string, unitPrice: string, gstRate = "18", values: Partial<Record<string, string>> = {}) => ({
  quantity: exact(quantity),
  unitPrice: exact(unitPrice),
  listPrice: exact(values.listPrice ?? unitPrice),
  lineDiscountAmount: exact(values.discount ?? "0"),
  gstRate: exact(gstRate),
  listGstRate: exact(values.listGstRate ?? gstRate),
});

const text = (amounts: object) =>
  Object.fromEntries(Object.entries(amounts).map(([name, value]: [string, Decimal]) => [name, value.toFixed()]));

const sale = (
  items: ReturnType<typeof line>[],
  {
    inclusive = true,
    supplyType = "INTRA_STATE",
    invoiceDiscount = "0",
  }: { inclusive?: boolean; supplyType?: SupplyType; invoiceDiscount?: string } = {},
) => calculateSale(supplyType, inclusive, items, exact(invoiceDiscount));

const percent = (...args: Parameters<typeof sale>) => sale(...args).totals.effectiveDiscountPercent.toFixed();

describe("sale amounts", () => {
  it("takes the GST out of a price that includes it", () => {
    const { lines, totals } = sale([line("1", "118")]);
    expect(text(lines[0]!)).toMatchObject({ taxableAmount: "100", cgstAmount: "9", sgstAmount: "9", lineTotal: "118" });
    expect(text(totals)).toMatchObject({ taxableAmount: "100", totalTax: "18", roundOff: "0", grandTotal: "118" });
  });

  it("adds the GST to a price without it", () => {
    const { totals } = sale([line("1", "100")], { inclusive: false });
    expect(text(totals)).toMatchObject({ taxableAmount: "100", cgstAmount: "9", sgstAmount: "9", grandTotal: "118" });
  });

  it("charges IGST in another state", () => {
    const { totals } = sale([line("1", "118")], { supplyType: "INTER_STATE" });
    expect(text(totals)).toMatchObject({ igstAmount: "18", cgstAmount: "0", sgstAmount: "0", taxableAmount: "100" });
  });

  it("charges nothing on goods without GST", () => {
    const { totals } = sale([line("2.5", "33.33", "0")]);
    expect(text(totals)).toMatchObject({ taxableAmount: "83.33", totalTax: "0", grandTotal: "83", roundOff: "-0.33" });
  });

  it("rounds each tax half up on its line, and takes the rest as the taxable value", () => {
    // 100 x 2.5 / 105 = 2.3809..., twice.
    const { lines } = sale([line("1", "100", "5")]);
    expect(text(lines[0]!)).toMatchObject({ cgstAmount: "2.38", sgstAmount: "2.38", taxableAmount: "95.24" });
  });

  it.each([
    ["100.49", "100", "-0.49"],
    ["100.50", "101", "0.5"],
    ["100.51", "101", "0.49"],
  ])("rounds only the total of %s to whole rupees, half up", (price, grandTotal, roundOff) => {
    const { lines, totals } = sale([line("1", price, "0")]);
    expect(lines[0]!.lineTotal.toFixed(2)).toBe(exact(price).toFixed(2));
    expect(text(totals)).toMatchObject({ grandTotal, roundOff });
  });

  it("does not round the lines to rupees", () => {
    const { totals } = sale([line("1", "10.40", "0"), line("1", "10.40", "0")]);
    expect(text(totals)).toMatchObject({ grandTotal: "21", roundOff: "0.2" });
  });

  it("divides the invoice discount over the lines before tax is taken out", () => {
    const { lines, totals } = sale([line("1", "100"), line("1", "200")], { invoiceDiscount: "10" });
    expect(lines.map((l) => l.invoiceDiscountShare.toFixed())).toEqual(["3.33", "6.67"]);
    expect(lines.map((l) => l.lineTotal.toFixed())).toEqual(["96.67", "193.33"]);
    expect(totals.grandTotal.toFixed()).toBe("290");
  });

  it("calculates decimal quantities and four decimals of a price exactly", () => {
    const { lines } = sale([line("0.125", "99.9999", "0")]);
    expect(lines[0]!.grossAmount.toFixed()).toBe("12.5");
  });

  it.each<[string, Parameters<typeof sale>, string]>([
    ["above its line", [[line("1", "10", "18", { discount: "11" })]], "items.0.discountAmount"],
    ["above the invoice", [[line("1", "10")], { invoiceDiscount: "11" }], "invoiceDiscountAmount"],
  ])("refuses a discount %s", (_name, args, field) => {
    expect(() => sale(...args)).toThrow(BadRequestException);
    expect(() => sale(...args)).toThrow(
      expect.objectContaining({ response: expect.objectContaining({ errors: [expect.objectContaining({ field })] }) }),
    );
  });
});

describe("the discount of a sale", () => {
  it("is nothing at the list price", () => {
    expect(percent([line("3", "33.33")])).toBe("0");
  });

  it.each([
    ["with GST", true],
    ["without GST", false],
  ])("of exactly 5 percent is standard, for prices %s", (_name, inclusive) => {
    // 95 / 1.18 does not divide evenly, and must not become 5.0001 percent.
    const { totals } = sale([line("1", "95", "18", { listPrice: "100" })], { inclusive });
    expect(totals.effectiveDiscountPercent.toFixed()).toBe("5");
    expect(isExceptionalDiscount(totals.effectiveDiscountPercent)).toBe(false);
  });

  it("above 5 percent is exceptional, by one paisa", () => {
    const { totals } = sale([line("1", "94.99", "18", { listPrice: "100" })]);
    expect(totals.effectiveDiscountPercent.toFixed()).toBe("5.01");
    expect(isExceptionalDiscount(totals.effectiveDiscountPercent)).toBe(true);
  });

  it("of exactly 5 percent on the invoice stays 5 with different tax rates", () => {
    const items = [line("1", "100", "18"), line("1", "33.33", "5"), line("1", "66.67", "0")];
    expect(percent(items, { invoiceDiscount: "10" })).toBe("5");
  });

  it("counts a lowered price, a line discount and the invoice discount together", () => {
    const items = [line("1", "98", "18", { listPrice: "100" }), line("1", "100", "18", { discount: "2" })];
    expect(percent(items)).toBe("2");
    expect(percent(items, { invoiceDiscount: "7" })).toBe("5.5");
  });

  it("is measured over the whole invoice, so splitting it over lines changes nothing", () => {
    const split = [1, 2, 3].map(() => line("1", "94", "18", { listPrice: "100" }));
    expect(percent(split)).toBe("6");
    expect(percent([line("1", "80", "18", { listPrice: "100" }), line("9", "100")])).toBe("2");
  });

  it("is nothing when the goods are sold above their list prices or have none", () => {
    expect(percent([line("1", "110", "18", { listPrice: "100" })])).toBe("0");
    expect(percent([line("1", "10", "18", { listPrice: "0" })])).toBe("0");
  });

  it("takes the GST of the product out of the list price, and that of the line out of its price", () => {
    // Both are 100.00 without GST, so nothing is given away.
    expect(percent([line("1", "105", "5", { listPrice: "118", listGstRate: "18" })])).toBe("0");
    // The customer pays the same, and the shop keeps more of it.
    expect(percent([line("1", "118", "5", { listPrice: "118", listGstRate: "18" })])).toBe("0");
    // 99.75 with 18% is 84.53 without GST, against 100.00. Only the prices with GST are 5 percent apart.
    expect(percent([line("1", "99.75", "18", { listPrice: "105", listGstRate: "5" })])).toBe("15.4662");
    // Prices without GST are compared as they are.
    const { totals } = sale([line("1", "95", "18", { listPrice: "100", listGstRate: "5" })], { inclusive: false });
    expect(totals.effectiveDiscountPercent.toFixed()).toBe("5");
  });

  it("is not hidden by goods that have no list price", () => {
    // 475 off a list value of 1000. The free-priced line neither offsets it nor counts towards the list value.
    const items = [line("1", "525", "18", { listPrice: "1000" }), line("1", "500", "18", { listPrice: "0" })];
    expect(percent(items)).toBe("47.5");
    // The whole invoice discount then counts against the goods that have a list price, at most 100 percent.
    const unpriced = [line("1", "100"), line("1", "900", "18", { listPrice: "0" })];
    expect(percent(unpriced, { invoiceDiscount: "20" })).toBe("20");
    expect(percent(unpriced, { invoiceDiscount: "500" })).toBe("100");
  });

  it("does not round down to 5 percent what is above it", () => {
    // 5.00004 percent off.
    const { totals } = sale([line("100", "949.9996", "0", { listPrice: "1000" })], { inclusive: true });
    expect(totals.effectiveDiscountPercent.toFixed()).toBe("5.0001");
    expect(isExceptionalDiscount(totals.effectiveDiscountPercent)).toBe(true);
  });
});

describe("a list price on the price basis of an invoice", () => {
  const converted = (price: string, from: boolean, to: boolean) =>
    onPriceBasis(exact(price), exact("18"), from, to).toFixed();

  it("is the selling price itself when the invoice has the basis of the business", () => {
    expect(converted("100.0001", true, true)).toBe("100.0001");
    expect(converted("100.0001", false, false)).toBe("100.0001");
  });

  it("takes GST out of, or adds it to, the price of the other basis", () => {
    expect(converted("118", true, false)).toBe("100");
    expect(converted("100", false, true)).toBe("118");
    expect(converted("100", true, false)).toBe("84.7458");
  });
});

describe("the MRP", () => {
  it.each<[string, string, boolean, boolean]>([
    ["a price with GST at the MRP", "118", true, false],
    ["a price with GST above it", "118.0001", true, true],
    ["a price without GST that reaches it with GST", "100", false, false],
    ["a price without GST that passes it with GST", "100.01", false, true],
  ])("compares %s", (_name, price, inclusive, above) => {
    expect(exceedsMrp(exact(price), exact("18"), inclusive, exact("118"))).toBe(above);
  });
});

describe("dispatch quantities", () => {
  const quantities = ([dispatchable, sent]: [string, string]) => ({
    dispatchableQuantity: exact(dispatchable),
    dispatchedQuantity: exact(sent),
  });
  const of = (...lines: [string, string][]) => dispatchStatus(lines.map(quantities));

  it("derives the status of an invoice from its lines", () => {
    expect(of(["2", "0"], ["1", "0"])).toBe("PENDING");
    expect(of(["2", "2"], ["1", "0"])).toBe("PARTIALLY_DISPATCHED");
    expect(of(["2", "1.999"])).toBe("PARTIALLY_DISPATCHED");
    expect(of(["2", "2"], ["1", "1"])).toBe("FULLY_DISPATCHED");
    expect(pendingQuantity(quantities(["2", "0.001"])).toFixed()).toBe("1.999");
  });
});

describe("the round-off of a credit note", () => {
  const roundOff = (invoice: string, credited: string, amount: string, completes: boolean) =>
    returnRoundOff(exact(invoice), exact(credited), exact(amount), completes).toFixed();

  it("is nothing while part of the invoice is still with the customer", () => {
    expect(roundOff("100", "0", "33.20", false)).toBe("0");
  });

  it("completes the invoice total with the last return", () => {
    expect(roundOff("100", "0", "99.60", true)).toBe("0.4");
    expect(roundOff("100", "66.40", "33.20", true)).toBe("0.4");
    expect(roundOff("101", "0", "101.45", true)).toBe("-0.45");
  });

  it("never makes a credit negative", () => {
    expect(roundOff("100", "100.20", "0.10", true)).toBe("-0.1");
  });

  it("keeps a return that is not the last within what is left of the total", () => {
    expect(roundOff("100", "0", "100.40", false)).toBe("-0.4");
    expect(roundOff("100", "99.80", "0.40", false)).toBe("-0.2");
    expect(roundOff("100", "100", "0.20", false)).toBe("-0.2");
  });
});
