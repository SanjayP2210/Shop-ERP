import { ExternalLink, Plus, Printer } from "lucide-react";
import { useState } from "react";
import { type Control, Controller, useWatch } from "react-hook-form";
import { Link, Navigate, useParams } from "react-router";
import { toast } from "sonner";
import { AmountSummary, Row } from "@/components/shared/amounts";
import { DateField, DecimalField, FormField, FormSection, TextAreaField } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { PrintedBill } from "@/components/shared/printed-bill";
import { RecordSelect } from "@/components/shared/record-select";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { usePrintout } from "@/components/shared/use-printout";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { type Customer, NewCustomerDialog, customers } from "@/features/customers";
import { useCustomerOutstanding } from "@/features/ledger";
import { SUBTOTAL_WITH_GST } from "@/lib/amount-rows";
import { useBusinessIdentity, useBusinessState, usePricesIncludeTax, useToday } from "@/lib/business";
import { isUncertain } from "@/lib/form-errors";
import { formatMoney, formatPercent } from "@/lib/format";
import { stateLabel } from "@/lib/gst-states";
import { reasonOf } from "@/lib/gst-treatment";
import { isMobileNumber } from "@/lib/validation";
import { useCan } from "@/lib/permissions";
import { useRecordForm } from "@/lib/use-record-form";
import { type SaleDetails, type SupplyType, sales, useCreateCounterSale } from "./api";
import { isExceptionalDiscount, previewSale } from "./calculation";
import { CounterCustomerFields } from "./counter-customer-fields";
import { SALES_CRUMB } from "./crumbs";
import { printedSaleForm } from "./print-bill";
import { type SaleForm, type SaleInput, type SaleValues, saleSchema } from "./schemas";
import { type PriceBasis, SalesLines } from "./sales-lines";

/** A saved 0 is shown as an empty field. */
const unlessZero = (value: string | undefined) => (value && /[1-9]/.test(value) ? value : "");

