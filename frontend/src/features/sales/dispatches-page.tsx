import { Eye, Plus } from "lucide-react";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { RecordSelect } from "@/components/shared/record-select";
import { ResourceList } from "@/components/shared/resource-list";
import { RowActions } from "@/components/shared/row-actions";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { customers } from "@/features/customers";
import { useUserName } from "@/lib/business";
import { NO_VALUE, formatDate } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { isBusinessDate } from "@/lib/validation";
import { type Dispatch, useDispatches } from "./api";
import { ENTER_DISPATCHES } from "./permissions";

const SORTABLE = ["createdAt", "dispatchDate", "dispatchNumber"] as const;
const STATUS_OPTIONS = [
  { value: "ACTIVE", label: "Active" },
  { value: "CANCELLED", label: "Cancelled" },
];
const FILTERS = {
  status: STATUS_OPTIONS.map(({ value }) => value),
  customerId: null,
  dateFrom: isBusinessDate,
  dateTo: isBusinessDate,
};

export function DispatchesPage() {
  const params = useListParams({ sortable: SORTABLE, defaultOrder: "desc", filters: FILTERS });
  const query = useDispatches(params.query);
  const can = useCan();
  const nameOf = useUserName();

  const columns: Column<Dispatch, (typeof SORTABLE)[number]>[] = [
    {
      id: "number",
      header: "Dispatch",
      sort: "dispatchNumber",
      isFlexible: true,
      cell: ({ id, dispatchNumber, sale, dispatchDate }) => (
        <>
          <Link to={`/dispatches/${id}`} className="block truncate font-medium text-foreground hover:underline">
            {dispatchNumber}
          </Link>
          <span className="block truncate text-xs text-muted-foreground">
            {sale.customerName}
            <span className="@2xl:hidden"> · {formatDate(dispatchDate)}</span>
          </span>
        </>
      ),
    },
    {
      id: "bill",
      header: "Sales bill",
      hideBelow: "md",
      cell: ({ saleId, sale }) =>
        can("sales:view") ? (
          <Link to={`/sales-bills/${saleId}`} className="hover:underline">
            {sale.invoiceNumber}
          </Link>
        ) : (
          sale.invoiceNumber
        ),
    },
    {
      id: "date",
      header: "Date",
      sort: "dispatchDate",
      hideBelow: "2xl",
      cell: ({ dispatchDate }) => formatDate(dispatchDate),
    },
    {
      id: "createdBy",
      header: "Recorded by",
      hideBelow: "4xl",
      cell: ({ createdById }) => nameOf(createdById) ?? NO_VALUE,
    },
    { id: "status", header: "Status", hideBelow: "sm", cell: ({ status }) => <StatusBadge status={status} /> },
    {
      id: "actions",
      header: "Actions",
      hideHeader: true,
      align: "right",
      cell: ({ id, dispatchNumber }) => (
        <RowActions name={dispatchNumber}>
          <DropdownMenuItem asChild>
            <Link to={`/dispatches/${id}`}>
              <Eye /> View
            </Link>
          </DropdownMenuItem>
        </RowActions>
      ),
    },
  ];

  const addButton = (
    <PermissionGuard require={ENTER_DISPATCHES}>
      <Button asChild>
        <Link to="/dispatches/new">
          <Plus /> New dispatch
        </Link>
      </Button>
    </PermissionGuard>
  );

  return (
    <>
      <PageHeader title="Dispatches" description="Goods of sales bills leaving the shop." actions={addButton} />
      <ResourceList
        label="Dispatches"
        searchLabel="Search by number, bill or customer"
        params={params}
        query={query}
        columns={columns}
        filters={
          <>
            <FilterDropdown
              label="Status"
              all="All statuses"
              value={params.filters.status}
              onChange={(value) => params.setFilter("status", value)}
              options={STATUS_OPTIONS}
            />
            <PermissionGuard require={["customers:view"]}>
              <RecordSelect
                resource={customers}
                label="Customer"
                noneLabel="All customers"
                placeholder="All customers"
                value={params.filters.customerId ?? ""}
                onChange={(id) => params.setFilter("customerId", id)}
                className="w-48"
              />
            </PermissionGuard>
            <DateRangeFilter from={params.filters.dateFrom} to={params.filters.dateTo} onChange={params.setFilter} />
          </>
        }
        empty={
          <EmptyState title="No dispatches yet" action={addButton}>
            Record a dispatch when goods of a sales bill leave the shop.
          </EmptyState>
        }
      />
    </>
  );
}
