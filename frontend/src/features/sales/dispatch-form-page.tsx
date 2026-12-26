import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { type UseFormReturn, useForm, useWatch } from "react-hook-form";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DateField, DecimalField, FormField, FormSection, TextAreaField } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState, ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { useIsTooOld, useToday } from "@/lib/business";
import { isUncertain, showServerErrors, withFormFields } from "@/lib/form-errors";
import { formatDate, formatQuantity } from "@/lib/format";
import { type SaleDetails, sales, useCreateDispatch } from "./api";
import { isPositive, pendingDispatch } from "./calculation";
import { DISPATCHES_CRUMB } from "./crumbs";
import { SaleSelect } from "./sale-select";
import { type DispatchForm, type DispatchInput, dispatchSchema } from "./schemas";

type Form = UseFormReturn<DispatchForm, unknown, DispatchInput>;

function DispatchLine({ form, item, index }: { form: Form; item: SaleDetails["items"][number]; index: number }) {
  const { register, control, formState } = form;
  const quantity = useWatch({ control, name: `items.${index}.quantity` });
  const pending = pendingDispatch(item);
  const isDone = !isPositive(pending);
  return (
    <li aria-label={item.productName} className="grid gap-3 py-4 first:pt-0 last:pb-0 sm:grid-cols-[1fr_12rem]">
      <div className="min-w-0 text-xs text-muted-foreground">
        <p className="truncate text-sm font-medium text-foreground">{item.productName}</p>
        <p className="truncate">
          {item.productCode}
          {item.batchNumber && ` · Batch ${item.batchNumber}`}
        </p>
        <dl className="mt-1 flex flex-wrap gap-x-4">
          {[
            ["Billed", item.quantity],
            ["Dispatched", item.dispatchedQuantity],
            ["Still to go", pending],
          ].map(([label, value = "0"]) => (
            <div key={label} className="flex gap-1">
              <dt>{label}</dt>
              <dd className="font-medium text-foreground tabular-nums">
                {formatQuantity(value)} {item.unitSymbol}
              </dd>
            </div>
          ))}
        </dl>
        {isPositive(item.returnedQuantity) && (
          <p>
            {formatQuantity(item.returnedQuantity)} {item.unitSymbol} came back
          </p>
        )}
      </div>
      <DecimalField
        label={`Send now (${item.unitSymbol})`}
        readOnly={isDone && quantity === ""}
        hint={isDone ? "Nothing left to send" : `At most ${formatQuantity(pending)}`}
        error={formState.errors.items?.[index]?.quantity?.message}
        {...register(`items.${index}.quantity`)}
      />
    </li>
  );
}

