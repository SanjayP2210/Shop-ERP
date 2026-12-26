import type { FieldErrors, UseFormRegister, UseFormSetValue } from "react-hook-form";
import { DateField, FormField, TextAreaField, TextField } from "@/components/shared/form-fields";
import { SimpleSelect } from "@/components/shared/simple-select";
import type { MoneyValues, useMoneyOptions } from "./money-options";

/** How the money moved. The methods are those of the business, never a list of this application. */
export function MoneyFields({
  register,
  errors,
  setValue,
  options,
  paymentDate,
  today,
  disabled,
}: {
  register: UseFormRegister<MoneyValues>;
  errors: FieldErrors<MoneyValues>;
  setValue: UseFormSetValue<MoneyValues>;
  options: ReturnType<typeof useMoneyOptions>;
  paymentDate: string;
  today: string;
  disabled?: boolean;
}) {
  const { methods, method, accounts, account } = options;
  const isCheque = method?.kind === "CHEQUE";
  return (
    <>
      <DateField
        label="Date"
        required
        max={today}
        disabled={disabled}
        error={errors.paymentDate?.message}
        {...register("paymentDate")}
      />
      <FormField label="Payment method" required error={errors.paymentMethodId?.message}>
        {(control) => (
          <SimpleSelect
            {...control}
            label="Payment method"
            placeholder="Choose a method…"
            className="w-full bg-card"
            disabled={disabled}
            value={method?.id ?? ""}
            onChange={(id) => {
              setValue("paymentMethodId", id, { shouldDirty: true, shouldValidate: Boolean(errors.paymentMethodId) });
              // The account and the cheque date belong to the method before.
              setValue("financialAccountId", "");
              setValue("chequeDate", "");
            }}
            options={methods.map(({ id, name }) => ({ value: id, label: name }))}
          />
        )}
      </FormField>
      <FormField
        label="Cash or bank account"
        required
        error={errors.financialAccountId?.message}
        hint={
          method && accounts.length === 0 ? "No active account fits this method. An owner has to add one." : undefined
        }
      >
        {(control) => (
          <SimpleSelect
            {...control}
            label="Cash or bank account"
            placeholder="Choose an account…"
            className="w-full bg-card"
            disabled={disabled || accounts.length === 0}
            value={account?.id ?? ""}
            onChange={(id) => setValue("financialAccountId", id, { shouldDirty: true })}
            options={accounts.map(({ id, name }) => ({ value: id, label: name }))}
          />
        )}
      </FormField>
      <TextField
        label={isCheque ? "Cheque number" : "Reference number"}
        required={isCheque}
        hint={method?.kind === "UPI" || method?.kind === "BANK_TRANSFER" ? "The transaction ID of the bank" : undefined}
        disabled={disabled}
        error={errors.referenceNumber?.message}
        {...register("referenceNumber")}
      />
      {isCheque && (
        <DateField
          label="Cheque date"
          required
          max={paymentDate || today}
          disabled={disabled}
          error={errors.chequeDate?.message}
          {...register("chequeDate")}
        />
      )}
      <TextAreaField
        label="Notes"
        className="sm:col-span-2 lg:col-span-3"
        disabled={disabled}
        error={errors.notes?.message}
        {...register("notes")}
      />
    </>
  );
}
