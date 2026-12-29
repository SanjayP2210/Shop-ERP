import { ExternalLink, Plus } from "lucide-react";
import { useState } from "react";
import { type Control, Controller, useWatch } from "react-hook-form";
import { Link, Navigate, useParams } from "react-router";
import { AmountSummary, Row } from "@/components/shared/amounts";
import { DateField, DecimalField, FormField, FormSection, TextAreaField } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { RecordSelect } from "@/components/shared/record-select";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { type Customer, NewCustomerDialog, customers } from "@/features/customers";
import { useCustomerOutstanding } from "@/features/ledger";
import { SUBTOTAL_WITH_GST } from "@/lib/amount-rows";
import { useBusinessState, usePricesIncludeTax, useToday } from "@/lib/business";
import { isUncertain } from "@/lib/form-errors";
import { formatMoney, formatPercent } from "@/lib/format";
import { stateLabel } from "@/lib/gst-states";
import { useCan } from "@/lib/permissions";
import { useRecordForm } from "@/lib/use-record-form";
import { type SaleDetails, type SupplyType, sales } from "./api";
import { isExceptionalDiscount, previewSale } from "./calculation";
import { SALES_CRUMB } from "./crumbs";
import { type SaleForm, type SaleInput, saleSchema } from "./schemas";
import { type PriceBasis, SalesLines } from "./sales-lines";

/** A saved 0 is shown as an empty field. */
const unlessZero = (value: string | undefined) => (value && /[1-9]/.test(value) ? value : "");

const initialValues = (today: string, sale?: SaleDetails): SaleForm => ({
  customerId: sale?.customerId ?? "",
  invoiceDate: sale?.invoiceDate ?? today,
  invoiceDiscountAmount: unlessZero(sale?.invoiceDiscountAmount),
  notes: sale?.notes ?? "",
  items:
    sale?.items.map((item) => ({
      productId: item.productId,
      product: {
        name: item.productName,
        code: item.productCode,
        unit: item.unitSymbol,
        // That of a line with a batch can be the MRP of the batch.
        mrp: item.batchId ? "" : (item.mrp ?? ""),
        isSaved: true,
      },
      batchId: item.batchId ?? "",
      mrp: item.mrp ?? "",
      gstRate: item.gstRate,
      listPrice: item.listPrice,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discountAmount: unlessZero(item.lineDiscountAmount),
    })) ?? [],
});

const basisText = (pricesIncludeTax: boolean | undefined) =>
  pricesIncludeTax === undefined ? "" : pricesIncludeTax ? "Prices include GST. " : "GST is added to the prices. ";

function Totals({
  control,
  pricesIncludeTax,
  supplyType,
}: {
  control: Control<SaleForm, unknown, SaleInput>;
  pricesIncludeTax: boolean | undefined;
  supplyType: SupplyType | undefined;
}) {
  const [items, discount] = useWatch({ control, name: ["items", "invoiceDiscountAmount"] });
  const canAuthorize = useCan()("sales:authorize-discount");
  const preview = previewSale(items, discount, pricesIncludeTax, supplyType);
  const percent = preview?.effectiveDiscountPercent;
  let content;
  if (!preview) {
    content = (
      <p className="text-sm text-muted-foreground">
        {items.length === 0
          ? "Add products to see the total."
          : "The total appears when every line has a quantity and a price, and no number is wrong."}
      </p>
    );
  } else if (preview.grandTotal === undefined) {
    content = (
      <>
        <dl className="space-y-1.5 text-sm">
          <Row label="Amount before discount" value={formatMoney(preview.subtotal)} />
          <Row label="Discounts" value={formatMoney(preview.discountAmount)} />
          <Row label="Amount after discounts" value={formatMoney(preview.net)} isTotal />
        </dl>
        <p className="mt-3 text-sm text-muted-foreground">
          GST and the grand total appear when the draft is saved. Your role does not show whether prices include GST.
        </p>
      </>
    );
  } else {
    content = (
      <AmountSummary
        amounts={preview}
        isTaxDivided={supplyType !== undefined}
        splitsDiscount
        subtotalLabel={pricesIncludeTax ? SUBTOTAL_WITH_GST : undefined}
      />
    );
  }
  return (
    <FormSection
      title="Total"
      isGrid={false}
      description={`${basisText(pricesIncludeTax)}The amounts that count are worked out when the draft is saved.`}
    >
      {content}
      {percent && isExceptionalDiscount(percent) && (
        <p role="status" className="mt-3 text-sm text-warning">
          The discount is {formatPercent(percent)} below the list prices. Above 5%,{" "}
          {canAuthorize
            ? "confirming it records that you authorized it."
            : "an owner or admin has to confirm the bill."}
        </p>
      )}
    </FormSection>
  );
}

