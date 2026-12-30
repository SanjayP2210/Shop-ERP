import { useState } from "react";
import { FormProvider } from "react-hook-form";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FormDialog } from "@/components/shared/form-dialog";
import { useRecordForm } from "@/lib/use-record-form";
import { customerFormValues, customers, newCustomerSchema } from "./api";
import { CustomerFields } from "./customer-fields";

/** Adds a customer without leaving the page. Render it outside other forms, or saving also submits those. */
export function NewCustomerDialog({ onCreated, onClose }: { onCreated: (id: string) => void; onClose: () => void }) {
  const { form, submit, isPending, error } = useRecordForm({
    schema: newCustomerSchema,
    initial: customerFormValues(),
    create: customers.useCreate().mutateAsync,
    update: customers.useUpdate().mutateAsync,
  });
  const { isDirty } = form.formState;
  const [isDiscarding, setIsDiscarding] = useState(false);
  return (
    <FormProvider {...form}>
      <FormDialog
        title="New debtor"
        submitLabel="Create debtor"
        className="sm:max-w-4xl"
        {...{ error, isPending }}
        onSubmit={() => submit(onCreated)}
        onClose={() => (isDirty ? setIsDiscarding(true) : onClose())}
      >
        <CustomerFields isNew />
      </FormDialog>
      <ConfirmDialog
        open={isDiscarding}
        title="Discard the new debtor?"
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={onClose}
        onCancel={() => setIsDiscarding(false)}
      >
        What you entered for this debtor has not been saved.
      </ConfirmDialog>
    </FormProvider>
  );
}
