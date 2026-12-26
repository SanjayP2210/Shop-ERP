import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Link } from "react-router";
import * as z from "zod";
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
import { PermissionGuard } from "@/components/shared/permission-guard";
import { RecordedCard } from "@/components/shared/recorded-card";
import { SimpleSelect } from "@/components/shared/simple-select";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { TooOldNotice } from "@/components/shared/too-old-notice";
import { useRecording } from "@/components/shared/use-recording";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  BalancesNow,
  MatchingRecord,
  MethodFields,
  type MethodForm,
  type MethodValues,
  NO_METHOD,
  chequeProblems,
  methodShape,
  useMethodOptions,
} from "@/features/cash-bank";
import { useToday } from "@/lib/business";
import { showServerErrors } from "@/lib/form-errors";
import { formatDate, formatMoney } from "@/lib/format";
import { VIEW_ACCOUNTS, useAllowed, useCan } from "@/lib/permissions";
import {
  gstin,
  optionalDate,
  optionalDecimal,
  optionalLine,
  optionalText,
  positiveDecimal,
  requiredDate,
  roundOff,
} from "@/lib/validation";
import { type Expense, type ExpenseCategory, useExpenseCategories, useRecordExpense } from "./api";
import { NO_AMOUNTS, TAXES, billProblems, gstOf, gstRequest } from "./gst";
import { BillFields, type BillForm, type BillValues } from "./gst-fields";

const CRUMB = { label: "Expenses", to: "/expenses" };

interface ExpenseValues extends BillValues, MethodValues {
  categoryId: string;
  expenseDate: string;
  payeeName: string;
  description: string;
  notes: string;
}

const emptyValues = (today: string): ExpenseValues => ({
  categoryId: "",
  expenseDate: today,
  payeeName: "",
  description: "",
  amount: "",
  ...NO_METHOD,
  billNumber: "",
  billDate: "",
  payeeGstin: "",
  gst: "NONE",
  ...NO_AMOUNTS,
  notes: "",
});

/** A bill that has items with and without GST is recorded as two expenses, of which this starts the second. */
const otherPartOf = (expense: Expense): ExpenseValues => ({
  ...emptyValues(expense.expenseDate),
  payeeName: expense.payeeName ?? "",
  paymentMethodId: expense.paymentMethod.id,
  financialAccountId: expense.financialAccount.id,
  referenceNumber: expense.referenceNumber ?? "",
  chequeDate: expense.chequeDate ?? "",
  billNumber: expense.billNumber ?? "",
  billDate: expense.billDate ?? "",
  payeeGstin: expense.payeeGstin ?? "",
  // The other part of a bill without GST has some, but only the user knows which.
  gst: gstOf(expense) === "NONE" ? "" : "NONE",
});

const schemaFor = (today: string) =>
  z
    .object({
      categoryId: z.string().min(1, "Choose a category"),
      expenseDate: requiredDate.refine((date) => date <= today, "The date must not be in the future"),
      payeeName: optionalLine(200),
      description: optionalLine(500),
      amount: positiveDecimal(18, 2),
      ...methodShape,
      billNumber: optionalLine(50),
      billDate: optionalDate.refine((date) => date === null || date <= today, "The date must not be in the future"),
      payeeGstin: gstin,
      gst: z.enum(["", "NONE", "CENTRAL", "INTEGRATED"]),
      taxableAmount: optionalDecimal(18, 2),
      cgstAmount: optionalDecimal(18, 2),
      sgstAmount: optionalDecimal(18, 2),
      igstAmount: optionalDecimal(18, 2),
      roundOff,
      notes: optionalText(2000),
    })
    .superRefine((expense, context) => {
      for (const { field, message } of billProblems(expense)) {
        context.addIssue({ code: "custom", path: [field], message });
      }
    });
type ExpenseOutput = z.output<ReturnType<typeof schemaFor>>;

/** The bill in one line, to compare it before it is recorded. */
function describeBill({ billNumber, billDate, gst, ...amounts }: ExpenseOutput) {
  const taxes = gst === "" ? [] : TAXES[gst];
  const parts = [
    `${formatMoney(amounts.taxableAmount ?? "0")} taxable`,
    ...taxes.map(({ name, label }) => `${label} ${formatMoney(amounts[name] ?? "0")}`),
    `round-off ${formatMoney(amounts.roundOff)}`,
  ];
  return [
    billNumber && `Bill ${billNumber}${billDate ? ` of ${formatDate(billDate)}` : ""}`,
    taxes.length === 0 ? "No GST" : parts.join(", "),
  ]
    .filter(Boolean)
    .join(": ");
}

