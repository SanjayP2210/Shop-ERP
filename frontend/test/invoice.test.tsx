import { cleanup, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { type BillContent, billPdf } from "@/lib/bill-pdf";
import { fail, ok } from "./support/api";
import { openAs } from "./support/render-app";
import { confirmedSale, draftSale, saleItem } from "./support/sales";
import { pdfTexts } from "./support/sharing";

const PAGE = `/sales-bills/${confirmedSale.id}/invoice`;
/** One white pixel. */
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC";
const bank = {
  accountHolder: "First Shop Traders",
  bankName: "Example Bank",
  branch: "Rajkot",
  accountNumber: "123456789012",
  ifsc: "EXAM0123456",
  qrImage: { type: "image/png", content: PIXEL } as object | null,
};
const fullSale = {
  ...confirmedSale,
  sellerName: "Shop at that time",
  sellerAddress: "1 Old Road\nRajkot",
  sellerPhone: "+91 98765 43210",
  sellerEmail: "shop@example.test",
  sellerPan: "ABCDE1234F",
  sellerDrugLicenceNumbers: "GJ-20B-1,GJ-21B-2",
  customerGstin: "24BBBBB0000B1Z5",
  billingAddress: "2 Clinic Road",
};
const routes = (sale: object = fullSale, details: object | null = bank) => ({
  "GET /sales/:id": () => ok(sale),
  "GET /sales/:id/bank-details": () => ok(details),
});
const open = async (...values: Parameters<typeof routes>) => {
  const opened = await openAs(["sales:view"], PAGE, routes(...values));
  return { ...opened, sheet: await screen.findByRole("article", { name: "Invoice INV/26-27/00001" }) };
};
const headers = (sheet: HTMLElement) =>
  within(sheet)
    .getAllByRole("columnheader")
    .map(({ textContent }) => textContent);

describe("printed invoice", () => {
  it("shows the seller, the customer and the bank as they were saved with the sale", async () => {
    const { sheet, api } = await open();
    for (const text of [
      ...["Shop at that time", "+91 98765 43210", "shop@example.test", "24AAAAA0000A1Z5", "ABCDE1234F"],
      ...["GJ-20B-1, GJ-21B-2", "Example Hospital", "2 Clinic Road", "9800000001", "24BBBBB0000B1Z5"],
      ...["INV/26-27/00001", "Gujarat (24)", "For Shop at that time", "Authorized Signatory"],
      ...Object.values(bank).filter((value) => typeof value === "string"),
    ]) {
      expect(sheet).toHaveTextContent(text);
    }
    expect(within(sheet).getByRole("img", { name: "Payment QR code" })).toHaveAttribute(
      "src",
      `data:image/png;base64,${PIXEL}`,
    );
    // Not the profile of today, which a user who prints invoices may not even see.
    expect(api.calls.some(({ path }) => path.startsWith("/business"))).toBe(false);
  });

  it("shows every column that a product needs, with the recorded amounts", async () => {
    const item = { ...saleItem, batchNumber: "LOT-7", expiryDate: "2028-06-30", mrp: "350", lineDiscountAmount: "10" };
    const second = { ...saleItem, id: "line-2", lineNumber: 2, productName: "Syringe", invoiceDiscountShare: "2.5" };
    const { sheet } = await open({ ...fullSale, items: [item, second] });
    expect(headers(sheet)).toEqual([
      ...["Sr.", "Product", "HSN", "Batch", "Expiry", "Qty", "Unit", "MRP", "Rate", "Disc."],
      ...["GST %", "Taxable", "GST", "Total"],
    ]);
    const cells = (row: number) =>
      within(within(sheet).getAllByRole("row")[row]!)
        .getAllByRole("cell")
        .map(({ textContent }) => textContent);
    expect(cells(1)).toEqual([
      ...["1", item.productName, item.hsnCode ?? "", "LOT-7", "30\u00a0Jun 2028", "10", item.unitSymbol, "350.00"],
      ...["289.00", "10.00", "12%", "2,580.36", "309.64", "2,890.00"],
    ]);
    expect(cells(2)[9]).toBe("2.50");
  });

  it("does not take the batch number 000 for none", async () => {
    const { sheet } = await open({ ...fullSale, items: [{ ...saleItem, batchNumber: "000", expiryDate: null }] });
    expect(headers(sheet)).toContain("Batch");
    expect(within(sheet).getByRole("cell", { name: "000" })).toBeInTheDocument();
  });

  it("leaves out what is not known: no columns, labels or boxes without content", async () => {
    const bare = {
      ...fullSale,
      ...{ sellerAddress: null, sellerPhone: null, sellerEmail: null, sellerPan: null, sellerDrugLicenceNumbers: null },
      ...{ sellerGstin: null, customerPhone: null, customerGstin: null, billingAddress: null, shippingAddress: null },
      items: [{ ...saleItem, batchNumber: null, expiryDate: null, mrp: null }],
    };
    const { sheet } = await open(bare, null);
    expect(headers(sheet)).toEqual([
      "Sr.",
      "Product",
      "HSN",
      "Qty",
      "Unit",
      "Rate",
      "GST %",
      "Taxable",
      "GST",
      "Total",
    ]);
    for (const text of ["Mobile", "Email", "GSTIN", "PAN", "D.L.", "Bank", "Scan", "Deliver", "null", "undefined"]) {
      expect(sheet).not.toHaveTextContent(text);
    }
    expect(within(sheet).queryByRole("img")).not.toBeInTheDocument();
  });

  it("shows a bank without a QR code, and a QR code without a bank", async () => {
    const { sheet } = await open(fullSale, { ...bank, branch: null, qrImage: null });
    expect(sheet).toHaveTextContent("Example Bank");
    expect(sheet).not.toHaveTextContent("Branch name");
    expect(within(sheet).queryByRole("img")).not.toBeInTheDocument();
    cleanup();
    const none = { accountHolder: null, bankName: null, branch: null, accountNumber: null, ifsc: null };
    const { sheet: other } = await open(fullSale, { ...none, qrImage: bank.qrImage });
    expect(within(other).getByRole("img", { name: "Payment QR code" })).toBeInTheDocument();
    expect(other).not.toHaveTextContent("Account number");
  });

  it("shows only the GST that applies", async () => {
    const { sheet } = await open();
    expect(sheet).toHaveTextContent(/CGST₹154\.82SGST₹154\.82Total GST₹309\.64/);
    expect(sheet).not.toHaveTextContent("IGST");
    cleanup();
    const { sheet: other } = await open({ ...fullSale, cgstAmount: "0", sgstAmount: "0", igstAmount: "309.64" });
    expect(other).toHaveTextContent(/IGST₹309\.64Total GST₹309\.64/);
    expect(other).not.toHaveTextContent("CGST");
    expect(other).not.toHaveTextContent("SGST");
  });

  it.each([
    ["TAX_INVOICE", "Tax invoice", true],
    ["INVOICE_CUM_BILL_OF_SUPPLY", "Invoice-cum-bill of supply", true],
    ["INVOICE", "Invoice", false],
    // From before the type was kept.
    [null, "Invoice", false],
  ])("is called what was saved with it: %s", async (documentType, title, saysReverseCharge) => {
    await openAs(["sales:view"], PAGE, routes({ ...fullSale, documentType }));
    const sheet = await screen.findByRole("article", { name: `${title} INV/26-27/00001` });
    expect(within(sheet).getByRole("heading", { name: title, level: 2 })).toBeInTheDocument();
    expect(document.title).toBe(`${title} INV/26-27/00001`);
    expect(sheet.textContent.includes("Reverse chargeNo")).toBe(saysReverseCharge);
    expect(sheet).toHaveTextContent("CGST");
  });

  it("shows no GST on a bill of supply", async () => {
    const zero = { cgstAmount: "0", sgstAmount: "0", igstAmount: "0" };
    const exempt = { ...zero, taxableAmount: "2890", gstRate: "0" };
    const sale = { ...fullSale, ...zero, documentType: "BILL_OF_SUPPLY", taxableAmount: "2890", totalTax: "0" };
    await openAs(["sales:view"], PAGE, routes({ ...sale, items: [{ ...saleItem, ...exempt }] }));
    const sheet = await screen.findByRole("article", { name: /^Bill of supply/ });
    expect(headers(sheet)).toEqual(expect.not.arrayContaining(["GST %", "Taxable", "GST"]));
    for (const text of ["Taxable amount", "Total GST", "Reverse charge", "include GST"]) {
      expect(sheet).not.toHaveTextContent(text);
    }
    expect(sheet).toHaveTextContent("Grand total₹2,890.00");
    expect(sheet).not.toHaveTextContent("Composition");
    cleanup();
    const composition = { ...sale, sellerIsCompositionTaxpayer: true };
    await openAs(["sales:view"], PAGE, routes(composition));
    expect(await screen.findByRole("article")).toHaveTextContent(
      "Composition taxable person, not eligible to collect tax on supplies",
    );
  });

  it("shows no GST on a plain invoice without any, and says when the first amount includes it", async () => {
    const zero = { cgstAmount: "0", sgstAmount: "0", igstAmount: "0", taxableAmount: "2890" };
    const sale = { ...fullSale, ...zero, documentType: "INVOICE", sellerGstin: null, totalTax: "0" };
    const { sheet } = await open({ ...sale, items: [{ ...saleItem, ...zero, gstRate: "0" }] });
    expect(headers(sheet)).toEqual(expect.not.arrayContaining(["GST %", "Taxable", "GST"]));
    for (const text of ["Prices", "with GST", "Taxable amount", "Total GST"]) {
      expect(sheet).not.toHaveTextContent(text);
    }
    expect(sheet).toHaveTextContent("Amount before discount₹2,890.00");
    cleanup();
    const { sheet: taxed } = await open();
    expect(taxed).toHaveTextContent("Amount before discount, with GST₹2,890.00");
    cleanup();
    const { sheet: without } = await open({ ...fullSale, pricesIncludeTax: false });
    expect(without).toHaveTextContent("Amount before discount₹2,890.00");
  });

  it("has the total in words", async () => {
    const { sheet } = await open();
    expect(sheet).toHaveTextContent("Amount in words: Rupees Two Thousand Eight Hundred Ninety Only");
  });

  it("opens from the bill without the menu around it, and prints", async () => {
    const print = vi.fn();
    vi.stubGlobal("print", print);
    const { user, location } = await openAs(["sales:view"], `/sales-bills/${confirmedSale.id}`, routes());
    await user.click(await screen.findByRole("link", { name: "Print invoice" }));
    await screen.findByRole("article");
    expect(location()).toBe(PAGE);
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(document.title).toBe("Invoice INV/26-27/00001");
    await user.click(screen.getByRole("button", { name: "Print" }));
    expect(print).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "Back to the bill" })).toHaveAttribute(
      "href",
      `/sales-bills/${confirmedSale.id}`,
    );
  });

  it.each([
    ["a draft", { ...draftSale, id: confirmedSale.id }],
    ["a cancelled bill", { ...confirmedSale, status: "CANCELLED" }],
  ])("is not made for %s", async (_what, sale) => {
    await openAs(["sales:view"], PAGE, routes(sale));
    expect(await screen.findByText("Only a confirmed bill has an invoice to print.")).toBeInTheDocument();
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Print" })).toBeDisabled();
  });

  it("is not printed from an old copy when the bill cannot be loaded again", async () => {
    let answer = () => ok(fullSale);
    const { user } = await openAs(["sales:view"], `/sales-bills/${confirmedSale.id}`, {
      ...routes(),
      "GET /sales/:id": () => answer(),
    });
    const link = await screen.findByRole("link", { name: "Print invoice" });
    answer = () => fail(400, "BROKEN", "Not now");
    await user.click(link);
    expect(await screen.findByText("Not now")).toBeInTheDocument();
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Print" })).toBeDisabled();
    answer = () => ok({ ...fullSale, status: "CANCELLED" });
    await user.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByText("Only a confirmed bill has an invoice to print.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Print" })).toBeDisabled();
  });

  it("is not printed without the bank details because they could not be loaded", async () => {
    let isBroken = true;
    const { user } = await openAs(["sales:view"], PAGE, {
      ...routes(),
      "GET /sales/:id/bank-details": () => (isBroken ? fail(400, "BROKEN", "Not now") : ok(bank)),
    });
    expect(await screen.findByText("Not now")).toBeInTheDocument();
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    isBroken = false;
    await user.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByRole("article")).toBeInTheDocument();
  });

  it("needs the permission to see sales", async () => {
    await openAs(["customers:view"], PAGE, routes());
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
  });
});