function DispatchForm({ sale, today }: { sale: SaleDetails; today: string }) {
  const create = useCreateDispatch();
  const form = useForm<DispatchForm, unknown, DispatchInput>({
    resolver: zodResolver(dispatchSchema(sale.invoiceDate, today)),
    defaultValues: {
      dispatchDate: today,
      remarks: "",
      items: sale.items.map(({ id, dispatchableQuantity, dispatchedQuantity }) => ({
        saleItemId: id,
        original: { dispatchableQuantity, dispatchedQuantity },
        quantity: "",
      })),
    },
  });
  const { register, control, formState, setValue, handleSubmit, getValues } = form;
  const { errors } = formState;
  const { leave, dialog } = useUnsavedChanges(formState.isDirty);
  const [review, setReview] = useState<DispatchInput>();
  const dispatchDate = useWatch({ control, name: "dispatchDate" });
  const isTooOld = useIsTooOld(dispatchDate || today);
  const problem = errors.items?.root?.message ?? errors.items?.message;
  // The bill is read again after a failed attempt. The limits of the lines follow it.
  useEffect(() => {
    sale.items.forEach(({ dispatchableQuantity, dispatchedQuantity }, index) =>
      setValue(`items.${index}.original`, { dispatchableQuantity, dispatchedQuantity }),
    );
  }, [sale, setValue]);

  const record = async (values: DispatchInput) => {
    // Which line of the form each line of the request was.
    const sent = getValues("items").flatMap(({ saleItemId }, index) =>
      values.items.some((item) => item.saleItemId === saleItemId) ? [`items.${index}.quantity`] : [],
    );
    try {
      const { data } = await create.mutateAsync({ ...values, saleId: sale.id });
      toast.success("Dispatch recorded");
      leave(`/dispatches/${data.id}`);
    } catch (error) {
      showServerErrors(form, withFormFields(error, sent));
    } finally {
      setReview(undefined);
    }
  };

  const lineOf = (saleItemId: string) => sale.items.find(({ id }) => id === saleItemId);
  const serverError = errors.root?.server?.message;
  return (
    <>
      <FormPage
        submitLabel="Review dispatch"
        cancelTo={`/sales-bills/${sale.id}`}
        error={
          serverError && create.error && isUncertain(create.error)
            ? `${serverError} It may have been recorded all the same: check the dispatches of this bill before trying again.`
            : serverError
        }
        isPending={create.isPending}
        onSubmit={() =>
          void handleSubmit((values) => {
            if (!isTooOld) return setReview(values);
            form.setError("dispatchDate", { message: "Your role cannot record a dispatch dated this far back" });
          })()
        }
      >
        <FormSection
          title="Goods leaving the shop"
          isGrid={false}
          description="Enter what goes now. The rest can follow with another dispatch. Stock does not change: the bill took it out already."
        >
          <ul className="divide-y">
            {sale.items.map((item, index) => (
              <DispatchLine key={item.id} form={form} item={item} index={index} />
            ))}
          </ul>
          {problem && (
            <p role="alert" className="mt-3 text-xs text-destructive">
              {problem}
            </p>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-4"
            onClick={() =>
              sale.items.forEach((item, index) => {
                const pending = pendingDispatch(item);
                if (!isPositive(pending)) return;
                const shouldValidate = formState.isSubmitted;
                setValue(`items.${index}.quantity`, pending, { shouldDirty: true, shouldValidate });
              })
            }
          >
            Send everything that is left
          </Button>
        </FormSection>
        <FormSection title="Dispatch">
          <DateField
            label="Dispatch date"
            required
            min={sale.invoiceDate}
            max={today}
            hint={
              isTooOld ? (
                <span className="text-warning">More than 7 days ago. Only the owner may record it.</span>
              ) : undefined
            }
            error={errors.dispatchDate?.message}
            {...register("dispatchDate")}
          />
          <TextAreaField
            label="Remarks"
            hint="For example the courier or vehicle"
            className="sm:col-span-2"
            error={errors.remarks?.message}
            {...register("remarks")}
          />
          {sale.shippingAddress && (
            <p className="text-sm break-words whitespace-pre-line text-muted-foreground sm:col-span-2 lg:col-span-3">
              Deliver to: {sale.shippingAddress}
            </p>
          )}
        </FormSection>
      </FormPage>
      <ConfirmDialog
        open={review !== undefined}
        title="Record this dispatch?"
        confirmLabel="Record dispatch"
        variant="default"
        isPending={create.isPending}
        onCancel={() => setReview(undefined)}
        onConfirm={() => review && void record(review)}
      >
        <span className="mb-2 block">
          {sale.invoiceNumber} · {sale.customerName} · {review && formatDate(review.dispatchDate)}
        </span>
        <span className="mb-2 block max-h-48 overflow-y-auto text-foreground">
          {review?.items.map(({ saleItemId, quantity }) => (
            <span key={saleItemId} className="flex justify-between gap-4">
              <span className="truncate">{lineOf(saleItemId)?.productName}</span>
              <span className="whitespace-nowrap tabular-nums">
                {formatQuantity(quantity)} {lineOf(saleItemId)?.unitSymbol}
              </span>
            </span>
          ))}
        </span>
        A dispatch cannot be changed. A mistake is corrected by cancelling it.
      </ConfirmDialog>
      {dialog}
    </>
  );
}

export function NewDispatchPage() {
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
      <FormSection title="Sales bill" description="Choose a confirmed bill with goods that are still in the shop.">
        <FormField label="Sales bill" required className="sm:col-span-2">
          {({ id }) => <SaleSelect id={id} toDispatch onChange={(next) => setParams({ saleId: next })} />}
        </FormField>
      </FormSection>
    );
  } else if (error && !sale) {
    content = <ErrorState error={error} onRetry={() => void refetch()} />;
  } else if (sale && isFetchedAfterMount && today) {
    const canDispatch = sale.status === "CONFIRMED" && sale.items.some((item) => isPositive(pendingDispatch(item)));
    content = canDispatch ? (
      <DispatchForm key={sale.id} sale={sale} today={today} />
    ) : (
      <EmptyState
        title="Nothing to dispatch"
        action={
          <Button variant="outline" asChild>
            <Link to={`/sales-bills/${sale.id}`}>Open the bill</Link>
          </Button>
        }
      >
        {sale.status === "CONFIRMED" ? "All goods of this bill have left or came back." : "The bill is not confirmed."}
      </EmptyState>
    );
  }
  return (
    <>
      <PageHeader
        title="New dispatch"
        description={sale && saleId ? `${sale.invoiceNumber ?? "Draft"} · ${sale.customerName}` : undefined}
        parents={[DISPATCHES_CRUMB]}
      />
      {content}
    </>
  );
}
