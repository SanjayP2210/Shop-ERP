import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { ResourceList } from "@/components/shared/resource-list";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { NO_VALUE, formatDate, formatQuantity, formatUnitPrice } from "@/lib/format";
import { type PermissionCode, useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { isBusinessDate } from "@/lib/validation";
import { type Movement, useMovements } from "./api";
import { BatchSelect } from "./batch-select";
import { MOVEMENT_TYPES, MOVEMENT_TYPE_OPTIONS, REASON_OPTIONS } from "./labels";
import { isNegative, withoutSign } from "./quantities";

const FILTERS = {
  movementType: MOVEMENT_TYPE_OPTIONS.map(({ value }) => value),
  batchId: null,
  dateFrom: isBusinessDate,
  dateTo: isBusinessDate,
};

/** Pages of the documents that move stock, by the type that the API gives them. */
const SOURCES: Record<string, { path: string; require: PermissionCode } | undefined> = {
  purchase: { path: "/purchase-bills", require: "purchases:view" },
  purchase_return: { path: "/purchase-returns", require: "purchase-returns:view" },
  sale: { path: "/sales-bills", require: "sales:view" },
  sales_return: { path: "/sales-returns", require: "sales-returns:view" },
  stock_adjustment: { path: "/stock-adjustments", require: "inventory:view" },
};

function Source({ source }: { source: Movement["source"] }) {
  const can = useCan();
  if (!source) return NO_VALUE;
  const page = SOURCES[source.type];
  const label = source.number ?? "Document";
  if (!page || !can(page.require)) return label;
  return (
    <Link to={`${page.path}/${source.id}`} className="hover:underline">
      {label}
    </Link>
  );
}

/** Adjustments have a code, and returns what the user wrote. */
const describeReason = (reason: string) => REASON_OPTIONS.find(({ value }) => value === reason)?.label ?? reason;

/** Everything that changed the stock of one product, the latest first. Its filters are in the URL. */
export function MovementHistory({
  productId,
  unit,
  trackBatches,
}: {
  productId: string;
  unit: string;
  trackBatches: boolean;
}) {
  const params = useListParams({ searchable: false, filters: FILTERS });
  const query = useMovements(productId, params.query);
  const canViewCost = useCan()("inventory:view-cost");

  const columns: Column<Movement>[] = [
    { id: "date", header: "Date", cell: ({ movementDate }) => formatDate(movementDate) },
    {
      id: "type",
      header: "Movement",
      isFlexible: true,
      cell: ({ movementType, reason, source, batch, party }) => (
        <>
          <span className="block truncate font-medium">{MOVEMENT_TYPES[movementType]}</span>
          <span className="block truncate text-xs text-muted-foreground">
            <span className="@2xl:hidden">
              <Source source={source} />
              {party && ` · ${party.name}`}
              {batch && ` · Batch ${batch.batchNumber}`}
            </span>
            <span className="hidden @2xl:inline">{reason && describeReason(reason)}</span>
          </span>
        </>
      ),
    },
    { id: "source", header: "Document", hideBelow: "2xl", cell: ({ source }) => <Source source={source} /> },
    {
      id: "party",
      header: "Party name",
      hideBelow: "2xl",
      cell: ({ party }) => <span className="block max-w-48 truncate">{party?.name ?? NO_VALUE}</span>,
    },
  ];
  if (trackBatches) {
    columns.push({
      id: "batch",
      header: "Batch",
      hideBelow: "2xl",
      cell: ({ batch }) => batch?.batchNumber ?? NO_VALUE,
    });
  }
  columns.push(
    {
      id: "in",
      header: "In",
      align: "right",
      // A corrected price changes the cost of the goods, and brings none.
      cell: ({ quantity }) => (isNegative(quantity) || !/[1-9]/.test(quantity) ? "" : formatQuantity(quantity)),
    },
    {
      id: "out",
      header: "Out",
      align: "right",
      cell: ({ quantity }) => (isNegative(quantity) ? formatQuantity(withoutSign(quantity)) : ""),
    },
    {
      id: "balance",
      header: trackBatches ? "Batch balance" : "Balance",
      align: "right",
      hideBelow: "md",
      cell: ({ newQuantity }) => `${formatQuantity(newQuantity)} ${unit}`,
    },
  );
  if (canViewCost) {
    columns.push({
      id: "cost",
      header: "Unit cost",
      align: "right",
      hideBelow: "4xl",
      cell: ({ unitCost }) => (unitCost === undefined ? NO_VALUE : formatUnitPrice(unitCost)),
    });
  }

  return (
    <ResourceList
      label="Stock movements"
      params={params}
      query={query}
      columns={columns}
      filters={
        <>
          <FilterDropdown
            label="Movement type"
            all="All movements"
            value={params.filters.movementType}
            onChange={(value) => params.setFilter("movementType", value)}
            options={MOVEMENT_TYPE_OPTIONS}
          />
          {trackBatches && (
            <BatchSelect
              productId={productId}
              value={params.filters.batchId ?? ""}
              onChange={(id) => params.setFilter("batchId", id)}
              noneLabel="All batches"
              placeholder="All batches"
              className="w-44"
            />
          )}
          <DateRangeFilter from={params.filters.dateFrom} to={params.filters.dateTo} onChange={params.setFilter} />
        </>
      }
      empty={<EmptyState title="No movements yet">Nothing of this product has come in or gone out.</EmptyState>}
    />
  );
}
