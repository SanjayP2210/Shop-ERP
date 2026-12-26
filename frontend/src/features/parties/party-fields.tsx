import { Controller, useFormContext } from "react-hook-form";
import { FormSection, TextAreaField, TextField } from "@/components/shared/form-fields";
import type { PartyForm } from "./schemas";
import { StateField } from "./state-field";

/** The contact fields of a form whose values include those of {@link PartyForm}. */
export function ContactSection() {
  const { register, formState } = useFormContext<PartyForm>();
  const { errors } = formState;
  return (
    <FormSection title="Contact">
      <TextField label="Contact person" error={errors.contactPerson?.message} {...register("contactPerson")} />
      <TextField label="Phone" type="tel" error={errors.phone?.message} {...register("phone")} />
      <TextField
        label="Alternate phone"
        type="tel"
        error={errors.alternatePhone?.message}
        {...register("alternatePhone")}
      />
      <TextField label="Email" type="email" error={errors.email?.message} {...register("email")} />
    </FormSection>
  );
}

export function AddressSection() {
  const { register, control, formState } = useFormContext<PartyForm>();
  const { errors } = formState;
  return (
    <FormSection title="Tax and billing address">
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
            error={fieldState.error?.message}
            hint="Decides between CGST with SGST and IGST"
          />
        )}
      />
      <TextField label="City" error={errors.city?.message} {...register("city")} />
      <TextAreaField
        label="Billing address"
        className="sm:col-span-2 lg:row-span-2"
        error={errors.billingAddress?.message}
        {...register("billingAddress")}
      />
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
