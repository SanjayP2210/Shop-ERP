import { Plus } from "lucide-react";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { RecordNumber } from "@/components/shared/document-number";
import { POSTING_FILTERS } from "@/components/shared/options";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { PostingFilters } from "@/components/shared/posting-filters";
import { ResourceList } from "@/components/shared/resource-list";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { useUserName } from "@/lib/business";
import { NO_VALUE, formatDate } from "@/lib/format";
import { VIEW_ACCOUNTS, useAllowed } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { AccountFilter } from "./account-filter";
import { ADJUSTMENT_TYPES, type Adjustment, useAdjustments } from "./api";
import { ADJUSTMENT_TYPE_OPTIONS, ENTRY_TYPES, formatChange } from "./labels";

const FILTERS = { ...POSTING_FILTERS, adjustmentType: ADJUSTMENT_TYPES, financialAccountId: null };

const newButton = (
  <PermissionGuard require={["account-transactions:create"]}>
    <Button asChild>
      <Link to="/account-adjustments/new">
        <Plus /> New adjustment
      </Link>
    </Button>
  </PermissionGuard>
);

function AdjustmentTable() {
  // The API cannot search adjustments.
  const params = useListParams({ searchable: false, filters: FILTERS });
  const { page, pageSize, filters } = params;
  const { order, ...query } = filters;
  const adjustments = useAdjustments({ page, pageSize, ...query, sortOrder: order ? "asc" : "desc" });
  const nameOf = useUserName();

  const columns: Column<Adjustment>[] = [
    {
      id: "type",
      header: "Adjustment",
      isFlexible: true,
      cell: ({ id, adjustmentType, adjustmentNumber, adjustmentDate, financialAccount, status }) => (
        <>
          <Link to={`/account-adjustments/${id}`} className="block truncate font-medium hover:underline">
            {ENTRY_TYPES[adjustmentType]}
          </Link>
          <RecordNumber number={adjustmentNumber} date={adjustmentDate} status={status}>
            <span className="@3xl:hidden"> · {financialAccount.name}</span>
          </RecordNumber>
        </>
      ),
    },
    { id: "date", header: "Date", hideBelow: "2xl", cell: ({ adjustmentDate }) => formatDate(adjustmentDate) },
    {
      id: "account",
      header: "Account",
      hideBelow: "3xl",
      cell: ({ financialAccount }) => <span className="block max-w-44 truncate">{financialAccount.name}</span>,
    },
    {
      id: "notes",
      header: "Notes",
      hideBelow: "4xl",
      cell: ({ notes }) => <span className="block max-w-56 truncate text-muted-foreground">{notes ?? NO_VALUE}</span>,
    },
    {
      id: "createdBy",
      header: "Created by",
      hideBelow: "5xl",
      cell: ({ createdById }) => nameOf(createdById) ?? NO_VALUE,
    },
    { id: "amount", header: "Change", align: "right", cell: formatChange },
    { id: "status", header: "Status", hideBelow: "sm", cell: ({ status }) => <StatusBadge status={status} /> },
  ];
  return (
    <ResourceList
      label="Adjustments"
      params={params}
      query={adjustments}
      columns={columns}
      filters={
        <>
          <FilterDropdown
            label="Type"
            all="All types"
            value={filters.adjustmentType}
            onChange={(value) => params.setFilter("adjustmentType", value)}
            options={ADJUSTMENT_TYPE_OPTIONS}
          />
          <AccountFilter
            value={filters.financialAccountId}
            onChange={(id) => params.setFilter("financialAccountId", id)}
          />
          <PostingFilters params={params} />
        </>
      }
      empty={
        <EmptyState title="No adjustments yet" action={newButton}>
          Opening balances, money of the owner and counted differences are recorded here.
        </EmptyState>
      }
    />
  );
}

export function AccountAdjustmentsPage() {
  const mayView = useAllowed(VIEW_ACCOUNTS);
  return (
    <>
      <PageHeader
        title="Adjustments"
        description="Opening balances, money that the owner put in or took out, and differences found by counting."
        actions={mayView && newButton}
      />
      {mayView ? (
        <AdjustmentTable />
      ) : (
        <div className="rounded-lg border bg-card shadow-xs">
          <EmptyState title="You can record an adjustment" action={newButton}>
            Your role does not show the list of what was recorded.
          </EmptyState>
        </div>
      )}
    </>
  );
}
