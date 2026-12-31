import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Link, useSearchParams } from "react-router";
import * as z from "zod";
import { DateField, DecimalField, FormField, FormSection, TextAreaField } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { RecordedCard } from "@/components/shared/recorded-card";
import { SimpleSelect } from "@/components/shared/simple-select";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { TooOldNotice } from "@/components/shared/too-old-notice";
import { useRecording } from "@/components/shared/use-recording";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { isPositive } from "@/lib/amounts";
import { useToday } from "@/lib/business";
import { showServerErrors } from "@/lib/form-errors";
import { formatDate, formatMoney } from "@/lib/format";
import { VIEW_ACCOUNTS, useAllowed } from "@/lib/permissions";
import { optionalText, requiredDate, requiredDecimal } from "@/lib/validation";
import { AccountField } from "./account-field";
import {
  ADJUSTMENT_TYPES,
  type AccountOption,
  type Adjustment,
  type AdjustmentType,
  useAccountOptions,
  useAccounts,
  useRecordAdjustment,
} from "./api";
import { BalancesNow } from "./balances-now";
import { ADJUSTMENT_KINDS, ADJUSTMENT_TYPE_OPTIONS, ENTRY_TYPES, formatChange, signedAmount } from "./labels";

const CRUMB = { label: "Account adjustments", to: "/account-adjustments" };

const schemaFor = (today: string) =>
  z
    .object({
      adjustmentType: z.string().pipe(z.enum(ADJUSTMENT_TYPES, "Choose the type")),
      adjustmentDate: requiredDate.refine((date) => date <= today, "The date must not be in the future"),
      financialAccountId: z.string().min(1, "Choose an account"),
      /** Empty if the type decides it. */
      direction: z.enum(["", "IN", "OUT"]),
      amount: requiredDecimal(18, 2),
      notes: optionalText(2000),
    })
    .superRefine(({ adjustmentType, amount, notes }, context) => {
      // Also runs while no type is chosen.
      if (!ADJUSTMENT_TYPES.includes(adjustmentType) || adjustmentType === "OPENING_BALANCE") return;
      if (/^[\d.]+$/.test(amount) && !/[1-9]/.test(amount)) {
        context.addIssue({ code: "custom", path: ["amount"], message: "Enter a number above 0" });
      }
      if (notes === null) {
        context.addIssue({ code: "custom", path: ["notes"], message: "Say why this is recorded" });
      }
    });

