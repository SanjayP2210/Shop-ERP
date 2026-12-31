import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Link, useSearchParams } from "react-router";
import * as z from "zod";
import { DateField, DecimalField, FormSection, TextAreaField, TextField } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { RecordedCard } from "@/components/shared/recorded-card";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { TooOldNotice } from "@/components/shared/too-old-notice";
import { useRecording } from "@/components/shared/use-recording";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { useToday } from "@/lib/business";
import { showServerErrors } from "@/lib/form-errors";
import { formatDate, formatMoney } from "@/lib/format";
import { VIEW_ACCOUNTS, useAllowed } from "@/lib/permissions";
import { optionalLine, optionalText, positiveDecimal, requiredDate } from "@/lib/validation";
import { AccountField } from "./account-field";
import { type AccountOption, type Transfer, useAccountOptions, useRecordTransfer } from "./api";
import { BalancesNow } from "./balances-now";
import { MatchingRecord } from "./matching-record";

const CRUMB = { label: "Account transfers", to: "/account-transfers" };

const schemaFor = (today: string) =>
  z.object({
    transferDate: requiredDate.refine((date) => date <= today, "The date must not be in the future"),
    fromAccountId: z.string().min(1, "Choose the account that the money left"),
    toAccountId: z.string().min(1, "Choose the account that got the money"),
    amount: positiveDecimal(18, 2),
    referenceNumber: optionalLine(100),
    notes: optionalText(2000),
  });

function TransferForm({
  accounts,
  today,
  from,
  onRecorded,
}: {
  accounts: readonly AccountOption[];
  today: string;
  /** The account to start with, if there is such an active one. */
  from: string | null;
  onRecorded: (transfer: Transfer) => void;
}) {
  const schema = schemaFor(today);
  const form = useForm<z.input<typeof schema>, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      transferDate: today,
      fromAccountId: accounts.some(({ id }) => id === from) ? (from ?? "") : "",
      toAccountId: "",
      amount: "",
      referenceNumber: "",
      notes: "",
    },
  });
  const { control, register, setValue, formState } = form;
  const { errors } = formState;
  const [transferDate, fromAccountId, toAccountId] = useWatch({
    control,
    name: ["transferDate", "fromAccountId", "toAccountId"],
  });
  const mayView = useAllowed(VIEW_ACCOUNTS);
  const period = `dateFrom=${transferDate}&dateTo=${transferDate}`;
  const recording = useRecording({
    noun: "transfer",
    record: useRecordTransfer(),
    links: mayView
      ? [
          { to: `/account-transfers?financialAccountId=${fromAccountId}&${period}`, label: "Look in the list" },
          { to: `/account-statements?accountId=${fromAccountId}&${period}`, label: "Look in the statement" },
        ]
      : [],
    places: "in the list or in the statement",
    describeMatch: (refusal) => <MatchingRecord refusal={refusal} />,
    onRecorded,
    onRefused: (error) => showServerErrors(form, error),
  });
  const { isLocked } = recording;
  const { dialog } = useUnsavedChanges(formState.isDirty, isLocked);
  const nameOf = (id: string) => accounts.find((account) => account.id === id)?.name;
  const choose = (field: "fromAccountId" | "toAccountId") => (id: string) =>
    setValue(field, id, { shouldDirty: true, shouldValidate: formState.isSubmitted });

  return (
    <>
      <FormPage
        submitLabel="Review transfer"
        cancelTo={CRUMB.to}
        error={errors.root?.server?.message}
        isPending={recording.isPending}
        canSubmit={!isLocked}
        onSubmit={() =>
          void form.handleSubmit((values) =>
            recording.ask(
              values,
              <span className="block font-medium text-foreground">
                {formatMoney(values.amount)} from {nameOf(values.fromAccountId)} to {nameOf(values.toAccountId)} on{" "}
                {formatDate(values.transferDate)}
                {values.referenceNumber && `, reference ${values.referenceNumber}`}
              </span>,
            ),
          )()
        }
      >
        <FormSection
          title="Transfer"
          description="Enter what has really been moved. This records money, it does not move any. A charge of the bank is an expense of its own."
        >
          <AccountField
            label="From account"
            accounts={accounts}
            value={fromAccountId}
            disabled={isLocked}
            error={errors.fromAccountId?.message}
            onChange={(id) => {
              choose("fromAccountId")(id);
              if (id === toAccountId) setValue("toAccountId", "");
            }}
          />
          <AccountField
            label="To account"
            // Two different accounts, as the API demands.
            accounts={accounts.filter(({ id }) => id !== fromAccountId)}
            none="There is no other active account."
            value={toAccountId}
            disabled={isLocked}
            error={errors.toAccountId?.message}
            onChange={choose("toAccountId")}
          />
          <DateField
            label="Date"
            required
            max={today}
            disabled={isLocked}
            error={errors.transferDate?.message}
            {...register("transferDate")}
          />
          <DecimalField
            label="Amount"
            required
            prefix="₹"
            disabled={isLocked}
            error={errors.amount?.message}
            {...register("amount")}
          />
          <TextField
            label="Reference number"
            hint="The transaction ID of the bank, or the number of the deposit slip"
            disabled={isLocked}
            error={errors.referenceNumber?.message}
            {...register("referenceNumber")}
          />
          <TextAreaField
            label="Notes"
            className="sm:col-span-2 lg:col-span-3"
            disabled={isLocked}
            error={errors.notes?.message}
            {...register("notes")}
          />
          <TooOldNotice date={transferDate} />
        </FormSection>
        {recording.notice}
      </FormPage>
      {recording.dialogs}
      {dialog}
    </>
  );
}

export function NewAccountTransferPage() {
  const today = useToday();
  const accounts = useAccountOptions();
  const [params] = useSearchParams();
  const [recorded, setRecorded] = useState<Transfer>();
  return (
    <>
      <PageHeader
        title="New transfer"
        description="Money that was moved from one cash or bank account of the business to another."
        parents={[CRUMB]}
      />
      {recorded ? (
        <RecordedCard
          number={recorded.transferNumber}
          description={`${formatMoney(recorded.amount)} from ${recorded.fromAccount.name} to ${recorded.toAccount.name} · ${formatDate(recorded.transferDate)}`}
          actions={
            <>
              <PermissionGuard require={VIEW_ACCOUNTS}>
                <Button asChild>
                  <Link to={`/account-transfers/${recorded.id}`}>Open the transfer</Link>
                </Button>
              </PermissionGuard>
              <Button variant="outline" onClick={() => setRecorded(undefined)}>
                Record another transfer
              </Button>
            </>
          }
        >
          <BalancesNow accounts={[recorded.fromAccount, recorded.toAccount]} />
        </RecordedCard>
      ) : accounts.error && !accounts.data ? (
        <ErrorState error={accounts.error} onRetry={() => void accounts.refetch()} />
      ) : today && accounts.data ? (
        <TransferForm
          accounts={accounts.data}
          today={today}
          from={params.get("fromAccountId")}
          onRecorded={setRecorded}
        />
      ) : (
        <LoadingSkeleton lines={6} />
      )}
    </>
  );
}
