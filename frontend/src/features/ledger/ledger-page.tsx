import { Link } from "react-router";
import { type Column, DataTable } from "@/components/shared/data-table";
import { PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { PeriodFilter, ReversedDates } from "@/components/shared/period-filter";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { EmptyState } from "@/components/shared/states";
import { PARTIES, PartyBalances, type PartyKind, PartySelect } from "@/features/accounting";
import { NO_VALUE, formatAmount, formatDate, formatMoney } from "@/lib/format";
import { isReversed } from "@/lib/periods";
import { type Requirement, useAllowed, useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { isBusinessDate } from "@/lib/validation";
import { type LedgerEntry, useStatement } from "./api";

const FILTERS = { customerId: null, supplierId: null, dateFrom: isBusinessDate, dateTo: isBusinessDate };

const TYPES: Record<string, string> = {
  SALE: "Sales invoice",
  SALES_RETURN: "Credit note",
  PURCHASE: "Purchase bill",
  PURCHASE_RETURN: "Purchase return",
  RECEIPT: "Receipt",
  PAYMENT: "Payment",
  REFUND: "Refund",
  REVERSAL: "Reversal",
  OPENING_BALANCE: "Opening balance",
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

function EntryName({ entry: { type, description, document } }: { entry: LedgerEntry }) {
  const target = DOCUMENTS[document.type];
  const mayOpen = useAllowed(target?.view ?? []);
  const name = description ?? TYPES[type] ?? type;
  return target && mayOpen ? (
    <Link to={`${target.path}/${document.id}`} className="block truncate font-medium hover:underline">
      {name}
    </Link>
  ) : (
    <span className="block truncate font-medium">{name}</span>
  );
}

const isAmount = (value: string | undefined): value is string => value !== undefined && /[1-9]/.test(value);
const amount = (value: string | undefined) => (isAmount(value) ? formatMoney(value) : NO_VALUE);

const COLUMNS: Column<LedgerEntry>[] = [
  { id: "date", header: "Date", hideBelow: "2xl", cell: ({ date }) => formatDate(date) },
  {
    id: "entry",
    header: "Entry",
    isFlexible: true,
    cell: (entry) => (
      <>
        <EntryName entry={entry} />
        <span className="block truncate text-xs text-muted-foreground">
          {TYPES[entry.type] ?? entry.type}
          <span className="@2xl:hidden"> · {formatDate(entry.date)}</span>
        </span>
      </>
    ),
  },
  { id: "debit", header: "Debit", align: "right", hideBelow: "md", cell: ({ debit }) => amount(debit) },
  { id: "credit", header: "Credit", align: "right", hideBelow: "md", cell: ({ credit }) => amount(credit) },
  {
    id: "balance",
    header: "Balance",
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
];

function Statement({
  kind,
  partyId,
  params,
}: {
  kind: PartyKind;
  partyId: string;
  params: ReturnType<typeof useLedgerParams>;
}) {
  const { page, pageSize, filters } = params;
  const { dateFrom, dateTo } = filters;
  const { data, error, refetch, isPlaceholderData } = useStatement(kind, partyId, { page, pageSize, dateFrom, dateTo });
  return (
    <>
      {data && !error && data.closingBalance !== undefined && (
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
      )}
      <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
        <DataTable
          label="Ledger entries"
          columns={COLUMNS}
          rows={data?.entries}
          rowKey={({ id }) => id}
          error={error}
          onRetry={() => void refetch()}
          isRefreshing={isPlaceholderData}
          empty={
            <EmptyState title="No entries">
              {dateFrom || dateTo ? "Nothing happened between these dates." : `Nothing is recorded for this ${kind}.`}
            </EmptyState>
          }
        />
        {data && !error && (
          <Pagination
            page={page}
            pageSize={pageSize}
            total={data.total}
            onPage={params.setPage}
            onPageSize={params.setPageSize}
          />
        )}
      </div>
    </>
  );
}

const useLedgerParams = () => useListParams({ searchable: false, filters: FILTERS });

function LedgerPage({ kind }: { kind: PartyKind }) {
  const params = useLedgerParams();
  const can = useCan();
  const { label, noun, view, ledger } = PARTIES[kind];
  const filter = `${kind}Id` as const;
  const partyId = params.filters[filter] ?? "";
  const { dateFrom, dateTo } = params.filters;
  // Entries of suppliers are shown to more users than their amounts.
  const mayViewAmounts = can(...ledger);
  return (
    <>
      <PageHeader
        title={`${label} ledger`}
        description={
          kind === "customer"
            ? "What a customer was invoiced, what was credited and what they paid, oldest first."
            : "What a supplier has billed, what was returned and what was paid to them, oldest first."
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <PermissionGuard require={[view]}>
          <PartySelect
            kind={kind}
            value={partyId}
            onChange={(id) => params.setFilter(filter, id)}
            className="w-full sm:w-72"
          />
        </PermissionGuard>
        <PeriodFilter from={dateFrom} to={dateTo} onChange={params.setFilters} isOptional />
      </div>
      {partyId === "" ? (
        <div className="rounded-lg border bg-card shadow-xs">
          <EmptyState title={`No ${noun} chosen`}>Choose a {noun} to see their ledger.</EmptyState>
        </div>
      ) : (
        <>
          {mayViewAmounts ? (
            <PartyBalances kind={kind} partyId={partyId} />
          ) : (
            <p className="mb-4 text-sm text-muted-foreground">Your role does not show amounts of suppliers.</p>
          )}
          {isReversed(dateFrom, dateTo) ? (
            <div className="rounded-lg border bg-card shadow-xs">
              <ReversedDates />
            </div>
          ) : (
            <Statement key={partyId} kind={kind} partyId={partyId} params={params} />
          )}
        </>
      )}
    </>
  );
}

export const CustomerLedgerPage = () => <LedgerPage key="customer" kind="customer" />;
export const SupplierLedgerPage = () => <LedgerPage key="supplier" kind="supplier" />;
