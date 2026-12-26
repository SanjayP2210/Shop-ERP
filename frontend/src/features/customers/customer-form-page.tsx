import { Controller, FormProvider } from "react-hook-form";
import { useParams } from "react-router";
import { FormSection, TextField } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { AddressSection, ContactSection, NotesSection, TypeField, partyFormValues } from "@/features/parties";
import { useRecordForm } from "@/lib/use-record-form";
import {
  CUSTOMER_TYPES,
  type Customer,
  type CustomerForm as CustomerValues,
  newCustomerSchema,
  customerSchema,
  customers,
} from "./api";
import { CUSTOMERS_CRUMB } from "./crumb";
import { ShippingAddressesSection } from "./shipping-addresses-section";

const initialValues = (customer?: Customer): CustomerValues => ({
  ...partyFormValues(customer),
  customerCode: customer?.customerCode ?? "",
  customerType: customer?.customerType ?? "",
  shippingAddresses: customer?.shippingAddresses ?? [],
});

function CustomerForm({ customer }: { customer?: Customer }) {
  const { form, submit, isPending, error } = useRecordForm({
    schema: customer ? customerSchema : newCustomerSchema,
    initial: initialValues(customer),
    id: customer?.id,
    create: customers.useCreate().mutateAsync,
    update: customers.useUpdate().mutateAsync,
  });
  const { register, control, formState } = form;
  const { errors } = formState;
  const { leave, dialog } = useUnsavedChanges(formState.isDirty);

  return (
    <FormProvider {...form}>
      <FormPage
        submitLabel={customer ? "Save changes" : "Add customer"}
        cancelTo={customer ? `/customers/${customer.id}` : "/customers"}
        {...{ error, isPending }}
        onSubmit={() => submit((id) => leave(`/customers/${id}`))}
      >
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
            required={customer !== undefined}
            className="[&_input]:uppercase"
            hint={customer ? undefined : "Leave it empty to get the next free code"}
            error={errors.customerCode?.message}
            {...register("customerCode")}
          />
        </FormSection>
        <ContactSection />
        <AddressSection />
        <ShippingAddressesSection />
        <NotesSection />
      </FormPage>
      {dialog}
    </FormProvider>
  );
}

export function NewCustomerPage() {
  return (
    <>
      <PageHeader title="Add customer" parents={[CUSTOMERS_CRUMB]} />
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
