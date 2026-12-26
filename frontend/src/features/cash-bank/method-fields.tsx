import type { FieldErrors, UseFormReturn } from "react-hook-form";
import { DateField, FormField, TextField } from "@/components/shared/form-fields";
import { SimpleSelect } from "@/components/shared/simple-select";
import type { MethodOptions, MethodValues } from "./method-options";

export type MethodForm = Pick<UseFormReturn<MethodValues>, "register" | "setValue">;

/** How money moved. The methods are those of the business, never a list of this application. */
export function MethodFields({
  form: { register, setValue },
  errors,
  options: { methods, method, accounts, account },
  paidOn,
  disabled,
}: {
  form: MethodForm;
  errors: FieldErrors<MethodValues>;
  options: MethodOptions;
  /** No cheque may be dated after it. */
  paidOn: string;
  disabled?: boolean;
}) {
  const isCheque = method?.kind === "CHEQUE";
  return (
    <>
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
          max={paidOn}
          disabled={disabled}
          error={errors.chequeDate?.message}
          {...register("chequeDate")}
        />
      )}
    </>
  );
}
