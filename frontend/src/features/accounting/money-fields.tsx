import type { FieldErrors, UseFormReturn } from "react-hook-form";
import { DateField, TextAreaField } from "@/components/shared/form-fields";
import { MethodFields, type MethodForm, type MethodOptions } from "@/features/cash-bank";
import type { MoneyValues } from "./money-options";

/** When and how the money moved. */
export function MoneyFields({
  form,
  errors,
  options,
  paymentDate,
  today,
  disabled,
}: {
  form: Pick<UseFormReturn<MoneyValues>, "register" | "setValue">;
  errors: FieldErrors<MoneyValues>;
  options: MethodOptions;
  paymentDate: string;
  today: string;
  disabled?: boolean;
}) {
  return (
    <>
      <DateField
        label="Date"
        required
        max={today}
        disabled={disabled}
        error={errors.paymentDate?.message}
        {...form.register("paymentDate")}
      />
      <MethodFields
        form={form as unknown as MethodForm}
        errors={errors}
        options={options}
        paidOn={paymentDate || today}
        disabled={disabled}
      />
      <TextAreaField
        label="Notes"
        className="sm:col-span-2 lg:col-span-3"
        disabled={disabled}
        error={errors.notes?.message}
        {...form.register("notes")}
      />
    </>
  );
}
