import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import * as z from "zod";
import { Row } from "@/components/shared/amounts";
import { FormSection } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { TooOldNotice } from "@/components/shared/too-old-notice";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { Input } from "@/components/ui/input";
import { chequeProblems, useMethodOptions } from "@/features/cash-bank";
import { isPositive, parse, sum } from "@/lib/amounts";
import { showServerErrors } from "@/lib/form-errors";
import { formatAmount, formatDate, formatMoney } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { type Credit, useReturnedDocument, usePartyOutstanding } from "./api";
import { MoneyFields } from "./money-fields";
import { type RecordingFormProps, RecordingPage } from "./money-form-page";
import { type MoneyValues, moneyShape, moneyValues } from "./money-options";
import { MONEY, PARTIES } from "./parties";
import { RecordLink } from "./record-link";
import { useMoneyRecording } from "./use-money-recording";

const keyOf = ({ type, id }: Credit) => `${type}/${id}`;

function problemOf(credit: Credit, text: string): string | undefined {
  const value = parse(text);
  if (!value?.greaterThan(0) || value.decimalPlaces() > 2) return "Enter an amount above 0, with at most 2 decimals";
  if (value.greaterThan(credit.availableAmount)) return `Only ${formatMoney(credit.availableAmount)} is left`;
  return undefined;
}

/** What a credit note was already used for, and why it may not be refunded yet. */
function useEligibility({ type, id }: Credit) {
  const can = useCan();
  const isReturn = type === "SALES_RETURN" || type === "PURCHASE_RETURN";
  const mayRead =
    isReturn &&
    (type === "SALES_RETURN"
      ? can("sales-returns:view", "sales:view")
      : can("purchase-returns:view", "purchases:view", "inventory:view-cost"));
  const { data, error, isPending } = useReturnedDocument(isReturn ? type : "SALES_RETURN", id, mayRead);
  return {
    bill: mayRead ? data : undefined,
    isChecking: mayRead && isPending,
    /** The server decides if this could not be read. */
    isUnknown: isReturn && (!mayRead || error !== null),
    owed: mayRead && data?.outstandingAmount && isPositive(data.outstandingAmount) ? data.outstandingAmount : undefined,
  };
}

function CreditLine({
  credit,
  amount,
  onChange,
  disabled,
}: {
  credit: Credit;
  amount: string;
  onChange: (amount: string) => void;
  disabled: boolean;
}) {
  const { bill, isChecking, isUnknown, owed } = useEligibility(credit);
  const problem = amount.trim() === "" ? undefined : problemOf(credit, amount);
  const name = credit.number ?? "opening balance";
  return (
    <li className="grid gap-2 py-3 sm:grid-cols-[1fr_12rem]">
      <div className="min-w-0 text-xs text-muted-foreground">
        <RecordLink {...credit} />
        <p>
          {formatMoney(credit.availableAmount)} left of {formatMoney(credit.totalAmount)}
        </p>
        {bill && (
          <div className="mt-1">
            <p>Set off against its bill: {formatAmount(bill.appliedAmount)}</p>
            <RecordLink type={bill.type} id={bill.id} number={bill.number} />
          </div>
        )}
        {owed && (
          <p className="mt-1 text-warning">
            {formatMoney(owed)} is still outstanding on its bill. Allocate the credit to that bill first. Only what is
            left then can be refunded.
          </p>
        )}
        {isUnknown && <p className="mt-1">The server checks whether its bill is settled.</p>}
      </div>
      <div>
        <Input
          aria-label={`Refund from ${name}`}
          aria-invalid={Boolean(problem)}
          inputMode="decimal"
          autoComplete="off"
          className="bg-card text-right"
          // What is already typed can still be removed.
          disabled={disabled || isChecking || (owed !== undefined && amount === "")}
          value={amount}
          onChange={({ target }) => onChange(target.value)}
        />
        {problem && <p className="mt-1 text-xs text-destructive">{problem}</p>}
      </div>
    </li>
  );
}

const refundSchema = (today: string) => z.object(moneyShape(today));

