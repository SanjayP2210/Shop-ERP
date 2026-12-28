import { NO_VALUE, formatAmount, formatDate, formatPercent, formatQuantity, formatUnitPrice } from "@/lib/format";
import { AmountSummary } from "./amounts";

export interface PrintedParty {
  /** For example "Bill to". */
  role: string;
  name: string;
  /** Address, GSTIN and phone number, as far as they are known. */
  details: readonly (string | null | undefined | false)[];
}

export interface PrintedLine {
  name: string;
  hsnCode?: string | null;
  batchNumber?: string | null;
  expiryDate?: string | null;
  quantity: string;
  unit: string;
  /** Like all amounts, missing for users who may not see it. */
  unitPrice?: string;
  gstRate: string;
  taxableAmount?: string;
  taxAmount?: string;
  total?: string;
}

export interface PrintedBillProps {
  title: string;
  /** What the document is not, for example that it is only a draft. */
  notice?: string;
  issuer: PrintedParty;
  recipient: PrintedParty;
  facts: readonly { label: string; value: string | null | undefined }[];
  /** For example whether prices include GST. */
  priceNote?: string;
  lines: readonly PrintedLine[];
  /** As `AmountSummary` shows them. Missing for users who may not see them. */
  amounts?: Parameters<typeof AmountSummary>[0];
  notes?: string | null;
}

function Party({ role, name, details }: PrintedParty) {
  return (
    <div>
      <p className="text-xs uppercase">{role}</p>
      <p className="font-semibold">{name}</p>
      {details.filter(Boolean).map((detail, index) => (
        <p key={index} className="whitespace-pre-line">
          {detail}
        </p>
      ))}
    </div>
  );
}

/** A purchase or sales bill on paper. The only layout there is, so that both look the same. */
export function PrintedBill({
  title,
  notice,
  issuer,
  recipient,
  facts,
  priceNote,
  lines,
  amounts,
  notes,
}: PrintedBillProps) {
  const cell = "border border-black px-1.5 py-1 align-top";
  const right = `${cell} text-right tabular-nums whitespace-nowrap`;
  return (
    <article aria-label={title} className="space-y-4 text-sm text-black">
      <header className="flex items-start justify-between gap-6 border-b border-black pb-3">
        <h1 className="text-xl font-bold">{title}</h1>
        <dl className="grid grid-cols-[auto_auto] gap-x-3 text-right">
          {facts
            .filter(({ value }) => value)
            .map(({ label, value }) => (
              <div key={label} className="contents">
                <dt>{label}</dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ))}
        </dl>
      </header>
      {notice && <p className="border border-black px-2 py-1 font-semibold">{notice}</p>}
      <div className="grid grid-cols-2 gap-6">
        <Party {...issuer} />
        <Party {...recipient} />
      </div>
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr>
            {["No.", "Product", "HSN", "Quantity", "Price", "Taxable", "GST", "GST amount", "Total"].map((name) => (
              <th key={name} scope="col" className={`${cell} text-left`}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => (
            <tr key={index} className="break-inside-avoid">
              <td className={cell}>{index + 1}</td>
              <td className={cell}>
                {line.name}
                {line.batchNumber && (
                  <span className="block">
                    Batch {line.batchNumber}
                    {line.expiryDate && `, expires ${formatDate(line.expiryDate)}`}
                  </span>
                )}
              </td>
              <td className={cell}>{line.hsnCode ?? NO_VALUE}</td>
              <td className={right}>
                {formatQuantity(line.quantity)} {line.unit}
              </td>
              <td className={right}>{line.unitPrice === undefined ? NO_VALUE : formatUnitPrice(line.unitPrice)}</td>
              <td className={right}>{formatAmount(line.taxableAmount)}</td>
              <td className={right}>{formatPercent(line.gstRate)}</td>
              <td className={right}>{formatAmount(line.taxAmount)}</td>
              <td className={right}>{formatAmount(line.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex break-inside-avoid items-start justify-between gap-8">
        <div className="max-w-sm space-y-2">
          {priceNote && <p>{priceNote}</p>}
          {notes && <p className="whitespace-pre-line">Notes: {notes}</p>}
        </div>
        {amounts && (
          <div className="w-72">
            <AmountSummary {...amounts} />
          </div>
        )}
      </div>
    </article>
  );
}
