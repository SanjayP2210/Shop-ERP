import { Controller, FormProvider } from "react-hook-form";
import { useParams } from "react-router";
import { FormSection, TextAreaField, TextField } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { AddressSection, ContactSection, NotesSection, TypeField, partyFormValues } from "@/features/parties";
import { useRecordForm } from "@/lib/use-record-form";
import {
  SUPPLIER_TYPES,
  type Supplier,
  type SupplierForm as SupplierValues,
  newSupplierSchema,
  supplierSchema,
  suppliers,
} from "./api";
import { SUPPLIERS_CRUMB } from "./crumb";

const initialValues = (supplier?: Supplier): SupplierValues => ({
  ...partyFormValues(supplier),
  supplierCode: supplier?.supplierCode ?? "",
  supplierType: supplier?.supplierType ?? "COMPANY",
  shippingAddress: supplier?.shippingAddress ?? "",
});

function SupplierForm({ supplier }: { supplier?: Supplier }) {
  const { form, submit, isPending, error } = useRecordForm({
    schema: supplier ? supplierSchema : newSupplierSchema,
    initial: initialValues(supplier),
    id: supplier?.id,
    create: suppliers.useCreate().mutateAsync,
    update: suppliers.useUpdate().mutateAsync,
  });
  const { register, control, formState } = form;
  const { errors } = formState;
  const { leave, dialog } = useUnsavedChanges(formState.isDirty);

  return (
    <FormProvider {...form}>
      <FormPage
        submitLabel={supplier ? "Save changes" : "Add supplier"}
        cancelTo={supplier ? `/suppliers/${supplier.id}` : "/suppliers"}
        {...{ error, isPending }}
        onSubmit={() => submit((id) => leave(`/suppliers/${id}`))}
      >
        <FormSection title="Supplier">
          <TextField label="Supplier name" required error={errors.name?.message} {...register("name")} />
          <Controller
            control={control}
            name="supplierType"
            render={({ field, fieldState }) => (
              <TypeField
                value={field.value}
                onChange={field.onChange}
                options={SUPPLIER_TYPES}
                error={fieldState.error?.message}
              />
            )}
          />
          <TextField
            label="Supplier code"
            required={supplier !== undefined}
            className="[&_input]:uppercase"
            hint={supplier ? undefined : "Leave it empty to get the next free code"}
            error={errors.supplierCode?.message}
            {...register("supplierCode")}
          />
        </FormSection>
        <ContactSection />
        <AddressSection />
        <FormSection title="Shipping address">
          <TextAreaField
            label="Shipping address"
            hint="Where goods are sent from, if it is not the billing address"
            className="sm:col-span-2 lg:col-span-3"
            error={errors.shippingAddress?.message}
            {...register("shippingAddress")}
          />
        </FormSection>
        <NotesSection />
      </FormPage>
      {dialog}
    </FormProvider>
  );
}

export function NewSupplierPage() {
  return (
    <>
      <PageHeader title="Add supplier" parents={[SUPPLIERS_CRUMB]} />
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