describe("invoice as a PDF", () => {
  const line = {
    ...{ name: "Gloves", hsnCode: "4015", batchNumber: null, expiryDate: null, quantity: "1", unit: "box" },
    ...{ unitPrice: "118", mrp: "150", discount: "5", gstRate: "18", taxableAmount: "95.76", taxAmount: "17.24" },
    total: "113",
  };
  const invoice: BillContent = {
    ...{ title: "Invoice", number: "INV/1", priceNote: "Prices include GST.", signatory: "First Shop" },
    issuer: { role: "Sold by", name: "First Shop", details: [] },
    recipient: { role: "Bill to", name: "Clinic", details: [] },
    facts: [],
    lines: [line],
    amounts: { amounts: { taxableAmount: "95.76", totalTax: "17.24", grandTotal: "113" } },
    payment: {
      details: [{ label: "Account number", value: "123456789012" }],
      qrImage: `data:image/png;base64,${PIXEL}`,
    },
  };

  it("has the MRP, the discount, the bank with its QR code and the signature", async () => {
    const file = await billPdf(invoice);
    const texts = await pdfTexts(file);
    expect(texts).toEqual(expect.arrayContaining(["MRP", "150.00", "Discount", "5.00", "Bank details"]));
    expect(texts).toEqual(
      expect.arrayContaining(["Account number: 123456789012", "For First Shop", "Authorized Signatory"]),
    );
    const { payment, ...rest } = invoice;
    const without = await billPdf({ ...rest, lines: [{ ...line, mrp: null, discount: "0.00" }], signatory: undefined });
    expect(payment).toBeDefined();
    expect(file.size).toBeGreaterThan(without.size);
    const fewer = await pdfTexts(without);
    for (const text of ["MRP", "Discount", "Bank details", "Authorized Signatory"]) expect(fewer).not.toContain(text);
  });

  it("has the total in words, and no GST columns on a bill of supply", async () => {
    const amounts = { amounts: { subtotal: "113", taxableAmount: "113", totalTax: "0", grandTotal: "113" } };
    const texts = await pdfTexts(
      await billPdf({
        ...{ ...invoice, title: "Bill of supply", totalInWords: "Rupees One Hundred Thirteen Only" },
        ...{ priceNote: undefined, amounts: { ...amounts, isTaxShown: false } },
      }),
    );
    expect(texts.join(" ")).toContain("Rupees One Hundred Thirteen Only");
    for (const text of ["Taxable", "GST", "GST amount", "Taxable amount", "Total GST"])
      expect(texts).not.toContain(text);
    expect(texts).toEqual(expect.arrayContaining(["Bill of supply", "Total", "113.00"]));
  });

  it("is refused with a QR code that cannot be shown", async () => {
    const payment = { details: [], qrImage: "data:image/png;base64,iVBORw0KGgo=" };
    await expect(billPdf({ ...invoice, payment })).rejects.toThrow("Print the invoice instead");
  });
});