const initialValues = (today: string, sale?: SaleDetails): SaleForm => ({
  customerId: sale?.customerId ?? "",
  customer: { name: "", phone: "", billingAddress: "" },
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
        hsnCode: item.hsnCode,
        batchNumber: item.batchNumber,
        expiryDate: item.expiryDate,
        gstRate: item.listGstRate ?? item.gstRate,
        // A reason that the line copied from the product is that of the product.
        noGstReason: item.gstRate === item.listGstRate ? reasonOf(item.listGstTreatment) : "",
      },
      batchId: item.batchId ?? "",
      mrp: item.mrp ?? "",
      gstRate: item.gstRate,
      // Only what was entered on the line is sent again. The API takes the rest from the product of today.
      gstTreatment: item.gstTreatment === item.listGstTreatment ? "" : reasonOf(item.gstTreatment),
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
  control: Control<SaleForm, unknown, SaleValues>;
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

const addressOf = ({ billingAddress, city, postalCode }: Customer) =>
  [billingAddress, [city, postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");

/** What the shop asks every customer at the counter for, and this debtor does not have. */
function missingAtCounter(customer: Customer): string | undefined {
  // A city or PIN code alone is no address.
  const missing = [
    !(customer.phone && isMobileNumber(customer.phone)) && "mobile number",
    !customer.billingAddress && "address",
  ].filter(Boolean);
  if (missing.length === 0) return undefined;
  return `A counter sale needs the ${missing.join(" and ")} of the debtor. Add ${missing.length > 1 ? "them" : "it"} to the debtor first`;
}

function CustomerNote({ customer, businessState }: { customer: Customer; businessState: string | undefined }) {
  const can = useCan();
  const { data: outstanding } = useCustomerOutstanding(customer.id);
  const { id, gstin, stateCode, phone, shippingAddresses } = customer;
  const delivery = shippingAddresses.find(({ isDefault }) => isDefault);
  return (
    <div className="space-y-1 text-sm text-muted-foreground sm:col-span-2 lg:col-span-3">
      <p>
        {[gstin ? `GSTIN ${gstin}` : "No GSTIN", stateLabel(stateCode), phone].filter(Boolean).join(" · ")}
        {businessState && ` · ${stateCode === businessState ? "CGST and SGST" : "IGST"}`}
      </p>
      <p className="break-words">Billing address: {addressOf(customer) || "none"}</p>
      <p className="break-words">
        Delivery address: {delivery ? `${delivery.label}, ${delivery.address}` : "the billing address"}
        {shippingAddresses.length > 1 && ". The bill takes the default address of the debtor"}
      </p>
      {outstanding && (
        <p>
          Unpaid: <span className="font-medium text-foreground">{formatMoney(outstanding.dueAmount)}</span>
          {/[1-9]/.test(outstanding.creditAmount) && ` · Unused credit: ${formatMoney(outstanding.creditAmount)}`}
        </p>
      )}
      <p className="flex flex-wrap gap-x-4">
        <Link to={`/customers/${id}`} target="_blank" className="inline-flex items-center gap-1 hover:underline">
          Open debtor <ExternalLink className="size-3" aria-hidden />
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

function omitCustomer(changes: Partial<SaleValues>): Partial<SaleInput> {
  const { customerId, invoiceDate, invoiceDiscountAmount, notes, items } = changes;
  const kept = { customerId, invoiceDate, invoiceDiscountAmount, notes, items };
  return Object.fromEntries(Object.entries(kept).filter(([, value]) => value !== undefined));
}

/** @param isCounter For a customer at the counter, who can be entered instead of chosen. */
function SaleBillForm({ sale, today, isCounter = false }: { sale?: SaleDetails; today: string; isCounter?: boolean }) {
  const can = useCan();
  const createSale = sales.useCreate();
  const createCounterSale = useCreateCounterSale();
  const [isNewCustomer, setIsNewCustomer] = useState(isCounter);
  const create = isCounter ? createCounterSale : createSale;
  const update = sales.useUpdate();
  const initial = initialValues(today, sale);
  const { form, submit, isPending, error } = useRecordForm<SaleForm, SaleValues, SaleDetails>({
    schema: saleSchema(
      today,
      (): SaleForm["items"] => form.getValues("items"),
      () => isNewCustomer,
    ),
    initial,
    id: sale?.id,
    create: ({ customer, customerId, ...values }) =>
      isCounter
        ? createCounterSale.mutateAsync({ ...values, ...(isNewCustomer ? { customer } : { customerId }) })
        : createSale.mutateAsync({ ...values, customerId }),
    // The debtor of a saved bill is always chosen, so nothing was entered in `customer`.
    update: ({ id, changes }) => update.mutateAsync({ id, changes: omitCustomer(changes) }),
    // The API calculates the draft again, with the taxes and prices of now.
    saveUnchanged: true,
  });
  const { register, control, formState } = form;
  const { errors } = formState;
  const { leave, dialog } = useUnsavedChanges(formState.isDirty);
  const [isAddingCustomer, setIsAddingCustomer] = useState(false);

  const chosenId = useWatch({ control, name: "customerId" });
  const customerId = isNewCustomer ? "" : chosenId;
  // Fresh, because a draft can be outdated for the very reason that the customer was changed.
  const { data: customer } = customers.useDetails(customerId, { fresh: true, enabled: customerId !== "" });
  const missingDetails = (isCounter || sale?.isCounterSale) && customer ? missingAtCounter(customer) : undefined;
  const businessState = useBusinessState();
  const productPricesIncludeTax = usePricesIncludeTax();
  const basis: PriceBasis = {
    pricesIncludeTax: sale ? sale.pricesIncludeTax : productPricesIncludeTax,
    productPricesIncludeTax,
    isDraft: sale !== undefined,
  };
  // Goods for a new debtor are handed over in the shop, so the API gives them the state of the business.
  const placeOfSupply = isNewCustomer ? businessState : customer?.stateCode;
  const supplyType =
    placeOfSupply && businessState
      ? placeOfSupply === businessState
        ? "INTRA_STATE"
        : "INTER_STATE"
      : sale?.customerId === customerId
        ? sale.supplyType
        : undefined;

  const business = useBusinessIdentity();
  const { print, printout } = usePrintout();
  const printForm = form.handleSubmit(() => {
    const values = form.getValues();
    const { pricesIncludeTax } = basis;
    const preview = previewSale(values.items, values.invoiceDiscountAmount, pricesIncludeTax, supplyType);
    const { name, phone, billingAddress } = values.customer;
    const recipient = isNewCustomer
      ? { name, details: [billingAddress, phone] }
      : customer && {
          name: customer.name,
          details: [
            [customer.billingAddress, [customer.city, customer.postalCode].filter(Boolean).join(" ")]
              .filter(Boolean)
              .join("\n"),
            customer.phone,
            customer.gstin && `GSTIN ${customer.gstin}`,
          ],
        };
    if (!recipient || pricesIncludeTax === undefined || preview?.grandTotal === undefined) {
      return void toast.error("The bill cannot be printed yet. Save it as a draft, and print it then.");
    }
    const content = printedSaleForm({
      ...{ form: values, preview, pricesIncludeTax, supplyType, business, placeOfSupply },
      customer: recipient,
    });
    print(<PrintedBill {...content} />);
  });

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
        actions={
          <Button type="button" variant="outline" disabled={isPending} onClick={() => void printForm()}>
            <Printer /> Print
          </Button>
        }
        onSubmit={() => {
          if (missingDetails) return form.setFocus("customerId");
          submit((id) => leave(`/sales-bills/${id}`));
        }}
      >
        <FormSection
          title="Debtor and date"
          description={
            isCounter && isNewCustomer
              ? "The name, mobile number and address are needed for every counter sale. The customer is saved as a debtor, for later bills and receipts."
              : undefined
          }
        >
          {isCounter && (
            <div role="group" aria-label="Debtor" className="flex gap-2 sm:col-span-2 lg:col-span-3">
              {[true, false].map((isNew) => (
                <Button
                  key={String(isNew)}
                  type="button"
                  size="sm"
                  variant={isNew === isNewCustomer ? "default" : "outline"}
                  aria-pressed={isNew === isNewCustomer}
                  onClick={() => {
                    setIsNewCustomer(isNew);
                    // What was half entered for a new debtor must not block the save, out of sight.
                    if (!isNew) form.resetField("customer");
                  }}
                >
                  {isNew ? "New debtor" : "Existing debtor"}
                </Button>
              ))}
            </div>
          )}
          {isNewCustomer ? (
            <CounterCustomerFields
              form={form}
              onChoose={(id) => {
                form.setValue("customerId", id, { shouldDirty: true, shouldValidate: true });
                setIsNewCustomer(false);
                form.resetField("customer");
              }}
            />
          ) : (
            <FormField
              label="Debtor"
              required
              error={errors.customerId?.message ?? missingDetails}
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
                      label="Debtor"
                      placeholder="Search debtors…"
                      describe={({ phone, city, gstin }) => [phone, city, gstin].filter(Boolean).join(" · ")}
                      value={field.value}
                      selectedLabel={sale?.customerId === field.value ? sale.customerName : undefined}
                      onChange={field.onChange}
                      triggerRef={field.ref}
                    />
                  )}
                />
              )}
            </FormField>
          )}
          <DateField
            label="Bill date"
            required
            max={today}
            error={errors.invoiceDate?.message}
            {...register("invoiceDate")}
          />
          {can("customers:create") && !isCounter && (
            <Button
              type="button"
              variant="outline"
              className="self-end justify-self-start"
              onClick={() => setIsAddingCustomer(true)}
            >
              <Plus /> New debtor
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
      {printout}
    </>
  );
}

/** A sale to somebody at the counter. It is a sales bill like any other once it is saved. */
export function CounterSalePage() {
  const today = useToday();
  return (
    <>
      <PageHeader
        title="Counter sale"
        description="For customers in the shop. GST and the invoice are those of every sale, and a GSTIN is not needed."
        parents={[SALES_CRUMB]}
      />
      {today ? <SaleBillForm today={today} isCounter /> : <LoadingSkeleton lines={8} />}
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
