import { cn } from "cn";
import { type AmountOptions, amountRows } from "@/lib/amount-rows";
import { formatAmount } from "@/lib/format";

/** How the total of a bill, invoice or return comes about. */
export function AmountSummary(options: AmountOptions) {
  return (
    <dl className="space-y-1.5 text-sm">
      {amountRows(options).map(({ label, value }) => (
        <Row key={label} label={label} value={formatAmount(value)} />
      ))}
      <Row label="Grand total" value={formatAmount(options.amounts.grandTotal)} isTotal />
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
