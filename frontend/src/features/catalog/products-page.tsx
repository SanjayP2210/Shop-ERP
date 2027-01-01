import { Boxes, Eye, Pencil, Plus, Power } from "lucide-react";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { RecordSelect } from "@/components/shared/record-select";
import { ResourceList } from "@/components/shared/resource-list";
import { RowActions } from "@/components/shared/row-actions";
import { STATUS_OPTIONS } from "@/components/shared/options";
import { RowLink } from "@/components/shared/row-link";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { NO_VALUE, formatPercent, formatUnitPrice } from "@/lib/format";
import { useAllowed } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { type Product, brands, categories, products } from "./api";
import { useProductActions } from "./use-product-actions";

const SORTABLE = ["name", "productCode", "createdAt", "updatedAt"] as const;
const FILTERS = { status: ["ACTIVE", "INACTIVE"], categoryId: null, brandId: null } as const;

export function ProductsPage() {
  const params = useListParams({ sortable: SORTABLE, filters: FILTERS });
  const query = products.useList(params.query);
  const actions = useProductActions();
  const mayViewStock = useAllowed(["inventory:view"]);

  const columns: Column<Product, (typeof SORTABLE)[number]>[] = [
    {
      id: "name",
      header: "Product",
      sort: "name",
      isFlexible: true,
      cell: ({ id, name, brand, productCode }) => (
        <>
          <RowLink to={`/products/${id}`}>{name}</RowLink>
          <span className="block truncate text-xs text-muted-foreground">
            <span className="@2xl:hidden">{productCode} </span>
            {brand?.name}
          </span>
        </>
      ),
    },
    {
      id: "productCode",
      header: "Code",
      sort: "productCode",
      hideBelow: "2xl",
      cell: ({ productCode }) => productCode,
    },
    {
      id: "category",
      header: "Category",
      hideBelow: "4xl",
      cell: ({ category }) => <span className="block max-w-36 truncate">{category.name}</span>,
    },
    { id: "unit", header: "Unit", hideBelow: "5xl", cell: ({ unit }) => unit.symbol },
    { id: "gst", header: "GST", align: "right", hideBelow: "5xl", cell: ({ gstRate }) => formatPercent(gstRate) },
  ];
  if (actions.canViewCost) {
    columns.push({
      id: "purchasePrice",
      header: "Purchase price",
      align: "right",
      hideBelow: "3xl",
      cell: ({ purchasePrice }) => (purchasePrice === undefined ? NO_VALUE : formatUnitPrice(purchasePrice)),
    });
  }
  columns.push(
    {
      id: "sellingPrice",
      header: "Selling price",
      align: "right",
      cell: ({ sellingPrice }) => <span className="font-semibold">{formatUnitPrice(sellingPrice)}</span>,
    },
    {
      id: "mrp",
      header: "MRP",
      align: "right",
      hideBelow: "2xl",
      cell: ({ mrp }) => (mrp === null ? NO_VALUE : formatUnitPrice(mrp)),
    },
    { id: "status", header: "Status", hideBelow: "md", cell: ({ status }) => <StatusBadge status={status} /> },
    {
      id: "actions",
      header: "Actions",
      hideHeader: true,
      align: "right",
      cell: (product) => (
        <RowActions
          name={product.name}
          viewOnly={
            mayViewStock || actions.canEdit || actions.mayToggle(product) ? undefined : `/products/${product.id}`
          }
        >
          <DropdownMenuItem asChild>
            <Link to={`/products/${product.id}`}>
              <Eye /> View
            </Link>
          </DropdownMenuItem>
          <PermissionGuard require={["inventory:view"]}>
            <DropdownMenuItem asChild>
              <Link to={`/stock/${product.id}`}>
                <Boxes /> Stock
              </Link>
            </DropdownMenuItem>
          </PermissionGuard>
          {actions.canEdit && (
            <DropdownMenuItem asChild>
              <Link to={`/products/${product.id}/edit`}>
                <Pencil /> Edit
              </Link>
            </DropdownMenuItem>
          )}
          {actions.mayToggle(product) && (
            <DropdownMenuItem disabled={actions.isPending} onSelect={() => actions.toggle(product)}>
              <Power /> {product.status === "ACTIVE" ? "Deactivate" : "Activate"}
            </DropdownMenuItem>
          )}
        </RowActions>
      ),
    },
  );

  const addButton = (
    <PermissionGuard require={["products:create"]}>
      <Button asChild>
        <Link to="/products/new">
          <Plus /> Add product
        </Link>
      </Button>
    </PermissionGuard>
  );

  return (
    <>
      <PageHeader title="Products" description="Everything that the business buys and sells." actions={addButton} />
      <ResourceList
        label="Products"
        searchLabel="Search by name or code"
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
            <PermissionGuard require={["categories:view"]}>
              <RecordSelect
                resource={categories}
                label="Category"
                noneLabel="All categories"
                placeholder="All categories"
                value={params.filters.categoryId ?? ""}
                onChange={(id) => params.setFilter("categoryId", id)}
                className="w-44"
              />
              <RecordSelect
                resource={brands}
                label="Brand"
                noneLabel="All brands"
                placeholder="All brands"
                value={params.filters.brandId ?? ""}
                onChange={(id) => params.setFilter("brandId", id)}
                className="w-40"
              />
            </PermissionGuard>
          </>
        }
        empty={
          <EmptyState title="No products yet" action={addButton}>
            Every product needs a category and a unit, so add those first.
          </EmptyState>
        }
      />
      {actions.dialog}
    </>
  );
}
