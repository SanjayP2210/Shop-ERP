import type { ReactNode } from "react";
import { Link } from "react-router";
import { type Column, DataTable } from "@/components/shared/data-table";
import { isPositive } from "@/lib/amounts";
import { NO_VALUE, formatDate, formatMoney } from "@/lib/format";
import { type Requirement, VIEW_ACCOUNTS, useAllowed } from "@/lib/permissions";
import type { StatementEntry } from "./api";
import { ENTRY_TYPES } from "./labels";

const DOCUMENTS: Record<string, { path: string; view: Requirement }> = {
  PAYMENT: { path: "/payments", view: ["payments:view"] },
  EXPENSE: { path: "/expenses", view: ["expenses:view"] },
  ACCOUNT_TRANSFER: { path: "/account-transfers", view: VIEW_ACCOUNTS },
  ACCOUNT_ADJUSTMENT: { path: "/account-adjustments", view: VIEW_ACCOUNTS },
};

/** The number of the document behind an entry. That of a reversal is the number of the original. */
function EntryNumber({ entry: { documentNumber, document } }: { entry: StatementEntry }) {
  const target = DOCUMENTS[document.type];
  const mayOpen = useAllowed(target?.view ?? []);
  return target && mayOpen ? (
    <Link to={`${target.path}/${document.id}`} className="block truncate font-medium hover:underline">
      {documentNumber}
    </Link>
  ) : (
    <span className="block truncate font-medium">{documentNumber}</span>
  );
}

const money = (value: string) => (isPositive(value) ? formatMoney(value) : NO_VALUE);

/** Both amounts in one, for phones. An opening balance can be zero. */
const change = ({ moneyIn, moneyOut }: StatementEntry) =>
  isPositive(moneyIn) ? `In ${formatMoney(moneyIn)}` : isPositive(moneyOut) ? `Out ${formatMoney(moneyOut)}` : NO_VALUE;

const COLUMNS: Column<StatementEntry>[] = [
  { id: "date", header: "Date", hideBelow: "2xl", cell: ({ date }) => formatDate(date) },
  {
    id: "entry",
    header: "Entry",
    isFlexible: true,
    cell: (entry) => (
      <>
        <EntryNumber entry={entry} />
        <span className="block truncate text-xs text-muted-foreground">
          {ENTRY_TYPES[entry.type] ?? entry.type}
          <span className="@2xl:hidden"> · {formatDate(entry.date)}</span>
        </span>
      </>
    ),
  },
  {
    id: "reference",
    header: "Reference",
    hideBelow: "4xl",
    cell: ({ referenceNumber }) => (
      <span className="block max-w-40 truncate" title={referenceNumber ?? undefined}>
        {referenceNumber ?? NO_VALUE}
      </span>
    ),
  },
  { id: "in", header: "Money in", align: "right", hideBelow: "md", cell: ({ moneyIn }) => money(moneyIn) },
  { id: "out", header: "Money out", align: "right", hideBelow: "md", cell: ({ moneyOut }) => money(moneyOut) },
  {
    id: "balance",
    header: "Balance",
    align: "right",
    cell: (entry) => (
      <>
        {entry.balance === null ? (
          <span className="text-xs text-muted-foreground">Not counted</span>
        ) : (
          formatMoney(entry.balance)
        )}
        <span className="block text-xs text-muted-foreground @md:hidden">{change(entry)}</span>
      </>
    ),
  },
];

/** Entries of one account. The balance after each one is that of the API and is never added up here. */
export function StatementTable({
  label,
  entries,
  error,
  onRetry,
  isRefreshing,
  empty,
  skeletonRows,
}: {
  label: string;
  entries: readonly StatementEntry[] | undefined;
  error: unknown;
  onRetry: () => void;
  isRefreshing?: boolean;
  empty: ReactNode;
  skeletonRows?: number;
}) {
  return (
    <>
      <DataTable
        label={label}
        columns={COLUMNS}
        rows={entries}
        rowKey={({ id }) => id}
        error={error}
        onRetry={onRetry}
        isRefreshing={isRefreshing}
        empty={empty}
        skeletonRows={skeletonRows}
      />
      {!error && entries?.some(({ counted }) => !counted) && (
        <p className="border-t px-4 py-3 text-xs text-muted-foreground">
          Entries that are not counted are from before the opening balance, which already contains them.
        </p>
      )}
    </>
  );
}
