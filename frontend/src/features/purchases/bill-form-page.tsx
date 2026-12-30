import { Plus, Printer } from "lucide-react";
import { useState } from "react";
import { type Control, Controller, useWatch } from "react-hook-form";
import { Navigate, useParams } from "react-router";
import { toast } from "sonner";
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
import { PrintedBill, type PrintedBillProps } from "@/components/shared/printed-bill";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { RecordSelect } from "@/components/shared/record-select";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { usePrintout } from "@/components/shared/use-printout";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { NewSupplierDialog, type Supplier, suppliers } from "@/features/suppliers";
import { isRefused, showServerErrors } from "@/lib/form-errors";
import { formatDate } from "@/lib/format";
import { useBusinessIdentity, useBusinessState, useToday } from "@/lib/business";
import { stateLabel } from "@/lib/gst-states";
import { notifySaved } from "@/lib/notify";
import { useAllowed, useCan } from "@/lib/permissions";
import { useRecordForm } from "@/lib/use-record-form";
import { type BillDetails, type SupplyType, bills, useAmendBill } from "./api";
import { BillLines, LockedLines } from "./bill-lines";
import { previewBill } from "./calculation";
import { BILLS_CRUMB } from "./crumbs";
import { AMEND_BILLS } from "./permissions";
import { type BillForm, type BillInput, billSchema } from "./schemas";

/** Of a confirmed bill. */
const IDENTITY = "Stays as it is in a correction";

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
      product: { name: item.productName, code: item.productCode, unit: item.unitSymbol, hsnCode: item.hsnCode },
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
  const { gstin, stateCode, phone } = supplier;
  return (
    <div className="text-sm sm:col-span-2 lg:col-span-3">
      <p className="text-muted-foreground">
        {[gstin ? `GSTIN ${gstin}` : "No GSTIN", stateLabel(stateCode), phone].filter(Boolean).join(" · ")}
      </p>
      {gstin === null && (
        <p className="mt-1 text-warning">
          This creditor has no GSTIN. For each product, enter the GST rate that is on the invoice, or 0 if there is
          none.
        </p>
      )}
    </div>
  );
}

/** What is in the form now on paper, or undefined while something is missing or wrong. */
function printedForm(
  values: BillInput,
  form: BillForm,
  supplyType: SupplyType | undefined,
  supplier: Supplier,
  business: ReturnType<typeof useBusinessIdentity>,
): PrintedBillProps | undefined {
  const preview = previewBill(form.items, form.invoiceDiscountAmount, form.roundOff, supplyType);
  if (!preview) return undefined;
  return {
    title: "Purchase bill",
    notice: "Not saved or confirmed in this form yet. Not in stock or accounts.",
    issuer: {
      role: "Creditor",
      name: supplier.name,
      details: [supplier.billingAddress, supplier.gstin && `GSTIN ${supplier.gstin}`],
    },
    recipient: { role: "Purchased by", ...business },
    facts: [
      { label: "Creditor invoice number", value: values.supplierInvoiceNumber },
      { label: "Bill date", value: formatDate(values.invoiceDate) },
      { label: "Purchase date", value: formatDate(values.purchaseDate) },
    ],
    priceNote: "Prices are without GST.",
    lines: values.items.map((item, index) => ({
      name: form.items[index]?.product.name ?? "",
      hsnCode: form.items[index]?.product.hsnCode,
      batchNumber: item.batchNumber,
      expiryDate: item.expiryDate,
      quantity: item.quantity,
      unit: form.items[index]?.product.unit ?? "",
      unitPrice: item.unitPrice,
      gstRate: item.gstRate,
      ...preview.lines[index],
    })),
    amounts: { amounts: preview, isTaxDivided: supplyType !== undefined },
    notes: values.notes,
  };
}

