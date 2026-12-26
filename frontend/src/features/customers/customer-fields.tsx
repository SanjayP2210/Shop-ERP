import { Controller, useFormContext } from "react-hook-form";
import { FormSection, TextField } from "@/components/shared/form-fields";
import { AddressSection, ContactSection, NotesSection, TypeField } from "@/features/parties";
import { CUSTOMER_TYPES, type CustomerForm } from "./api";
import { ShippingAddressesSection } from "./shipping-addresses-section";

/** All fields of a customer, for a page or a dialog. */
export function CustomerFields({ isNew }: { isNew: boolean }) {
  const { register, control, formState } = useFormContext<CustomerForm>();
  const { errors } = formState;
  return (
    <>
      <FormSection title="Customer">
        <TextField label="Customer name" required error={errors.name?.message} {...register("name")} />
        <Controller
          control={control}
          name="customerType"
          render={({ field, fieldState }) => (
            <TypeField
              value={field.value}
              onChange={field.onChange}
              options={CUSTOMER_TYPES}
              error={fieldState.error?.message}
            />
          )}
        />
        <TextField
          label="Customer code"
          required={!isNew}
          className="[&_input]:uppercase"
          hint={isNew ? "Leave it empty to get the next free code" : undefined}
          error={errors.customerCode?.message}
          {...register("customerCode")}
        />
      </FormSection>
      <ContactSection />
      <AddressSection />
      <ShippingAddressesSection />
      <NotesSection />
    </>
  );
}
