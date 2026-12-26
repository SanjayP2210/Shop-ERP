import { describe, expect, it } from "@jest/globals";
import { type BillDetails, gstOf } from "./expense-rules.ts";

const LOCAL: BillDetails = {
  amount: "118",
  billNumber: "E-1",
  billDate: "2026-12-01",
  payeeGstin: "24ABCDE1234F1Z5",
  taxableAmount: "100",
  cgstAmount: "9",
  sgstAmount: "9",
  igstAmount: "0",
};
const INTEGRATED = { cgstAmount: "0", sgstAmount: "0", igstAmount: "18" };

const outcome = (values: Partial<BillDetails>, base = LOCAL) => {
  try {
    const gst = gstOf({ ...base, ...values });
    return gst && Object.values(gst).map(String);
  } catch (error) {
    const { code, errors } = (error as { getResponse(): { code: string; errors: { field: string }[] } }).getResponse();
    return `${code} ${errors[0]!.field}`;
  }
};

describe("gstOf", () => {
  it.each<[string, Partial<BillDetails>, string[] | string]>([
    ["CGST and SGST", {}, ["100", "9", "9", "0", "0"]],
    ["IGST", INTEGRATED, ["100", "0", "0", "18", "0"]],
    ["a round-off up", { amount: "118.40", roundOff: "0.40" }, ["100", "9", "9", "0", "0.4"]],
    ["the highest round-off", { amount: "119", roundOff: "1" }, ["100", "9", "9", "0", "1"]],
    ["a round-off down", { amount: "117", roundOff: "-1.00" }, ["100", "9", "9", "0", "-1"]],
    [
      "amounts that floating point gets wrong",
      { amount: "0.30", taxableAmount: "0.1", cgstAmount: "0.1", sgstAmount: "0.1" },
      ["0.1", "0.1", "0.1", "0", "0"],
    ],
    ["a round-off that is too high", { amount: "119.01", roundOff: "1.01" }, "ROUND_OFF_TOO_HIGH roundOff"],
    ["a missing round-off", { amount: "118.40" }, "GST_TOTAL_MISMATCH amount"],
    ["a wrong total", { amount: "118.01" }, "GST_TOTAL_MISMATCH amount"],
    ["unequal CGST and SGST", { sgstAmount: "8.99", amount: "117.99" }, "GST_INVALID sgstAmount"],
    ["CGST alone", { sgstAmount: "0", amount: "109" }, "GST_INVALID sgstAmount"],
    ["all three taxes", { igstAmount: "18", amount: "136" }, "GST_INVALID igstAmount"],
    ["no tax at all", { cgstAmount: "0", sgstAmount: "0", amount: "100" }, "GST_INVALID igstAmount"],
    ["nothing taxable", { taxableAmount: "0", amount: "18" }, "GST_INVALID taxableAmount"],
    ["a tax that is left out", { igstAmount: null }, "GST_DETAILS_INCOMPLETE igstAmount"],
    ["no taxable amount", { taxableAmount: undefined }, "GST_DETAILS_INCOMPLETE taxableAmount"],
    ["no GSTIN", { payeeGstin: null }, "GST_BILL_DETAILS_REQUIRED payeeGstin"],
    ["no bill number", { billNumber: null }, "GST_BILL_DETAILS_REQUIRED billNumber"],
    ["no bill date", { billDate: null }, "BILL_DATE_REQUIRED billDate"],
  ])("with %s", (_, values, expected) => {
    expect(outcome(values)).toEqual(expected);
  });

  it.each<[string, Partial<BillDetails>, null | string]>([
    ["nothing else", {}, null],
    ["a bill", { billNumber: "7", billDate: "2026-12-01" }, null],
    ["a GSTIN", { payeeGstin: "24ABCDE1234F1Z5" }, null],
    ["a bill without a date", { billNumber: "7" }, "BILL_DATE_REQUIRED billDate"],
    ["a round-off", { roundOff: "0" }, "GST_DETAILS_INCOMPLETE roundOff"],
  ])("without GST and with %s", (_, values, expected) => {
    expect(outcome(values, { amount: "100" })).toEqual(expected);
  });
});
