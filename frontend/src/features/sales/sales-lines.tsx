import { ScanBarcode, Trash2 } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";
import {
  type Control,
  Controller,
  type FieldErrors,
  type UseFormReturn,
  useFieldArray,
  useWatch,
} from "react-hook-form";
import { DecimalField, FormField, FormSection } from "@/components/shared/form-fields";
import { NoGstReasonField } from "@/components/shared/no-gst-reason-field";
import { RecordSelect } from "@/components/shared/record-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type Product, products } from "@/features/catalog";
import { BatchSelect, useProductStock } from "@/features/inventory";
import { isMore } from "@/lib/amounts";
import { formatMoney, formatQuantity, formatUnitPrice, NO_VALUE } from "@/lib/format";
import { isZeroRate, reasonLabel, reasonOf } from "@/lib/gst-treatment";
import { useCan } from "@/lib/permissions";
import { exceedsMrp, lineAmount, onPriceBasis, priceOf } from "./calculation";
import type { SaleForm, SaleValues, SaleLineForm } from "./schemas";

type Form = UseFormReturn<SaleForm, unknown, SaleValues>;

export interface PriceBasis {
  /** Of this sale. Undefined for a new one of a user who may not see the settings. */
  pricesIncludeTax: boolean | undefined;
  /** Of the selling prices of products now. A draft can have been made before the setting changed. */
  productPricesIncludeTax: boolean | undefined;
  isDraft: boolean;
}

/** The selling price of a product on the price basis of the sale, or empty if that cannot be told. */
function listPriceOf(product: Product, { pricesIncludeTax, productPricesIncludeTax, isDraft }: PriceBasis): string {
  // A new sale has the basis that the prices of the products have now.
  if (!isDraft) return product.sellingPrice;
  if (productPricesIncludeTax === undefined || pricesIncludeTax === undefined) return "";
  return onPriceBasis(product.sellingPrice, product.gstRate, productPricesIncludeTax, pricesIncludeTax);
}

function newLine(product: Product, basis: PriceBasis): SaleLineForm {
  const listPrice = listPriceOf(product, basis);
  return {
    productId: product.id,
    product: {
      name: product.name,
      code: product.productCode,
      unit: product.unit.symbol,
      decimalPlaces: product.unit.decimalPlaces,
      trackBatches: product.trackBatches,
      hsnCode: product.hsnCode,
      mrp: product.mrp ?? "",
      gstRate: product.gstRate,
      noGstReason: reasonOf(product.gstTreatment),
    },
    batchId: "",
    mrp: product.mrp ?? "",
    gstRate: product.gstRate,
    gstTreatment: "",
    listPrice,
    quantity: "",
    // Without a selling price, the user has to see that the field is empty.
    unitPrice: /[1-9]/.test(listPrice) ? listPrice : "",
    discountAmount: "",
  };
}

const basisHint = (pricesIncludeTax: boolean | undefined) =>
  pricesIncludeTax === undefined ? undefined : pricesIncludeTax ? "Includes GST" : "GST is added";

function LineAmount({ control, index }: { control: Control<SaleForm, unknown, SaleValues>; index: number }) {
  // The line that was just removed is watched once more.
  const line = useWatch({ control, name: `items.${index}` }) as SaleLineForm | undefined;
  const amount = line && lineAmount(line);
  return <span className="font-semibold tabular-nums">{amount === undefined ? NO_VALUE : formatMoney(amount)}</span>;
}

/** What is in stock of the product, or of its batch. Saving a draft is possible without stock. */
function StockNote({
  control,
  index,
  product,
  productId,
}: {
  control: Control<SaleForm, unknown, SaleValues>;
  index: number;
  product: SaleLineForm["product"];
  productId: string;
}) {
  const [batchId, quantity] = useWatch({ control, name: [`items.${index}.batchId`, `items.${index}.quantity`] });
  const { data: stock } = useProductStock({ id: productId, name: product.name, code: product.code });
  if (!stock || (product.trackBatches && !batchId)) return null;
  const available = batchId
    ? (stock.batches.find(({ id }) => id === batchId)?.quantity ?? "0")
    : stock.availableQuantity;
  const text = `${formatQuantity(available)} ${product.unit} in stock`;
  return isMore(quantity ?? "", available) ? (
    <p role="status" className="text-xs text-warning">
      Only {text}, so the bill cannot be confirmed with this quantity.
    </p>
  ) : (
    <p className="text-xs text-muted-foreground">{text}</p>
  );
}

