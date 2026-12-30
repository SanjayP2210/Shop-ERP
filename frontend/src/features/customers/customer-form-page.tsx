import { FormProvider } from "react-hook-form";
import { useParams } from "react-router";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { useRecordForm } from "@/lib/use-record-form";
import { type Customer, customerFormValues, customerSchema, customers, newCustomerSchema } from "./api";
import { CUSTOMERS_CRUMB } from "./crumb";
import { CustomerFields } from "./customer-fields";

function CustomerForm({ customer }: { customer?: Customer }) {
  const { form, submit, isPending, error } = useRecordForm({
    schema: customer ? customerSchema : newCustomerSchema,
    initial: customerFormValues(customer),
    id: customer?.id,
    create: customers.useCreate().mutateAsync,
    update: customers.useUpdate().mutateAsync,
  });
  const { leave, dialog } = useUnsavedChanges(form.formState.isDirty);

  return (
    <FormProvider {...form}>
      <FormPage
        submitLabel={customer ? "Save changes" : "Create debtor"}
        cancelTo={customer ? `/customers/${customer.id}` : "/customers"}
        {...{ error, isPending }}
        onSubmit={() => submit((id) => leave(`/customers/${id}`))}
      >
        <CustomerFields isNew={!customer} />
      </FormPage>
      {dialog}
    </FormProvider>
  );
}

export function NewCustomerPage() {
  return (
    <>
      <PageHeader title="Create debtor" parents={[CUSTOMERS_CRUMB]} />
      <CustomerForm />
    </>
  );
}

export function EditCustomerPage() {
  const { id = "" } = useParams();
  const { data: customer, error, isFetchedAfterMount, refetch } = customers.useDetails(id, { fresh: true });
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  // Not from the cache, or old values could be saved again.
  if (!customer || !isFetchedAfterMount) return <LoadingSkeleton lines={8} />;
  return (
    <>
      <PageHeader
        crumb="Edit"
        title={`Edit ${customer.name}`}
        parents={[CUSTOMERS_CRUMB, { label: customer.name, to: `/customers/${id}` }]}
      />
      <CustomerForm customer={customer} />
    </>
  );
}
