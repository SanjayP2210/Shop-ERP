import { zodResolver } from "@hookform/resolvers/zod";
import { CircleCheck } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { type UseFormReturn, useForm, useWatch } from "react-hook-form";
import { Link, useSearchParams } from "react-router";
import * as z from "zod";
import { Row } from "@/components/shared/amounts";
import { DecimalField, FormField, FormSection } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { Exact, isPositive, parse } from "@/lib/amounts";
import { useIsTooOld, useToday } from "@/lib/business";
import { showServerErrors } from "@/lib/form-errors";
import { formatDate, formatMoney } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { positiveDecimal } from "@/lib/validation";
import { AllocationFields } from "./allocation-fields";
import { type Parts, allocatedOf, partsProblem, targetsOf } from "./allocation-parts";
import { type PaymentDetails, type PaymentType, usePartyOutstanding } from "./api";
import { MoneyFields } from "./money-fields";
import { type MoneyValues, chequeProblems, moneyShape, moneyValues, useMoneyOptions } from "./money-options";
import { MONEY, PARTIES } from "./parties";
import { PartySelect } from "./party-select";
import { useRecording } from "./use-recording";

/** After recording. Users who may record but not look up payments cannot open its page, so this says it all. */
function Recorded({ payment, onAnother }: { payment: PaymentDetails; onAnother: () => void }) {
  const can = useCan();
  const { kind, noun } = MONEY[payment.paymentType];
  const { party, paymentNumber, amount, allocatedAmount, unallocatedAmount } = payment;
  return (
    <section aria-label="Recorded" className="max-w-xl rounded-lg border bg-card p-6 shadow-xs">
      <CircleCheck className="size-8 text-success" aria-hidden />
      <h2 className="mt-3 text-lg font-semibold">{paymentNumber} is recorded</h2>
      <p className="text-sm text-muted-foreground">
        {party.name} · {formatDate(payment.paymentDate)} · {payment.paymentMethod.name}
      </p>
      {amount !== undefined && allocatedAmount !== undefined && unallocatedAmount !== undefined && (
        <dl className="mt-4 space-y-1.5 text-sm">
          <Row label="Amount" value={formatMoney(amount)} />
          <Row label="Allocated" value={formatMoney(allocatedAmount)} />
          {!MONEY[payment.paymentType].isRefund && (
            <Row label="Kept as an advance" value={formatMoney(unallocatedAmount)} />
          )}
        </dl>
      )}
      <div className="mt-5 flex flex-wrap gap-2">
        {can("payments:view") && (
          <Button asChild>
            <Link to={`/payments/${payment.id}`}>Open the {noun}</Link>
          </Button>
        )}
        {can(...PARTIES[kind].ledger) && (
          <Button asChild variant="outline">
            <Link to={`/${kind}-ledger?${kind}Id=${party.id}`}>{PARTIES[kind].label} ledger</Link>
          </Button>
        )}
        <Button variant="outline" onClick={onAnother}>
          Record another {noun}
        </Button>
      </div>
    </section>
  );
}

export interface RecordingFormProps {
  partyId: string;
  today: string;
  onRecorded: (payment: PaymentDetails) => void;
  /** Keeps the party while a request is sent or unclear. Another one would drop that request. */
  onLock: (isLocked: boolean) => void;
}

/** The page around a form that records money: choosing the party, and what was recorded. */
export function RecordingPage({
  type,
  description,
  children,
}: {
  type: PaymentType;
  description: string;
  children: (props: RecordingFormProps) => ReactNode;
}) {
  const { kind, noun, title, list } = MONEY[type];
  const [params, setParams] = useSearchParams();
  const partyId = params.get(`${kind}Id`) ?? "";
  const today = useToday();
  const [recorded, setRecorded] = useState<PaymentDetails>();
  const [round, setRound] = useState(0);
  const [isLocked, setIsLocked] = useState(false);
  return (
    <>
      <PageHeader title={`New ${kind} ${noun}`} description={description} parents={[{ label: title, to: list }]} />
      {recorded ? (
        <Recorded
          payment={recorded}
          onAnother={() => {
            setRecorded(undefined);
            setRound(round + 1);
          }}
        />
      ) : !today ? (
        <LoadingSkeleton lines={8} />
      ) : (
        <div className="space-y-5">
          <FormSection title={PARTIES[kind].label}>
            <FormField label={PARTIES[kind].label} required className="min-w-0 sm:col-span-2">
              {(control) => (
                <PartySelect
                  {...control}
                  kind={kind}
                  value={partyId}
                  disabled={isLocked}
                  // Another party has other documents, so the form starts again.
                  onChange={(id) => setParams({ [`${kind}Id`]: id }, { replace: true })}
                />
              )}
            </FormField>
          </FormSection>
          {partyId && (
            <div key={`${partyId} ${round}`} className="space-y-5">
              {children({
                partyId,
                today,
                onLock: setIsLocked,
                onRecorded: (payment) => {
                  setIsLocked(false);
                  setRecorded(payment);
                },
              })}
            </div>
          )}
        </div>
      )}
    </>
  );
}

export function TooOldNotice({ date }: { date: string }) {
  if (!useIsTooOld(date || "9999-12-31")) return null;
  return (
    <p className="text-sm text-warning">
      This is dated more than 7 days ago. Only the owner may record it, so the server will refuse it.
    </p>
  );
}

