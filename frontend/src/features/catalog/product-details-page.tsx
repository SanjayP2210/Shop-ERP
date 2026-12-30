import { History, Pencil, Power } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useParams } from "react-router";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { formatPercent, formatTimestamp, formatUnitPrice } from "@/lib/format";
import { isZeroRate, reasonLabel } from "@/lib/gst-treatment";
import { type Product, products } from "./api";
import { useProductActions } from "./use-product-actions";
import { PRODUCTS_CRUMB } from "./crumb";

/**
 * @param more What other modules know about the product. The catalogue cannot ask them, because they build on it.
 */
export function ProductDetails({ more }: { more: (product: Product) => ReactNode }) {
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
            <PermissionGuard require={["inventory:view"]}>
              <Button variant="outline" asChild>
                <Link to={`/stock/${product.id}`}>
                  <History /> Stock and history
                </Link>
              </Button>
            </PermissionGuard>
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
            <Detail label="Batches and expiry dates">{product.trackBatches ? "Tracked" : "Not tracked"}</Detail>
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
            {isZeroRate(product.gstRate) && (
              <Detail label="Reason for no GST">{reasonLabel(product.gstTreatment) ?? "Not known yet"}</Detail>
            )}
            <Detail label="HSN code">{product.hsnCode ?? undefined}</Detail>
          </DetailsList>
        </DetailsCard>
        <DetailsCard title="Record">
          <DetailsList>
            <Detail label="Created">{formatTimestamp(product.createdAt)}</Detail>
            <Detail label="Last changed">{formatTimestamp(product.updatedAt)}</Detail>
          </DetailsList>
        </DetailsCard>
      </div>
      {more(product)}
      {actions.dialog}
    </>
  );
}
