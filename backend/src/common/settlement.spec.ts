import { describe, expect, it } from "@jest/globals";
import { exact } from "./decimal.ts";
import { settle } from "./settlement.ts";

const settled = (total: string, paid: string, credited: string, more: string, moreCredit = "0") => {
  const amounts = { grandTotal: exact(total), paidAmount: exact(paid), creditedAmount: exact(credited) };
  const result = settle(amounts, exact(more), exact(moreCredit));
  return [result.paidAmount, result.creditedAmount, result.outstandingAmount, result.paymentStatus].map(String);
};

describe("settle", () => {
  it("derives the outstanding amount and the status", () => {
    expect(settled("100", "0", "0", "0")).toEqual(["0", "0", "100", "UNPAID"]);
    expect(settled("100", "0", "0", "99.99")).toEqual(["99.99", "0", "0.01", "PARTIALLY_PAID"]);
    expect(settled("100", "60", "15.5", "24.5")).toEqual(["84.5", "15.5", "0", "PAID"]);
    expect(settled("100", "0", "0", "0", "40")).toEqual(["0", "40", "60", "PARTIALLY_PAID"]);
  });

  it("takes a settlement back", () => {
    expect(settled("100", "100", "0", "-100")).toEqual(["0", "0", "100", "UNPAID"]);
    expect(settled("100", "60", "40", "-60")).toEqual(["0", "40", "60", "PARTIALLY_PAID"]);
  });

  it("stays exact where floating point does not", () => {
    expect(settled("0.3", "0.1", "0", "0.2")).toEqual(["0.3", "0", "0", "PAID"]);
    expect(settled("9999999999999999.99", "0", "0", "0.01")[2]).toBe("9999999999999999.98");
  });

  it("refuses to go below nothing or above the total", () => {
    expect(() => settled("100", "60", "0", "40.01")).toThrow();
    expect(() => settled("100", "60", "0", "-60.01")).toThrow();
    expect(() => settled("100", "60", "10", "0", "-10.01")).toThrow();
  });
});
