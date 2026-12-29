import { Decimal } from "decimal.js";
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
  mrp?: string | null;
  /** All that was taken off this line. */
  discount?: string;
  gstRate: string;
  taxableAmount: string;
  taxAmount: string;
  total: string;
}

export interface BillContent {
  title: string;
  number: string;
  /** Something that has to be said at the top. */
  statement?: string;
  issuer: BillParty;
  recipient: BillParty;
  facts: readonly { label: string; value: string | null | undefined | false }[];
  priceNote?: string;
  lines: readonly BillLine[];
  /** With `isTaxShown` false, the lines have no columns for GST either. */
  amounts: AmountOptions;
  totalInWords?: string;
  /** Where to pay. Left out if nothing is known. */
  payment?: {
    details: readonly { label: string; value: string }[];
    /** The QR code as a `data:` address of a PNG or JPEG image. */
    qrImage: string | null;
  };
  /** Who signs. Left out if nobody does. */
  signatory?: string;
}

/** Whether an amount is known and not zero. */
export const isAmount = (value: string | null | undefined): value is string =>
  Boolean(value) && !new Decimal(value!).isZero();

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

/** Tables name the currency once. The fonts of the PDF also have no sign for the rupee. */
export const withoutSign = (amount: string) => amount.replace(/[₹\s]/g, "");

