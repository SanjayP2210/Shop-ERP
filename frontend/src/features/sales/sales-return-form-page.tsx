import { type Control, type UseFormReturn, useWatch } from "react-hook-form";
import { Link, Navigate, useParams, useSearchParams } from "react-router";
import { Row } from "@/components/shared/amounts";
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
import { creditOf, returnable } from "@/lib/amounts";
import { useToday } from "@/lib/business";
import { withFormFields } from "@/lib/form-errors";
import { addDecimals, formatAmount, formatDate, formatQuantity } from "@/lib/format";
import { useRecordForm } from "@/lib/use-record-form";
import { type ReturnDetails, type SaleDetails, type SaleItem, sales, salesReturns } from "./api";
import { addQuantities, isPositive } from "./calculation";
import { RETURNS_CRUMB } from "./crumbs";
import { SaleSelect } from "./sale-select";
import { CONDITIONS, type ReturnForm, type ReturnInput, returnFieldsSent, returnSchema } from "./schemas";

type Form = UseFormReturn<ReturnForm, unknown, ReturnInput>;
type FormControl = Control<ReturnForm, unknown, ReturnInput>;

const initialValues = (today: string, sale: SaleDetails, saved?: ReturnDetails): ReturnForm => ({
  returnDate: saved?.returnDate ?? today,
  reason: saved?.reason ?? "",
  notes: saved?.notes ?? "",
  items: sale.items.map(({ id, quantity, returnedQuantity }) => {
    const of = (disposition: string) =>
      saved?.items.find((item) => item.saleItemId === id && item.disposition === disposition)?.quantity ?? "";
    return {
      saleItemId: id,
      original: { quantity, returnedQuantity },
      sellable: of("SELLABLE"),
      damaged: of("DAMAGED"),
      expired: of("EXPIRED"),
    };
  }),
});

/** The quantity of a line over all conditions, or undefined while one of them is not a number. */
const totalOf = (line: ReturnForm["items"][number] | undefined) => {
  const entered = CONDITIONS.flatMap(({ field }) => line?.[field].trim() || []);
  return entered.length > 0 ? addQuantities(entered) : undefined;
};

function ReturnLine({ form, item, index, today }: { form: Form; item: SaleItem; index: number; today: string }) {
  const { register, control, formState } = form;
  const line = useWatch({ control, name: `items.${index}` });
  const left = returnable(item);
  const total = totalOf(line);
  const credit = total === undefined ? undefined : creditOf(item, total);
  const hasExpired = item.expiryDate !== null && item.expiryDate < today;
  const isDone = !isPositive(left) && total === undefined;
  return (
    <li aria-label={item.productName} className="grid gap-3 py-4 first:pt-0 last:pb-0 lg:grid-cols-[1fr_24rem]">
      <div className="min-w-0 text-xs text-muted-foreground">
        <p className="truncate text-sm font-medium text-foreground">{item.productName}</p>
        <p className="truncate">
          {item.productCode}
          {item.batchNumber && ` · Batch ${item.batchNumber}`}
          {item.expiryDate && `, expires ${formatDate(item.expiryDate)}`}
        </p>
        <p>
          {formatQuantity(item.quantity)} {item.unitSymbol} billed, {formatQuantity(item.dispatchedQuantity)}{" "}
          dispatched, {formatQuantity(item.returnedQuantity)} returned
        </p>
        <p>
          {isPositive(left) ? (
            <>
              At most {formatQuantity(left)} {item.unitSymbol} can come back
            </>
          ) : (
            "Everything came back"
          )}
        </p>
        {hasExpired && <p className="text-warning">The batch has expired, so nothing of it is sellable.</p>}
        {credit !== undefined && <p className="font-medium text-foreground">Credit {formatAmount(credit)} with GST</p>}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {CONDITIONS.map(({ field, label }) => (
          <DecimalField
            key={field}
            label={label}
            readOnly={(isDone || (field === "sellable" && hasExpired)) && (line?.[field] ?? "") === ""}
            error={formState.errors.items?.[index]?.[field]?.message}
            {...register(`items.${index}.${field}`, {
              // The limit counts all three, and its message is on one of them.
              onChange: () => formState.isSubmitted && void form.trigger(`items.${index}`),
            })}
          />
        ))}
      </div>
    </li>
  );
}

function CreditTotal({ control, sale }: { control: FormControl; sale: SaleDetails }) {
  const items = useWatch({ control, name: "items" });
  const credits = sale.items.flatMap((item, index) => {
    const total = totalOf(items[index]);
    return total === undefined ? [] : [creditOf(item, total)];
  });
  const known = credits.filter((credit) => credit !== undefined);
  const total = known.length > 0 && known.length === credits.length ? addDecimals(known) : undefined;
  return (
    <dl className="mt-4 text-sm">
      <Row label="Credit with GST, before round-off" value={formatAmount(total)} isTotal />
    </dl>
  );
}