function PriceField({
  form: { register, control },
  index,
  error,
  pricesIncludeTax,
}: {
  form: Form;
  index: number;
  error?: string;
  pricesIncludeTax: boolean | undefined;
}) {
  const line = useWatch({ control, name: `items.${index}` }) as SaleLineForm | undefined;
  const mrp = line?.mrp;
  const isAbove = line && mrp && exceedsMrp(priceOf(line), line.gstRate, pricesIncludeTax, mrp);
  const hint = isAbove ? (
    <span className="text-warning">Above the MRP of {formatUnitPrice(mrp)} with GST</span>
  ) : line && line.unitPrice.trim() === "" ? (
    !line.product.isSaved && line.listPrice && /[1-9]/.test(line.listPrice) ? (
      `Empty sells it at ${formatUnitPrice(line.listPrice)}`
    ) : (
      "Empty takes the selling price of the product"
    )
  ) : (
    basisHint(pricesIncludeTax)
  );
  return <DecimalField label="Price" prefix="₹" error={error} hint={hint} {...register(`items.${index}.unitPrice`)} />;
}

/** Only without GST. The reason that is recorded for the product counts first. */
function ReasonField({ form: { control }, index, error }: { form: Form; index: number; error?: string }) {
  const line = useWatch({ control, name: `items.${index}` }) as SaleLineForm | undefined;
  const canChangeRate = useCan()("products:update-prices");
  if (!line || !isZeroRate(line.gstRate)) return null;
  const { noGstReason, gstRate } = line.product;
  if (noGstReason && isZeroRate(gstRate ?? "")) {
    return <p className="col-span-full text-xs text-muted-foreground">No GST: {reasonLabel(noGstReason)}</p>;
  }
  return (
    <div className="col-span-full max-w-sm">
      <Controller
        control={control}
        name={`items.${index}.gstTreatment`}
        render={({ field }) => (
          <NoGstReasonField
            value={field.value}
            onChange={field.onChange}
            disabled={!canChangeRate}
            hint={
              canChangeRate
                ? "Needed before an invoice under GST is confirmed. What the product says counts first"
                : "An owner or admin has to say it, here or in the product"
            }
            error={error}
          />
        )}
      />
    </div>
  );
}

