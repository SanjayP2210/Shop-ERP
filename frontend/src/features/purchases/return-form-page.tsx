import { type Control, type UseFormReturn, useWatch } from "react-hook-form";
import { Link, Navigate, useParams, useSearchParams } from "react-router";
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
import { EmptyState, ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { useProductStock } from "@/features/inventory";
import { ApiError } from "@/lib/api-client";
import { useToday } from "@/lib/business";
import { addDecimals, formatAmount, formatDate, formatQuantity } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { useRecordForm } from "@/lib/use-record-form";
import { Row } from "./amounts";
import { type BillDetails, type BillItem, type ReturnDetails, bills, returns } from "./api";
import { BillSelect } from "./bill-select";
import { creditOf, isMore, returnable } from "./calculation";
import { RETURNS_CRUMB } from "./crumbs";
import { type ReturnForm, type ReturnInput, returnSchema, sentLines } from "./schemas";

type Form = UseFormReturn<ReturnForm, unknown, ReturnInput>;
type FormControl = Control<ReturnForm, unknown, ReturnInput>;

const initialValues = (today: string, bill: BillDetails, saved?: ReturnDetails): ReturnForm => ({
  returnDate: saved?.returnDate ?? today,
  reason: saved?.reason ?? "",
  supplierCreditNoteNumber: saved?.supplierCreditNoteNumber ?? "",
  roundOff: saved?.roundOff && /[1-9]/.test(saved.roundOff) ? saved.roundOff : "",
  notes: saved?.notes ?? "",
  items: bill.items.map(({ id, quantity, returnedQuantity }) => ({
    purchaseItemId: id,
    original: { quantity, returnedQuantity },
    quantity: saved?.items.find((item) => item.purchaseItemId === id)?.quantity ?? "",
  })),
});

/** What is in stock of the batch that the goods came in. The API refuses to take out more. */
function StockNote({ item, quantity }: { item: BillItem; quantity: string }) {
  const { data: stock } = useProductStock({ id: item.productId, name: item.productName, code: item.productCode });
  if (!stock) return null;
  const available =
    item.batchId === null ? stock.quantity : (stock.batches.find(({ id }) => id === item.batchId)?.quantity ?? "0");
  const text = `${formatQuantity(available)} ${item.unitSymbol} in stock now`;
  return isMore(quantity, available) ? (
    <p className="text-warning">Only {text}, so this return cannot be confirmed.</p>
  ) : (
    <p>{text}</p>
  );
}

function ReturnLine({ form, item, index }: { form: Form; item: BillItem; index: number }) {
  const { register, control, formState } = form;
  const can = useCan();
  const quantity = useWatch({ control, name: `items.${index}.quantity` });
  const left = returnable(item);
  const credit = creditOf(item, quantity);
  return (
    <li aria-label={item.productName} className="grid gap-3 py-4 first:pt-0 last:pb-0 sm:grid-cols-[1fr_12rem]">
      <div className="min-w-0 text-xs text-muted-foreground">
        <p className="truncate text-sm font-medium text-foreground">{item.productName}</p>
        <p className="truncate">
          {item.productCode}
          {item.batchNumber && ` · Batch ${item.batchNumber}`}
          {item.expiryDate && `, expires ${formatDate(item.expiryDate)}`}
        </p>
        <p>
          {formatQuantity(item.quantity)} {item.unitSymbol} purchased, {formatQuantity(item.returnedQuantity)} returned
        </p>
        {/* Only for what goes back, because each product is a request. */}
        {quantity !== "" && can("inventory:view") && <StockNote item={item} quantity={quantity} />}
        {credit !== undefined && <p className="font-medium text-foreground">Credit {formatAmount(credit)} with GST</p>}
      </div>
      <DecimalField
        label={`Return (${item.unitSymbol})`}
        // A saved draft can still have a quantity that went back with another return.
        readOnly={left === "0" && quantity === ""}
        hint={left === "0" ? "Everything was returned" : `At most ${formatQuantity(left)}`}
        error={formState.errors.items?.[index]?.quantity?.message}
        {...register(`items.${index}.quantity`)}
      />
    </li>
  );
}

function CreditTotal({ control, bill }: { control: FormControl; bill: BillDetails }) {
  const items = useWatch({ control, name: "items" });
  const credits = bill.items.flatMap((item, index) => {
    const quantity = items[index]?.quantity ?? "";
    return quantity === "" ? [] : [creditOf(item, quantity)];
  });
  const known = credits.filter((credit) => credit !== undefined);
  const total = known.length > 0 && known.length === credits.length ? addDecimals(known) : undefined;
  return (
    <dl className="mt-4 text-sm">
      <Row label="Credit with GST, before round-off" value={formatAmount(total)} isTotal />
    </dl>
  );
}

/** Errors name the lines that were sent. The form has a line for everything on the bill. */
function withFormLines(error: unknown, lines: readonly number[]): unknown {
  if (!(error instanceof ApiError)) return error;
  const fieldErrors = error.fieldErrors.map((problem) => ({
    ...problem,
    field: problem.field.replace(/^items\.(\d+)\.\w+/, (_, index) => `items.${lines[Number(index)]}.quantity`),
  }));
  return new ApiError(error.status, error.code, error.message, { fieldErrors, requestId: error.requestId });
}

function PurchaseReturnForm({ bill, saved, today }: { bill: BillDetails; saved?: ReturnDetails; today: string }) {
  const create = returns.useCreate();
  const update = returns.useUpdate();
  const canViewCost = useCan()("inventory:view-cost");
  // The lines of the form while it is saved.
  const inForm = async <T,>(saving: Promise<T>): Promise<T> => {
    try {
      return await saving;
    } catch (error) {
      throw withFormLines(error, sentLines(form.getValues("items")));
    }
  };
  const { form, submit, isPending, error } = useRecordForm<ReturnForm, ReturnInput, ReturnDetails>({
    schema: returnSchema(bill.purchaseDate, today),
    initial: initialValues(today, bill, saved),
    id: saved?.id,
    create: (values) => inForm(create.mutateAsync({ ...values, purchaseId: bill.id })),
    update: (request) => inForm(update.mutateAsync(request)),
    saveUnchanged: true,
  });
  const { register, control, formState, setValue } = form;
  const { errors } = formState;
  const { leave, dialog } = useUnsavedChanges(formState.isDirty);
  const problem = errors.items?.root?.message ?? errors.items?.message;

  return (
    <>
      <FormPage
        submitLabel={saved ? "Save draft" : "Save as draft"}
        cancelTo={saved ? `/purchase-returns/${saved.id}` : `/purchase-bills/${bill.id}`}
        {...{ error, isPending }}
        onSubmit={() => submit((id) => leave(`/purchase-returns/${id}`))}
      >
        <FormSection
          title="Products going back"
          isGrid={false}
          description="Enter a quantity for each product that goes back. Leave the others empty."
        >
          <ul className="divide-y">
            {bill.items.map((item, index) => (
              <ReturnLine key={item.id} form={form} item={item} index={index} />
            ))}
          </ul>
          {problem && (
            <p role="alert" className="mt-3 text-xs text-destructive">
              {problem}
            </p>
          )}
          {canViewCost && <CreditTotal control={control} bill={bill} />}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-4"
            onClick={() =>
              bill.items.forEach((item, index) => {
                const left = returnable(item);
                if (left === "0") return;
                const shouldValidate = formState.isSubmitted;
                setValue(`items.${index}.quantity`, left, { shouldDirty: true, shouldValidate });
              })
            }
          >
            Return everything that is left
          </Button>
        </FormSection>
        <FormSection title="Return">
          <DateField
            label="Return date"
            required
            min={bill.purchaseDate}
            max={today}
            error={errors.returnDate?.message}
            {...register("returnDate")}
          />
          <TextField
            label="Supplier credit note number"
            hint="If you have it already. It cannot be added after confirming"
            error={errors.supplierCreditNoteNumber?.message}
            {...register("supplierCreditNoteNumber")}
          />
          <TextField
            label="Round-off"
            prefix="₹"
            hint={
              saved && saved.grandTotal === undefined
                ? "Hidden from your role. Leave it empty to keep it"
                : "From -1.00 to 1.00, to match the credit note"
            }
            error={errors.roundOff?.message}
            {...register("roundOff")}
          />
          <TextAreaField
            label="Reason"
            required
            className="sm:col-span-2"
            hint="For example: damaged in transit"
            error={errors.reason?.message}
            {...register("reason")}
          />
          <TextAreaField label="Notes" error={errors.notes?.message} {...register("notes")} />
        </FormSection>
      </FormPage>
      {dialog}
    </>
  );
}

const describeBill = ({ supplierName, purchaseNumber, supplierInvoiceNumber }: BillDetails) =>
  `${supplierName} · Bill ${purchaseNumber} · Invoice ${supplierInvoiceNumber}`;

export function NewPurchaseReturnPage() {
  const [params, setParams] = useSearchParams();
  const purchaseId = params.get("purchaseId") ?? "";
  const today = useToday();
  const {
    data: bill,
    error,
    isFetchedAfterMount,
    refetch,
  } = bills.useDetails(purchaseId, { fresh: "once", enabled: purchaseId !== "" });

  let content = <LoadingSkeleton lines={8} />;
  if (purchaseId === "") {
    content = (
      <FormSection title="Purchase bill" description="Choose the bill with which the goods came.">
        <FormField label="Purchase bill" required className="sm:col-span-2">
          {({ id }) => <BillSelect id={id} onChange={(next) => setParams({ purchaseId: next })} />}
        </FormField>
      </FormSection>
    );
  } else if (error) {
    content = <ErrorState error={error} onRetry={() => void refetch()} />;
  } else if (bill && isFetchedAfterMount && today) {
    const canReturn = bill.status === "CONFIRMED" && bill.items.some((item) => returnable(item) !== "0");
    content = canReturn ? (
      <PurchaseReturnForm key={bill.id} bill={bill} today={today} />
    ) : (
      <EmptyState
        title="Nothing can go back"
        action={
          <Button variant="outline" asChild>
            <Link to={`/purchase-bills/${bill.id}`}>Open the bill</Link>
          </Button>
        }
      >
        {bill.status === "CONFIRMED" ? "Everything on this bill was returned." : "The bill is not confirmed."}
      </EmptyState>
    );
  }
  return (
    <>
      <PageHeader
        title="New purchase return"
        description={purchaseId && bill ? describeBill(bill) : undefined}
        parents={[RETURNS_CRUMB]}
      />
      {content}
    </>
  );
}

export function EditPurchaseReturnPage() {
  const { id = "" } = useParams();
  const today = useToday();
  const saved = returns.useDetails(id, { fresh: "once" });
  const purchaseId = saved.data?.purchase.id ?? "";
  const bill = bills.useDetails(purchaseId, { fresh: "once", enabled: purchaseId !== "" });
  const failed = [saved, bill].find(({ error }) => error);
  if (failed) return <ErrorState error={failed.error} onRetry={() => void failed.refetch()} />;
  const isFresh = saved.isFetchedAfterMount && bill.isFetchedAfterMount;
  if (!saved.data || !bill.data || !isFresh || !today) return <LoadingSkeleton lines={8} />;
  if (saved.data.status !== "DRAFT") return <Navigate to={`/purchase-returns/${id}`} replace />;
  return (
    <>
      <PageHeader
        crumb="Edit"
        title="Edit draft purchase return"
        description={describeBill(bill.data)}
        parents={[RETURNS_CRUMB, { label: "Draft purchase return", to: `/purchase-returns/${id}` }]}
      />
      <PurchaseReturnForm key={id} bill={bill.data} saved={saved.data} today={today} />
    </>
  );
}