function SalesReturnForm({ sale, saved, today }: { sale: SaleDetails; saved?: ReturnDetails; today: string }) {
  const create = salesReturns.useCreate();
  const update = salesReturns.useUpdate();
  // The lines of the form while it is saved.
  const inForm = async <T,>(saving: Promise<T>): Promise<T> => {
    try {
      return await saving;
    } catch (error) {
      throw withFormFields(error, returnFieldsSent(form.getValues("items")));
    }
  };
  const { form, submit, isPending, error } = useRecordForm<ReturnForm, ReturnInput, ReturnDetails>({
    schema: returnSchema(sale.invoiceDate, today),
    initial: initialValues(today, sale, saved),
    id: saved?.id,
    create: (values) => inForm(create.mutateAsync({ ...values, saleId: sale.id })),
    update: (request) => inForm(update.mutateAsync(request)),
    saveUnchanged: true,
  });
  const { register, control, formState } = form;
  const { errors } = formState;
  const { leave, dialog } = useUnsavedChanges(formState.isDirty);
  const problem = errors.items?.root?.message ?? errors.items?.message;

  return (
    <>
      <FormPage
        submitLabel={saved ? "Save draft" : "Save as draft"}
        cancelTo={saved ? `/sales-returns/${saved.id}` : `/sales-bills/${sale.id}`}
        {...{ error, isPending }}
        onSubmit={() => submit((id) => leave(`/sales-returns/${id}`))}
      >
        <FormSection
          title="Goods coming back"
          isGrid={false}
          description="Enter each quantity under the condition of the goods. Only sellable goods go back into stock."
        >
          <ul className="divide-y">
            {sale.items.map((item, index) => (
              <ReturnLine key={item.id} form={form} item={item} index={index} today={today} />
            ))}
          </ul>
          {problem && (
            <p role="alert" className="mt-3 text-xs text-destructive">
              {problem}
            </p>
          )}
          <CreditTotal control={control} sale={sale} />
        </FormSection>
        <FormSection title="Return">
          <DateField
            label="Return date"
            required
            min={sale.invoiceDate}
            max={today}
            error={errors.returnDate?.message}
            {...register("returnDate")}
          />
          <TextField
            label="Reason"
            required
            hint="For example: wrong size"
            className="sm:col-span-2"
            error={errors.reason?.message}
            {...register("reason")}
          />
          <TextAreaField
            label="Notes"
            className="sm:col-span-2 lg:col-span-3"
            error={errors.notes?.message}
            {...register("notes")}
          />
        </FormSection>
      </FormPage>
      {dialog}
    </>
  );
}

const describeSale = ({ customerName, invoiceNumber }: SaleDetails) => `${customerName} · Bill ${invoiceNumber}`;

export function NewSalesReturnPage() {
  const [params, setParams] = useSearchParams();
  const saleId = params.get("saleId") ?? "";
  const today = useToday();
  const {
    data: sale,
    error,
    isFetchedAfterMount,
    refetch,
  } = sales.useDetails(saleId, { fresh: "once", enabled: saleId !== "" });

  let content = <LoadingSkeleton lines={8} />;
  if (saleId === "") {
    content = (
      <FormSection title="Sales bill" description="Choose the confirmed bill on which the goods were sold.">
        <FormField label="Sales bill" required className="sm:col-span-2">
          {({ id }) => <SaleSelect id={id} onChange={(next) => setParams({ saleId: next })} />}
        </FormField>
      </FormSection>
    );
  } else if (error && !sale) {
    content = <ErrorState error={error} onRetry={() => void refetch()} />;
  } else if (sale && isFetchedAfterMount && today) {
    const canReturn = sale.status === "CONFIRMED" && sale.items.some((item) => isPositive(returnable(item)));
    content = canReturn ? (
      <SalesReturnForm key={sale.id} sale={sale} today={today} />
    ) : (
      <EmptyState
        title="Nothing can come back"
        action={
          <Button variant="outline" asChild>
            <Link to={`/sales-bills/${sale.id}`}>Open the bill</Link>
          </Button>
        }
      >
        {sale.status === "CONFIRMED" ? "Everything on this bill was returned." : "The bill is not confirmed."}
      </EmptyState>
    );
  }
  return (
    <>
      <PageHeader
        title="New sales return"
        description={saleId && sale ? describeSale(sale) : undefined}
        parents={[RETURNS_CRUMB]}
      />
      {content}
    </>
  );
}

export function EditSalesReturnPage() {
  const { id = "" } = useParams();
  const today = useToday();
  const saved = salesReturns.useDetails(id, { fresh: "once" });
  const saleId = saved.data?.saleId ?? "";
  const sale = sales.useDetails(saleId, { fresh: "once", enabled: saleId !== "" });
  // Also with an old copy at hand, or it could be saved over the changes of somebody else.
  const failed = [saved, sale].find(({ error }) => error);
  if (failed) return <ErrorState error={failed.error} onRetry={() => void failed.refetch()} />;
  const isFresh = saved.isFetchedAfterMount && sale.isFetchedAfterMount;
  if (!saved.data || !sale.data || !isFresh || !today) return <LoadingSkeleton lines={8} />;
  if (saved.data.status !== "DRAFT") return <Navigate to={`/sales-returns/${id}`} replace />;
  return (
    <>
      <PageHeader
        crumb="Edit"
        title="Edit draft sales return"
        description={describeSale(sale.data)}
        parents={[RETURNS_CRUMB, { label: "Draft sales return", to: `/sales-returns/${id}` }]}
      />
      <SalesReturnForm key={id} sale={sale.data} saved={saved.data} today={today} />
    </>
  );
}
