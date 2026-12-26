import { Plus } from "lucide-react";
import { useState } from "react";
import { Controller, useWatch } from "react-hook-form";
import { Navigate, useParams, useSearchParams } from "react-router";
import { DateField, DecimalField, FormField, FormSection, TextAreaField } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import type { Option } from "@/components/shared/options";
import { PageHeader } from "@/components/shared/page-header";
import { RecordSelect } from "@/components/shared/record-select";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { products } from "@/features/catalog";
import { ApiError } from "@/lib/api-client";
import { useToday } from "@/lib/business";
import { formatQuantity } from "@/lib/format";
import { useRecordForm } from "@/lib/use-record-form";
import { type Adjustment, adjustments, useProductStock } from "./api";
import { BatchSelect } from "./batch-select";
import { ADJUSTMENTS_CRUMB } from "./crumbs";
import { ADJUSTMENT_TYPE_OPTIONS, REASON_OPTIONS } from "./labels";
import { NewBatchDialog } from "./new-batch-dialog";
import { formatChange, isNegative, previewChange, withoutSign } from "./quantities";
import { type AdjustmentForm, type AdjustmentInput, adjustmentSchema } from "./schemas";

const METHODS: readonly Option[] = [
  { value: "COUNTED", label: "I counted the stock" },
  { value: "OUT", label: "Take out of stock" },
  { value: "IN", label: "Add to stock" },
];

const initialValues = (
  today: string,
  saved: Adjustment | undefined,
  given: { productId: string; batchId: string },
): AdjustmentForm => ({
  adjustmentType: saved?.adjustmentType ?? "ADJUSTMENT",
  adjustmentDate: saved?.adjustmentDate ?? today,
  productId: saved?.product.id ?? given.productId,
  batchId: saved ? (saved.batch?.id ?? "") : given.batchId,
  method: !saved || saved.countedQuantity !== null ? "COUNTED" : isNegative(saved.quantity) ? "OUT" : "IN",
  amount: saved ? (saved.countedQuantity ?? withoutSign(saved.quantity)) : "",
  unitCost: saved?.unitCost ?? "",
  reason: saved?.reason ?? "",
  notes: saved?.notes ?? "",
});

/** The form has one field for the quantity, whatever it means. */
function withFormFields(error: unknown): unknown {
  if (!(error instanceof ApiError)) return error;
  const fieldErrors = error.fieldErrors.map((problem) =>
    ["quantity", "countedQuantity"].includes(problem.field) ? { ...problem, field: "amount" } : problem,
  );
  return new ApiError(error.status, error.code, error.message, { fieldErrors, requestId: error.requestId });
}
const inForm = async <T,>(saving: Promise<T>): Promise<T> => {
  try {
    return await saving;
  } catch (error) {
    throw withFormFields(error);
  }
};

