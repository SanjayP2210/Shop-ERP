import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Undo2 } from "lucide-react";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import * as z from "zod";
import { Row } from "@/components/shared/amounts";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import type { Column } from "@/components/shared/data-table";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { DateField, DecimalField, FormField, FormSection, TextAreaField } from "@/components/shared/form-fields";
import { FormPage } from "@/components/shared/form-page";
import { PageHeader } from "@/components/shared/page-header";
import { POSTING_STATUS_OPTIONS } from "@/components/shared/options";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { ResourceList } from "@/components/shared/resource-list";
import { FilterDropdown, SimpleSelect } from "@/components/shared/simple-select";
import { EmptyState, ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { TooOldNotice } from "@/components/shared/too-old-notice";
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { isPositive } from "@/lib/amounts";
import { useToday, useUserName } from "@/lib/business";
import { describeError, isUncertain, showServerErrors } from "@/lib/form-errors";
import { formatAmount, formatDate, formatMoney, formatTimestamp } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { optionalText, positiveDecimal, requiredDate } from "@/lib/validation";
import { AllocateDialog, AllocationsCard } from "./allocations";
import {
  type OpeningBalance,
  type PartyKind,
  useCreateOpeningBalance,
  useOpeningBalance,
  useOpeningBalances,
  useReverseOpeningBalance,
} from "./api";
import { PARTIES } from "./parties";
import { PartySelect } from "./party-select";

const PATH = "/opening-balances";
const CRUMB = { label: "Opening balances", to: PATH };
const PARTY_OPTIONS = [
  { value: "customer", label: "Customer" },
  { value: "supplier", label: "Supplier" },
];

/** What the amount means, seen from the business. */
const kindLabel = (party: PartyKind, kind: "DUE" | "ADVANCE") =>
  party === "customer"
    ? kind === "DUE"
      ? "The customer owes it"
      : "The customer paid it in advance"
    : kind === "DUE"
      ? "It is owed to the supplier"
      : "It was paid to the supplier in advance";

const FILTERS = {
  partyKind: PARTY_OPTIONS.map(({ value }) => value),
  status: POSTING_STATUS_OPTIONS.map(({ value }) => value),
};

export function OpeningBalancesPage() {
  const params = useListParams({ searchable: false, filters: FILTERS });
  const { page, pageSize, filters } = params;
  const query = useOpeningBalances({ page, pageSize, ...filters });
  const columns: Column<OpeningBalance>[] = [
    {
      id: "party",
      header: "Customer or supplier",
      isFlexible: true,
      cell: ({ id, party, balanceDate }) => (
        <>
          <Link to={`${PATH}/${id}`} className="block truncate font-medium hover:underline">
            {party.name}
          </Link>
          <span className="block truncate text-xs text-muted-foreground">
            {PARTIES[party.kind].label} · {formatDate(balanceDate)}
          </span>
        </>
      ),
    },
    { id: "kind", header: "Meaning", hideBelow: "3xl", cell: ({ party, kind }) => kindLabel(party.kind, kind) },
    { id: "amount", header: "Amount", align: "right", cell: ({ amount }) => formatAmount(amount) },
    {
      id: "left",
      header: "Still open",
      align: "right",
      hideBelow: "2xl",
      cell: ({ remainingAmount }) => formatAmount(remainingAmount),
    },
    { id: "status", header: "Status", hideBelow: "sm", cell: ({ status }) => <StatusBadge status={status} /> },
  ];
  const addButton = (
    <PermissionGuard require={["opening-balances:create"]}>
      <Button asChild>
        <Link to={`${PATH}/new`}>
          <Plus /> New opening balance
        </Link>
      </Button>
    </PermissionGuard>
  );
  return (
    <>
      <PageHeader
        title="Opening balances"
        description="What was owed or paid in advance before Shop ERP was used. One for each customer and supplier."
        actions={addButton}
      />
      <ResourceList
        label="Opening balances"
        params={params}
        query={query}
        columns={columns}
        filters={
          <>
            <FilterDropdown
              label="Customers or suppliers"
              all="Customers and suppliers"
              value={filters.partyKind}
              onChange={(value) => params.setFilter("partyKind", value)}
              options={PARTY_OPTIONS}
            />
            <FilterDropdown
              label="Status"
              all="All statuses"
              value={filters.status}
              onChange={(value) => params.setFilter("status", value)}
              options={POSTING_STATUS_OPTIONS}
            />
          </>
        }
        empty={<EmptyState title="No opening balances yet" action={addButton} />}
      />
    </>
  );
}

const formSchema = (today: string) =>
  z.object({
    partyKind: z.enum(["customer", "supplier"]),
    partyId: z.string().min(1, "Choose one"),
    kind: z.enum(["DUE", "ADVANCE"], "Choose what the amount means"),
    amount: positiveDecimal(18, 2),
    balanceDate: requiredDate.refine((date) => date <= today, "The date must not be in the future"),
    notes: optionalText(2000),
  });
type Output = z.output<ReturnType<typeof formSchema>>;
type Input = Omit<z.input<ReturnType<typeof formSchema>>, "kind"> & { kind: Output["kind"] | "" };

function OpeningBalanceForm({ today, kinds }: { today: string; kinds: PartyKind[] }) {
  const create = useCreateOpeningBalance();
  const form = useForm<Input, unknown, Output>({
    resolver: zodResolver(formSchema(today)) as never,
    defaultValues: {
      partyKind: kinds[0] ?? "customer",
      partyId: "",
      kind: "",
      amount: "",
      balanceDate: today,
      notes: "",
    },
  });
  const { control, register, setValue, formState } = form;
  const { errors } = formState;
  const [partyKind, partyId, kind, balanceDate] = useWatch({
    control,
    name: ["partyKind", "partyId", "kind", "balanceDate"],
  });
  const [review, setReview] = useState<Output>();
  const { leave, dialog } = useUnsavedChanges(formState.isDirty);

  return (
    <>
      <FormPage
        submitLabel="Review opening balance"
        cancelTo={PATH}
        error={errors.root?.server?.message}
        isPending={create.isPending}
        onSubmit={() => void form.handleSubmit((values) => setReview(values))()}
      >
        <FormSection title="Opening balance">
          <FormField label="For a" required>
            {(field) => (
              <SimpleSelect
                {...field}
                label="For a"
                className="w-full bg-card"
                value={partyKind}
                onChange={(value) => {
                  setValue("partyKind", value as PartyKind, { shouldDirty: true });
                  setValue("partyId", "");
                }}
                options={PARTY_OPTIONS.filter(({ value }) => kinds.includes(value as PartyKind))}
              />
            )}
          </FormField>
          <FormField label={PARTIES[partyKind].label} required error={errors.partyId?.message}>
            {(field) => (
              <PartySelect
                {...field}
                key={partyKind}
                kind={partyKind}
                value={partyId}
                onChange={(id) => setValue("partyId", id, { shouldDirty: true, shouldValidate: formState.isSubmitted })}
              />
            )}
          </FormField>
          <FormField label="Meaning" required error={errors.kind?.message}>
            {(field) => (
              <SimpleSelect
                {...field}
                label="Meaning"
                placeholder="Choose what it means…"
                className="w-full bg-card"
                value={kind}
                onChange={(value) =>
                  setValue("kind", value as Output["kind"], {
                    shouldDirty: true,
                    shouldValidate: formState.isSubmitted,
                  })
                }
                options={(["DUE", "ADVANCE"] as const).map((value) => ({ value, label: kindLabel(partyKind, value) }))}
              />
            )}
          </FormField>
          <DecimalField label="Amount" required prefix="₹" error={errors.amount?.message} {...register("amount")} />
          <DateField
            label="Balance date"
            required
            max={today}
            hint="Old debts age from this date."
            error={errors.balanceDate?.message}
            {...register("balanceDate")}
          />
          <TextAreaField
            label="Notes"
            className="sm:col-span-2 lg:col-span-3"
            error={errors.notes?.message}
            {...register("notes")}
          />
          <TooOldNotice date={balanceDate} />
        </FormSection>
      </FormPage>
      <ConfirmDialog
        open={review !== undefined}
        title="Post this opening balance?"
        confirmLabel="Post opening balance"
        cancelLabel="Go back"
        variant="default"
        isPending={create.isPending}
        onCancel={() => setReview(undefined)}
        onConfirm={() =>
          review &&
          create.mutate(review, {
            onSuccess: ({ data }) => {
              toast.success("Opening balance posted");
              leave(`${PATH}/${data.id}`);
            },
            onError: (error) => {
              if (!isUncertain(error)) return showServerErrors(form, error);
              form.setError("root.server", {
                message: `${describeError(error)}. It may be posted all the same: look in the list. Sending it again posts nothing twice, because each ${review.partyKind} can have only one.`,
              });
            },
            onSettled: () => setReview(undefined),
          })
        }
      >
        {review && (
          <span className="mb-2 block font-medium text-foreground">
            {formatMoney(review.amount)} on {formatDate(review.balanceDate)}. {kindLabel(review.partyKind, review.kind)}
            .
          </span>
        )}
        It goes into the ledger at once and can never be edited. A wrong one has to be reversed and entered again, which
        is possible only while nothing is allocated to it.
      </ConfirmDialog>
      {dialog}
    </>
  );
}

export function NewOpeningBalancePage() {
  const can = useCan();
  const today = useToday();
  const kinds = (["customer", "supplier"] as const).filter((kind) => can(PARTIES[kind].view, ...PARTIES[kind].amounts));
  return (
    <>
      <PageHeader
        title="New opening balance"
        description="What was owed or paid in advance before the first document in Shop ERP."
        parents={[CRUMB]}
      />
      {today ? <OpeningBalanceForm today={today} kinds={kinds} /> : <LoadingSkeleton lines={6} />}
    </>
  );
}

export function OpeningBalanceDetailsPage() {
  const { id = "" } = useParams();
  const { data: balance, error, refetch } = useOpeningBalance(id);
  const reverse = useReverseOpeningBalance();
  const can = useCan();
  const nameOf = useUserName();
  const [dialog, setDialog] = useState<"reverse" | "allocate">();
  if (error && !balance) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!balance) return <LoadingSkeleton lines={8} />;

  const { party, kind, allocatedAmount, remainingAmount } = balance;
  const { amounts, ledger, label } = PARTIES[party.kind];
  const isPosted = balance.status === "POSTED";
  const mayReverse = isPosted && can("opening-balances:reverse", ...amounts);
  const isUsed = allocatedAmount !== undefined && isPositive(allocatedAmount);
  const left =
    isPosted && kind === "ADVANCE" && remainingAmount && isPositive(remainingAmount) ? remainingAmount : null;
  return (
    <>
      <PageHeader
        title={`Opening balance of ${party.name}`}
        description={`${label} · ${party.code}`}
        parents={[CRUMB]}
        crumb={party.name}
        badge={<StatusBadge status={balance.status} />}
        actions={
          <>
            {mayReverse && (
              <Button variant="outline" disabled={isUsed} onClick={() => setDialog("reverse")}>
                <Undo2 /> Reverse
              </Button>
            )}
            {left && can("payments:allocate", ...ledger) && (
              <Button onClick={() => setDialog("allocate")}>Allocate advance</Button>
            )}
          </>
        }
      />
      {mayReverse && isUsed && (
        <Alert role="note" className="mb-4">
          <AlertDescription>
            <p>
              It cannot be reversed while something is allocated to or from it. Release the allocations first, or
              reverse the refund.
            </p>
          </AlertDescription>
        </Alert>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <DetailsCard title="Opening balance">
          <DetailsList>
            <Detail label="Meaning">{kindLabel(party.kind, kind)}</Detail>
            <Detail label="Balance date">{formatDate(balance.balanceDate)}</Detail>
            <Detail label="Posted">
              {[formatTimestamp(balance.createdAt), nameOf(balance.createdById)].filter(Boolean).join(", by ")}
            </Detail>
            {balance.reversedAt && <Detail label="Reversed">{formatTimestamp(balance.reversedAt)}</Detail>}
            {balance.reversalReason && <Detail label="Reason for the reversal">{balance.reversalReason}</Detail>}
            <Detail label="Notes" wide>
              {balance.notes ?? undefined}
            </Detail>
          </DetailsList>
        </DetailsCard>
        <DetailsCard title="Amounts">
          <dl className="space-y-1.5 text-sm">
            <Row label="Amount" value={formatAmount(balance.amount)} />
            <Row label="Allocated" value={formatAmount(allocatedAmount)} />
            <Row label="Still open" value={formatAmount(remainingAmount)} isTotal />
          </dl>
          {can(...ledger) && (
            <Link
              to={`/${party.kind}-ledger?${party.kind}Id=${party.id}`}
              className="mt-4 block text-sm hover:underline"
            >
              {label} ledger
            </Link>
          )}
        </DetailsCard>
      </div>
      <div className="mt-4">
        <AllocationsCard recordType="OPENING_BALANCE" recordId={balance.id} kind={party.kind} />
      </div>
      {dialog === "reverse" && (
        <ReasonDialog
          title="Reverse this opening balance?"
          description={`${formatAmount(balance.amount)} is taken back with an entry dated today. It stays on record, and this cannot be undone. The correct one can be entered afterwards.`}
          submitLabel="Reverse opening balance"
          onClose={() => setDialog(undefined)}
          onSubmit={async (reason) => {
            await reverse.mutateAsync({ id: balance.id, reason });
            setDialog(undefined);
            toast.success("Opening balance reversed");
          }}
        />
      )}
      {dialog === "allocate" && (
        <AllocateDialog
          kind={party.kind}
          partyId={party.id}
          source={{ type: "OPENING_BALANCE", id: balance.id }}
          name="opening advance"
          available={left ?? "0"}
          onClose={() => setDialog(undefined)}
        />
      )}
    </>
  );
}
