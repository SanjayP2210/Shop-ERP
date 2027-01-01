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
import { suppliers } from "@/features/suppliers";
import { NO_VALUE, formatAmount, formatDate } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { isBusinessDate } from "@/lib/validation";
import { type Return, returns } from "./api";
import { ENTER_RETURNS } from "./permissions";

const SORTABLE = ["createdAt", "returnDate"] as const;
const FILTERS = {
  status: DOCUMENT_STATUS_OPTIONS.map(({ value }) => value),
  supplierId: null,
  dateFrom: isBusinessDate,
  dateTo: isBusinessDate,
};

export function PurchaseReturnsPage() {
  const params = useListParams({ sortable: SORTABLE, defaultOrder: "desc", filters: FILTERS });
  const query = returns.useList(params.query);
  const can = useCan();

  const columns: Column<Return, (typeof SORTABLE)[number]>[] = [
    {
      id: "supplier",
      header: "Creditor",
      isFlexible: true,
      cell: ({ id, purchase, returnNumber, returnDate }) => (
        <>
          <RowLink to={`/purchase-returns/${id}`}>{purchase.supplierName}</RowLink>
          <DocumentNumber number={returnNumber} date={returnDate} />
        </>
      ),
    },
    {
      id: "purchase",
      header: "Purchase bill",
      hideBelow: "3xl",
      cell: ({ purchase }) => purchase.purchaseNumber ?? purchase.supplierInvoiceNumber,
    },
    {
      id: "date",
      header: "Return date",
      sort: "returnDate",
      hideBelow: "2xl",
      cell: ({ returnDate }) => formatDate(returnDate),
    },
    {
      id: "creditNote",
      header: "Credit note",
      hideBelow: "5xl",
      cell: ({ supplierCreditNoteNumber }) => supplierCreditNoteNumber ?? NO_VALUE,
    },
  ];
  if (can("inventory:view-cost")) {
    columns.push({ id: "total", header: "Credit", align: "right", cell: ({ grandTotal }) => formatAmount(grandTotal) });
  }
  columns.push(
    { id: "status", header: "Status", hideBelow: "sm", cell: ({ status }) => <StatusBadge status={status} /> },
    {
      id: "actions",
      header: "Actions",
      hideHeader: true,
      align: "right",
      cell: ({ id, status, returnNumber, purchase }) => (
        <RowActions
          name={returnNumber ?? `the return to ${purchase.supplierName}`}
          viewOnly={status === "DRAFT" && can("purchase-returns:update") ? undefined : `/purchase-returns/${id}`}
        >
          <DropdownMenuItem asChild>
            <Link to={`/purchase-returns/${id}`}>
              <Eye /> View
            </Link>
          </DropdownMenuItem>
          {status === "DRAFT" && can("purchase-returns:update") && (
            <DropdownMenuItem asChild>
              <Link to={`/purchase-returns/${id}/edit`}>
                <Pencil /> Edit
              </Link>
            </DropdownMenuItem>
          )}
        </RowActions>
      ),
    },
  );

  const addButton = (
    <PermissionGuard require={ENTER_RETURNS}>
      <Button asChild>
        <Link to="/purchase-returns/new">
          <Plus /> New purchase return
        </Link>
      </Button>
    </PermissionGuard>
  );

  return (
    <>
      <PageHeader
        title="Purchase returns"
        description="Goods sent back to creditors. Confirming a return takes them out of stock."
        actions={addButton}
      />
      <ResourceList
        label="Purchase returns"
        searchLabel="Search by number, credit note or creditor"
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
            <PermissionGuard require={["suppliers:view"]}>
              <RecordSelect
                resource={suppliers}
                label="Creditor"
                noneLabel="All creditors"
                placeholder="All creditors"
                value={params.filters.supplierId ?? ""}
                onChange={(id) => params.setFilter("supplierId", id)}
                className="w-48"
              />
            </PermissionGuard>
            <DateRangeFilter from={params.filters.dateFrom} to={params.filters.dateTo} onChange={params.setFilter} />
          </>
        }
        empty={
          <EmptyState title="No purchase returns yet" action={addButton}>
            A return starts from the purchase bill with which the goods came.
          </EmptyState>
        }
      />
    </>
  );
}
