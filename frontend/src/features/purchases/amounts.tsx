import { cn } from "cn";
import { Decimal } from "decimal.js";
import { formatAmount } from "@/lib/format";

interface Amounts {
  subtotal?: string;
  discountAmount?: string;
  taxableAmount?: string;
  cgstAmount?: string;
  sgstAmount?: string;
  igstAmount?: string;
  totalTax?: string;
  roundOff?: string;
  grandTotal?: string;
}

const isZero = (value: string | undefined) => value !== undefined && new Decimal(value).isZero();

/**
 * How the total of a bill or return comes about.
 *
 * @param isTaxDivided False while it is not known which GST applies.
 */
export function AmountSummary({ amounts, isTaxDivided = true }: { amounts: Amounts; isTaxDivided?: boolean }) {
  const rows: { label: string; value: string | undefined; isShown: boolean }[] = [
    { label: "Amount before discount", value: amounts.subtotal, isShown: amounts.subtotal !== undefined },
    {
      label: "Discount",
      value: amounts.discountAmount && new Decimal(amounts.discountAmount).negated().toFixed(),
      isShown: amounts.discountAmount !== undefined && !isZero(amounts.discountAmount),
    },
    { label: "Taxable amount", value: amounts.taxableAmount, isShown: true },
    { label: "CGST", value: amounts.cgstAmount, isShown: isTaxDivided && !isZero(amounts.cgstAmount) },
    { label: "SGST", value: amounts.sgstAmount, isShown: isTaxDivided && !isZero(amounts.sgstAmount) },
    { label: "IGST", value: amounts.igstAmount, isShown: isTaxDivided && !isZero(amounts.igstAmount) },
    { label: "Total GST", value: amounts.totalTax, isShown: true },
    { label: "Round-off", value: amounts.roundOff, isShown: !isZero(amounts.roundOff) },
  ];
  return (
    <dl className="space-y-1.5 text-sm">
      {rows
        .filter(({ isShown }) => isShown)
        .map(({ label, value }) => (
          <Row key={label} label={label} value={formatAmount(value)} />
        ))}
      <Row label="Grand total" value={formatAmount(amounts.grandTotal)} isTotal />
    </dl>
  );
}

export function Row({ label, value, isTotal }: { label: string; value: string; isTotal?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-4", isTotal && "border-t pt-2 text-base font-semibold")}>
      <dt className={cn(!isTotal && "text-muted-foreground")}>{label}</dt>
      <dd className="text-right tabular-nums">{value}</dd>
    </div>
  );
}
