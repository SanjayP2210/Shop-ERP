import { Eye, Pencil, Plus } from "lucide-react";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { DocumentNumber } from "@/components/shared/document-number";
import { DOCUMENT_STATUS_OPTIONS } from "@/components/shared/options";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ResourceList } from "@/components/shared/resource-list";
import { RowActions } from "@/components/shared/row-actions";
import { RowLink } from "@/components/shared/row-link";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { NO_VALUE, formatDate } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { isBusinessDate } from "@/lib/validation";
import { type Adjustment, adjustments } from "./api";
import { ADJUSTMENT_TYPES, ADJUSTMENT_TYPE_OPTIONS, REASONS, REASON_OPTIONS } from "./labels";
import { ProductFilter } from "./product-filters";
import { formatChange } from "./quantities";

const SORTABLE = ["createdAt", "adjustmentDate"] as const;
const FILTERS = {
  status: DOCUMENT_STATUS_OPTIONS.map(({ value }) => value),
  adjustmentType: ADJUSTMENT_TYPE_OPTIONS.map(({ value }) => value),
  reason: REASON_OPTIONS.map(({ value }) => value),
  productId: null,
  dateFrom: isBusinessDate,
  dateTo: isBusinessDate,
};

export function StockAdjustmentsPage() {
  const params = useListParams({ sortable: SORTABLE, defaultOrder: "desc", filters: FILTERS });
  const query = adjustments.useList(params.query);
  const canAdjust = useCan()("inventory:adjust");

  const columns: Column<Adjustment, (typeof SORTABLE)[number]>[] = [
    {
      id: "product",
      header: "Product",
      isFlexible: true,
      cell: ({ id, product, adjustmentNumber, adjustmentDate }) => (
        <>
          <RowLink to={`/stock-adjustments/${id}`}>{product.name}</RowLink>
          <DocumentNumber number={adjustmentNumber} date={adjustmentDate} />
        </>
      ),
    },
    { id: "batch", header: "Batch", hideBelow: "4xl", cell: ({ batch }) => batch?.batchNumber ?? NO_VALUE },
    {
      id: "date",
      header: "Date",
      sort: "adjustmentDate",
      hideBelow: "2xl",
      cell: ({ adjustmentDate }) => formatDate(adjustmentDate),
    },
    {
      id: "reason",
      header: "Reason",
      hideBelow: "3xl",
      cell: ({ reason, adjustmentType }) => (reason ? REASONS[reason] : ADJUSTMENT_TYPES[adjustmentType]),
    },
    {
      id: "change",
      header: "Change",
      align: "right",
      cell: ({ quantity, product }) => `${formatChange(quantity)} ${product.unit.symbol}`,
    },
    { id: "status", header: "Status", hideBelow: "sm", cell: ({ status }) => <StatusBadge status={status} /> },
    {
      id: "actions",
      header: "Actions",
      hideHeader: true,
      align: "right",
      cell: ({ id, status, product, adjustmentNumber }) => (
        <RowActions
          name={adjustmentNumber ?? `the adjustment of ${product.name}`}
          viewOnly={status === "DRAFT" && canAdjust ? undefined : `/stock-adjustments/${id}`}
        >
          <DropdownMenuItem asChild>
            <Link to={`/stock-adjustments/${id}`}>
              <Eye /> View
            </Link>
          </DropdownMenuItem>
          {status === "DRAFT" && canAdjust && (
            <DropdownMenuItem asChild>
              <Link to={`/stock-adjustments/${id}/edit`}>
                <Pencil /> Edit
              </Link>
            </DropdownMenuItem>
          )}
        </RowActions>
      ),
    },
  ];

  const addButton = (
    <PermissionGuard require={["inventory:adjust", "products:view"]}>
      <Button asChild>
        <Link to="/stock-adjustments/new">
          <Plus /> New adjustment
        </Link>
      </Button>
    </PermissionGuard>
  );

  return (
    <>
      <PageHeader
        title="Stock adjustments"
        description="Opening stock, and corrections after a count, damage or loss."
        actions={addButton}
      />
      <ResourceList
        label="Stock adjustments"
        searchLabel="Search by number or product"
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
            <FilterDropdown
              label="Type"
              all="All types"
              value={params.filters.adjustmentType}
              onChange={(value) => params.setFilter("adjustmentType", value)}
              options={ADJUSTMENT_TYPE_OPTIONS}
            />
            <FilterDropdown
              label="Reason"
              all="All reasons"
              value={params.filters.reason}
              onChange={(value) => params.setFilter("reason", value)}
              options={REASON_OPTIONS}
            />
            <ProductFilter value={params.filters.productId} onChange={(id) => params.setFilter("productId", id)} />
            <DateRangeFilter from={params.filters.dateFrom} to={params.filters.dateTo} onChange={params.setFilter} />
          </>
        }
        empty={
          <EmptyState title="No stock adjustments yet" action={addButton}>
            Use one to enter opening stock, or when a count differs from the stock here.
          </EmptyState>
        }
      />
    </>
  );
}
