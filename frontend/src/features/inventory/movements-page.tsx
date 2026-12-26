import { useSearchParams } from "react-router";
import { PageHeader } from "@/components/shared/page-header";
import { RecordSelect } from "@/components/shared/record-select";
import { EmptyState, ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { products } from "@/features/catalog";
import { MovementHistory } from "./movement-history";

/** The API has the movements of one product at a time, so a product is chosen first. */
export function StockMovementsPage() {
  const [params, setParams] = useSearchParams();
  const productId = params.get("productId") ?? "";
  const { data: product, error, refetch } = products.useDetails(productId, { enabled: productId !== "" });

  let content = (
    <div className="rounded-lg border bg-card shadow-xs">
      <EmptyState title="Choose a product">The history is shown for one product at a time.</EmptyState>
    </div>
  );
  if (productId !== "") {
    if (error) content = <ErrorState error={error} onRetry={() => void refetch()} />;
    else if (!product) content = <LoadingSkeleton />;
    else {
      content = (
        <MovementHistory
          key={productId}
          productId={productId}
          unit={product.unit.symbol}
          trackBatches={product.trackBatches}
        />
      );
    }
  }
  return (
    <>
      <PageHeader
        title="Stock movements"
        description="Everything that came in and went out, the latest first. It is written by documents and cannot be changed."
      />
      <div className="mb-4 max-w-xl">
        <RecordSelect
          resource={products}
          label="Product"
          placeholder="Search a product by name, code or barcode…"
          describe={({ productCode }) => productCode}
          value={productId}
          // The other filters may not fit another product.
          onChange={(id) => setParams({ productId: id })}
        />
      </div>
      {content}
    </>
  );
}
