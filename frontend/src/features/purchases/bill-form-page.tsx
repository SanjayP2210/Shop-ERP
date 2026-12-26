import { type Control, Controller, useWatch } from "react-hook-form";
import { Navigate, useParams } from "react-router";
import { AmountSummary } from "@/components/shared/amounts";
import {
  DateField,
  DecimalField,
  FormField,
  FormSection,
  TextAreaField,
  TextField,
} from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { RecordSelect } from "@/components/shared/record-select";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { type Supplier, suppliers } from "@/features/suppliers";
import { useBusinessState, useToday } from "@/lib/business";
import { stateLabel } from "@/lib/gst-states";
import { useRecordForm } from "@/lib/use-record-form";
import { type BillDetails, type SupplyType, bills } from "./api";
import { BillLines, LockedLines } from "./bill-lines";
import { previewBill } from "./calculation";
import { BILLS_CRUMB } from "./crumbs";
import { type BillForm, type BillInput, billSchema } from "./schemas";

/** A saved 0 is shown as an empty field. */
const unlessZero = (value: string | undefined) => (value && /[1-9]/.test(value) ? value : "");

const initialValues = (today: string, bill?: BillDetails): BillForm => ({
  supplierId: bill?.supplierId ?? "",
  supplierInvoiceNumber: bill?.supplierInvoiceNumber ?? "",
  invoiceDate: bill?.invoiceDate ?? "",
  purchaseDate: bill?.purchaseDate ?? today,
  invoiceDiscountAmount: unlessZero(bill?.invoiceDiscountAmount),
  roundOff: unlessZero(bill?.roundOff),
  notes: bill?.notes ?? "",
  items:
    bill?.items.map((item) => ({
      productId: item.productId,
      product: { name: item.productName, code: item.productCode, unit: item.unitSymbol },
      quantity: item.quantity,
      unitPrice: item.unitPrice ?? "",
      discountAmount: unlessZero(item.lineDiscountAmount),
      gstRate: item.gstRate,
      batchNumber: item.batchNumber ?? "",
      expiryDate: item.expiryDate ?? "",
      mrp: item.mrp ?? "",
    })) ?? [],
});

function Totals({
  control,
  supplyType,
}: {
  control: Control<BillForm, unknown, BillInput>;
  supplyType: SupplyType | undefined;
}) {
  const [items, discount, roundOff] = useWatch({ control, name: ["items", "invoiceDiscountAmount", "roundOff"] });
  const preview = previewBill(items, discount, roundOff, supplyType);
  return (
    <FormSection
      title="Total"
      isGrid={false}
      description="Compare it with the invoice. The amounts that count are worked out when the draft is saved."
    >
      {preview ? (
        <AmountSummary amounts={preview} isTaxDivided={supplyType !== undefined} />
      ) : (
        <p className="text-sm text-muted-foreground">
          {items.length === 0
            ? "Add products to see the total."
            : "The total appears when every line has a quantity, a price and a GST rate, and no number is wrong."}
        </p>
      )}
    </FormSection>
  );
}

