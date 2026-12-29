import { describe, expect, it, vi } from "vitest";
import { type BillContent, billPdf } from "@/lib/bill-pdf";
import { safeFileName } from "@/lib/files";
import { canShareFile, displayNumber, shareFile, whatsAppLink, whatsAppNumber } from "@/lib/whatsapp";
import { catchShares, pdfTexts, readBytes } from "./support/sharing";

describe("WhatsApp numbers", () => {
  it.each([
    "9800000001",
    "09800000001",
    "919800000001",
    "+919800000001",
    "00919800000001",
    "+91 98000-00001",
    "(98000) 00001",
  ])("has the country code of India once for %s", (phone) => {
    expect(whatsAppNumber(phone)).toBe("919800000001");
  });

  it("does not take the first digits of a mobile number for the country code", () => {
    expect(whatsAppNumber("9198765432")).toBe("919198765432");
  });

  it("keeps the country code of other countries", () => {
    expect(whatsAppNumber("+971 50 123 4567")).toBe("971501234567");
  });

  it.each([null, undefined, "", "07926580000", "1234567890", "98000", "+91 7926580", "+0123456789", "98000000x1"])(
    "refuses %s",
    (phone) => {
      expect(whatsAppNumber(phone)).toBeUndefined();
    },
  );

  it("shows a number in a way that can be checked, and keeps every character of a message", () => {
    expect(displayNumber("919800000001")).toBe("+91 98000 00001");
    const link = new URL(whatsAppLink("919800000001", "Bill A&B #1\n100%"));
    expect(link.origin + link.pathname).toBe("https://wa.me/919800000001");
    expect(link.searchParams.get("text")).toBe("Bill A&B #1\n100%");
  });
});

describe("sharing files", () => {
  const xlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  // The dialog takes any file. Today only a report as CSV and bills as PDF exist.
  it.each([
    ["report.csv", "text/csv"],
    ["report.xlsx", xlsx],
    ["report.json", "application/json"],
  ])("hands over %s unchanged", async (name, type) => {
    const shares = catchShares();
    const file = new File([new Uint8Array([0, 255, 10, 13])], name, { type });
    expect(canShareFile(file)).toBe(true);
    expect(await shareFile(file, "Hello")).toBe("shared");
    expect(shares).toEqual([{ files: [file], text: "Hello" }]);
    expect([...(await readBytes(shares[0]!.files![0]!))]).toEqual([0, 255, 10, 13]);
  });

  it("tells a cancelled share from one that the device refuses", async () => {
    const file = new File(["{}"], "report.json");
    catchShares(() => Promise.reject(new DOMException("", "AbortError")));
    expect(await shareFile(file, "")).toBe("cancelled");
    catchShares(() => Promise.reject(new DOMException("", "NotAllowedError")));
    expect(await shareFile(file, "")).toBe("failed");
  });

  it("knows that a browser has no share menu, or not for files", () => {
    const file = new File(["{}"], "report.json");
    expect(canShareFile(file)).toBe(false);
    vi.stubGlobal("navigator", { share: () => Promise.resolve(), canShare: () => false });
    expect(canShareFile(file)).toBe(false);
  });

  it("makes file names without characters that a system refuses", () => {
    expect(safeFileName("Sales bill INV/26-27/00001", "pdf")).toBe("Sales-bill-INV-26-27-00001.pdf");
    expect(safeFileName("../..\\", "pdf")).toBe("document.pdf");
  });
});

describe("bill as a PDF", () => {
  const line = {
    name: "Latex gloves (M)",
    hsnCode: "4015",
    batchNumber: "LOT-7",
    expiryDate: "2028-06-30",
    quantity: "10",
    unit: "box",
    unitPrice: "289.1234",
    gstRate: "12",
    taxableAmount: "1234567.89",
    taxAmount: "309.64",
    total: "2890",
  };
  const bill: BillContent = {
    title: "Sales bill",
    number: "INV/26-27/00001",
    issuer: { role: "Sold by", name: "First Shop", details: ["1 Example Road\r\nAhmedabad", null] },
    recipient: { role: "Bill to", name: "José’s Clinic", details: [] },
    facts: [{ label: "Bill number", value: "INV/26-27/00001" }],
    priceNote: "Prices include GST.",
    lines: [line],
    amounts: { amounts: { taxableAmount: "1234567.89", totalTax: "309.64", roundOff: "-0.2", grandTotal: "2890" } },
  };

  it("has the recorded amounts to the paisa", async () => {
    const file = await billPdf(bill);
    expect(file.name).toBe("Sales-bill-INV-26-27-00001.pdf");
    expect(file.type).toBe("application/pdf");
    const texts = await pdfTexts(file);
    expect(texts).toEqual(
      expect.arrayContaining(["First Shop", "Ahmedabad", "Latex gloves (M)", "289.1234", "12,34,567.89", "-0.20"]),
    );
    expect(texts).toEqual(expect.arrayContaining(["José’s Clinic", "Grand total (INR)", "2,890.00", "Page 1 of 1"]));
  });

  it("has every line of a long bill, and the total", async () => {
    const lines = Array.from({ length: 120 }, (_, index) => ({ ...line, name: `Product ${index + 1}.` }));
    const texts = await pdfTexts(await billPdf({ ...bill, lines }));
    for (const { name } of lines) expect(texts).toContain(name);
    expect(texts).toContain("Grand total (INR)");
    expect(texts.filter((text) => /^Page \d+ of \d+$/.test(text)).length).toBeGreaterThan(2);
  });

  it("refuses letters that it would print wrongly", async () => {
    const recipient = { ...bill.recipient, name: "ગુજરાત હોસ્પિટલ" };
    await expect(billPdf({ ...bill, recipient })).rejects.toThrow("can only show Latin letters");
  });
});
