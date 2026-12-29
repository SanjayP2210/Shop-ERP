import { AmountSummary } from "@/components/shared/amounts";
import { type BillContent, type BillLine, isAmount, withoutSign } from "@/lib/bill-pdf";
import { formatDate, formatMoney, formatPercent, formatQuantity, formatUnitPrice } from "@/lib/format";

const amount = (value: string) => withoutSign(formatMoney(value));
const price = (value: string) => withoutSign(formatUnitPrice(value));

interface Column {
  header: string;
  isRight?: boolean;
  /** May take several lines. The others keep their values whole. */
  wraps?: boolean;
  className?: string;
  cell: (line: BillLine, index: number) => string;
}

/** Without the columns that no product of the invoice needs. */
function columnsOf(lines: readonly BillLine[], hasTax: boolean): Column[] {
  const has = (field: "batchNumber" | "expiryDate") => lines.some((line) => line[field]);
  const columns: (Column | false)[] = [
    { header: "Sr.", cell: (_, index) => String(index + 1) },
    { header: "Product", wraps: true, className: "wrap-anywhere w-[30%] min-w-[24mm]", cell: ({ name }) => name },
    { header: "HSN", cell: ({ hsnCode }) => hsnCode ?? "" },
    has("batchNumber") && {
      ...{ header: "Batch", wraps: true, className: "wrap-anywhere min-w-[14mm]" },
      cell: ({ batchNumber }) => batchNumber ?? "",
    },
    has("expiryDate") && {
      header: "Expiry",
      wraps: true,
      cell: ({ expiryDate }) => (expiryDate ? formatDate(expiryDate).replace(" ", "\u00a0") : ""),
    },
    { header: "Qty", isRight: true, cell: ({ quantity }) => formatQuantity(quantity) },
    { header: "Unit", cell: ({ unit }) => unit },
    lines.some(({ mrp }) => isAmount(mrp)) && {
      header: "MRP",
      isRight: true,
      cell: ({ mrp }) => (mrp ? price(mrp) : ""),
    },
    { header: "Rate", isRight: true, cell: ({ unitPrice }) => price(unitPrice) },
    lines.some(({ discount }) => isAmount(discount)) && {
      ...{ header: "Disc.", isRight: true },
      cell: ({ discount }) => (isAmount(discount) ? amount(discount) : ""),
    },
    hasTax && { header: "GST %", isRight: true, cell: ({ gstRate }) => formatPercent(gstRate) },
    hasTax && { header: "Taxable", isRight: true, cell: ({ taxableAmount }) => amount(taxableAmount) },
    hasTax && { header: "GST", isRight: true, cell: ({ taxAmount }) => amount(taxAmount) },
    { header: "Total", isRight: true, cell: ({ total }) => amount(total) },
  ];
  return columns.filter((column) => column !== false);
}

/** Text in the margins of the page, which only the style sheet can fill. Without what could end the string. */
const cssText = (text: string) => `"${text.replace(/["\\<>\p{Cc}]/gu, " ")}"`;

/** An invoice on A4 paper. It shows what it is given and calculates nothing. */
export function InvoiceSheet({ invoice }: { invoice: BillContent }) {
  const {
    title,
    number,
    statement,
    issuer,
    recipient,
    facts,
    priceNote,
    lines,
    amounts,
    totalInWords,
    payment,
    signatory,
  } = invoice;
  const columns = columnsOf(lines, amounts.isTaxShown !== false);
  return (
    <article aria-label={`${title} ${number}`} className="invoice-sheet text-[9pt] leading-snug text-black">
      <style>{`@page invoice { @bottom-left { content: ${cssText(`${title} ${number}`)} } }`}</style>
      {statement && <p className="mb-2 text-center text-[8pt]">{statement}</p>}
      <header className="border-b-2 border-black pb-3 text-center">
        {/* With room above it for the marks of scripts such as Gujarati, which the edge of the page would cut off. */}
        <h1 className="pt-[1mm] text-[17pt] leading-normal font-bold wrap-anywhere">{issuer.name}</h1>
        <div className="flex flex-wrap justify-center gap-x-5">
          {issuer.details.map(
            (detail, index) =>
              detail && (
                // The first one is the address. The others share lines.
                <p key={index} className={`wrap-anywhere whitespace-pre-line ${index === 0 ? "basis-full" : ""}`}>
                  {detail}
                </p>
              ),
          )}
        </div>
      </header>
      <h2 className="border-b border-black py-1.5 text-center text-[12pt] font-bold tracking-widest uppercase">
        {title}
      </h2>
      <div className="grid grid-cols-[3fr_2fr] border-b border-black">
        <section aria-label={recipient.role} className="border-r border-black py-2 pr-3">
          <p className="text-[8pt] uppercase">{recipient.role}</p>
          <p className="text-[10.5pt] font-semibold wrap-anywhere">{recipient.name}</p>
          {recipient.details.filter(Boolean).map((detail, index) => (
            <p key={index} className="wrap-anywhere whitespace-pre-line">
              {detail}
            </p>
          ))}
        </section>
        <dl className="grid grid-cols-[auto_1fr] content-start gap-x-3 gap-y-1 py-2 pl-3">
          {facts.map(
            ({ label, value }) =>
              value && (
                <div key={label} className="contents">
                  <dt>{label}</dt>
                  <dd className="text-right font-semibold wrap-anywhere">{value}</dd>
                </div>
              ),
          )}
        </dl>
      </div>
      <table className="mt-3 w-full border-collapse text-[7pt] tabular-nums">
        <thead>
          <tr className="bg-neutral-200">
            {columns.map(({ header, isRight }) => (
              <th
                key={header}
                scope="col"
                className={`border border-black px-[0.8mm] py-1 whitespace-nowrap ${isRight ? "text-right" : "text-left"}`}
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => (
            <tr key={index} className="break-inside-avoid">
              {columns.map(({ header, isRight, wraps, className = "", cell }) => (
                <td
                  key={header}
                  className={`border border-black px-[0.8mm] py-1 align-top ${isRight ? "text-right" : ""} ${wraps ? "" : "whitespace-nowrap"} ${className}`}
                >
                  {cell(line, index)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 break-inside-avoid">
        <div className="flex items-start justify-between gap-6">
          <div className="min-w-0 flex-1 space-y-2">
            {totalInWords && (
              <p>
                Amount in words: <span className="font-semibold">{totalInWords}</span>
              </p>
            )}
            {priceNote && <p>{priceNote}</p>}
            {payment && (
              <section aria-label="Bank details" className="flex items-start gap-4 border border-black p-2">
                {payment.details.length > 0 && (
                  <div className="min-w-0 flex-1">
                    <h3 className="mb-1 font-semibold">Bank details</h3>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                      {payment.details.map(({ label, value }) => (
                        <div key={label} className="contents">
                          <dt>{label}</dt>
                          <dd className="font-medium wrap-anywhere">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}
                {payment.qrImage && (
                  <figure className="shrink-0 text-center">
                    <img src={payment.qrImage} alt="Payment QR code" className="size-[32mm] object-contain" />
                    <figcaption className="text-[8pt]">Scan to pay</figcaption>
                  </figure>
                )}
              </section>
            )}
          </div>
          <div className="w-[68mm] shrink-0 [&_dl]:text-[9pt]">
            <AmountSummary {...amounts} />
          </div>
        </div>
        {signatory && (
          <footer className="mt-6 ml-auto w-[68mm] text-center">
            <p className="font-semibold wrap-anywhere">For {signatory}</p>
            <p className="mt-14 border-t border-black pt-1">Authorized Signatory</p>
          </footer>
        )}
      </div>
    </article>
  );
}
