import type { Column } from "@/components/shared/data-table";
import { PageHeader } from "@/components/shared/page-header";
import { ResourceList } from "@/components/shared/resource-list";
import { EmptyState } from "@/components/shared/states";
import { formatQuantity } from "@/lib/format";
import { useListParams } from "@/lib/use-list-params";
import { type ReorderLine, useReorder } from "./api";
import { ProductCell } from "./product-cell";
import { CategoryFilter } from "./product-filters";

const SORTABLE = ["name", "productCode"] as const;
const FILTERS = { categoryId: null };

const COLUMNS: Column<ReorderLine, (typeof SORTABLE)[number]>[] = [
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
  { id: "unit", header: "Unit", hideBelow: "2xl", cell: ({ unit }) => unit },
  {
    id: "available",
    header: "Available",
    align: "right",
    cell: ({ availableQuantity }) => formatQuantity(availableQuantity),
  },
  {
    id: "minimum",
    header: "Minimum",
    align: "right",
    cell: ({ minimumStockLevel }) => formatQuantity(minimumStockLevel),
  },
  {
    id: "shortage",
    header: "Missing",
    align: "right",
    hideBelow: "sm",
    cell: ({ shortageQuantity }) => formatQuantity(shortageQuantity),
  },
];

export function LowStockPage() {
  const params = useListParams({ sortable: SORTABLE, filters: FILTERS });
  const query = useReorder(params.query);
  return (
    <>
      <PageHeader
        title="Low stock"
        description="Active products at or below their minimum stock level. Missing is what is needed to reach the minimum, not a suggestion of how much to order."
      />
      <ResourceList
        label="Low stock"
        searchLabel="Search by name, code or barcode"
        params={params}
        query={query}
        columns={COLUMNS}
        filters={
          <CategoryFilter value={params.filters.categoryId} onChange={(id) => params.setFilter("categoryId", id)} />
        }
        empty={
          <EmptyState title="No product is low">
            Only products with a minimum stock level can appear here. Set it on the product.
          </EmptyState>
        }
      />
    </>
  );
}