/** Pays out credits and advances. The amount is their sum, so it is never typed. */
function RefundForm({
  type,
  partyId,
  today,
  onRecorded,
  onLock,
}: RecordingFormProps & { type: "CUSTOMER_REFUND" | "SUPPLIER_REFUND" }) {
  const { kind, list } = MONEY[type];
  const form = useForm<MoneyValues, unknown, z.output<ReturnType<typeof refundSchema>>>({
    resolver: zodResolver(refundSchema(today)),
    defaultValues: moneyValues(today),
  });
  const { control, setError, formState } = form;
  const { errors } = formState;
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [methodId, accountId, paymentDate] = useWatch({
    control,
    name: ["paymentMethodId", "financialAccountId", "paymentDate"],
  });
  const options = useMethodOptions(methodId, accountId);
  const { data, error, refetch } = usePartyOutstanding(kind, partyId);
  const recording = useMoneyRecording({
    type,
    partyId,
    onRecorded,
    onRefused: (failure) => showServerErrors(form, failure),
  });
  const { isLocked } = recording;
  const { dialog } = useUnsavedChanges(formState.isDirty || Object.values(typed).some((text) => text !== ""), isLocked);
  useEffect(() => onLock(isLocked), [isLocked, onLock]);

  const failed = (data ? null : error) ?? options.error;
  if (failed && !isLocked) {
    return <ErrorState error={failed} onRetry={() => (error ? void refetch() : options.retry())} />;
  }
  if (!data) return <LoadingSkeleton lines={6} />;
  if (data.credits.length === 0 && !isLocked) {
    return (
      <FormSection title="Nothing to refund" isGrid={false}>
        <p className="text-sm text-muted-foreground">
          This {PARTIES[kind].noun} has no unused advance or credit. A refund pays out one of them, so a return has to
          be confirmed first.
        </p>
      </FormSection>
    );
  }

  const chosen = data.credits.flatMap((credit) => {
    const amount = typed[keyOf(credit)]?.trim() ?? "";
    return amount === "" ? [] : [{ credit, amount }];
  });
  const total = sum(chosen.map(({ amount }) => parse(amount) ?? parse("0")!)).toFixed(2);

  const submit = form.handleSubmit((values) => {
    const refuse = (message: string) => setError("root.server", { message });
    const problems = chequeProblems(values.paymentDate, values, options.method);
    for (const { field, message } of problems) setError(field, { message });
    if (problems.length > 0) return;
    if (!options.account) return setError("financialAccountId", { message: "Choose a cash or bank account" });
    if (chosen.length === 0) return refuse("Enter what is refunded of at least one credit or advance");
    if (chosen.some(({ credit, amount }) => problemOf(credit, amount))) return refuse("Correct the amounts to refund");
    if (chosen.some(({ credit }) => credit.date > values.paymentDate)) {
      return setError("paymentDate", { message: "The refund must not be dated before the credits that it pays out" });
    }
    const { method, account } = options;
    recording.ask(
      {
        [`${kind}Id`]: partyId,
        ...values,
        financialAccountId: account.id,
        chequeDate: method?.kind === "CHEQUE" ? values.chequeDate : null,
        credits: chosen.map(({ credit, amount }) => ({ type: credit.type, id: credit.id, amount })),
      },
      <>
        <span className="block font-medium text-foreground">
          {formatMoney(total)} {kind === "customer" ? "paid back to the debtor" : "received back from the creditor"} on{" "}
          {formatDate(values.paymentDate)} by {method?.name}, {account.name}
          {values.referenceNumber && `, reference ${values.referenceNumber}`}
        </span>
        <span className="block">
          From {chosen.length} credit{chosen.length === 1 ? "" : "s"} or advance{chosen.length === 1 ? "" : "s"}.
        </span>
      </>,
    );
  });

  return (
    <>
      <FormPage
        submitLabel="Review refund"
        cancelTo={list}
        error={errors.root?.server?.message}
        isPending={recording.isPending}
        canSubmit={!isLocked}
        onSubmit={() => void submit()}
      >
        <FormSection
          title="What is refunded"
          isGrid={false}
          description="A credit note is not a refund: it only lowers what is owed. Enter here what of it was paid out in money."
        >
          <ul className="divide-y" aria-label="Credits and advances">
            {data.credits.map((credit) => (
              <CreditLine
                key={keyOf(credit)}
                credit={credit}
                amount={typed[keyOf(credit)] ?? ""}
                onChange={(amount) => setTyped((before) => ({ ...before, [keyOf(credit)]: amount }))}
                disabled={isLocked}
              />
            ))}
          </ul>
          <dl className="mt-4 text-sm">
            <Row label="Refund amount" value={formatMoney(total)} isTotal />
          </dl>
        </FormSection>
        <FormSection
          title={kind === "customer" ? "Money paid back" : "Money received back"}
          description="Enter what has really been paid. This records money, it does not move any."
        >
          <MoneyFields {...{ form, errors, options, paymentDate, today }} disabled={isLocked} />
          <TooOldNotice date={paymentDate} />
        </FormSection>
        {recording.notice}
      </FormPage>
      {recording.dialogs}
      {dialog}
    </>
  );
}

export function NewCustomerRefundPage() {
  return (
    <RecordingPage type="CUSTOMER_REFUND" description="Money paid back to a debtor, from an advance or a credit note.">
      {(props) => <RefundForm type="CUSTOMER_REFUND" {...props} />}
    </RecordingPage>
  );
}

export function NewSupplierRefundPage() {
  return (
    <RecordingPage type="SUPPLIER_REFUND" description="Money that a creditor paid back, from an advance or a return.">
      {(props) => <RefundForm type="SUPPLIER_REFUND" {...props} />}
    </RecordingPage>
  );
}
