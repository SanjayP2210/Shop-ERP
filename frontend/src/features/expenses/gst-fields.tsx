import type { FieldErrors, UseFormReturn } from "react-hook-form";
import { Row } from "@/components/shared/amounts";
import { DateField, DecimalField, FormField, TextField } from "@/components/shared/form-fields";
import { SimpleSelect } from "@/components/shared/simple-select";
import { Button } from "@/components/ui/button";
import { parse } from "@/lib/amounts";
import { formatMoney } from "@/lib/format";
import { GST_OPTIONS, type Gst, type GstAmounts, NO_AMOUNTS, TAXES, billTotal } from "./gst";

export interface BillValues extends GstAmounts {
  gst: Gst | "";
  amount: string;
  billNumber: string;
  billDate: string;
  payeeGstin: string;
}
export type BillForm = Pick<UseFormReturn<BillValues>, "register" | "setValue">;

/** The bill as it is on paper. Its amounts are typed and compared, never worked out or corrected. */
export function BillFields({
  form: { register, setValue },
  errors,
  bill,
  today,
  isSubmitted,
  disabled,
}: {
  form: BillForm;
  errors: FieldErrors<BillValues>;
  /** What is typed now. */
  bill: Pick<BillValues, "gst" | "amount" | keyof GstAmounts>;
  today: string;
  isSubmitted: boolean;
  disabled?: boolean;
}) {
  const { gst, amount } = bill;
  const hasGst = gst !== "" && gst !== "NONE";
  const total = billTotal(gst, bill);
  const paid = parse(amount);
  return (
    <>
      <TextField
        label="Bill number"
        required={hasGst}
        disabled={disabled}
        error={errors.billNumber?.message}
        {...register("billNumber")}
      />
      <DateField
        label="Bill date"
        required={hasGst}
        max={today}
        hint="The date on the bill, which may be before the payment"
        disabled={disabled}
        error={errors.billDate?.message}
        {...register("billDate")}
      />
      <TextField
        label="GSTIN of the payee"
        required={hasGst}
        maxLength={15}
        className="[&_input]:uppercase"
        disabled={disabled}
        error={errors.payeeGstin?.message}
        {...register("payeeGstin")}
      />
      <FormField label="GST on the bill" required error={errors.gst?.message}>
        {(control) => (
          <SimpleSelect
            {...control}
            label="GST on the bill"
            placeholder="Choose what is on the bill…"
            className="w-full bg-card"
            disabled={disabled}
            value={gst}
            onChange={(value) => {
              const next = value as Gst;
              setValue("gst", next, { shouldDirty: true });
              // A hidden amount must not be sent.
              const kept = TAXES[next].map(({ name }) => name as keyof GstAmounts);
              if (next !== "NONE") kept.push("taxableAmount", "roundOff");
              for (const name of Object.keys(NO_AMOUNTS) as (keyof GstAmounts)[]) {
                if (!kept.includes(name)) setValue(name, "", { shouldValidate: isSubmitted });
              }
            }}
            options={GST_OPTIONS}
          />
        )}
      </FormField>
      {hasGst && (
        <>
          <DecimalField
            label="Taxable amount"
            required
            prefix="₹"
            disabled={disabled}
            error={errors.taxableAmount?.message}
            {...register("taxableAmount")}
          />
          {TAXES[gst].map(({ name, label }) => (
            <DecimalField
              key={name}
              label={label}
              required
              prefix="₹"
              disabled={disabled}
              error={errors[name]?.message}
              {...register(name)}
            />
          ))}
          {/* Not a decimal field: the keypad of a phone has no minus for that. */}
          <TextField
            label="Round-off"
            prefix="₹"
            hint="From -1.00 to 1.00, as on the bill"
            disabled={disabled}
            error={errors.roundOff?.message}
            {...register("roundOff")}
          />
        </>
      )}
      {total && (
        <div className="rounded-md border bg-muted/40 p-3 sm:col-span-2 sm:p-4 lg:col-span-3">
          <dl aria-label="Sum of the bill" className="max-w-sm space-y-1.5 text-sm">
            <Row label="The bill adds up to" value={formatMoney(total.toFixed())} />
            <Row label="Amount paid" value={paid ? formatMoney(paid.toFixed()) : "Not entered"} />
            {paid && !paid.equals(total) && (
              <Row label="Difference" value={formatMoney(paid.minus(total).toFixed())} isTotal />
            )}
          </dl>
          {paid?.equals(total) ? (
            <p className="mt-2 text-sm text-success">Both are the same.</p>
          ) : (
            <div className="mt-3 space-y-2">
              <p className="text-sm text-muted-foreground">
                Compare both with the bill. The amount has to be the total of the bill.
              </p>
              {total.greaterThan(0) && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  // Wraps on a phone, where a long amount would be wider than the card.
                  className="h-auto min-h-8 py-1 whitespace-normal"
                  disabled={disabled}
                  onClick={() =>
                    setValue("amount", total.toFixed(2), { shouldDirty: true, shouldValidate: isSubmitted })
                  }
                >
                  Use {formatMoney(total.toFixed())} as the amount
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
