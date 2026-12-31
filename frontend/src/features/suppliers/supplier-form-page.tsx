import { FormProvider } from "react-hook-form";
import { useParams } from "react-router";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { useRecordForm } from "@/lib/use-record-form";
import { type Supplier, newSupplierSchema, supplierFormValues, supplierSchema, suppliers } from "./api";
import { SUPPLIERS_CRUMB } from "./crumb";
import { SupplierFields } from "./supplier-fields";

function SupplierForm({ supplier }: { supplier?: Supplier }) {
  const { form, submit, isPending, error } = useRecordForm({
    schema: supplier ? supplierSchema : newSupplierSchema,
    initial: supplierFormValues(supplier),
    id: supplier?.id,
    create: suppliers.useCreate().mutateAsync,
    update: suppliers.useUpdate().mutateAsync,
  });
  const { leave, dialog } = useUnsavedChanges(form.formState.isDirty);

  return (
    <FormProvider {...form}>
      <FormPage
        submitLabel={supplier ? "Save changes" : "Create creditor"}
        cancelTo={supplier ? `/suppliers/${supplier.id}` : "/suppliers"}
        {...{ error, isPending }}
        onSubmit={() => submit((id) => leave(`/suppliers/${id}`))}
      >
        <SupplierFields isNew={!supplier} />
      </FormPage>
      {dialog}
    </FormProvider>
  );
}

export function NewSupplierPage() {
  return (
    <>
      <PageHeader title="Create creditor" parents={[SUPPLIERS_CRUMB]} />
      <SupplierForm />
    </>
  );
}

export function EditSupplierPage() {
  const { id = "" } = useParams();
  const { data: supplier, error, isFetchedAfterMount, refetch } = suppliers.useDetails(id, { fresh: true });
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  // Not from the cache, or old values could be saved again.
  if (!supplier || !isFetchedAfterMount) return <LoadingSkeleton lines={8} />;
  return (
    <>
      <PageHeader
        crumb="Edit"
        title={`Edit ${supplier.name}`}
        parents={[SUPPLIERS_CRUMB, { label: supplier.name, to: `/suppliers/${id}` }]}
      />
      <SupplierForm supplier={supplier} />
    </>
  );
}
