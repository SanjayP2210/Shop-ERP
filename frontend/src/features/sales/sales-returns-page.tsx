import { Eye, Pencil, Plus } from "lucide-react";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { DocumentNumber } from "@/components/shared/document-number";
import { DOCUMENT_STATUS_OPTIONS } from "@/components/shared/options";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { RecordSelect } from "@/components/shared/record-select";
import { ResourceList } from "@/components/shared/resource-list";
import { RowActions } from "@/components/shared/row-actions";
import { RowLink } from "@/components/shared/row-link";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { customers } from "@/features/customers";
import { useUserName } from "@/lib/business";
import { NO_VALUE, formatAmount, formatDate } from "@/lib/format";
import { useAllowed, useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { isBusinessDate } from "@/lib/validation";
import { type Return, salesReturns } from "./api";
import { EDIT_RETURNS, ENTER_RETURNS } from "./permissions";

const SORTABLE = ["createdAt", "returnDate"] as const;
const FILTERS = {
  status: DOCUMENT_STATUS_OPTIONS.map(({ value }) => value),
  customerId: null,
  dateFrom: isBusinessDate,
  dateTo: isBusinessDate,
};

export function SalesReturnsPage() {
  const params = useListParams({ sortable: SORTABLE, defaultOrder: "desc", filters: FILTERS });
  const query = salesReturns.useList(params.query);
  const can = useCan();
  const nameOf = useUserName();
  const mayEdit = useAllowed(EDIT_RETURNS);

  const columns: Column<Return, (typeof SORTABLE)[number]>[] = [
    {
      id: "customer",
      header: "Debtor",
      isFlexible: true,
      cell: ({ id, sale, returnNumber, returnDate }) => (
        <>
          <RowLink to={`/sales-returns/${id}`}>{sale.customerName}</RowLink>
          <DocumentNumber number={returnNumber} date={returnDate} />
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
      header: "Return date",
      sort: "returnDate",
      hideBelow: "2xl",
      cell: ({ returnDate }) => formatDate(returnDate),
    },
    {
      id: "createdBy",
      header: "Created by",
      hideBelow: "4xl",
      cell: ({ createdById }) => nameOf(createdById) ?? NO_VALUE,
    },
    { id: "total", header: "Credit", align: "right", cell: ({ grandTotal }) => formatAmount(grandTotal) },
    { id: "status", header: "Status", hideBelow: "sm", cell: ({ status }) => <StatusBadge status={status} /> },
    {
      id: "actions",
      header: "Actions",
      hideHeader: true,
      align: "right",
      cell: ({ id, status, returnNumber, sale }) => (
        <RowActions
          name={returnNumber ?? `draft return of ${sale.customerName}`}
          viewOnly={status === "DRAFT" && mayEdit ? undefined : `/sales-returns/${id}`}
        >
          <DropdownMenuItem asChild>
            <Link to={`/sales-returns/${id}`}>
              <Eye /> View
            </Link>
          </DropdownMenuItem>
          {status === "DRAFT" && (
            <PermissionGuard require={EDIT_RETURNS}>
              <DropdownMenuItem asChild>
                <Link to={`/sales-returns/${id}/edit`}>
                  <Pencil /> Edit
                </Link>
              </DropdownMenuItem>
            </PermissionGuard>
          )}
        </RowActions>
      ),
    },
  ];

  const addButton = (
    <PermissionGuard require={ENTER_RETURNS}>
      <Button asChild>
        <Link to="/sales-returns/new">
          <Plus /> New return
        </Link>
      </Button>
    </PermissionGuard>
  );

  return (
    <>
      <PageHeader
        title="Sales returns"
        description="Goods that debtors brought back, and their credit notes."
        actions={addButton}
      />
      <ResourceList
        label="Sales returns"
        searchLabel="Search by credit note, bill or debtor"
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
              options={DOCUMENT_STATUS_OPTIONS}
            />
            <PermissionGuard require={["customers:view"]}>
              <RecordSelect
                resource={customers}
                label="Debtor"
                noneLabel="All debtors"
                placeholder="All debtors"
                value={params.filters.customerId ?? ""}
                onChange={(id) => params.setFilter("customerId", id)}
                className="w-48"
              />
            </PermissionGuard>
            <DateRangeFilter from={params.filters.dateFrom} to={params.filters.dateTo} onChange={params.setFilter} />
          </>
        }
        empty={
          <EmptyState title="No sales returns yet" action={addButton}>
            Enter a return when a debtor brings goods back.
          </EmptyState>
        }
      />
    </>
  );
}