/** A select in a form. An empty value shows the placeholder. */
function SelectField({
  label,
  error,
  hint,
  options,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  error?: string;
  hint?: string;
  options: readonly Option[];
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <FormField label={label} required error={error} hint={hint}>
      {(props) => (
        <Select value={value} onValueChange={(next) => next && onChange(next)}>
          <SelectTrigger {...props} className="w-full bg-card">
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </FormField>
  );
}

function StockAdjustmentForm({
  saved,
  today,
  given = { productId: "", batchId: "" },
}: {
  saved?: Adjustment;
  today: string;
  /** From a link of another page. */
  given?: { productId: string; batchId: string };
}) {
  const create = adjustments.useCreate();
  const update = adjustments.useUpdate();
  const [isAddingBatch, setIsAddingBatch] = useState(false);
  const [productId, setProductId] = useState(saved?.product.id ?? given.productId);
  // Fresh, because its unit and batch tracking decide what has to be entered.
  const { data: product } = products.useDetails(productId, { fresh: true, enabled: productId !== "" });
  const { data: stock } = useProductStock(product && { id: product.id, name: product.name, code: product.productCode });
  // Absent for users who may not see costs.
  const isCostHidden = saved !== undefined && saved.unitCost === undefined;

  const { form, submit, isPending, error } = useRecordForm<AdjustmentForm, AdjustmentInput, Adjustment>({
    schema: adjustmentSchema({ today, product, isCostHidden }),
    initial: initialValues(today, saved, given),
    id: saved?.id,
    create: (values) => inForm(create.mutateAsync(values)),
    update: (request) => inForm(update.mutateAsync(request)),
    // The fields depend on each other, so all are sent. A count is compared with the stock again.
    toChanges: (_, __, { unitCost, ...values }) =>
      isCostHidden && unitCost === null && !values.quantity?.startsWith("-") ? values : { ...values, unitCost },
  });
  const { register, control, formState, setValue } = form;
  const { errors } = formState;
  const { leave, dialog } = useUnsavedChanges(formState.isDirty);
  const [adjustmentType, method, batchId, amount] = useWatch({
    control,
    name: ["adjustmentType", "method", "batchId", "amount"],
  });

  const isOpening = adjustmentType === "OPENING_STOCK";
  const how = isOpening ? "IN" : method;
  const inStock = !product?.trackBatches
    ? stock?.quantity
    : batchId === ""
      ? undefined
      : stock
        ? (stock.batches.find(({ id }) => id === batchId)?.quantity ?? "0")
        : undefined;
  const preview = inStock === undefined ? undefined : previewChange(how, amount, inStock);
  const unit = product?.unit.symbol ?? saved?.product.unit.symbol ?? "";

  const chooseBatch = (id: string) => setValue("batchId", id, { shouldDirty: true, shouldValidate: true });

  return (
    <>
      <FormPage
        submitLabel={saved ? "Save draft" : "Save as draft"}
        cancelTo={saved ? `/stock-adjustments/${saved.id}` : "/stock-adjustments"}
        {...{ error, isPending }}
        onSubmit={() => submit((id) => leave(`/stock-adjustments/${id}`))}
      >
        <FormSection title="Product">
          <FormField label="Product" required error={errors.productId?.message} className="sm:col-span-2">
            {(props) => (
              <Controller
                control={control}
                name="productId"
                render={({ field }) => (
                  <RecordSelect
                    {...props}
                    // Inactive ones too, so that what is left of them can be written off.
                    resource={products}
                    label="Product"
                    placeholder="Search by name, code or barcode…"
                    describe={({ productCode }) => productCode}
                    value={field.value}
                    selectedLabel={saved?.product.id === field.value ? saved.product.name : undefined}
                    triggerRef={field.ref}
                    onChange={(id) => {
                      if (id === field.value) return;
                      field.onChange(id);
                      setProductId(id);
                      setValue("batchId", "");
                    }}
                  />
                )}
              />
            )}
          </FormField>
          {product?.trackBatches && (
            <FormField label="Batch" required error={errors.batchId?.message}>
              {(props) => (
                <div className="flex gap-2">
                  <BatchSelect
                    {...props}
                    productId={productId}
                    value={batchId}
                    onChange={chooseBatch}
                    placeholder="Choose the batch…"
                    className="min-w-0 flex-1"
                  />
                  <Button type="button" variant="outline" onClick={() => setIsAddingBatch(true)}>
                    <Plus /> New
                  </Button>
                </div>
              )}
            </FormField>
          )}
          {inStock !== undefined && (
            <p className="text-sm sm:col-span-2 lg:col-span-3" aria-live="polite">
              In stock now: <strong className="tabular-nums">{`${formatQuantity(inStock)} ${unit}`}</strong>
              {preview &&
                (isNegative(preview.after) ? (
                  <span className="text-warning"> That is less than you take out.</span>
                ) : (
                  <span>
                    {" "}
                    After this adjustment: {`${formatQuantity(preview.after)} ${unit}`} ({formatChange(preview.change)})
                  </span>
                ))}
            </p>
          )}
        </FormSection>

        <FormSection title="Adjustment">
          <SelectField
            label="Type"
            options={ADJUSTMENT_TYPE_OPTIONS}
            value={adjustmentType}
            hint={isOpening ? "Only before any other stock of the product or batch" : undefined}
            error={errors.adjustmentType?.message}
            onChange={(value) =>
              setValue("adjustmentType", value as AdjustmentForm["adjustmentType"], { shouldDirty: true })
            }
          />
          {!isOpening && (
            <SelectField
              label="What to do"
              options={METHODS}
              value={method}
              error={errors.method?.message}
              onChange={(value) => setValue("method", value as AdjustmentForm["method"], { shouldDirty: true })}
            />
          )}
          <DecimalField
            label={`${how === "COUNTED" ? "Counted quantity" : "Quantity"}${unit && ` (${unit})`}`}
            required
            hint={how === "COUNTED" ? "Everything that is there now. The change is worked out from it" : undefined}
            error={errors.amount?.message}
            {...register("amount")}
          />
          {how !== "OUT" && (
            <DecimalField
              label="Unit cost"
              prefix="₹"
              required={isOpening && !isCostHidden}
              hint={
                isCostHidden
                  ? "Hidden from your role. Leave it empty to keep it"
                  : isOpening
                    ? "What one unit cost, without GST"
                    : "Only for stock that comes in. Empty means the average cost"
              }
              error={errors.unitCost?.message}
              {...register("unitCost")}
            />
          )}
          <DateField
            label="Date"
            required
            max={today}
            error={errors.adjustmentDate?.message}
            {...register("adjustmentDate")}
          />
          {!isOpening && (
            <Controller
              control={control}
              name="reason"
              render={({ field }) => (
                <SelectField
                  label="Reason"
                  options={REASON_OPTIONS}
                  value={field.value}
                  placeholder="Choose…"
                  error={errors.reason?.message}
                  onChange={field.onChange}
                />
              )}
            />
          )}
          <TextAreaField
            label="Notes"
            className="sm:col-span-2"
            hint={isOpening ? undefined : "Required for the reason Other"}
            error={errors.notes?.message}
            {...register("notes")}
          />
        </FormSection>
      </FormPage>
      {isAddingBatch && (
        <NewBatchDialog
          productId={productId}
          onClose={() => setIsAddingBatch(false)}
          onCreated={(id) => {
            chooseBatch(id);
            setIsAddingBatch(false);
          }}
        />
      )}
      {dialog}
    </>
  );
}

export function NewStockAdjustmentPage() {
  const today = useToday();
  const [params] = useSearchParams();
  const given = { productId: params.get("productId") ?? "", batchId: params.get("batchId") ?? "" };
  return (
    <>
      <PageHeader title="New stock adjustment" parents={[ADJUSTMENTS_CRUMB]} />
      {today ? <StockAdjustmentForm today={today} given={given} /> : <LoadingSkeleton lines={8} />}
    </>
  );
}

export function EditStockAdjustmentPage() {
  const { id = "" } = useParams();
  const today = useToday();
  const { data, error, isFetchedAfterMount, refetch } = adjustments.useDetails(id, { fresh: "once" });
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  // Not from the cache, or old values could be saved again.
  if (!data || !isFetchedAfterMount || !today) return <LoadingSkeleton lines={8} />;
  if (data.status !== "DRAFT") return <Navigate to={`/stock-adjustments/${id}`} replace />;
  return (
    <>
      <PageHeader
        crumb="Edit"
        title="Edit draft stock adjustment"
        description={data.product.name}
        parents={[ADJUSTMENTS_CRUMB, { label: "Draft stock adjustment", to: `/stock-adjustments/${id}` }]}
      />
      <StockAdjustmentForm key={id} saved={data} today={today} />
    </>
  );
}
