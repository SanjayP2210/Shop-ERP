import { Trash2 } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";
import { type Control, type FieldErrors, type UseFormReturn, useFieldArray, useWatch } from "react-hook-form";
import { DateField, DecimalField, FormSection, TextField } from "@/components/shared/form-fields";
import { RecordSelect } from "@/components/shared/record-select";
import { Button } from "@/components/ui/button";
import { type Product, products } from "@/features/catalog";
import { formatAmount, formatDate, formatQuantity } from "@/lib/format";
import { lineAmount } from "./calculation";
import type { BillForm, BillInput, LineForm } from "./schemas";

type Form = UseFormReturn<BillForm, unknown, BillInput>;

/** @param hasGstin Without one the supplier charges no GST, unless the invoice says otherwise. */
const newLine = (product: Product, hasGstin: boolean): LineForm => ({
  productId: product.id,
  product: {
    name: product.name,
    code: product.productCode,
    unit: product.unit.symbol,
    hsnCode: product.hsnCode,
    decimalPlaces: product.unit.decimalPlaces,
    trackBatches: product.trackBatches,
  },
  quantity: "",
  unitPrice: product.purchasePrice ?? "",
  discountAmount: "",
  gstRate: hasGstin ? product.gstRate : "",
  batchNumber: "",
  expiryDate: "",
  mrp: product.trackBatches ? (product.mrp ?? "") : "",
});

function LineAmount({ control, index }: { control: Control<BillForm, unknown, BillInput>; index: number }) {
  const line = useWatch({ control, name: `items.${index}` });
  // The line that was just removed is watched once more.
  const amount = line as LineForm | undefined;
  return <span className="font-medium tabular-nums">{formatAmount(amount && lineAmount(amount))}</span>;
}

function Line({
  form: { register, control },
  index,
  product,
  isBatchTracked,
  errors,
  onRemove,
  onDone,
}: {
  form: Form;
  index: number;
  product: LineForm["product"];
  /** As far as it is known when the line appears. */
  isBatchTracked: boolean;
  errors: FieldErrors<LineForm> | undefined;
  onRemove: () => void;
  /** The user pressed Enter. */
  onDone: () => void;
}) {
  const [hasBatch, setHasBatch] = useState(isBatchTracked);
  // New lines have none. One that was entered earlier still counts, so it is shown and sent again.
  const earlierDiscount = useWatch({ control, name: `items.${index}.discountAmount` }) as string | undefined;
  // The product can have got batch tracking after the line was entered. The API then asks for the batch.
  if (errors?.batchNumber && !hasBatch) setHasBatch(true);
  const onKeyDown = (event: KeyboardEvent) => {
    // Enter would save the bill.
    if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    onDone();
  };
  return (
    <li aria-label={`Line ${index + 1}: ${product.name}`} className="@container py-4 first:pt-0" onKeyDown={onKeyDown}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">
            <span className="mr-2 text-muted-foreground">{index + 1}.</span>
            {product.name}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {product.code} · {product.unit}
            {earlierDiscount && ` · Less an earlier line discount of ${formatAmount(earlierDiscount)}`}
            {!hasBatch && " · No batch tracking, so no expiry date"}
          </p>
          {errors?.productId?.message && <p className="text-xs text-destructive">{errors.productId.message}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2 text-sm">
          <LineAmount control={control} index={index} />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Remove ${product.name} from line ${index + 1}`}
            onClick={onRemove}
          >
            <Trash2 />
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-2 items-start gap-3 @xl:grid-cols-4 @4xl:grid-cols-6">
        <DecimalField
          label={`Quantity (${product.unit})`}
          required
          error={errors?.quantity?.message}
          {...register(`items.${index}.quantity`)}
        />
        <DecimalField
          label="Price"
          prefix="₹"
          required
          hint="GST is added"
          error={errors?.unitPrice?.message}
          {...register(`items.${index}.unitPrice`)}
        />
        <DecimalField
          label="GST rate (%)"
          required
          error={errors?.gstRate?.message}
          {...register(`items.${index}.gstRate`)}
        />
        {hasBatch && (
          <>
            <TextField
              label="Batch number"
              required
              error={errors?.batchNumber?.message}
              {...register(`items.${index}.batchNumber`)}
            />
            <DateField
              label="Expiry date"
              error={errors?.expiryDate?.message}
              {...register(`items.${index}.expiryDate`)}
            />
            <DecimalField label="MRP" prefix="₹" error={errors?.mrp?.message} {...register(`items.${index}.mrp`)} />
          </>
        )}
      </div>
    </li>
  );
}

/** For users who may not see the prices of a saved draft. Saving the lines again would need them. */
export function LockedLines({ lines }: { lines: readonly LineForm[] }) {
  return (
    <FormSection
      title="Products"
      isGrid={false}
      description="Your role does not show purchase prices, so it cannot change the products of a saved draft."
    >
      <ul className="divide-y text-sm">
        {lines.map(({ product, quantity, batchNumber, expiryDate }, index) => (
          <li key={index} className="flex justify-between gap-4 py-2">
            <span className="min-w-0">
              <span className="block truncate font-medium">{product.name}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {product.code}
                {batchNumber && ` · Batch ${batchNumber}`}
                {expiryDate && `, expires ${formatDate(expiryDate)}`}
              </span>
            </span>
            <span className="whitespace-nowrap tabular-nums">
              {formatQuantity(quantity)} {product.unit}
            </span>
          </li>
        ))}
      </ul>
    </FormSection>
  );
}

/**
 * The products of a bill, for quick entry with the keyboard: choosing a product adds a line and goes to its
 * quantity, and Enter in a line goes to the next product.
 */
export function BillLines({ form, hasGstin }: { form: Form; hasGstin: boolean }) {
  const { control, formState } = form;
  const { fields, append, remove } = useFieldArray({ control, name: "items" });
  const picker = useRef<HTMLButtonElement>(null);
  const errors = formState.errors.items;
  const problem = errors?.root?.message ?? errors?.message;

  return (
    <FormSection
      title="Products"
      isGrid={false}
      description="Search by name or code. Press Enter in a line to add the next product."
    >
      {fields.length > 0 && (
        <ol className="mb-4 divide-y border-b">
          {fields.map(({ id, product, batchNumber }, index) => (
            <Line
              key={id}
              form={form}
              index={index}
              product={product}
              isBatchTracked={product.trackBatches ?? batchNumber !== ""}
              errors={errors?.[index]}
              onRemove={() => {
                remove(index);
                picker.current?.focus();
              }}
              onDone={() => picker.current?.click()}
            />
          ))}
        </ol>
      )}
      <RecordSelect
        resource={products}
        status="ACTIVE"
        label="Add product"
        placeholder="Add a product…"
        value=""
        triggerRef={picker}
        keepFocus
        className="max-w-xl"
        aria-invalid={Boolean(problem)}
        describe={({ productCode, unit, brand }) => [productCode, brand?.name, unit.symbol].filter(Boolean).join(" · ")}
        onChange={(_, product) =>
          product &&
          append(newLine(product, hasGstin), { shouldFocus: true, focusName: `items.${fields.length}.quantity` })
        }
      />
      {problem && (
        <p role="alert" className="mt-1.5 text-xs text-destructive">
          {problem}
        </p>
      )}
    </FormSection>
  );
}