function Line({
  form,
  index,
  line: { productId, product, batchId },
  pricesIncludeTax,
  errors,
  onRemove,
  onDone,
}: {
  form: Form;
  index: number;
  /** As it was when the line appeared. */
  line: SaleLineForm;
  pricesIncludeTax: boolean | undefined;
  errors: FieldErrors<SaleLineForm> | undefined;
  onRemove: () => void;
  /** The user pressed Enter. */
  onDone: () => void;
}) {
  const { register, control, setValue } = form;
  const can = useCan();
  const canViewStock = can("inventory:view");
  // As for the rate of the product itself. The API decides.
  const canChangeRate = can("products:update-prices");
  const [hasBatch, setHasBatch] = useState(product.trackBatches ?? batchId !== "");
  // The product can have got batch tracking after the line was entered. The API then asks for the batch.
  if (errors?.batchId && !hasBatch) setHasBatch(true);
  const mrp = useWatch({ control, name: `items.${index}.mrp` });

  const onKeyDown = (event: KeyboardEvent) => {
    // Enter would save the bill. The lists that open over the line are not part of it.
    const { target, currentTarget, key } = event;
    if (key !== "Enter" || !(target instanceof HTMLInputElement) || !currentTarget.contains(target)) return;
    event.preventDefault();
    onDone();
  };
  return (
    <li aria-label={`Line ${index + 1}: ${product.name}`} className="@container py-4 first:pt-0" onKeyDown={onKeyDown}>
      {/* Narrow: the product above its fields. Wide: everything in one row, so that many products stay in sight. */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-3 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,32rem)_auto]">
        <div className="min-w-0 @4xl:pt-1">
          <p className="line-clamp-2 text-sm font-medium">
            <span className="mr-2 text-muted-foreground">{index + 1}.</span>
            {product.name}
          </p>
          <p className="text-xs text-muted-foreground">
            {[product.code, product.unit, mrp && `MRP ${formatUnitPrice(mrp)}`].filter(Boolean).join(" · ")}
          </p>
          {canViewStock && <StockNote control={control} index={index} product={product} productId={productId} />}
          {errors?.productId?.message && <p className="text-xs text-destructive">{errors.productId.message}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1 text-sm @4xl:order-last @4xl:min-w-32 @4xl:justify-end @4xl:pt-7">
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
        <div className="col-span-2 grid grid-cols-2 items-start gap-3 @md:grid-cols-4 @4xl:col-span-1">
          {hasBatch && (
            <FormField
              label="Batch"
              required
              error={errors?.batchId?.message}
              hint={canViewStock ? undefined : "Your role does not show batches"}
              className="col-span-full"
            >
              {(props) =>
                // The picker asks for batches even while disabled, which the API would refuse.
                !canViewStock ? (
                  <Input {...props} disabled />
                ) : (
                  <Controller
                    control={control}
                    name={`items.${index}.batchId`}
                    render={({ field }) => (
                      <BatchSelect
                        {...props}
                        sellable
                        productId={productId}
                        placeholder="Choose the batch…"
                        value={field.value}
                        triggerRef={field.ref}
                        onChange={(id, batch) => {
                          field.onChange(id);
                          setValue(`items.${index}.mrp`, batch?.mrp ?? product.mrp ?? "");
                          setValue(`items.${index}.product.batchNumber`, batch?.batchNumber);
                          setValue(`items.${index}.product.expiryDate`, batch?.expiryDate);
                        }}
                      />
                    )}
                  />
                )
              }
            </FormField>
          )}
          <DecimalField
            label={`Quantity (${product.unit})`}
            required
            error={errors?.quantity?.message}
            {...register(`items.${index}.quantity`)}
          />
          <PriceField
            form={form}
            index={index}
            error={errors?.unitPrice?.message}
            pricesIncludeTax={pricesIncludeTax}
          />
          <DecimalField
            label="GST rate (%)"
            required
            readOnly={!canChangeRate}
            hint={canChangeRate ? undefined : "That of the product"}
            error={errors?.gstRate?.message}
            {...register(`items.${index}.gstRate`)}
          />
          <DecimalField
            label="Line discount"
            prefix="₹"
            error={errors?.discountAmount?.message}
            {...register(`items.${index}.discountAmount`)}
          />
          <ReasonField form={form} index={index} error={errors?.gstTreatment?.message} />
        </div>
      </div>
    </li>
  );
}

/**
 * The products of a sale, for quick entry with the keyboard: choosing a product adds a line and goes to its
 * quantity or batch, and Enter in a line goes to the next product.
 */
export function SalesLines({ form, basis }: { form: Form; basis: PriceBasis }) {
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
        <ol className="mb-4 divide-y border-b" aria-label="Products of the bill">
          {fields.map((field, index) => (
            <Line
              key={field.id}
              form={form}
              index={index}
              line={field}
              pricesIncludeTax={basis.pricesIncludeTax}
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
        placeholder="Search or scan a product to add it…"
        icon={ScanBarcode}
        value=""
        triggerRef={picker}
        keepFocus
        className="h-11 border-primary/50"
        aria-invalid={Boolean(problem)}
        describe={({ productCode, unit, sellingPrice, mrp }) =>
          [productCode, unit.symbol, `Price ${formatUnitPrice(sellingPrice)}`, mrp && `MRP ${formatUnitPrice(mrp)}`]
            .filter(Boolean)
            .join(" · ")
        }
        onChange={(_, product) =>
          product &&
          append(newLine(product, basis), {
            shouldFocus: true,
            focusName: `items.${fields.length}.${product.trackBatches ? "batchId" : "quantity"}`,
          })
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