function CustomerNote({ customer, businessState }: { customer: Customer; businessState: string | undefined }) {
  const can = useCan();
  const { data: outstanding } = useCustomerOutstanding(customer.id);
  const { id, customerCode, gstin, stateCode, phone, billingAddress, city, postalCode, shippingAddresses } = customer;
  const delivery = shippingAddresses.find(({ isDefault }) => isDefault);
  const billing = [billingAddress, [city, postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return (
    <div className="space-y-1 text-sm text-muted-foreground sm:col-span-2 lg:col-span-3">
      <p>
        {[customerCode, gstin ? `GSTIN ${gstin}` : "No GSTIN", stateLabel(stateCode), phone]
          .filter(Boolean)
          .join(" · ")}
        {businessState && ` · ${stateCode === businessState ? "CGST and SGST" : "IGST"}`}
      </p>
      <p className="break-words">Billing address: {billing || "none"}</p>
      <p className="break-words">
        Delivery address: {delivery ? `${delivery.label}, ${delivery.address}` : "the billing address"}
        {shippingAddresses.length > 1 && ". The bill takes the default address of the customer"}
      </p>
      {outstanding && (
        <p>
          Unpaid: <span className="font-medium text-foreground">{formatMoney(outstanding.dueAmount)}</span>
          {/[1-9]/.test(outstanding.creditAmount) && ` · Unused credit: ${formatMoney(outstanding.creditAmount)}`}
        </p>
      )}
      <p className="flex flex-wrap gap-x-4">
        <Link to={`/customers/${id}`} target="_blank" className="inline-flex items-center gap-1 hover:underline">
          Open customer <ExternalLink className="size-3" aria-hidden />
        </Link>
        {can("customer-ledgers:view") && (
          <Link
            to={`/customer-ledger?customerId=${id}`}
            target="_blank"
            className="inline-flex items-center gap-1 hover:underline"
          >
            Ledger <ExternalLink className="size-3" aria-hidden />
          </Link>
        )}
      </p>
    </div>
  );
}

function SaleBillForm({ sale, today }: { sale?: SaleDetails; today: string }) {
  const can = useCan();
  const create = sales.useCreate();
  const initial = initialValues(today, sale);
  const { form, submit, isPending, error } = useRecordForm<SaleForm, SaleInput, SaleDetails>({
    schema: saleSchema(today, (): SaleForm["items"] => form.getValues("items")),
    initial,
    id: sale?.id,
    create: create.mutateAsync,
    update: sales.useUpdate().mutateAsync,
    // The API calculates the draft again, with the taxes and prices of now.
    saveUnchanged: true,
  });
  const { register, control, formState } = form;
  const { errors } = formState;
  const { leave, dialog } = useUnsavedChanges(formState.isDirty);
  const [isAddingCustomer, setIsAddingCustomer] = useState(false);

  const customerId = useWatch({ control, name: "customerId" });
  // Fresh, because a draft can be outdated for the very reason that the customer was changed.
  const { data: customer } = customers.useDetails(customerId, { fresh: true, enabled: customerId !== "" });
  const businessState = useBusinessState();
  const productPricesIncludeTax = usePricesIncludeTax();
  const basis: PriceBasis = {
    pricesIncludeTax: sale ? sale.pricesIncludeTax : productPricesIncludeTax,
    productPricesIncludeTax,
    isDraft: sale !== undefined,
  };
  const supplyType =
    customer && businessState
      ? customer.stateCode === businessState
        ? "INTRA_STATE"
        : "INTER_STATE"
      : sale?.customerId === customerId
        ? sale.supplyType
        : undefined;

  return (
    <>
      <FormPage
        submitLabel={sale ? "Save draft" : "Save as draft"}
        cancelTo={sale ? `/sales-bills/${sale.id}` : "/sales-bills"}
        error={
          error && create.error && isUncertain(create.error)
            ? `${error} If you save again without changing anything, the bill is not saved twice.`
            : error
        }
        isPending={isPending}
        onSubmit={() => submit((id) => leave(`/sales-bills/${id}`))}
      >
        <FormSection title="Customer and date">
          <FormField
            label="Customer"
            required
            error={errors.customerId?.message}
            className="sm:col-span-2 lg:col-span-1"
          >
            {(props) => (
              <Controller
                control={control}
                name="customerId"
                render={({ field }) => (
                  <RecordSelect
                    {...props}
                    resource={customers}
                    status="ACTIVE"
                    label="Customer"
                    placeholder="Search customers…"
                    describe={({ customerCode, phone, city }) =>
                      [customerCode, phone, city].filter(Boolean).join(" · ")
                    }
                    value={field.value}
                    selectedLabel={sale?.customerId === field.value ? sale.customerName : undefined}
                    onChange={field.onChange}
                    triggerRef={field.ref}
                  />
                )}
              />
            )}
          </FormField>
          <DateField
            label="Bill date"
            required
            max={today}
            error={errors.invoiceDate?.message}
            {...register("invoiceDate")}
          />
          {can("customers:create") && (
            <Button
              type="button"
              variant="outline"
              className="self-end justify-self-start"
              onClick={() => setIsAddingCustomer(true)}
            >
              <Plus /> New customer
            </Button>
          )}
          {customer && <CustomerNote customer={customer} businessState={businessState} />}
        </FormSection>

        <SalesLines form={form} basis={basis} />

        <div className="grid items-start gap-5 lg:grid-cols-2">
          <FormSection title="Discount and notes" isGrid={false}>
            <div className="grid gap-4">
              <DecimalField
                label="Discount on the whole bill"
                prefix="₹"
                hint={
                  basis.pricesIncludeTax === undefined
                    ? "Divided over the products"
                    : basis.pricesIncludeTax
                      ? "Including GST. Divided over the products"
                      : "Before GST. Divided over the products"
                }
                error={errors.invoiceDiscountAmount?.message}
                {...register("invoiceDiscountAmount")}
              />
              <TextAreaField label="Notes" error={errors.notes?.message} {...register("notes")} />
            </div>
          </FormSection>
          <Totals control={control} pricesIncludeTax={basis.pricesIncludeTax} supplyType={supplyType} />
        </div>
      </FormPage>
      {isAddingCustomer && (
        <NewCustomerDialog
          onCreated={(id) => {
            form.setValue("customerId", id, { shouldDirty: true, shouldValidate: true });
            setIsAddingCustomer(false);
          }}
          onClose={() => setIsAddingCustomer(false)}
        />
      )}
      {dialog}
    </>
  );
}

export function NewSalesBillPage() {
  // Also waits for the price setting, which is part of the same answer.
  const today = useToday();
  return (
    <>
      <PageHeader title="New sales bill" parents={[SALES_CRUMB]} />
      {today ? <SaleBillForm today={today} /> : <LoadingSkeleton lines={8} />}
    </>
  );
}

export function EditSalesBillPage() {
  const { id = "" } = useParams();
  const today = useToday();
  const { data: sale, error, isFetchedAfterMount, refetch } = sales.useDetails(id, { fresh: "once" });
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  // Not from the cache, or old values could be saved again.
  if (!sale || !isFetchedAfterMount || !today) return <LoadingSkeleton lines={8} />;
  if (sale.status !== "DRAFT") return <Navigate to={`/sales-bills/${id}`} replace />;
  return (
    <>
      <PageHeader
        crumb="Edit"
        title="Edit draft sales bill"
        description={sale.customerName}
        parents={[SALES_CRUMB, { label: "Draft sales bill", to: `/sales-bills/${id}` }]}
      />
      <SaleBillForm key={id} sale={sale} today={today} />
    </>
  );
}
