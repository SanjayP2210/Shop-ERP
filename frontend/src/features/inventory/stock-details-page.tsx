import { SlidersHorizontal } from "lucide-react";
import { Link, useParams } from "react-router";
import { DataTable } from "@/components/shared/data-table";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { type Product, products } from "@/features/catalog";
import { NO_VALUE, formatDate, formatMoney, formatQuantity, formatUnitPrice } from "@/lib/format";
import { EXPIRY_DAYS, useBatches, useProductStock, useProductValue } from "./api";
import { STOCK_CRUMB } from "./crumbs";
import { MovementHistory } from "./movement-history";

const nameOf = ({ id, name, productCode }: Product) => ({ id, name, code: productCode });

/** What can be sold of a product, and what cannot. */
export function CurrentStock({ product }: { product: Product }) {
  const { data: stock, error, refetch } = useProductStock(nameOf(product));
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (stock === undefined) return <LoadingSkeleton lines={4} label="Loading stock" />;
  if (stock === null) return <p className="text-sm">The stock of this product could not be found.</p>;
  const amount = (quantity: string) => `${formatQuantity(quantity)} ${stock.unit}`;
  return (
    <DetailsList>
      <Detail label="Available for sale">
        <span className="mr-2 text-xl font-semibold tabular-nums">{amount(stock.availableQuantity)}</span>
        <StatusBadge status={stock.availability} />
      </Detail>
      <Detail label="In stock, with expired">{amount(stock.quantity)}</Detail>
      <Detail label="Expired">{amount(stock.expiredQuantity)}</Detail>
      <Detail label="Minimum stock level">
        {stock.minimumStockLevel === null ? undefined : amount(stock.minimumStockLevel)}
      </Detail>
    </DetailsList>
  );
}

function Valuation({ product }: { product: Product }) {
  const { data: value, error, refetch } = useProductValue(nameOf(product));
  return (
    <DetailsCard title="Value">
      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : value === undefined ? (
        <LoadingSkeleton lines={2} label="Loading value" />
      ) : value === null ? (
        <p className="text-sm text-muted-foreground">Nothing is in stock, so there is no value.</p>
      ) : (
        <DetailsList>
          <Detail label="Stock value, without GST">{formatMoney(value.stockValue)}</Detail>
          <Detail label="Average cost of one unit">{formatUnitPrice(value.averageCost)}</Detail>
        </DetailsList>
      )}
    </DetailsCard>
  );
}

const MAX_BATCHES = 100;

function Batches({ product }: { product: Product }) {
  const query = { productId: product.id, inStock: true, withinDays: EXPIRY_DAYS, page: 1, pageSize: MAX_BATCHES };
  const { data, error, refetch } = useBatches(query);
  return (
    <DetailsCard title="Batches in stock" isFlush>
      <DataTable
        label="Batches in stock"
        rows={data?.rows}
        rowKey={({ id }) => id}
        error={error}
        onRetry={() => void refetch()}
        skeletonRows={3}
        empty={<p className="px-4 py-8 text-center text-sm text-muted-foreground">No batch has stock.</p>}
        columns={[
          {
            id: "batch",
            header: "Batch",
            isFlexible: true,
            cell: ({ batchNumber }) => <span className="block truncate font-medium">{batchNumber}</span>,
          },
          {
            id: "expiry",
            header: "Expires",
            cell: ({ expiryDate }) => (expiryDate === null ? NO_VALUE : formatDate(expiryDate)),
          },
          {
            id: "quantity",
            header: "Quantity",
            align: "right",
            cell: ({ quantity, product: { unit } }) => `${formatQuantity(quantity)} ${unit}`,
          },
          { id: "status", header: "Status", hideBelow: "sm", cell: ({ status }) => <StatusBadge status={status} /> },
        ]}
      />
      {data && data.total > data.rows.length && (
        <p className="border-t px-4 py-3 text-sm">
          The first {MAX_BATCHES} of {data.total}.{" "}
          <Link to={`/batches?productId=${product.id}`} className="underline">
            Show all
          </Link>
        </p>
      )}
    </DetailsCard>
  );
}

export function StockDetailsPage() {
  const { id = "" } = useParams();
  const { data: product, error, refetch } = products.useDetails(id);
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!product) return <LoadingSkeleton lines={8} />;
  return (
    <>
      <PageHeader
        title={product.name}
        description={
          <>
            {product.productCode} · {product.category.name} ·{" "}
            <Link to={`/products/${product.id}`} className="underline">
              Open the product
            </Link>
          </>
        }
        parents={[STOCK_CRUMB]}
        badge={product.status === "INACTIVE" && <StatusBadge status="INACTIVE" />}
        actions={
          <PermissionGuard require={["inventory:adjust"]}>
            <Button variant="outline" asChild>
              <Link to={`/stock-adjustments/new?productId=${product.id}`}>
                <SlidersHorizontal /> Adjust stock
              </Link>
            </Button>
          </PermissionGuard>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="grid gap-4">
          <DetailsCard title="Stock now">
            <CurrentStock product={product} />
          </DetailsCard>
          <PermissionGuard require={["inventory:view-cost"]}>
            <Valuation product={product} />
          </PermissionGuard>
        </div>
        {product.trackBatches && <Batches product={product} />}
      </div>
      <h2 className="mt-8 mb-3 text-lg font-semibold">History</h2>
      <MovementHistory productId={product.id} unit={product.unit.symbol} trackBatches={product.trackBatches} />
    </>
  );
}
