import { Controller, useFormContext } from "react-hook-form";
import { FormSection, TextAreaField, TextField } from "@/components/shared/form-fields";
import type { PartyForm } from "./schemas";
import { StateField } from "./state-field";
import { TradeTypeField } from "./type-field";
import { type PartyNoun, partyLabel } from "./nouns";

/** What a debtor or creditor is entered with, for a form whose values include those of {@link PartyForm}. */
export function PartySection({ noun, isNew }: { noun: PartyNoun; isNew: boolean }) {
  const { register, control, formState } = useFormContext<PartyForm>();
  const { errors } = formState;
  const label = partyLabel(noun);
  return (
    <FormSection title={label}>
      <TextField label={`${label} name`} required error={errors.name?.message} {...register("name")} />
      <TextField label="Mobile number" type="tel" error={errors.phone?.message} {...register("phone")} />
      <Controller
        control={control}
        name="tradeType"
        render={({ field, fieldState }) => (
          <TradeTypeField
            label={noun === "customer" ? "Debtors type" : "Creditor type"}
            value={field.value}
            onChange={field.onChange}
            error={fieldState.error?.message}
          />
        )}
      />
      <TextAreaField
        label="Address"
        className="sm:col-span-2 lg:row-span-2"
        error={errors.billingAddress?.message}
        {...register("billingAddress")}
      />
      <TextField
        label="GSTIN"
        className="[&_input]:uppercase"
        hint="15 characters. Leave it empty if there is none"
        error={errors.gstin?.message}
        {...register("gstin")}
      />
      <Controller
        control={control}
        name="stateCode"
        render={({ field, fieldState }) => (
          <StateField
            value={field.value}
            onChange={field.onChange}
            required={!isNew}
            error={fieldState.error?.message}
            hint={
              isNew
                ? "Decides the type of GST. Left empty, it is that of the GSTIN or of your business"
                : "Decides between CGST with SGST and IGST"
            }
          />
        )}
      />
      <TextField
        label="D.L. number"
        className="sm:col-span-2"
        placeholder="XX-YYY-20B-000000,XX-YYY-20B-000001"
        hint="Separate several numbers with commas"
        error={errors.drugLicenceNumbers?.message}
        {...register("drugLicenceNumbers")}
      />
      <TextField label="PAN number" className="[&_input]:uppercase" error={errors.pan?.message} {...register("pan")} />
      <TextField
        label="Food licence number"
        inputMode="numeric"
        hint="14 digits"
        error={errors.foodLicenceNumber?.message}
        {...register("foodLicenceNumber")}
      />
    </FormSection>
  );
}

export function ContactSection() {
  const { register, formState } = useFormContext<PartyForm>();
  const { errors } = formState;
  return (
    <FormSection title="More contact details">
      <TextField label="Contact person" error={errors.contactPerson?.message} {...register("contactPerson")} />
      <TextField
        label="Alternate phone"
        type="tel"
        error={errors.alternatePhone?.message}
        {...register("alternatePhone")}
      />
      <TextField label="Email" type="email" error={errors.email?.message} {...register("email")} />
      <TextField label="City" error={errors.city?.message} {...register("city")} />
      <TextField label="PIN or postal code" error={errors.postalCode?.message} {...register("postalCode")} />
      <TextField
        label="Country"
        maxLength={2}
        placeholder="IN"
        className="[&_input]:uppercase"
        hint="Two-letter code"
        error={errors.country?.message}
        {...register("country")}
      />
    </FormSection>
  );
}

export function NotesSection() {
  const { register, formState } = useFormContext<PartyForm>();
  return (
    <FormSection title="Notes">
      <TextAreaField
        label="Notes"
        hint="Only seen inside the business"
        className="sm:col-span-2 lg:col-span-3"
        error={formState.errors.notes?.message}
        {...register("notes")}
      />
    </FormSection>
  );
}