/** @param bill A draft, or a confirmed bill that is corrected. */
function PurchaseBillForm({ bill, today }: { bill?: BillDetails; today: string }) {
  const isAmendment = bill?.status === "CONFIRMED";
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
  const can = useCan();
  const business = useBusinessIdentity();
  const amend = useAmendBill();
  const { print, printout } = usePrintout();
  const [isAddingSupplier, setIsAddingSupplier] = useState(false);
  /** The corrected bill, while the user is asked for the reason. */
  const [correction, setCorrection] = useState<BillInput>();
  // Of the version that the form shows. A later one, loaded behind the form, was not seen by the user.
  const [revision] = useState(bill?.revision ?? 0);

  const supplierId = useWatch({ control, name: "supplierId" });
  // Fresh, because a draft can be outdated for the very reason that the supplier was changed.
  const { data: supplier } = suppliers.useDetails(supplierId, { fresh: true, enabled: supplierId !== "" });
  const businessState = useBusinessState();
  const supplyType =
    supplier && businessState ? (supplier.stateCode === businessState ? "INTRA_STATE" : "INTER_STATE") : undefined;
  const printForm = form.handleSubmit((values) => {
    const content = supplier && printedForm(values, form.getValues(), supplyType, supplier, business);
    if (!content) return void toast.error("The bill cannot be printed yet. Check its amounts, or save it first.");
    print(<PrintedBill {...content} />);
  });
  const correct = async (values: BillInput, reason: string) => {
    if (!bill) return;
    try {
      const saved = await amend.mutateAsync({ id: bill.id, bill: values, reason, revision });
      notifySaved(saved);
      leave(`/purchase-bills/${saved.data.id}`);
    } catch (problem) {
      // What is wrong with a line is shown there. Anything unclear stays in the dialog.
      if (!isRefused(problem)) throw problem;
      setCorrection(undefined);
      showServerErrors(form, problem);
    }
  };
  const hidden = isCostHidden ? "Hidden from your role. Leave it empty to keep it" : undefined;

  return (
    <>
      <FormPage
        submitLabel={isAmendment ? "Save correction" : bill ? "Save draft" : "Save as draft"}
        cancelTo={bill ? `/purchase-bills/${bill.id}` : "/purchase-bills"}
        {...{ error, isPending }}
        actions={
          !isCostHidden && (
            <Button type="button" variant="outline" disabled={isPending} onClick={() => void printForm()}>
              <Printer /> Print
            </Button>
          )
        }
        onSubmit={() =>
          isAmendment ? void form.handleSubmit(setCorrection)() : submit((id) => leave(`/purchase-bills/${id}`))
        }
      >
        {isAmendment && (
          <Alert role="note">
            <AlertDescription>
              <p>
                This bill is confirmed. It keeps its number, creditor and dates, and what it says now stays in its
                history. Goods that are still in stock get the corrected cost. Those that were sold keep theirs, and
                earlier sales do not change. Possible until {formatDate(bill.editableUntil)}.
              </p>
            </AlertDescription>
          </Alert>
        )}
        <FormSection title="Creditor and invoice">
          {isAmendment ? (
            <TextField
              label="Creditor"
              readOnly
              value={bill.supplierName}
              hint={errors.supplierId?.message ?? IDENTITY}
              className="sm:col-span-2 lg:col-span-1"
            />
          ) : (
            <FormField
              label="Creditor"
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
                      label="Creditor"
                      placeholder="Search creditors…"
                      describe={({ phone, city, gstin }) => [phone, city, gstin].filter(Boolean).join(" · ")}
                      value={field.value}
                      selectedLabel={bill?.supplierId === field.value ? bill.supplierName : undefined}
                      onChange={field.onChange}
                      triggerRef={field.ref}
                    />
                  )}
                />
              )}
            </FormField>
          )}
          {can("suppliers:create") && !isAmendment && (
            <Button
              type="button"
              variant="outline"
              className="self-end justify-self-start"
              onClick={() => setIsAddingSupplier(true)}
            >
              <Plus /> New creditor
            </Button>
          )}
          <TextField
            label="Creditor invoice number"
            required
            error={errors.supplierInvoiceNumber?.message}
            {...register("supplierInvoiceNumber")}
          />
          <DateField
            label="Bill date"
            required
            max={today}
            readOnly={isAmendment}
            hint={isAmendment ? IDENTITY : "Printed on the creditor's invoice"}
            error={errors.invoiceDate?.message}
            {...register("invoiceDate")}
          />
          <DateField
            label="Purchase date"
            required
            max={today}
            readOnly={isAmendment}
            hint={isAmendment ? IDENTITY : "When the goods arrived"}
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
      {isAddingSupplier && (
        <NewSupplierDialog
          onCreated={(id) => {
            form.setValue("supplierId", id, { shouldDirty: true, shouldValidate: true });
            setIsAddingSupplier(false);
          }}
          onClose={() => setIsAddingSupplier(false)}
        />
      )}
      {correction && (
        <ReasonDialog
          title="Correct this confirmed bill?"
          description={`${bill?.purchaseNumber ?? "The bill"} keeps its number and dates, and today becomes its modified bill date. The creditor's ledger and the goods still in stock change by the difference. The reason is kept in its history.`}
          submitLabel="Correct bill"
          onClose={() => setCorrection(undefined)}
          onSubmit={(reason) => correct(correction, reason)}
        />
      )}
      {printout}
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
  const mayAmend = useAllowed(AMEND_BILLS);
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  // Not from the cache, or old values could be saved again.
  if (!bill || !isFetchedAfterMount || !today) return <LoadingSkeleton lines={8} />;
  const isConfirmed = bill.status === "CONFIRMED";
  if (bill.editBlockedBy !== null || (isConfirmed && !mayAmend))
    return <Navigate to={`/purchase-bills/${id}`} replace />;
  return (
    <>
      <PageHeader
        crumb="Edit"
        title={isConfirmed ? `Edit ${bill.purchaseNumber}` : "Edit draft purchase bill"}
        description={`${bill.supplierName} · Invoice ${bill.supplierInvoiceNumber}`}
        parents={[BILLS_CRUMB, { label: `Invoice ${bill.supplierInvoiceNumber}`, to: `/purchase-bills/${id}` }]}
      />
      <PurchaseBillForm key={id} bill={bill} today={today} />
    </>
  );
}