function SupplierNote({ supplier }: { supplier: Supplier | undefined }) {
  if (!supplier) return null;
  const { supplierCode, gstin, stateCode, phone } = supplier;
  return (
    <div className="text-sm sm:col-span-2 lg:col-span-3">
      <p className="text-muted-foreground">
        {[supplierCode, gstin ? `GSTIN ${gstin}` : "No GSTIN", stateLabel(stateCode), phone]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {gstin === null && (
        <p className="mt-1 text-warning">
          This supplier has no GSTIN. For each product, enter the GST rate that is on the invoice, or 0 if there is
          none.
        </p>
      )}
    </div>
  );
}

function PurchaseBillForm({ bill, today }: { bill?: BillDetails; today: string }) {
  // Amounts are absent for users who may not see costs.
  const isCostHidden = bill !== undefined && bill.grandTotal === undefined;
  const initial = initialValues(today, bill);
  const { form, submit, isPending, error } = useRecordForm({
    schema: billSchema(today, isCostHidden),
    initial,
    id: bill?.id,
    create: bills.useCreate().mutateAsync,
    update: bills.useUpdate().mutateAsync,
    saveUnchanged: true,
  });
  const { register, control, formState } = form;
  const { errors } = formState;
  const { leave, dialog } = useUnsavedChanges(formState.isDirty);

  const supplierId = useWatch({ control, name: "supplierId" });
  // Fresh, because a draft can be outdated for the very reason that the supplier was changed.
  const { data: supplier } = suppliers.useDetails(supplierId, { fresh: true, enabled: supplierId !== "" });
  const businessState = useBusinessState();
  const supplyType =
    supplier && businessState ? (supplier.stateCode === businessState ? "INTRA_STATE" : "INTER_STATE") : undefined;
  const hidden = isCostHidden ? "Hidden from your role. Leave it empty to keep it" : undefined;

  return (
    <>
      <FormPage
        submitLabel={bill ? "Save draft" : "Save as draft"}
        cancelTo={bill ? `/purchase-bills/${bill.id}` : "/purchase-bills"}
        {...{ error, isPending }}
        onSubmit={() => submit((id) => leave(`/purchase-bills/${id}`))}
      >
        <FormSection title="Supplier and invoice">
          <FormField
            label="Supplier"
            required
            error={errors.supplierId?.message}
            className="sm:col-span-2 lg:col-span-1"
          >
            {(props) => (
              <Controller
                control={control}
                name="supplierId"
                render={({ field }) => (
                  <RecordSelect
                    {...props}
                    resource={suppliers}
                    status="ACTIVE"
                    label="Supplier"
                    placeholder="Search suppliers…"
                    describe={({ supplierCode, gstin }) => [supplierCode, gstin].filter(Boolean).join(" · ")}
                    value={field.value}
                    selectedLabel={bill?.supplierId === field.value ? bill.supplierName : undefined}
                    onChange={field.onChange}
                    triggerRef={field.ref}
                  />
                )}
              />
            )}
          </FormField>
          <TextField
            label="Supplier invoice number"
            required
            error={errors.supplierInvoiceNumber?.message}
            {...register("supplierInvoiceNumber")}
          />
          <DateField
            label="Invoice date"
            required
            max={today}
            hint="Printed on the invoice"
            error={errors.invoiceDate?.message}
            {...register("invoiceDate")}
          />
          <DateField
            label="Purchase date"
            required
            max={today}
            hint="When the goods arrived"
            error={errors.purchaseDate?.message}
            {...register("purchaseDate")}
          />
          <SupplierNote supplier={supplier} />
        </FormSection>

        {isCostHidden ? (
          <LockedLines lines={initial.items} />
        ) : (
          <BillLines form={form} hasGstin={supplier?.gstin !== null} />
        )}

        <div className="grid items-start gap-5 lg:grid-cols-2">
          <FormSection title="Discount, round-off and notes" isGrid={false}>
            <div className="grid gap-4 sm:grid-cols-2">
              <DecimalField
                label="Discount on the whole bill"
                prefix="₹"
                hint={hidden ?? "Before GST"}
                error={errors.invoiceDiscountAmount?.message}
                {...register("invoiceDiscountAmount")}
              />
              <TextField
                label="Round-off"
                prefix="₹"
                hint={hidden ?? "From -1.00 to 1.00, to match the invoice"}
                error={errors.roundOff?.message}
                {...register("roundOff")}
              />
              <TextAreaField
                label="Notes"
                className="sm:col-span-2"
                error={errors.notes?.message}
                {...register("notes")}
              />
            </div>
          </FormSection>
          {!isCostHidden && <Totals control={control} supplyType={supplyType} />}
        </div>
      </FormPage>
      {dialog}
    </>
  );
}

export function NewPurchaseBillPage() {
  const today = useToday();
  return (
    <>
      <PageHeader title="New purchase bill" parents={[BILLS_CRUMB]} />
      {today ? <PurchaseBillForm today={today} /> : <LoadingSkeleton lines={8} />}
    </>
  );
}

export function EditPurchaseBillPage() {
  const { id = "" } = useParams();
  const today = useToday();
  const { data: bill, error, isFetchedAfterMount, refetch } = bills.useDetails(id, { fresh: "once" });
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  // Not from the cache, or old values could be saved again.
  if (!bill || !isFetchedAfterMount || !today) return <LoadingSkeleton lines={8} />;
  if (bill.status !== "DRAFT") return <Navigate to={`/purchase-bills/${id}`} replace />;
  return (
    <>
      <PageHeader
        crumb="Edit"
        title="Edit draft purchase bill"
        description={`${bill.supplierName} · Invoice ${bill.supplierInvoiceNumber}`}
        parents={[BILLS_CRUMB, { label: `Invoice ${bill.supplierInvoiceNumber}`, to: `/purchase-bills/${id}` }]}
      />
      <PurchaseBillForm key={id} bill={bill} today={today} />
    </>
  );
}
