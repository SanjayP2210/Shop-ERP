import { cn } from "cn";
import { Link } from "react-router";
import { PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { PeriodFilter, ReversedDates } from "@/components/shared/period-filter";
import { SimpleSelect } from "@/components/shared/simple-select";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { formatMoney } from "@/lib/format";
import { isReversed } from "@/lib/periods";
import { useListParams } from "@/lib/use-list-params";
import { isBusinessDate } from "@/lib/validation";
import { useAccounts, useStatement } from "./api";
import { StatementTable } from "./statement-table";

const FILTERS = { accountId: null, dateFrom: isBusinessDate, dateTo: isBusinessDate };
const useStatementParams = () => useListParams({ searchable: false, filters: FILTERS });

function Statement({ accountId, params }: { accountId: string; params: ReturnType<typeof useStatementParams> }) {
  const { page, pageSize, filters } = params;
  const { dateFrom, dateTo } = filters;
  const { data, error, refetch, isPlaceholderData } = useStatement(accountId, { page, pageSize, dateFrom, dateTo });
  const isPartial = data !== undefined && data.total > data.entries.length;
  return (
    <>
      {data && !error && (
        <div
          aria-busy={isPlaceholderData}
          className={cn(
            "mb-4 rounded-lg border bg-card px-4 py-3 text-sm shadow-xs transition-opacity",
            // The figures are still those of the previous dates.
            isPlaceholderData && "opacity-50",
          )}
        >
          <dl className="flex flex-wrap gap-x-8 gap-y-2">
            {[
              ["Opening balance", data.openingBalance],
              ["Money in", data.totalMoneyIn],
              ["Money out", data.totalMoneyOut],
              ["Closing balance", data.closingBalance],
            ].map(([label = "", value = "0"]) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="font-medium tabular-nums">{formatMoney(value)}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">
            {dateFrom || dateTo ? "For the chosen dates." : "For everything that is recorded."}
            {isPartial && " These figures cover all pages, and the table below shows only one of them."}
          </p>
        </div>
      )}
      <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
        <StatementTable
          label="Statement entries"
          entries={data?.entries}
          error={error}
          onRetry={() => void refetch()}
          isRefreshing={isPlaceholderData}
          empty={
            <EmptyState title="No entries">
              {dateFrom || dateTo ? "Nothing happened between these dates." : "Nothing is recorded in this account."}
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

/** What happened in one account, oldest first, as the API keeps it. It has no search and no filter by type. */
export function AccountStatementPage() {
  const params = useStatementParams();
  const { accountId = "", dateFrom, dateTo } = params.filters;
  const accounts = useAccounts();
  const account = accounts.data?.find(({ id }) => id === accountId);
  return (
    <>
      <PageHeader
        title="Account statements"
        description="All money that went into and out of an account, oldest first, with the balance after each entry."
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SimpleSelect
          label="Account"
          placeholder={accounts.data?.length === 0 ? "No accounts yet" : "Choose an account…"}
          className="w-full bg-card sm:w-72"
          value={account?.id ?? ""}
          onChange={(id) => params.setFilter("accountId", id)}
          options={(accounts.data ?? []).map(({ id, name, status }) => ({
            value: id,
            label: status === "INACTIVE" ? `${name} (inactive)` : name,
          }))}
        />
        <PeriodFilter from={dateFrom} to={dateTo} onChange={params.setFilters} isOptional />
        {account && (
          <Link to={`/financial-accounts/${account.id}`} className="px-1 text-sm hover:underline">
            Open the account
          </Link>
        )}
      </div>
      {accountId !== "" && !isReversed(dateFrom, dateTo) ? (
        <Statement key={accountId} accountId={accountId} params={params} />
      ) : (
        <div className="rounded-lg border bg-card shadow-xs">
          {accountId !== "" ? (
            <ReversedDates />
          ) : accounts.error && !accounts.data ? (
            <ErrorState error={accounts.error} onRetry={() => void accounts.refetch()} />
          ) : (
            <EmptyState title="No account chosen">Choose a cash or bank account to see its statement.</EmptyState>
          )}
        </div>
      )}
    </>
  );
}
