import { describe, expect, it } from "@jest/globals";
import { exact } from "../../common/decimal.ts";
import {
  type InvoiceFacts,
  classificationRefusal,
  documentTypeOf,
  gstRefusal,
  missingDetails,
} from "./invoice-document.ts";

const GSTIN = "24ABCDE1234F1Z5";
interface Case {
  gstin?: string | null;
  isCompositionTaxpayer?: boolean;
  address?: string | null;
  customer?: InvoiceFacts["customer"];
  taxable?: string;
  rates?: string[];
  /** Of goods with a rate of 0. */
  without?: InvoiceFacts["lines"][number]["gstTreatment"];
  hsnCode?: string | null;
}
const facts = ({
  gstin = GSTIN,
  isCompositionTaxpayer = false,
  address = "1 Road",
  customer = { gstin: null, address: null },
  taxable = "100",
  rates = ["12"],
  hsnCode = "9018",
  without = "EXEMPT",
}: Case = {}): InvoiceFacts => ({
  seller: { gstin, address, isCompositionTaxpayer },
  customer,
  taxableAmount: exact(taxable),
  lines: rates.map((rate, index) => ({
    gstRate: exact(rate),
    gstTreatment: exact(rate).isZero() ? without : "TAXABLE",
    hsnCode,
    productName: `Product ${index + 1}`,
  })),
});
const registered = { gstin: "27ABCDE1234F1Z5", address: "2 Road" };

describe("documentTypeOf", () => {
  it.each([
    ["taxable goods of a registered business", facts(), "TAX_INVOICE"],
    ["the same for a registered customer", facts({ customer: registered }), "TAX_INVOICE"],
    ["only exempt goods", facts({ rates: ["0", "0.0000"] }), "BILL_OF_SUPPLY"],
    ["a composition taxpayer", facts({ isCompositionTaxpayer: true, rates: ["0"] }), "BILL_OF_SUPPLY"],
    ["a composition taxpayer whose products have rates", facts({ isCompositionTaxpayer: true }), "BILL_OF_SUPPLY"],
    ["both kinds of goods, unregistered customer", facts({ rates: ["12", "0"] }), "INVOICE_CUM_BILL_OF_SUPPLY"],
    ["both kinds, registered customer", facts({ rates: ["12", "0"], customer: registered }), "TAX_INVOICE"],
    ["a business without a GSTIN", facts({ gstin: null }), "INVOICE"],
    ["exempt goods without a GSTIN", facts({ gstin: null, rates: ["0"] }), "INVOICE"],
    ["composition without a GSTIN", facts({ gstin: null, isCompositionTaxpayer: true }), "INVOICE"],
  ])("names %s", (_what, sale, expected) => {
    expect(documentTypeOf(sale)).toBe(expected);
  });
});

describe("goods without GST", () => {
  it.each(["NIL_RATED", "EXEMPT", "NON_GST"] as const)("that are %s get a bill of supply", (without) => {
    expect(documentTypeOf(facts({ rates: ["0"], without }))).toBe("BILL_OF_SUPPLY");
    expect(documentTypeOf(facts({ rates: ["0", "5"], without }))).toBe("INVOICE_CUM_BILL_OF_SUPPLY");
    expect(classificationRefusal(facts({ rates: ["0"], without }))).toBeUndefined();
  });

  it("are never taken for exempt because of their rate", () => {
    const unknown = facts({ rates: ["0", "5", "0"], without: null });
    expect(classificationRefusal(unknown)).toEqual({
      code: "GST_TREATMENT_REQUIRED",
      message: expect.stringContaining("Product 1, Product 3"),
    });
    expect(documentTypeOf(unknown)).toBe("TAX_INVOICE");
    // The title of these sellers does not depend on it.
    for (const seller of [{ gstin: null }, { isCompositionTaxpayer: true }]) {
      expect(classificationRefusal(facts({ rates: ["0"], without: null, ...seller }))).toBeUndefined();
    }
  });
});

describe("missingDetails", () => {
  const ADDRESS = "the billing address of the debtor";

  it("asks for the address of a registered customer, and of others from 50,000", () => {
    expect(missingDetails(facts({ taxable: "49999.99" }))).toEqual([]);
    expect(missingDetails(facts({ taxable: "50000" }))).toEqual([ADDRESS]);
    expect(missingDetails(facts({ customer: { ...registered, address: null } }))).toEqual([ADDRESS]);
    expect(missingDetails(facts({ taxable: "50000", customer: { gstin: null, address: "2 Road" } }))).toEqual([]);
    // Rule 49 has no such limit.
    expect(missingDetails(facts({ taxable: "50000", rates: ["0"] }))).toEqual([]);
  });

  it("asks for the address of the business and every HSN code, but of nobody without a GSTIN", () => {
    const bare = { address: null, hsnCode: null, rates: ["12", "5"] };
    expect(missingDetails(facts(bare))).toEqual([
      "the address of the business",
      "the HSN code of Product 1",
      "the HSN code of Product 2",
    ]);
    expect(missingDetails(facts({ ...bare, gstin: null }))).toEqual([]);
  });
});

it.each([
  ["a regular taxpayer", GSTIN, false, undefined],
  ["a composition taxpayer", GSTIN, true, "COMPOSITION_WITH_GST"],
  ["a business without a GSTIN", null, false, "GST_WITHOUT_GSTIN"],
  ["composition without a GSTIN", null, true, "GST_WITHOUT_GSTIN"],
])("knows whether GST may be charged by %s", (_what, gstin, isCompositionTaxpayer, code) => {
  const seller = { gstin, isCompositionTaxpayer };
  expect(gstRefusal(seller, exact("0.01"))?.code).toBe(code);
  expect(gstRefusal(seller, exact("0.00"))).toBeUndefined();
});