const formSchema = (today: string) => z.object({ ...moneyShape(today), amount: positiveDecimal(18, 2) });
type FormValues = z.input<ReturnType<typeof formSchema>>;
type FormOutput = z.output<ReturnType<typeof formSchema>>;

function MoneyForm({
  type,
  partyId,
  today,
  onRecorded,
  onLock,
}: RecordingFormProps & { type: "CUSTOMER_RECEIPT" | "SUPPLIER_PAYMENT" }) {
  const { kind, noun, list } = MONEY[type];
  const canAllocate = useCan()(...PARTIES[kind].ledger);
  const form = useForm<FormValues, unknown, FormOutput>({
    resolver: zodResolver(formSchema(today)),
    defaultValues: { ...moneyValues(today), amount: "" },
  });
  const { control, register, setError, formState } = form;
  const { errors } = formState;
  const [parts, setParts] = useState<Parts>({});
  const [methodId, accountId, amount, paymentDate] = useWatch({
    control,
    name: ["paymentMethodId", "financialAccountId", "amount", "paymentDate"],
  });
  const options = useMoneyOptions(methodId, accountId);
  const party = usePartyOutstanding(kind, canAllocate ? partyId : "");
  const recording = useRecording({
    type,
    partyId,
    onRecorded,
    onRefused: (error) => showServerErrors(form, error),
  });
  const { isLocked } = recording;
  const { dialog } = useUnsavedChanges(formState.isDirty, isLocked);
  useEffect(() => onLock(isLocked), [isLocked, onLock]);

  const submit = form.handleSubmit((values) => {
    for (const { field, message } of chequeProblems(values, options.method)) setError(field, { message });
    if (chequeProblems(values, options.method).length > 0) return;
    if (!options.account) return setError("financialAccountId", { message: "Choose a cash or bank account" });
    const problem = partsProblem(parts, values.amount);
    if (problem) return setError("root.server", { message: problem });
    const targets = targetsOf(parts);
    const { method, account } = options;
    const body = {
      [`${kind}Id`]: partyId,
      ...values,
      financialAccountId: account.id,
      chequeDate: method?.kind === "CHEQUE" ? values.chequeDate : null,
      ...(targets.length > 0 && { allocations: targets }),
    };
    const advance = new Exact(values.amount).minus(allocatedOf(parts));
    recording.ask(
      body,
      <>
        <span className="block font-medium text-foreground">
          {formatMoney(values.amount)} {kind === "customer" ? "received" : "paid"} on {formatDate(values.paymentDate)}{" "}
          by {method?.name}, {account.name}
          {values.referenceNumber && `, reference ${values.referenceNumber}`}
        </span>
        <span className="block">
          {targets.length === 0
            ? "Nothing is allocated. All of it is kept as an advance."
            : `Allocated to ${targets.length} document${targets.length === 1 ? "" : "s"}. ${formatMoney(advance.toFixed())} is kept as an advance.`}
        </span>
      </>,
    );
  });

  if (options.error && !recording.isLocked) return <ErrorState error={options.error} onRetry={options.retry} />;
  return (
    <>
      <FormPage
        submitLabel={`Review ${noun}`}
        cancelTo={list}
        error={errors.root?.server?.message}
        isPending={recording.isPending}
        canSubmit={!isLocked}
        onSubmit={() => void submit()}
      >
        <FormSection
          title={kind === "customer" ? "Money received" : "Money paid"}
          description="Enter what has really been paid. This records money, it does not move any."
        >
          <DecimalField
            label="Amount"
            required
            prefix="₹"
            disabled={isLocked}
            error={errors.amount?.message}
            {...register("amount")}
          />
          <MoneyFields
            {...(form as unknown as Pick<UseFormReturn<MoneyValues>, "register" | "setValue">)}
            errors={errors}
            options={options}
            paymentDate={paymentDate}
            today={today}
            disabled={isLocked}
          />
          <TooOldNotice date={paymentDate} />
        </FormSection>
        {canAllocate ? (
          <FormSection
            title="Allocate to unpaid documents"
            isGrid={false}
            description={
              party.data && isPositive(party.data.creditAmount)
                ? `Optional. What is not allocated is kept as an advance. Unused advances and credits of ${formatMoney(party.data.creditAmount)} already exist and may settle these documents without new money.`
                : "Optional. What is not allocated is kept as an advance, which can be allocated later."
            }
          >
            <AllocationFields
              kind={kind}
              partyId={partyId}
              parts={parts}
              onChange={setParts}
              limit={parse(amount) ? amount.trim() : undefined}
              disabled={isLocked}
            />
          </FormSection>
        ) : (
          <p className="text-sm text-muted-foreground">
            Your role does not show what is outstanding, so all of it is kept as an advance.
          </p>
        )}
        {recording.notice}
      </FormPage>
      {recording.dialogs}
      {dialog}
    </>
  );
}

export function NewCustomerReceiptPage() {
  return (
    <RecordingPage type="CUSTOMER_RECEIPT" description="Money that a customer has paid.">
      {(props) => <MoneyForm type="CUSTOMER_RECEIPT" {...props} />}
    </RecordingPage>
  );
}

export function NewSupplierPaymentPage() {
  return (
    <RecordingPage type="SUPPLIER_PAYMENT" description="Money that was paid to a supplier.">
      {(props) => <MoneyForm type="SUPPLIER_PAYMENT" {...props} />}
    </RecordingPage>
  );
}
