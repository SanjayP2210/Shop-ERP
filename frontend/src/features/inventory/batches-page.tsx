import { SlidersHorizontal } from "lucide-react";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { PageHeader } from "@/components/shared/page-header";
import { ResourceList } from "@/components/shared/resource-list";
import { RowActions } from "@/components/shared/row-actions";
import { FilterDropdown, SimpleSelect } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge, StatusText } from "@/components/shared/status-badge";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { NO_VALUE, formatCount, formatDate, formatQuantity, formatUnitPrice } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { type Batch, EXPIRY_DAYS, useBatches } from "./api";
import { BATCH_STATUS_OPTIONS } from "./labels";
import { ProductCell } from "./product-cell";
import { ProductFilter } from "./product-filters";
import { StockDetailsPopover } from "./stock-details-popover";

const PERIODS = [30, 60, 90, 180, 365].map((days) => ({ value: String(days), label: `Near expiry: ${days} days` }));
const FILTERS = {
  status: BATCH_STATUS_OPTIONS.map(({ value }) => value),
  productId: null,
  withinDays: PERIODS.map(({ value }) => value),
};

/** The API counts the days, in the time zone of the business. */
function daysLeft(days: number | null): string {
  if (days === null) return NO_VALUE;
  if (days === 0) return "Last day";
  const text = `${formatCount(Math.abs(days))} day${Math.abs(days) === 1 ? "" : "s"}`;
  return days < 0 ? `${text} ago` : text;
}

const COLUMNS: Column<Batch>[] = [
  {
    id: "product",
    header: "Product",
    isFlexible: true,
    cell: ({ id, product, batchNumber }) => (
      <StockDetailsPopover productId={product.id} batchId={id} name={product.name}>
        <ProductCell id={product.id} name={product.name} detail={product.productCode} />
        <span className="block truncate text-xs @2xl:hidden">Batch {batchNumber}</span>
      </StockDetailsPopover>
    ),
  },
  {
    id: "batch",
    header: "Batch",
    hideBelow: "2xl",
    cell: ({ batchNumber }) => <span className="block max-w-40 truncate">{batchNumber}</span>,
  },
  {
    id: "expiry",
    header: "Expires",
    cell: ({ expiryDate, status }) => (
      <>
        {expiryDate === null ? NO_VALUE : formatDate(expiryDate)}
        <span className="block text-xs text-muted-foreground @md:hidden">
          <StatusText status={status} />
        </span>
      </>
    ),
  },
  { id: "days", header: "Days left", hideBelow: "3xl", cell: ({ daysToExpiry }) => daysLeft(daysToExpiry) },
  {
    id: "mrp",
    header: "MRP",
    align: "right",
    hideBelow: "4xl",
    cell: ({ mrp }) => (mrp === null ? NO_VALUE : formatUnitPrice(mrp)),
  },
  {
    id: "quantity",
    header: "Quantity",
    align: "right",
    cell: ({ quantity, product }) => `${formatQuantity(quantity)} ${product.unit}`,
  },
  { id: "status", header: "Status", hideBelow: "md", cell: ({ status }) => <StatusBadge status={status} /> },
];
/** For users who may adjust stock, for example to write off what has expired. */
const ACTIONS: Column<Batch> = {
  id: "actions",
  header: "Actions",
  hideHeader: true,
  align: "right",
  cell: ({ id, batchNumber, product }) => (
    <RowActions name={`batch ${batchNumber}`}>
      <DropdownMenuItem asChild>
        <Link to={`/stock-adjustments/new?productId=${product.id}&batchId=${id}`}>
          <SlidersHorizontal /> Adjust stock
        </Link>
      </DropdownMenuItem>
    </RowActions>
  ),
};

export function BatchesPage() {
  const params = useListParams({ filters: FILTERS });
  const withinDays = params.filters.withinDays ?? String(EXPIRY_DAYS);
  // The period alone hides nothing, so it is no filter that an empty list could be explained with.
  const isFiltered = params.search !== "" || Boolean(params.filters.status ?? params.filters.productId);
  const query = useBatches({ ...params.query, withinDays });
  const can = useCan();
  const mayAdjust = can("inventory:adjust") && can("products:view");
  return (
    <>
      <PageHeader
        title="Batches and expiry"
        description="Batches in the order in which they expire. The expiry date is the last day on which goods may be used."
      />
      <ResourceList
        label="Batches"
        searchLabel="Search by batch number"
        params={{ ...params, isFiltered }}
        query={query}
        columns={mayAdjust ? [...COLUMNS, ACTIONS] : COLUMNS}
        filters={
          <>
            <FilterDropdown
              label="Status"
              all="All batches"
              value={params.filters.status}
              onChange={(value) => params.setFilter("status", value)}
              options={BATCH_STATUS_OPTIONS}
            />
            <SimpleSelect
              label="Near expiry period"
              value={withinDays}
              onChange={(value) => params.setFilter("withinDays", value)}
              options={PERIODS}
              className="bg-card"
            />
            <ProductFilter value={params.filters.productId} onChange={(id) => params.setFilter("productId", id)} />
          </>
        }
        empty={
          <EmptyState title="No batches yet">
            Purchases create the batches of products that track batches and expiry dates.
          </EmptyState>
        }
      />
    </>
  );
}
