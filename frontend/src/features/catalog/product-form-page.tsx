import { type ComponentType, useState } from "react";
import { Controller, useWatch } from "react-hook-form";
import { useParams } from "react-router";
import { Checkbox } from "@/components/ui/checkbox";
import { DecimalField, FormField, FormSection, TextAreaField, TextField } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { NoGstReasonField } from "@/components/shared/no-gst-reason-field";
import { PageHeader } from "@/components/shared/page-header";
import { RecordSelect } from "@/components/shared/record-select";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { isZeroRate, reasonOf } from "@/lib/gst-treatment";
import { useCan } from "@/lib/permissions";
import { useRecordForm } from "@/lib/use-record-form";
import { type Product, brands, categories, products, units } from "./api";
import { PRODUCTS_CRUMB } from "./crumb";
import { BrandForm, CategoryForm, type MasterDataFormProps, UnitForm } from "./master-data-forms";
import { type ProductForm as ProductValues, hiddenCostProductSchema, productSchema } from "./schemas";

const initialValues = (product?: Product): ProductValues => ({
  productCode: product?.productCode ?? "",
  name: product?.name ?? "",
  description: product?.description ?? "",
  categoryId: product?.category.id ?? "",
  brandId: product?.brand?.id ?? "",
  unitId: product?.unit.id ?? "",
  hsnCode: product?.hsnCode ?? "",
  gstRate: product?.gstRate ?? "",
  gstTreatment: reasonOf(product?.gstTreatment),
  purchasePrice: product?.purchasePrice ?? "",
  sellingPrice: product?.sellingPrice ?? "",
  mrp: product?.mrp ?? "",
  trackBatches: product?.trackBatches ?? false,
});

type Reference = "categoryId" | "brandId" | "unitId";

/** To add a category, brand or unit that is missing, without leaving the product. */
const REFERENCE_FORMS: Record<
  Reference,
  ComponentType<Pick<MasterDataFormProps<never>, "name" | "onClose" | "onCreated">>
> = { categoryId: CategoryForm, brandId: BrandForm, unitId: UnitForm };

