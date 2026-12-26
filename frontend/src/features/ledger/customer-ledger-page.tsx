import { HandCoins, IndianRupee, PiggyBank } from "lucide-react";
import { Link } from "react-router";
import { type Column, DataTable } from "@/components/shared/data-table";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { RecordSelect } from "@/components/shared/record-select";
import { StatCard } from "@/components/shared/stat-card";
import { EmptyState } from "@/components/shared/states";
import { customers } from "@/features/customers";
import { NO_VALUE, formatDate, formatMoney } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { isBusinessDate } from "@/lib/validation";
import { type LedgerEntry, useCustomerOutstanding, useStatement } from "./api";

const FILTERS = { customerId: null, dateFrom: isBusinessDate, dateTo: isBusinessDate };

const TYPES: Record<string, string> = {
  SALE: "Sales invoice",
  SALES_RETURN: "Credit note",
  RECEIPT: "Receipt",
  REFUND: "Refund",
  REVERSAL: "Reversal",
  OPENING_BALANCE: "Opening balance",
};

/** Receipts and opening balances have no screen yet, so their entries have no link. */
function EntryName({ entry: { type, description, document } }: { entry: LedgerEntry }) {
  const can = useCan();
  const name = description ?? TYPES[type] ?? type;
  const to =
    document.type === "SALE" && can("sales:view")
      ? `/sales-bills/${document.id}`
      : document.type === "SALES_RETURN" && can("sales-returns:view")
        ? `/sales-returns/${document.id}`
        : undefined;
  return to ? (
    <Link to={to} className="block truncate font-medium hover:underline">
      {name}
    </Link>
  ) : (
    <span className="block truncate font-medium">{name}</span>
  );
}

const amount = (value: string) => (/[1-9]/.test(value) ? formatMoney(value) : NO_VALUE);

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
        {formatMoney(balance)}
        <span className="block text-xs text-muted-foreground @md:hidden">
          {/[1-9]/.test(debit) ? `+ ${formatMoney(debit)}` : `− ${formatMoney(credit)}`}
        </span>
      </>
    ),
  },
];

function Balances({ customerId }: { customerId: string }) {
  const outstanding = useCustomerOutstanding(customerId);
  return (
    <div className="mb-4 grid gap-3 sm:grid-cols-3">
      <StatCard
        label="Balance"
        icon={IndianRupee}
        query={outstanding}
        show={({ balance }) => ({
          value: formatMoney(balance),
          note: balance.startsWith("-") ? "The business holds an advance" : "What the customer owes now",
        })}
      />
      <StatCard
        label="Unpaid documents"
        icon={HandCoins}
        query={outstanding}
        show={({ dueAmount }) => ({ value: formatMoney(dueAmount) })}
      />
      <StatCard
        label="Unused advances and credits"
        icon={PiggyBank}
        query={outstanding}
        show={({ creditAmount }) => ({ value: formatMoney(creditAmount) })}
      />
    </div>
  );
}

function Statement({ customerId, params }: { customerId: string; params: ReturnType<typeof useLedgerParams> }) {
  const { page, pageSize, filters } = params;
  const { dateFrom, dateTo } = filters;
  const { data, error, refetch, isPlaceholderData } = useStatement(customerId, { page, pageSize, dateFrom, dateTo });
  return (
    <>
      {data && !error && (
        <dl className="mb-4 flex flex-wrap gap-x-8 gap-y-2 rounded-lg border bg-card px-4 py-3 text-sm shadow-xs">
          {[
            ["Opening balance", data.openingBalance],
            ["Debit", data.totalDebit],
            ["Credit", data.totalCredit],
            ["Closing balance", data.closingBalance],
          ].map(([label = "", value = "0"]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-medium tabular-nums">{formatMoney(value)}</dd>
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
              {dateFrom || dateTo ? "Nothing happened between these dates." : "Nothing is recorded for this customer."}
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

export function CustomerLedgerPage() {
  const params = useLedgerParams();
  const customerId = params.filters.customerId ?? "";
  // Only for the name in the heading. Users without the permission see it in the entries.
  const { data: customer } = customers.useDetails(customerId, {
    enabled: useCan()("customers:view") && customerId !== "",
  });
  return (
    <>
      <PageHeader
        title="Customer ledger"
        description={
          customer
            ? `${customer.name} · ${customer.customerCode}`
            : "What a customer was invoiced, what was credited and what they paid, oldest first."
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <PermissionGuard require={["customers:view"]}>
          <RecordSelect
            resource={customers}
            label="Customer"
            placeholder="Choose a customer…"
            describe={({ customerCode, phone }) => [customerCode, phone].filter(Boolean).join(" · ")}
            value={customerId}
            onChange={(id) => params.setFilter("customerId", id)}
            className="w-full sm:w-72"
          />
        </PermissionGuard>
        <DateRangeFilter from={params.filters.dateFrom} to={params.filters.dateTo} onChange={params.setFilter} />
      </div>
      {customerId === "" ? (
        <div className="rounded-lg border bg-card shadow-xs">
          <EmptyState title="No customer chosen">Choose a customer to see their ledger.</EmptyState>
        </div>
      ) : (
        <>
          <Balances customerId={customerId} />
          <Statement key={customerId} customerId={customerId} params={params} />
        </>
      )}
    </>
  );
}
