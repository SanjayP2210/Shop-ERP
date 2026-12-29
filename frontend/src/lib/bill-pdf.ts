import type { jsPDF } from "jspdf";
import { type AmountOptions, amountRows } from "./amount-rows";
import { safeFileName } from "./files";
import { formatDate, formatMoney, formatPercent, formatQuantity, formatUnitPrice } from "./format";

export interface BillParty {
  /** For example "Bill to". */
  role: string;
  name: string;
  /** Address, GSTIN and phone number, as far as they are known. */
  details: readonly (string | null | undefined | false)[];
}

export interface BillLine {
  name: string;
  hsnCode: string | null;
  batchNumber: string | null;
  expiryDate: string | null;
  quantity: string;
  unit: string;
  unitPrice: string;
  gstRate: string;
  taxableAmount: string;
  taxAmount: string;
  total: string;
}

export interface BillContent {
  title: string;
  number: string;
  issuer: BillParty;
  recipient: BillParty;
  facts: readonly { label: string; value: string | null | undefined }[];
  priceNote: string;
  lines: readonly BillLine[];
  amounts: AmountOptions;
}

/** Why a document could not be made, in words for the user. */
export class DocumentError extends Error {}

/** What the built-in fonts of a PDF have. Anything else would come out as other letters. */
const PRINTABLE = /^[\n\x20-\x7E\xA0-\xFF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/;

/** Text for the PDF. Refuses what it cannot show, because a wrong name on a bill is worse than no bill. */
function printable(text: string): string {
  const plain = text
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[\t\u2000-\u200A\u202F]/g, " ")
    .replace(/₹\s*/g, "Rs. ");
  if (!PRINTABLE.test(plain)) {
    throw new DocumentError(`The PDF can only show Latin letters, so it cannot be made with “${text}”.`);
  }
  return plain;
}

/** The fonts have no sign for the rupee, so the PDF names the currency once instead. */
const plain = (amount: string) => amount.replace(/[₹\s]/g, "");

const MARGIN = 14;
const LINE = 4.5;

/**
 * A saved bill as a PDF on A4 paper. It repeats what the API recorded and calculates nothing.
 *
 * The library is large, so it is only loaded when a bill is shared. The notes of a bill are left out, because they can
 * be meant for the shop only.
 */
export async function billPdf(bill: BillContent): Promise<File> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const pdf = new jsPDF({ format: "a4" });
  const right = pdf.internal.pageSize.getWidth() - MARGIN;
  const bottom = pdf.internal.pageSize.getHeight() - MARGIN;
  const name = `${bill.title} ${bill.number}`;
  pdf.setProperties({ title: printable(name) });

  pdf.setFont("helvetica", "bold").setFontSize(16).text(printable(bill.title), MARGIN, 20);
  pdf.setFontSize(9);
  let factsEnd = 15;
  for (const { label, value } of bill.facts) {
    if (!value) continue;
    pdf.setFont("helvetica", "normal").text(printable(label), right - 45, factsEnd, { align: "right" });
    pdf.setFont("helvetica", "bold");
    // Numbers of suppliers can be long.
    const lines = wrap(pdf, value, 42);
    pdf.text(lines, right, factsEnd, { align: "right" });
    factsEnd += lines.length * LINE;
  }
  const top = Math.max(factsEnd, 26) + 2;
  pdf.line(MARGIN, top - 4, right, top - 4);
  const middle = (MARGIN + right) / 2;
  const width = middle - MARGIN - 4;
  const partiesEnd = Math.max(
    drawParty(pdf, bill.issuer, MARGIN, top, width),
    drawParty(pdf, bill.recipient, middle + 4, top, width),
  );

  let end = partiesEnd;
  const amountColumn = { halign: "right" } as const;
  autoTable(pdf, {
    startY: partiesEnd + 2,
    margin: { left: MARGIN, right: MARGIN, bottom: MARGIN + 6 },
    theme: "grid",
    rowPageBreak: "avoid",
    styles: { font: "helvetica", fontSize: 8, cellPadding: 1.5, textColor: 0, lineColor: 120, lineWidth: 0.1 },
    headStyles: { fillColor: 235, textColor: 0 },
    head: [["No.", "Product", "HSN", "Quantity", "Price", "Taxable", "GST", "GST amount", "Total"]],
    body: bill.lines.map((line, index) => [
      String(index + 1),
      printable(
        [
          line.name,
          line.batchNumber &&
            `Batch ${line.batchNumber}${line.expiryDate ? `, expires ${formatDate(line.expiryDate)}` : ""}`,
        ]
          .filter(Boolean)
          .join("\n"),
      ),
      line.hsnCode ?? "",
      printable(`${formatQuantity(line.quantity)} ${line.unit}`),
      plain(formatUnitPrice(line.unitPrice)),
      plain(formatMoney(line.taxableAmount)),
      formatPercent(line.gstRate),
      plain(formatMoney(line.taxAmount)),
      plain(formatMoney(line.total)),
    ]),
    columnStyles: {
      0: { cellWidth: 9 },
      3: amountColumn,
      4: amountColumn,
      5: amountColumn,
      6: amountColumn,
      7: amountColumn,
      8: amountColumn,
    },
    didDrawPage: ({ cursor }) => {
      end = cursor?.y ?? end;
    },
  });

  const totals = [
    ...amountRows(bill.amounts),
    { label: "Grand total (INR)", value: bill.amounts.amounts.grandTotal },
  ].map(({ label, value }) => [label, value === undefined ? "" : plain(formatMoney(value))] as const);
  let y = end + 8;
  // The total stays on one page.
  if (y + totals.length * 5 > bottom - 6) {
    pdf.addPage();
    y = MARGIN + 6;
  }
  pdf.setFontSize(9);
  let totalsY = y;
  totals.forEach(([label, value], index) => {
    const isLast = index === totals.length - 1;
    if (isLast) pdf.line(right - 75, totalsY - 3.8, right, totalsY - 3.8);
    pdf.setFont("helvetica", isLast ? "bold" : "normal");
    pdf.text(label, right - 75, totalsY).text(value, right, totalsY, { align: "right" });
    totalsY += 5;
  });

  pdf.setFont("helvetica", "normal");
  const note = `Amounts are in Indian rupees (INR). ${bill.priceNote}`;
  pdf.text(wrap(pdf, note, right - 75 - MARGIN - 8), MARGIN, y);

  const pages = pdf.getNumberOfPages();
  pdf.setFontSize(8);
  for (let page = 1; page <= pages; page++) {
    pdf.setPage(page).text(printable(name), MARGIN, bottom);
    pdf.text(`Page ${page} of ${pages}`, right, bottom, { align: "right" });
  }
  return new File([pdf.output("arraybuffer")], safeFileName(name, "pdf"), { type: "application/pdf" });
}

const wrap = (pdf: jsPDF, text: string, width: number) => pdf.splitTextToSize(printable(text), width) as string[];

/** Returns where the next thing can start. */
function drawParty(pdf: jsPDF, { role, name, details }: BillParty, x: number, top: number, width: number): number {
  let y = top;
  const write = (text: string, style: "normal" | "bold") => {
    pdf.setFont("helvetica", style);
    const lines = wrap(pdf, text, width);
    pdf.text(lines, x, y);
    y += lines.length * LINE;
  };
  pdf.setFontSize(8);
  write(role, "normal");
  pdf.setFontSize(10);
  write(name, "bold");
  pdf.setFontSize(9);
  for (const detail of details) if (detail) write(detail, "normal");
  return y;
}