function ExpenseForm({
  today,
  categories,
  initial,
  onRecorded,
}: {
  today: string;
  /** The active ones. */
  categories: readonly ExpenseCategory[];
  initial: ExpenseValues;
  onRecorded: (expense: Expense) => void;
}) {
  const form = useForm<ExpenseValues, unknown, ExpenseOutput>({
    resolver: zodResolver(schemaFor(today)),
    defaultValues: initial,
  });
  const { control, register, setValue, setError, formState } = form;
  const { errors, isSubmitted } = formState;
  const values = useWatch({ control }) as ExpenseValues;
  const { expenseDate, categoryId } = values;
  const options = useMethodOptions(values.paymentMethodId, values.financialAccountId);
  const { method, account } = options;

  const can = useCan();
  const mayViewAccounts = useAllowed(VIEW_ACCOUNTS);
  const period = `dateFrom=${expenseDate}&dateTo=${expenseDate}`;
  const recording = useRecording({
    noun: "expense",
    record: useRecordExpense(),
    links: [
      ...(can("expenses:view") ? [{ to: `/expenses?${period}`, label: "Look in the list" }] : []),
      ...(mayViewAccounts && account
        ? [{ to: `/account-statements?accountId=${account.id}&${period}`, label: "Look in the statement" }]
        : []),
    ],
    places: "in the list or in the statement of the account",
    describeMatch: (refusal) => <MatchingRecord refusal={refusal} />,
    onRecorded,
    onRefused: (error) => showServerErrors(form, error),
  });
  const { isLocked } = recording;
  const { dialog } = useUnsavedChanges(formState.isDirty, isLocked);

  const submit = form.handleSubmit((expense) => {
    const problems = chequeProblems(expense.expenseDate, expense, method);
    for (const { field, message } of problems) setError(field, { message });
    if (problems.length > 0) return;
    if (!account) return setError("financialAccountId", { message: "Choose a cash or bank account" });
    const { gst, ...rest } = expense;
    recording.ask(
      {
        ...rest,
        ...gstRequest(gst, rest),
        financialAccountId: account.id,
        chequeDate: method?.kind === "CHEQUE" ? expense.chequeDate : null,
      },
      <>
        <span className="block font-medium text-foreground">
          {formatMoney(expense.amount)} for {categories.find(({ id }) => id === expense.categoryId)?.name}
          {expense.payeeName && `, paid to ${expense.payeeName}`} on {formatDate(expense.expenseDate)} by {method?.name}
          , {account.name}
          {expense.referenceNumber && `, reference ${expense.referenceNumber}`}
        </span>
        <span className="block">{describeBill(expense)}</span>
      </>,
    );
  });

  if (options.error && !isLocked) return <ErrorState error={options.error} onRetry={options.retry} />;
  return (
    <>
      <FormPage
        submitLabel="Review expense"
        cancelTo={CRUMB.to}
        error={errors.root?.server?.message}
        isPending={recording.isPending}
        canSubmit={!isLocked}
        onSubmit={() => void submit()}
      >
        <FormSection
          title="Expense"
          description="Record an expense when it is paid. It reduces the balance of the account at once."
        >
          <FormField
            label="Category"
            required
            error={errors.categoryId?.message}
            hint={categories.length === 0 ? "There is no active category. An owner has to add one." : undefined}
          >
            {(field) => (
              <SimpleSelect
                {...field}
                label="Category"
                placeholder="Choose a category…"
                className="w-full bg-card"
                disabled={isLocked || categories.length === 0}
                value={categories.some(({ id }) => id === categoryId) ? categoryId : ""}
                onChange={(id) => setValue("categoryId", id, { shouldDirty: true, shouldValidate: isSubmitted })}
                options={categories.map(({ id, name }) => ({ value: id, label: name }))}
              />
            )}
          </FormField>
          <TextField label="Paid to" disabled={isLocked} error={errors.payeeName?.message} {...register("payeeName")} />
          <TextField
            label="Description"
            disabled={isLocked}
            error={errors.description?.message}
            {...register("description")}
          />
          <DateField
            label="Date of payment"
            required
            max={today}
            disabled={isLocked}
            error={errors.expenseDate?.message}
            {...register("expenseDate")}
          />
          <DecimalField
            label="Amount paid"
            required
            prefix="₹"
            hint="With GST, if there is any"
            disabled={isLocked}
            error={errors.amount?.message}
            {...register("amount")}
          />
          <MethodFields
            form={form as unknown as MethodForm}
            errors={errors}
            options={options}
            paidOn={expenseDate || today}
            disabled={isLocked}
          />
          <TooOldNotice date={expenseDate} />
        </FormSection>
        <FormSection
          title="Bill and GST"
          description="As they are on the bill. If only some items of a bill have GST, record two expenses with the same bill number: one for the items with GST, and one for the others."
        >
          <BillFields
            form={form as unknown as BillForm}
            errors={errors}
            bill={values}
            today={today}
            isSubmitted={isSubmitted}
            disabled={isLocked}
          />
        </FormSection>
        <FormSection title="Notes" isGrid={false}>
          <TextAreaField label="Notes" disabled={isLocked} error={errors.notes?.message} {...register("notes")} />
        </FormSection>
        {recording.notice}
      </FormPage>
      {recording.dialogs}
      {dialog}
    </>
  );
}

