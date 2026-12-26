import { Pencil, Power } from "lucide-react";
import { Link, useParams } from "react-router";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { PageHeader } from "@/components/shared/page-header";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { formatPercent, formatQuantity, formatTimestamp, formatUnitPrice } from "@/lib/format";
import { products } from "./api";
import { useProductActions } from "./use-product-actions";
import { PRODUCTS_CRUMB } from "./crumb";

export function ProductDetailsPage() {
  const { id = "" } = useParams();
  const { data: product, error, refetch } = products.useDetails(id);
  const actions = useProductActions();

  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!product) return <LoadingSkeleton lines={8} />;

  const inactive = ({ name, status }: { name: string; status: string }) =>
    status === "ACTIVE" ? name : `${name} (inactive)`;
  return (
    <>
      <PageHeader
        title={product.name}
        description={product.productCode}
        parents={[PRODUCTS_CRUMB]}
        badge={<StatusBadge status={product.status} />}
        actions={
          <>
            {actions.mayToggle(product) && (
              <Button variant="outline" disabled={actions.isPending} onClick={() => actions.toggle(product)}>
                <Power /> {product.status === "ACTIVE" ? "Deactivate" : "Activate"}
              </Button>
            )}
            {actions.canEdit && (
              <Button asChild>
                <Link to={`/products/${product.id}/edit`}>
                  <Pencil /> Edit
                </Link>
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <DetailsCard title="Product">
          <DetailsList>
            <Detail label="Category">{inactive(product.category)}</Detail>
            <Detail label="Brand">{product.brand ? inactive(product.brand) : undefined}</Detail>
            <Detail label="Unit">
              {inactive(product.unit)} ({product.unit.symbol})
            </Detail>
            <Detail label="Barcode">{product.barcode ?? undefined}</Detail>
            <Detail label="Description" wide>
              {product.description ?? undefined}
            </Detail>
          </DetailsList>
        </DetailsCard>
        <DetailsCard title="Prices and tax">
          <DetailsList>
            <Detail label="Selling price">{formatUnitPrice(product.sellingPrice)}</Detail>
            <Detail label="MRP">{product.mrp === null ? undefined : formatUnitPrice(product.mrp)}</Detail>
            {product.purchasePrice !== undefined && (
              <Detail label="Purchase price, without GST">{formatUnitPrice(product.purchasePrice)}</Detail>
            )}
            <Detail label="GST rate">{formatPercent(product.gstRate)}</Detail>
            <Detail label="HSN code">{product.hsnCode ?? undefined}</Detail>
          </DetailsList>
        </DetailsCard>
        <DetailsCard title="Stock rules">
          <DetailsList>
            <Detail label="Minimum stock level">
              {product.minimumStockLevel === null
                ? undefined
                : `${formatQuantity(product.minimumStockLevel)} ${product.unit.symbol}`}
            </Detail>
            <Detail label="Batches and expiry dates">{product.trackBatches ? "Tracked" : "Not tracked"}</Detail>
          </DetailsList>
        </DetailsCard>
        <DetailsCard title="Record">
          <DetailsList>
            <Detail label="Created">{formatTimestamp(product.createdAt)}</Detail>
            <Detail label="Last changed">{formatTimestamp(product.updatedAt)}</Detail>
          </DetailsList>
        </DetailsCard>
      </div>
      {actions.dialog}
    </>
  );
}