const MARGIN = 14;
const LINE = 4.5;
/** In millimetres, large enough to scan from paper. */
const QR_SIZE = 32;
const SIGNATURE_HEIGHT = 34;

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
  if (bill.statement) {
    pdf.setFont("helvetica", "normal").text(wrap(pdf, bill.statement, 85), MARGIN, 25);
  }
  let factsEnd = bill.statement ? 19 : 15;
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
  const hasTax = bill.amounts.isTaxShown !== false;
  const hasMrp = bill.lines.some(({ mrp }) => isAmount(mrp));
  const hasDiscount = bill.lines.some(({ discount }) => isAmount(discount));
  const optional = <Cell>(isShown: boolean, cell: () => Cell) => (isShown ? [cell()] : []);
  const head = [
    ...["No.", "Product", "HSN", "Quantity"],
    ...optional(hasMrp, () => "MRP"),
    "Price",
    ...optional(hasDiscount, () => "Discount"),
    ...(hasTax ? ["Taxable", "GST", "GST amount"] : []),
    "Total",
  ];
  const amountColumn = { halign: "right" } as const;
  autoTable(pdf, {
    startY: partiesEnd + 2,
    margin: { left: MARGIN, right: MARGIN, bottom: MARGIN + 6 },
    theme: "grid",
    rowPageBreak: "avoid",
    styles: {
      font: "helvetica",
      fontSize: head.length > 9 ? 7.5 : 8,
      cellPadding: 1.5,
      textColor: 0,
      lineColor: 120,
      lineWidth: 0.1,
    },
    headStyles: { fillColor: 235, textColor: 0 },
    head: [head],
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
      ...optional(hasMrp, () => (line.mrp ? withoutSign(formatUnitPrice(line.mrp)) : "")),
      withoutSign(formatUnitPrice(line.unitPrice)),
      ...optional(hasDiscount, () => (isAmount(line.discount) ? withoutSign(formatMoney(line.discount)) : "")),
      ...(hasTax
        ? [
            withoutSign(formatMoney(line.taxableAmount)),
            formatPercent(line.gstRate),
            withoutSign(formatMoney(line.taxAmount)),
          ]
        : []),
      withoutSign(formatMoney(line.total)),
    ]),
    columnStyles: {
      0: { cellWidth: 9 },
      ...Object.fromEntries(head.slice(3).map((_, index) => [index + 3, amountColumn])),
    },
    didDrawPage: ({ cursor }) => {
      end = cursor?.y ?? end;
    },
  });

  const totals = [
    ...amountRows(bill.amounts),
    { label: "Grand total (INR)", value: bill.amounts.amounts.grandTotal },
  ].map(({ label, value }) => [label, value === undefined ? "" : withoutSign(formatMoney(value))] as const);
  pdf.setFont("helvetica", "normal").setFontSize(9);
  const left = right - 75 - MARGIN - 8;
  const note = [
    ...(bill.totalInWords ? wrap(pdf, `Amount in words: ${bill.totalInWords}`, left) : []),
    ...wrap(pdf, `Amounts are in Indian rupees (INR). ${bill.priceNote ?? ""}`, left),
  ];
  const qrCode = bill.payment?.qrImage ? readQrCode(pdf, bill.payment.qrImage) : undefined;
  const bankLines = (bill.payment?.details ?? []).flatMap(({ label, value }) =>
    wrap(pdf, `${label}: ${value}`, qrCode ? left - QR_SIZE - 4 : left),
  );
  const paymentHeight = Math.max(bankLines.length > 0 ? (bankLines.length + 1) * LINE : 0, qrCode ? QR_SIZE : 0);
  const height =
    Math.max(totals.length * 5, note.length * LINE + (paymentHeight && paymentHeight + 4)) +
    (bill.signatory ? SIGNATURE_HEIGHT : 0);
  let y = end + 8;
  // The total, the bank details and the signature stay on one page.
  if (y + height > bottom - 6) {
    pdf.addPage();
    y = MARGIN + 6;
  }
  let totalsY = y;
  totals.forEach(([label, value], index) => {
    const isLast = index === totals.length - 1;
    if (isLast) pdf.line(right - 75, totalsY - 3.8, right, totalsY - 3.8);
    pdf.setFont("helvetica", isLast ? "bold" : "normal");
    pdf.text(label, right - 75, totalsY).text(value, right, totalsY, { align: "right" });
    totalsY += 5;
  });

  pdf.setFont("helvetica", "normal");
  pdf.text(note, MARGIN, y);
  const paymentY = y + note.length * LINE + 4;
  if (bankLines.length > 0) {
    pdf.setFont("helvetica", "bold").text("Bank details", MARGIN, paymentY);
    pdf.setFont("helvetica", "normal").text(bankLines, MARGIN, paymentY + LINE);
  }
  if (qrCode) {
    const x = bankLines.length > 0 ? MARGIN + left - QR_SIZE : MARGIN;
    pdf.addImage(qrCode.data, qrCode.format, x, paymentY - 3, qrCode.width, qrCode.height, "", "FAST");
  }
  if (bill.signatory) {
    const center = right - 75 / 2;
    const signatureY = y + height - SIGNATURE_HEIGHT + 6;
    pdf.setFont("helvetica", "bold").text(wrap(pdf, `For ${bill.signatory}`, 75), center, signatureY, {
      align: "center",
    });
    pdf.setFont("helvetica", "normal").text("Authorized Signatory", center, signatureY + 24, { align: "center" });
  }

  const pages = pdf.getNumberOfPages();
  pdf.setFontSize(8);
  for (let page = 1; page <= pages; page++) {
    pdf.setPage(page).text(printable(name), MARGIN, bottom);
    pdf.text(`Page ${page} of ${pages}`, right, bottom, { align: "right" });
  }
  return new File([pdf.output("arraybuffer")], safeFileName(name, "pdf"), { type: "application/pdf" });
}

const wrap = (pdf: jsPDF, text: string, width: number) => pdf.splitTextToSize(printable(text), width) as string[];

/** The image with its proportions, as large as fits. */
function readQrCode(pdf: jsPDF, data: string) {
  try {
    const { width, height, fileType } = pdf.getImageProperties(data);
    const scale = QR_SIZE / Math.max(width, height);
    return { data, format: fileType, width: width * scale, height: height * scale };
  } catch {
    throw new DocumentError("The payment QR code of this bill cannot be put into a PDF. Print the invoice instead.");
  }
}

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