function ProductForm({ product }: { product?: Product }) {
  const can = useCan();
  // Creating a product includes its prices. Afterwards, prices and the rest have separate permissions.
  const lockDetails = product !== undefined && !can("products:update");
  const lockPrices = product !== undefined && !can("products:update-prices");
  const isCostHidden = product !== undefined && product.purchasePrice === undefined;

  const { form, submit, isPending, error } = useRecordForm({
    schema: isCostHidden ? hiddenCostProductSchema : productSchema,
    initial: initialValues(product),
    id: product?.id,
    create: products.useCreate().mutateAsync,
    update: products.useUpdate().mutateAsync,
  });
  const { register, control, formState } = form;
  const { errors } = formState;
  const { leave, dialog } = useUnsavedChanges(formState.isDirty);
  const hasNoGst = isZeroRate(useWatch({ control, name: "gstRate" }));

  const [adding, setAdding] = useState<{ field: Reference; name: string }>();
  const mayAdd = can("categories:create") && !lockDetails;
  const AddForm = adding && REFERENCE_FORMS[adding.field];

  const reference = (name: Reference) => {
    const kinds = {
      categoryId: { label: "Category", resource: categories, current: product?.category, required: true },
      brandId: { label: "Brand", resource: brands, current: product?.brand, required: false },
      unitId: { label: "Unit", resource: units, current: product?.unit, required: true },
    } as const;
    const { label, resource, current, required } = kinds[name];
    return (
      <FormField label={label} required={required} error={errors[name]?.message}>
        {(props) => (
          <Controller
            control={control}
            name={name}
            render={({ field }) => (
              <RecordSelect
                {...props}
                resource={resource}
                status="ACTIVE"
                label={label}
                noneLabel={required ? undefined : "No brand"}
                value={field.value}
                selectedLabel={current?.id === field.value ? current.name : undefined}
                onChange={field.onChange}
                disabled={lockDetails}
                onAdd={
                  mayAdd
                    ? {
                        label: `Add new ${label.toLowerCase()}`,
                        onSelect: (text) => setAdding({ field: name, name: text }),
                      }
                    : undefined
                }
              />
            )}
          />
        )}
      </FormField>
    );
  };

  return (
    <>
      <FormPage
        submitLabel={product ? "Save changes" : "Add product"}
        cancelTo={product ? `/products/${product.id}` : "/products"}
        {...{ error, isPending }}
        onSubmit={() => submit((id) => leave(`/products/${id}`))}
      >
        <FormSection
          title="Product"
          description={lockDetails ? "Your role may change only the prices and the tax rate." : undefined}
        >
          <TextField
            label="Product name"
            required
            readOnly={lockDetails}
            className="sm:col-span-2"
            error={errors.name?.message}
            {...register("name")}
          />
          <TextField
            label="Product code"
            required
            readOnly={lockDetails}
            hint="Unique in your business"
            error={errors.productCode?.message}
            {...register("productCode")}
          />
          {reference("categoryId")}
          {reference("brandId")}
          {reference("unitId")}
          <FormField
            label="Track batches and expiry dates"
            error={errors.trackBatches?.message}
            hint="Needed to enter expiry dates on purchase bills. This and the unit are fixed once the product has stock movements"
          >
            {(props) => (
              <Controller
                control={control}
                name="trackBatches"
                render={({ field }) => (
                  <Checkbox
                    {...props}
                    className="block"
                    checked={field.value}
                    disabled={lockDetails}
                    onBlur={field.onBlur}
                    onCheckedChange={(checked) => field.onChange(checked === true)}
                  />
                )}
              />
            )}
          </FormField>
          <TextAreaField
            label="Description"
            readOnly={lockDetails}
            className="sm:col-span-2"
            error={errors.description?.message}
            {...register("description")}
          />
        </FormSection>

        <FormSection
          title="Prices and tax"
          description={lockPrices ? "Your role may not change prices and the tax rate." : undefined}
        >
          <DecimalField
            label="Purchase price"
            prefix="₹"
            required={!isCostHidden}
            readOnly={lockPrices}
            hint={isCostHidden ? "Hidden from your role. Leave it empty to keep it" : "For one unit, without GST"}
            error={errors.purchasePrice?.message}
            {...register("purchasePrice")}
          />
          <DecimalField
            label="Selling price"
            prefix="₹"
            required
            readOnly={lockPrices}
            hint="For one unit"
            error={errors.sellingPrice?.message}
            {...register("sellingPrice")}
          />
          <DecimalField
            label="MRP"
            prefix="₹"
            readOnly={lockPrices}
            hint="Not lower than the selling price"
            error={errors.mrp?.message}
            {...register("mrp")}
          />
          <DecimalField
            label="GST rate (%)"
            required
            readOnly={lockPrices}
            error={errors.gstRate?.message}
            {...register("gstRate", {
              // The reason ends with a rate, and is asked for again without one.
              onChange: ({ target }: { target: HTMLInputElement }) => {
                if (target.value.trim() !== "" && !isZeroRate(target.value)) form.setValue("gstTreatment", "");
              },
            })}
          />
          {hasNoGst && (
            <Controller
              control={control}
              name="gstTreatment"
              render={({ field }) => (
                <NoGstReasonField
                  value={field.value}
                  onChange={field.onChange}
                  disabled={lockPrices}
                  hint="Decides between a tax invoice and a bill of supply. If you are not sure, ask your accountant"
                  error={errors.gstTreatment?.message}
                />
              )}
            />
          )}
          <TextField
            label="HSN code"
            inputMode="numeric"
            readOnly={lockDetails}
            hint="2, 4, 6 or 8 digits"
            error={errors.hsnCode?.message}
            {...register("hsnCode")}
          />
        </FormSection>
      </FormPage>
      {/* Outside the form of the product, or saving it would also save that. */}
      {adding && AddForm && (
        <AddForm
          key={adding.field}
          name={adding.name}
          onClose={() => setAdding(undefined)}
          onCreated={(id) => form.setValue(adding.field, id, { shouldDirty: true, shouldValidate: true })}
        />
      )}
      {dialog}
    </>
  );
}

export function NewProductPage() {
  return (
    <>
      <PageHeader title="Add product" parents={[PRODUCTS_CRUMB]} />
      <ProductForm />
    </>
  );
}

export function EditProductPage() {
  const { id = "" } = useParams();
  const { data: product, error, isFetchedAfterMount, refetch } = products.useDetails(id, { fresh: true });
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  // Not from the cache, or old values could be saved again.
  if (!product || !isFetchedAfterMount) return <LoadingSkeleton lines={8} />;
  return (
    <>
      <PageHeader
        crumb="Edit"
        title={`Edit ${product.name}`}
        parents={[PRODUCTS_CRUMB, { label: product.name, to: `/products/${id}` }]}
      />
      <ProductForm product={product} />
    </>
  );
}
