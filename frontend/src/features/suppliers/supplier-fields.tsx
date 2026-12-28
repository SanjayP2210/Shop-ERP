import { useFormContext } from "react-hook-form";
import { FormSection, TextAreaField } from "@/components/shared/form-fields";
import { ContactSection, NotesSection, PartySection } from "@/features/parties";
import type { SupplierForm } from "./api";

/** All fields of a supplier, for a page or a dialog. */
export function SupplierFields({ isNew }: { isNew: boolean }) {
  const { register, formState } = useFormContext<SupplierForm>();
  return (
    <>
      <PartySection noun="supplier" isNew={isNew} />
      <ContactSection />
      <FormSection title="Shipping address">
        <TextAreaField
          label="Shipping address"
          hint="Where goods are sent from, if it is not the address above"
          className="sm:col-span-2 lg:col-span-3"
          error={formState.errors.shippingAddress?.message}
          {...register("shippingAddress")}
        />
      </FormSection>
      <NotesSection />
    </>
  );
}