function AdjustmentForm({
  accounts,
  today,
  initial,
  onRecorded,
}: {
  accounts: readonly AccountOption[];
  today: string;
  /** What to start with, as far as there is such a type and account. */
  initial: { type: string | null; account: string | null };
  onRecorded: (adjustment: Adjustment) => void;
}) {
  const schema = schemaFor(today);
  const form = useForm<z.input<typeof schema>, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      adjustmentType: ADJUSTMENT_TYPES.find((type) => type === initial.type) ?? "",
      adjustmentDate: today,
      financialAccountId: accounts.find(({ id }) => id === initial.account)?.id ?? "",
      direction: "",
      amount: "",
      notes: "",
    },
  });
  const { control, register, setValue, setError, formState } = form;
  const { errors } = formState;
  const [type, date, accountId, direction] = useWatch({
    control,
    name: ["adjustmentType", "adjustmentDate", "financialAccountId", "direction"],
  });
  const account = accounts.find(({ id }) => id === accountId);
  const kind = type === "" ? undefined : ADJUSTMENT_KINDS[type as AdjustmentType];
  const isOpening = type === "OPENING_BALANCE";
  /** A drawer cannot hold less than nothing, so only a bank account can start overdrawn. */
  const choices = isOpening && account?.kind !== "BANK" ? undefined : kind?.choices;
  const opened = useAccounts().data?.find(({ id }) => id === accountId)?.openingBalance;

  const mayView = useAllowed(VIEW_ACCOUNTS);
  const period = `dateFrom=${date}&dateTo=${date}`;
  const recording = useRecording({
    noun: "adjustment",
    record: useRecordAdjustment(),
    links: mayView
      ? [
          { to: `/account-adjustments?financialAccountId=${accountId}&${period}`, label: "Look in the list" },
          { to: `/account-statements?accountId=${accountId}&${period}`, label: "Look in the statement" },
        ]
      : [],
    places: "in the list or in the statement",
    consequence: isOpening
      ? "Everything before this day no longer counts for the account. An account has only one opening balance. It cannot be edited afterwards, only reversed."
      : "It changes the balance of the account at once. It cannot be edited afterwards, only reversed.",
    onRecorded,
    onRefused: (error) => showServerErrors(form, error),
  });
  const { isLocked } = recording;
  const { dialog } = useUnsavedChanges(formState.isDirty, isLocked);
  const revalidate = { shouldDirty: true, shouldValidate: formState.isSubmitted };

  const submit = form.handleSubmit((values) => {
    const { adjustmentType, amount } = values;
    if (choices && values.direction === "") {
      return setError("direction", { message: "Choose which way the money went" });
    }
    const isOverdrawn = isOpening && values.direction === "OUT";
    if (isOverdrawn && !isPositive(amount)) {
      return setError("amount", { message: "Enter how much the account was overdrawn" });
    }
    const chosen = choices ? values.direction || undefined : undefined;
    const way = chosen ?? ADJUSTMENT_KINDS[adjustmentType].direction ?? "IN";
    recording.ask(
      // The API refuses a direction for a type that decides it.
      { ...values, direction: chosen },
      <>
        <span className="block font-medium text-foreground">
          {ENTRY_TYPES[adjustmentType]} on {formatDate(values.adjustmentDate)}
        </span>
        <span className="block text-foreground">
          {isOpening
            ? `${account?.name} starts that day with ${formatMoney(signedAmount({ direction: way, amount }))}.`
            : `The balance of ${account?.name} goes ${way === "IN" ? "up" : "down"} by ${formatMoney(amount)}.`}
        </span>
        {values.notes && <span className="block">{values.notes}</span>}
      </>,
    );
  });

  return (
    <>
      <FormPage
        submitLabel="Review adjustment"
        cancelTo={CRUMB.to}
        error={errors.root?.server?.message}
        isPending={recording.isPending}
        canSubmit={!isLocked}
        onSubmit={() => void submit()}
      >
        <FormSection title="Adjustment" description="For what is neither a payment, an expense nor a transfer.">
          <FormField label="Type" required error={errors.adjustmentType?.message}>
            {(props) => (
              <SimpleSelect
                {...props}
                label="Type"
                placeholder="Choose the type…"
                className="w-full bg-card"
                disabled={isLocked}
                value={type}
                onChange={(value) => {
                  setValue("adjustmentType", value as AdjustmentType, revalidate);
                  // Each type asks for the direction in its own words.
                  setValue("direction", "");
                }}
                options={ADJUSTMENT_TYPE_OPTIONS}
              />
            )}
          </FormField>
          <AccountField
            label="Account"
            accounts={accounts}
            value={accountId}
            disabled={isLocked}
            error={errors.financialAccountId?.message}
            onChange={(id) => {
              setValue("financialAccountId", id, revalidate);
              if (isOpening) setValue("direction", "");
            }}
          />
          <DateField
            label={isOpening ? "Opening date" : "Date"}
            required
            max={today}
            hint={isOpening ? "The amount is what was in the account at the start of this day" : undefined}
            disabled={isLocked}
            error={errors.adjustmentDate?.message}
            {...register("adjustmentDate")}
          />
          {kind && <p className="text-sm text-muted-foreground sm:col-span-2 lg:col-span-3">{kind.explanation}</p>}
          {isOpening && opened && (
            <p role="alert" className="text-sm text-warning sm:col-span-2 lg:col-span-3">
              This account already has an opening balance of {formatMoney(signedAmount(opened))} from{" "}
              {formatDate(opened.date)}. The server refuses a second one.{" "}
              <Link to={`/account-adjustments/${opened.id}`} className="underline">
                Reverse the first one
              </Link>{" "}
              if it is wrong.
            </p>
          )}
          {choices && (
            <FormField
              label={isOpening ? "What the amount is" : "Which way"}
              required
              error={errors.direction?.message}
            >
              {(props) => (
                <SimpleSelect
                  {...props}
                  label={isOpening ? "What the amount is" : "Which way"}
                  placeholder="Choose…"
                  className="w-full bg-card"
                  disabled={isLocked}
                  value={direction}
                  onChange={(value) => setValue("direction", value as "IN" | "OUT", revalidate)}
                  options={(["IN", "OUT"] as const).map((value) => ({ value, label: choices[value] }))}
                />
              )}
            </FormField>
          )}
          <DecimalField
            label={type === "COUNT_DIFFERENCE" ? "Difference" : "Amount"}
            required
            prefix="₹"
            disabled={isLocked}
            hint={isOpening ? "0 if the account was empty" : undefined}
            error={errors.amount?.message}
            {...register("amount")}
          />
          <TextAreaField
            label="Notes"
            required={type !== "" && !isOpening}
            className="sm:col-span-2 lg:col-span-3"
            disabled={isLocked}
            error={errors.notes?.message}
            {...register("notes")}
          />
          <TooOldNotice date={date} />
        </FormSection>
        {recording.notice}
      </FormPage>
      {recording.dialogs}
      {dialog}
    </>
  );
}

export function NewAccountAdjustmentPage() {
  const today = useToday();
  const accounts = useAccountOptions();
  const [params] = useSearchParams();
  const [recorded, setRecorded] = useState<Adjustment>();
  return (
    <>
      <PageHeader
        title="New adjustment"
        description="An opening balance, money of the owner, or a difference found by counting."
        parents={[CRUMB]}
      />
      {recorded ? (
        <RecordedCard
          number={recorded.adjustmentNumber}
          description={`${ENTRY_TYPES[recorded.adjustmentType]} · ${recorded.financialAccount.name} · ${formatChange(recorded)} · ${formatDate(recorded.adjustmentDate)}`}
          actions={
            <>
              <PermissionGuard require={VIEW_ACCOUNTS}>
                <Button asChild>
                  <Link to={`/account-adjustments/${recorded.id}`}>Open the adjustment</Link>
                </Button>
              </PermissionGuard>
              <Button variant="outline" onClick={() => setRecorded(undefined)}>
                Record another adjustment
              </Button>
            </>
          }
        >
          <BalancesNow accounts={[recorded.financialAccount]} />
        </RecordedCard>
      ) : accounts.error && !accounts.data ? (
        <ErrorState error={accounts.error} onRetry={() => void accounts.refetch()} />
      ) : today && accounts.data ? (
        <AdjustmentForm
          accounts={accounts.data}
          today={today}
          initial={{ type: params.get("adjustmentType"), account: params.get("financialAccountId") }}
          onRecorded={setRecorded}
        />
      ) : (
        <LoadingSkeleton lines={6} />
      )}
    </>
  );
}
