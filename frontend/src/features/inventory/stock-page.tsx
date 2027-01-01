import { Info } from "lucide-react";
import { useState } from "react";
import type { Column } from "@/components/shared/data-table";
import { STATUS_OPTIONS } from "@/components/shared/options";
import { PageHeader } from "@/components/shared/page-header";
import { ResourceList } from "@/components/shared/resource-list";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge, StatusText } from "@/components/shared/status-badge";
import { SummaryFilter, SummaryFilters } from "@/components/shared/summary-filters";
import { Button } from "@/components/ui/button";
import { NO_VALUE, formatDate, formatQuantity } from "@/lib/format";
import { useListParams } from "@/lib/use-list-params";
import { EXPIRY_DAYS, STOCK, type Stock, useStock } from "./api";
import { AVAILABILITY_OPTIONS } from "./labels";
import { ProductCell } from "./product-cell";
import { CategoryFilter } from "./product-filters";
import { isZero } from "./quantities";
import { StockDetailsPanel } from "./stock-details-panel";

const SORTABLE = ["name", "productCode"] as const;
const FILTERS = {
  availability: AVAILABILITY_OPTIONS.map(({ value }) => value),
  status: STATUS_OPTIONS.map(({ value }) => value),
  categoryId: null,
};

/** The first batches to expire, or that there are none. */
function Batches({ stock: { trackBatches, batches } }: { stock: Stock }) {
  const [first] = batches;
  if (!trackBatches) return <span className="text-muted-foreground">Not tracked</span>;
  if (!first) return NO_VALUE;
  return (
    <>
      <span className="block max-w-40 truncate">
        {first.batchNumber}
        {batches.length > 1 && ` and ${batches.length - 1} more`}
      </span>
      <span className="block text-xs text-muted-foreground">
        {first.expiryDate ? `First expires ${formatDate(first.expiryDate)}` : "No expiry date"}
      </span>
    </>
  );
}

const some = (quantity: string | null) => (quantity === null || isZero(quantity) ? NO_VALUE : formatQuantity(quantity));

const COLUMNS: Column<Stock, (typeof SORTABLE)[number]>[] = [
  {
    id: "name",
    header: "Product",
    sort: "name",
    isFlexible: true,
    cell: ({ id, name, productCode, status, availability }) => (
      <div className="flex min-w-0 items-start gap-1">
        <div className="min-w-0">
          <ProductCell
            id={id}
            name={name}
            detail={
              <>
                <span className="@5xl:hidden">{status === "ACTIVE" ? productCode : `${productCode} · `}</span>
                {status !== "ACTIVE" && "Inactive"}
                <span className="@sm:hidden">
                  {" "}
                  · <StatusText status={availability} />
                </span>
              </>
            }
          />
        </div>
        {/* A touch screen has no pointer to rest on a row, and a tap elsewhere in it opens the product. */}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="-my-1 hidden shrink-0 text-muted-foreground pointer-coarse:inline-flex"
          aria-label={`Stock details of ${name}`}
        >
          <Info />
        </Button>
      </div>
    ),
  },
  {
    id: "productCode",
    header: "Code",
    sort: "productCode",
    hideBelow: "5xl",
    cell: ({ productCode }) => <span className="block max-w-36 truncate">{productCode}</span>,
  },
  { id: "batches", header: "Batches", hideBelow: "3xl", cell: (stock) => <Batches stock={stock} /> },
  {
    id: "expired",
    header: "Expired",
    align: "right",
    hideBelow: "4xl",
    cell: ({ expiredQuantity }) => some(expiredQuantity),
  },
  {
    id: "nearExpiry",
    header: `Expires in ${EXPIRY_DAYS} days`,
    align: "right",
    hideBelow: "5xl",
    cell: ({ nearExpiryQuantity }) => some(nearExpiryQuantity),
  },
  {
    id: "minimum",
    header: "Minimum",
    align: "right",
    hideBelow: "2xl",
    cell: ({ minimumStockLevel }) => (minimumStockLevel === null ? NO_VALUE : formatQuantity(minimumStockLevel)),
  },
  {
    id: "available",
    header: "Available",
    align: "right",
    cell: ({ availableQuantity, unit }) => (
      <span className="font-semibold">
        {formatQuantity(availableQuantity)} {unit}
      </span>
    ),
  },
  {
    id: "availability",
    header: "Status",
    hideBelow: "sm",
    cell: ({ availability }) => <StatusBadge status={availability} />,
  },
];

export function StockPage() {
  const params = useListParams({ sortable: SORTABLE, filters: FILTERS });
  const query = useStock({ ...params.query, withinDays: EXPIRY_DAYS });
  const [activeId, setActiveId] = useState<string>();
  // Not one that a filter or another page has taken out of the list.
  const active = query.data?.rows.find(({ id }) => id === activeId);
  return (
    <>
      <PageHeader title="Available stock" description="What can be sold now: the stock without expired batches." />
      <SummaryFilters label="Products by stock">
        <SummaryFilter label="All products" path={STOCK} filters={{}} params={params} />
        <SummaryFilter
          label="In stock"
          tone="success"
          path={STOCK}
          filters={{ availability: "IN_STOCK" }}
          params={params}
        />
        <SummaryFilter
          label="Low stock"
          tone="warning"
          path={STOCK}
          filters={{ availability: "LOW_STOCK" }}
          params={params}
        />
        <SummaryFilter
          label="Out of stock"
          tone="bad"
          path={STOCK}
          filters={{ availability: "OUT_OF_STOCK" }}
          params={params}
        />
      </SummaryFilters>
      <ResourceList
        label="Stock"
        searchLabel="Search by name or code"
        params={params}
        query={query}
        columns={COLUMNS}
        onRowActive={({ id }) => setActiveId(id)}
        filters={
          <>
            <FilterDropdown
              label="Stock status"
              all="All stock"
              value={params.filters.availability}
              onChange={(value) => params.setFilter("availability", value)}
              options={AVAILABILITY_OPTIONS}
            />
            <FilterDropdown
              label="Product status"
              all="All products"
              value={params.filters.status}
              onChange={(value) => params.setFilter("status", value)}
              options={STATUS_OPTIONS}
            />
            <CategoryFilter value={params.filters.categoryId} onChange={(id) => params.setFilter("categoryId", id)} />
          </>
        }
        empty={<EmptyState title="No products yet">Add products first. Then purchases bring their stock.</EmptyState>}
      />
      <StockDetailsPanel product={active} onClose={() => setActiveId(undefined)} />
    </>
  );
}
