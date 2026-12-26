import type { Column } from "@/components/shared/data-table";
import { PageHeader } from "@/components/shared/page-header";
import { ResourceList } from "@/components/shared/resource-list";
import { EmptyState } from "@/components/shared/states";
import { formatMoney, formatQuantity, formatUnitPrice } from "@/lib/format";
import { useListParams } from "@/lib/use-list-params";
import { type StockValue, totalValue, useValuation } from "./api";
import { ProductCell } from "./product-cell";
import { CategoryFilter } from "./product-filters";

const SORTABLE = ["name", "productCode"] as const;
const FILTERS = { categoryId: null };

const COLUMNS: Column<StockValue, (typeof SORTABLE)[number]>[] = [
  {
    id: "name",
    header: "Product",
    sort: "name",
    isFlexible: true,
    cell: ({ id, name, productCode }) => (
      <ProductCell id={id} name={name} detail={<span className="@3xl:hidden">{productCode}</span>} />
    ),
  },
  {
    id: "productCode",
    header: "Code",
    sort: "productCode",
    hideBelow: "3xl",
    cell: ({ productCode }) => <span className="block max-w-36 truncate">{productCode}</span>,
  },
  {
    id: "quantity",
    header: "Quantity",
    align: "right",
    hideBelow: "sm",
    cell: ({ quantity, unit }) => `${formatQuantity(quantity)} ${unit}`,
  },
  {
    id: "cost",
    header: "Average cost",
    align: "right",
    hideBelow: "md",
    cell: ({ averageCost }) => formatUnitPrice(averageCost),
  },
  { id: "value", header: "Value", align: "right", cell: ({ stockValue }) => formatMoney(stockValue) },
];

export function StockValuationPage() {
  const params = useListParams({ sortable: SORTABLE, filters: FILTERS });
  const query = useValuation(params.query);
  const total = totalValue(query.data);
  return (
    <>
      <PageHeader
        title="Stock valuation"
        description="Everything in stock at its average cost, without GST. Expired stock counts until it is written off."
      />
      {total !== undefined && !query.error && (
        <p className="mb-4 text-sm" aria-live="polite">
          {params.isFiltered ? "Value of the products found: " : "Total value: "}
          <strong className="text-base tabular-nums">{formatMoney(total)}</strong>
        </p>
      )}
      <ResourceList
        label="Stock valuation"
        searchLabel="Search by name, code or barcode"
        params={params}
        query={query}
        columns={COLUMNS}
        filters={
          <CategoryFilter value={params.filters.categoryId} onChange={(id) => params.setFilter("categoryId", id)} />
        }
        empty={<EmptyState title="Nothing in stock">Purchases and opening stock appear here.</EmptyState>}
      />
    </>
  );
}