function Recorded({
  expense,
  onAnother,
  onOtherPart,
}: {
  expense: Expense;
  onAnother: () => void;
  onOtherPart: () => void;
}) {
  const hasGst = gstOf(expense) !== "NONE";
  return (
    <RecordedCard
      number={expense.expenseNumber}
      description={[
        formatMoney(expense.amount),
        expense.category.name,
        expense.payeeName,
        formatDate(expense.expenseDate),
        expense.paymentMethod.name,
      ]
        .filter(Boolean)
        .join(" · ")}
      actions={
        <>
          <PermissionGuard require={["expenses:view"]}>
            <Button asChild>
              <Link to={`/expenses/${expense.id}`}>Open the expense</Link>
            </Button>
          </PermissionGuard>
          {expense.billNumber && (
            <Button variant="outline" onClick={onOtherPart}>
              Record the other part of the bill
            </Button>
          )}
          <Button variant="outline" onClick={onAnother}>
            Record another expense
          </Button>
        </>
      }
    >
      <BalancesNow accounts={[expense.financialAccount]} />
      {expense.billNumber && (
        <p className="mt-3 text-sm text-muted-foreground">
          If bill {expense.billNumber} also has items {hasGst ? "without" : "with"} GST, record them as the other part.
        </p>
      )}
    </RecordedCard>
  );
}

export function NewExpensePage() {
  const today = useToday();
  const categories = useExpenseCategories();
  const [recorded, setRecorded] = useState<Expense>();
  /** The part of the same bill that is already recorded. */
  const [firstPart, setFirstPart] = useState<Expense>();
  return (
    <>
      <PageHeader
        title="New expense"
        description="Money that the business has spent besides goods."
        parents={[CRUMB]}
      />
      {recorded ? (
        <Recorded
          expense={recorded}
          onAnother={() => {
            setFirstPart(undefined);
            setRecorded(undefined);
          }}
          onOtherPart={() => {
            setFirstPart(recorded);
            setRecorded(undefined);
          }}
        />
      ) : categories.error && !categories.data ? (
        <ErrorState error={categories.error} onRetry={() => void categories.refetch()} />
      ) : today && categories.data ? (
        <>
          {firstPart && (
            <Alert role="note" className="mb-4">
              <AlertDescription>
                <p>
                  The other part of bill {firstPart.billNumber}. {firstPart.expenseNumber} has{" "}
                  {formatMoney(firstPart.amount)} of it, for the items{" "}
                  {gstOf(firstPart) === "NONE" ? "without" : "with"} GST. Enter only the rest here.
                </p>
              </AlertDescription>
            </Alert>
          )}
          <ExpenseForm
            today={today}
            categories={categories.data.filter(({ status }) => status === "ACTIVE")}
            initial={firstPart ? otherPartOf(firstPart) : emptyValues(today)}
            onRecorded={setRecorded}
          />
        </>
      ) : (
        <LoadingSkeleton lines={8} />
      )}
    </>
  );
}
