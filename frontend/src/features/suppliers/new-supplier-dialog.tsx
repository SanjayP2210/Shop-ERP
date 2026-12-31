import { useState } from "react";
import { FormProvider } from "react-hook-form";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FormDialog } from "@/components/shared/form-dialog";
import { useRecordForm } from "@/lib/use-record-form";
import { newSupplierSchema, supplierFormValues, suppliers } from "./api";
import { SupplierFields } from "./supplier-fields";

/** Adds a supplier without leaving the page. Render it outside other forms, or saving also submits those. */
export function NewSupplierDialog({ onCreated, onClose }: { onCreated: (id: string) => void; onClose: () => void }) {
  const { form, submit, isPending, error } = useRecordForm({
    schema: newSupplierSchema,
    initial: supplierFormValues(),
    create: suppliers.useCreate().mutateAsync,
    update: suppliers.useUpdate().mutateAsync,
  });
  const { isDirty } = form.formState;
  const [isDiscarding, setIsDiscarding] = useState(false);
  return (
    <FormProvider {...form}>
      <FormDialog
        title="New creditor"
        submitLabel="Create creditor"
        className="sm:max-w-4xl"
        {...{ error, isPending }}
        onSubmit={() => submit(onCreated)}
        onClose={() => (isDirty ? setIsDiscarding(true) : onClose())}
      >
        <SupplierFields isNew />
      </FormDialog>
      <ConfirmDialog
        open={isDiscarding}
        title="Discard the new creditor?"
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={onClose}
        onCancel={() => setIsDiscarding(false)}
      >
        What you entered for this creditor has not been saved.
      </ConfirmDialog>
    </FormProvider>
  );
}
