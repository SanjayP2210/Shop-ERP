import { screen } from "@testing-library/react";
import { vi } from "vitest";
import { type Call, ok } from "./api";
import { customer, supplier } from "./records";

/** One of the main figures of a report, with its name and its note. */
export async function figure(name: string): Promise<HTMLElement> {
  const card = (await screen.findByText(name, { selector: "dt, dt a" })).closest("div");
  if (!card) throw new Error(`${name} is not a figure`);
  return card;
}

/** Answers with the page that was asked for, like every list of the API. */
export const listOf =
  (rows: readonly object[], meta: object = {}) =>
  ({ query }: Call) => {
    const [page, pageSize] = [Number(query.page ?? 1), Number(query.pageSize ?? 25)];
    const shown = rows.slice((page - 1) * pageSize, page * pageSize);
    return ok(shown, { meta: { page, pageSize, total: rows.length, ...meta } });
  };

const [other, second] = [
  { ...customer, id: "customer-2", name: "Care Clinic", gstin: "27BBBBB1111B1Z4" },
  { ...supplier, id: "supplier-2", name: "=Bright Devices" },
];
export const PARTIES = { "customer-1": customer, "customer-2": other, "supplier-1": supplier, "supplier-2": second };

type Amounts = readonly [taxable: string, cgst: string, sgst: string, igst: string, roundOff: string, total: string];
const amountsOf = ([taxableAmount, cgstAmount, sgstAmount, igstAmount, roundOff, grandTotal]: Amounts) => ({
  taxableAmount,
  cgstAmount,
  sgstAmount,
  igstAmount,
  totalTax: (Number(cgstAmount) + Number(sgstAmount) + Number(igstAmount)).toFixed(2),
  roundOff,
  grandTotal,
  status: "CONFIRMED",
});

export const sale = (
  number: string,
  invoiceDate: string,
  customerId: "customer-1" | "customer-2",
  amounts: Amounts,
) => ({
  id: number,
  invoiceNumber: number,
  invoiceDate,
  customerId,
  customerName: PARTIES[customerId].name,
  customerGstin: PARTIES[customerId].gstin,
  ...amountsOf(amounts),
});
export const creditNote = (
  returnNumber: string,
  returnDate: string,
  customerId: "customer-1" | "customer-2",
  amounts: Amounts,
) => ({
  id: returnNumber,
  returnNumber,
  returnDate,
  customerId,
  sale: {
    invoiceNumber: "INV-1",
    customerName: PARTIES[customerId].name,
    customerGstin: PARTIES[customerId].gstin,
  },
  ...amountsOf(amounts),
});
export const purchase = (
  purchaseNumber: string,
  purchaseDate: string,
  supplierId: "supplier-1" | "supplier-2",
  amounts: Amounts,
) => ({
  id: purchaseNumber,
  purchaseNumber,
  purchaseDate,
  supplierInvoiceNumber: `AB/${purchaseNumber}`,
  modifiedBillDate: null as string | null,
  supplierId,
  supplierName: PARTIES[supplierId].name,
  supplierGstin: PARTIES[supplierId].gstin,
  ...amountsOf(amounts),
});
export const purchaseReturn = (
  returnNumber: string,
  returnDate: string,
  supplierId: "supplier-1" | "supplier-2",
  amounts: Amounts,
) => ({
  id: returnNumber,
  returnNumber,
  returnDate,
  supplierId,
  purchase: { purchaseNumber: "PUR-1", supplierName: PARTIES[supplierId].name },
  ...amountsOf(amounts),
});

/** Three bills and a credit note. The last bill was rounded, and the clinic is in another state. */
export const SALES = [
  sale("INV-1", "2026-12-01", "customer-1", ["1000", "60", "60", "0", "0", "1120"]),
  sale("INV-2", "2026-12-01", "customer-2", ["200", "0", "0", "36", "0", "236"]),
  sale("INV-3", "2026-12-03", "customer-1", ["100.10", "6.01", "6.01", "0", "-0.12", "112"]),
];
export const CREDIT_NOTES = [creditNote("CRN-1", "2026-12-03", "customer-1", ["500", "30", "30", "0", "0", "560"])];
export const PURCHASES = [
  purchase("PUR-1", "2026-12-01", "supplier-1", ["800", "48", "48", "0", "0", "896"]),
  purchase("PUR-2", "2026-12-02", "supplier-2", ["50", "0", "0", "9", "0", "59"]),
];
export const PURCHASE_RETURNS = [
  purchaseReturn("PRT-1", "2026-12-02", "supplier-1", ["80", "4.80", "4.80", "0", "0", "89.60"]),
];

export const documentRoutes = {
  "GET /business/settings": () => ok({ timezone: "Asia/Kolkata", salesPricesIncludeTax: true }),
  "GET /customers": listOf([customer, other]),
  "GET /suppliers": listOf([supplier, second]),
  "GET /sales": listOf(SALES),
  "GET /sales-returns": listOf(CREDIT_NOTES),
  "GET /purchase-bills": listOf(PURCHASES),
  "GET /purchase-returns": listOf(PURCHASE_RETURNS),
};

/** Catches what a download button gives to the browser. */
export function catchDownloads() {
  const files: { name: string; text: Promise<string> }[] = [];
  let blob: Blob | undefined;
  Object.assign(URL, {
    createObjectURL: (each: Blob) => {
      blob = each;
      return "blob:test";
    },
    revokeObjectURL: () => undefined,
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    // Without the mark that tells a spreadsheet that the text is UTF-8.
    if (blob && this.download) files.push({ name: this.download, text: textOf(blob) });
  });
  return files;
}

const textOf = (blob: Blob) =>
  new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).replace(/^\uFEFF/, ""));
    reader.readAsText(blob);
  });
