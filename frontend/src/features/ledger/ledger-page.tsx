import { Eye } from "lucide-react";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { PageHeader } from "@/components/shared/page-header";
import { PeriodFilter, ReversedDates } from "@/components/shared/period-filter";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ResourceList } from "@/components/shared/resource-list";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { PARTIES, PartyBalances, type PartyKind, PartySelect } from "@/features/accounting";
import { NO_VALUE, formatAmount, formatDate, formatMoney } from "@/lib/format";
import { isReversed } from "@/lib/periods";
import { type Requirement, useAllowed, useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { isBusinessDate } from "@/lib/validation";
import { type LedgerEntry, useLedgerEntries, useStatement } from "./api";

const TYPES: Record<string, string> = {
  SALE: "Sales bill",
  SALES_RETURN: "Credit note",
  PURCHASE: "Purchase bill",
  PURCHASE_CORRECTION: "Bill correction",
  PURCHASE_RETURN: "Purchase return",
  RECEIPT: "Receipt",
  PAYMENT: "Payment",
  REFUND: "Refund",
  REVERSAL: "Reversal",
  OPENING_BALANCE: "Opening balance",
};
/** Those that the ledger of each kind has. */
const TYPE_OPTIONS = {
  customer: ["OPENING_BALANCE", "SALE", "RECEIPT", "SALES_RETURN", "REFUND", "REVERSAL"],
  supplier: ["OPENING_BALANCE", "PURCHASE", "PURCHASE_CORRECTION", "PAYMENT", "PURCHASE_RETURN", "REFUND", "REVERSAL"],
} as const satisfies Record<PartyKind, readonly string[]>;

const FILTERS = {
  customerId: null,
  supplierId: null,
  type: Object.keys(TYPES),
  dateFrom: isBusinessDate,
  dateTo: isBusinessDate,
};

const DOCUMENTS: Record<string, { path: string; view: Requirement }> = {
  SALE: { path: "/sales-bills", view: ["sales:view"] },
  SALES_RETURN: { path: "/sales-returns", view: ["sales-returns:view"] },
  PURCHASE: { path: "/purchase-bills", view: ["purchases:view"] },
  PURCHASE_RETURN: { path: "/purchase-returns", view: ["purchase-returns:view"] },
  PAYMENT: { path: "/payments", view: ["payments:view"] },
  OPENING_BALANCE: {
    path: "/opening-balances",
    view: { any: ["opening-balances:create", "opening-balances:reverse"] },
  },
};

/** Opens the document of an entry, for users who may see it. */
function ViewDetails({ entry: { document, type } }: { entry: LedgerEntry }) {
  const target = DOCUMENTS[document.type];
  const mayOpen = useAllowed(target?.view ?? []);
  if (!target || !mayOpen) return null;
  const name = document.number ?? TYPES[type] ?? "entry";
  return (
    <Button variant="ghost" size="sm" asChild>
      <Link to={`${target.path}/${document.id}`} aria-label={`View details of ${name}`}>
        <Eye /> <span className="hidden @4xl:inline">View details</span>
      </Link>
    </Button>
  );
}

const isAmount = (value: string | undefined): value is string => value !== undefined && /[1-9]/.test(value);
const amount = (value: string | undefined) => (isAmount(value) ? formatMoney(value) : NO_VALUE);

const columnsOf = (kind: PartyKind): Column<LedgerEntry>[] => [
  {
    id: "party",
    header: `${PARTIES[kind].label} name`,
    isFlexible: true,
    cell: ({ party, date, type, document }) => (
      <>
        <Link to={`?${kind}Id=${party.id}`} className="block truncate font-medium hover:underline">
          {party.name}
        </Link>
        <span className="block truncate text-xs text-muted-foreground @3xl:hidden">
          {[formatDate(date), TYPES[type] ?? type, document.number].filter(Boolean).join(" · ")}
        </span>
      </>
    ),
  },
  { id: "date", header: "Date", hideBelow: "3xl", cell: ({ date }) => formatDate(date) },
  {
    id: "number",
    header: "Voucher number",
    hideBelow: "3xl",
    cell: ({ document, description }) => (
      <>
        <span className="block">{document.number ?? NO_VALUE}</span>
        {description && <span className="block max-w-56 truncate text-xs text-muted-foreground">{description}</span>}
      </>
    ),
  },
  { id: "type", header: "Type", hideBelow: "3xl", cell: ({ type }) => TYPES[type] ?? type },
  { id: "debit", header: "Debit", align: "right", hideBelow: "md", cell: ({ debit }) => amount(debit) },
  { id: "credit", header: "Credit", align: "right", hideBelow: "md", cell: ({ credit }) => amount(credit) },
  {
    id: "balance",
    header: "Running balance",
    align: "right",
    cell: ({ balance, debit, credit }) => (
      <>
        {formatAmount(balance)}
        <span className="block text-xs text-muted-foreground @md:hidden">
          {isAmount(debit) ? `Debit ${formatMoney(debit)}` : isAmount(credit) && `Credit ${formatMoney(credit)}`}
        </span>
      </>
    ),
  },
  {
    id: "details",
    header: "Details",
    hideHeader: true,
    align: "right",
    cell: (entry) => <ViewDetails entry={entry} />,
  },
];

/** The sums of one debtor or creditor between the chosen dates, whatever else is filtered. */
function Sums({
  kind,
  partyId,
  dateFrom,
  dateTo,
}: {
  kind: PartyKind;
  partyId: string;
  dateFrom?: string;
  dateTo?: string;
}) {
  const { data, error, refetch } = useStatement(kind, partyId, { dateFrom, dateTo });
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (data?.closingBalance === undefined) return null;
  return (
    <dl className="mb-4 flex flex-wrap gap-x-8 gap-y-2 rounded-lg border bg-card px-4 py-3 text-sm shadow-xs">
      {[
        ["Opening balance", data.openingBalance],
        ["Debit", data.totalDebit],
        ["Credit", data.totalCredit],
        ["Closing balance", data.closingBalance],
      ].map(([label = "", value]) => (
        <div key={label}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="font-medium tabular-nums">{formatAmount(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function LedgerPage({ kind }: { kind: PartyKind }) {
  const params = useListParams({ filters: FILTERS });
  const can = useCan();
  const { label, noun, view, ledger } = PARTIES[kind];
  const filter = `${kind}Id` as const;
  const { type, dateFrom, dateTo } = params.filters;
  const partyId = params.filters[filter] ?? "";
  const { page, pageSize, search } = params;
  const areDatesReversed = isReversed(dateFrom, dateTo);
  const query = useLedgerEntries(
    kind,
    {
      ...{ page, pageSize, search, type, dateFrom, dateTo },
      partyId: partyId || undefined,
      // One account is read from its beginning, and the entries of everybody from the latest.
      sortOrder: partyId ? "asc" : "desc",
    },
    !areDatesReversed,
  );
  // Entries of suppliers are shown to more users than their amounts.
  const mayViewAmounts = can(...ledger);
  const filters = (
    <>
      <PermissionGuard require={[view]}>
        <PartySelect
          kind={kind}
          value={partyId}
          onChange={(id) => params.setFilter(filter, id)}
          noneLabel={`All ${noun}s`}
          placeholder={`All ${noun}s`}
          className="w-full sm:w-64"
        />
      </PermissionGuard>
      <FilterDropdown
        label="Transaction type"
        all="All types"
        value={type}
        onChange={(value) => params.setFilter("type", value)}
        options={TYPE_OPTIONS[kind].map((value) => ({ value, label: TYPES[value] ?? value }))}
      />
      <PeriodFilter from={dateFrom} to={dateTo} onChange={params.setFilters} isOptional />
    </>
  );
  return (
    <>
      <PageHeader
        title={`${label} ledger`}
        description={
          kind === "customer"
            ? "What debtors were invoiced, what was credited and what they paid. A positive balance is owed by the debtor."
            : "What creditors have billed, what was returned and what was paid to them. A positive balance is owed to the creditor."
        }
      />
      {!mayViewAmounts && (
        <p className="mb-4 text-sm text-muted-foreground">Your role does not show amounts of creditors.</p>
      )}
      {partyId !== "" && mayViewAmounts && (
        <>
          <PartyBalances kind={kind} partyId={partyId} />
          {!areDatesReversed && <Sums {...{ kind, partyId, dateFrom, dateTo }} />}
        </>
      )}
      {areDatesReversed ? (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">{filters}</div>
          <div className="rounded-lg border bg-card shadow-xs">
            <ReversedDates />
          </div>
        </>
      ) : (
        <ResourceList
          label="Ledger entries"
          searchLabel="Search by voucher number or description"
          params={params}
          query={query}
          columns={columnsOf(kind)}
          filters={filters}
          empty={<EmptyState title="No entries">Nothing is recorded in this ledger yet.</EmptyState>}
        />
      )}
    </>
  );
}

export const CustomerLedgerPage = () => <LedgerPage key="customer" kind="customer" />;
export const SupplierLedgerPage = () => <LedgerPage key="supplier" kind="supplier" />;
