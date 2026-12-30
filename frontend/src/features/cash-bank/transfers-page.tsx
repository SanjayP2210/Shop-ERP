import { ArrowRight, Plus } from "lucide-react";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { RecordNumber } from "@/components/shared/document-number";
import { POSTING_FILTERS } from "@/components/shared/options";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { PostingFilters } from "@/components/shared/posting-filters";
import { ResourceList } from "@/components/shared/resource-list";
import { RowLink } from "@/components/shared/row-link";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { useUserName } from "@/lib/business";
import { NO_VALUE, formatDate, formatMoney } from "@/lib/format";
import { VIEW_ACCOUNTS, useAllowed } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { AccountFilter } from "./account-filter";
import { type Transfer, useTransfers } from "./api";

const FILTERS = { ...POSTING_FILTERS, financialAccountId: null };

const newButton = (
  <PermissionGuard require={["account-transactions:create"]}>
    <Button asChild>
      <Link to="/account-transfers/new">
        <Plus /> New transfer
      </Link>
    </Button>
  </PermissionGuard>
);

function TransferTable() {
  // The API cannot search transfers.
  const params = useListParams({ searchable: false, filters: FILTERS });
  const { page, pageSize, filters } = params;
  const { order, ...query } = filters;
  const transfers = useTransfers({ page, pageSize, ...query, sortOrder: order ? "asc" : "desc" });
  const nameOf = useUserName();

  const columns: Column<Transfer>[] = [
    {
      id: "accounts",
      header: "From and to",
      isFlexible: true,
      cell: ({ id, fromAccount, toAccount, transferNumber, transferDate, status }) => (
        <>
          <RowLink to={`/account-transfers/${id}`}>
            {fromAccount.name} <ArrowRight aria-label="to" className="inline size-3.5" /> {toAccount.name}
          </RowLink>
          <RecordNumber number={transferNumber} date={transferDate} status={status} />
        </>
      ),
    },
    { id: "date", header: "Date", hideBelow: "2xl", cell: ({ transferDate }) => formatDate(transferDate) },
    {
      id: "notes",
      header: "Reference and notes",
      hideBelow: "4xl",
      cell: ({ referenceNumber, notes }) => (
        <span className="block max-w-56 truncate text-muted-foreground">
          {[referenceNumber, notes].filter(Boolean).join(" · ") || NO_VALUE}
        </span>
      ),
    },
    {
      id: "createdBy",
      header: "Created by",
      hideBelow: "5xl",
      cell: ({ createdById }) => nameOf(createdById) ?? NO_VALUE,
    },
    { id: "amount", header: "Amount", align: "right", cell: ({ amount }) => formatMoney(amount) },
    { id: "status", header: "Status", hideBelow: "sm", cell: ({ status }) => <StatusBadge status={status} /> },
  ];
  return (
    <ResourceList
      label="Account transfers"
      params={params}
      query={transfers}
      columns={columns}
      filters={
        <>
          <AccountFilter
            value={filters.financialAccountId}
            onChange={(id) => params.setFilter("financialAccountId", id)}
          />
          <PostingFilters params={params} />
        </>
      }
      empty={
        <EmptyState title="No transfers yet" action={newButton}>
          Record one when cash was taken to the bank, taken out, or moved between two bank accounts.
        </EmptyState>
      }
    />
  );
}

export function AccountTransfersPage() {
  const mayView = useAllowed(VIEW_ACCOUNTS);
  return (
    <>
      <PageHeader
        title="Account transfers"
        description="Money that was moved between the cash and bank accounts of the business. It is neither income nor expense."
        actions={mayView && newButton}
      />
      {mayView ? (
        <TransferTable />
      ) : (
        <div className="rounded-lg border bg-card shadow-xs">
          <EmptyState title="You can record a transfer" action={newButton}>
            Your role does not show the list of what was recorded.
          </EmptyState>
        </div>
      )}
    </>
  );
}
