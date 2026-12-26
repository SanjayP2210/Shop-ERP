import { useParams } from "react-router";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { DocumentRecord } from "@/components/shared/document-record";
import { PageHeader } from "@/components/shared/page-header";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { useDraftActions } from "@/components/shared/use-draft-actions";
import { formatDate, formatQuantity, formatUnitPrice } from "@/lib/format";
import { adjustments } from "./api";
import { ADJUSTMENTS_CRUMB } from "./crumbs";
import { ADJUSTMENT_TYPES, REASONS } from "./labels";
import { ProductLink } from "./product-cell";
import { formatChange, isNegative, stockWhenCounted } from "./quantities";

export function StockAdjustmentDetailsPage() {
  const { id = "" } = useParams();
  const { data, error, refetch } = adjustments.useDetails(id, { fresh: true });
  const { buttons, notice, dialogs } = useDraftActions({
    noun: "stock adjustment",
    document: data,
    date: data?.adjustmentDate,
    documents: adjustments,
    refetch,
    may: { edit: "inventory:adjust", remove: "inventory:adjust", confirm: "inventory:adjust" },
    listPath: "/stock-adjustments",
    explanation: "This is a draft. The stock has not changed yet.",
    advice: "Check the change, then confirm it.",
    summary: ({ product, batch, quantity }) =>
      `${product.name}${batch ? `, batch ${batch.batchNumber}` : ""}: ${formatChange(quantity)} ${product.unit.symbol}`,
    consequence: "The stock changes at once.",
  });

  if (error && !data) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!data) return <LoadingSkeleton lines={8} />;

  const { product, batch, quantity, countedQuantity, reason, unitCost } = data;
  const amount = (value: string) => `${formatQuantity(value)} ${product.unit.symbol}`;
  return (
    <>
      <PageHeader
        title={data.adjustmentNumber ?? "Draft stock adjustment"}
        description={`${ADJUSTMENT_TYPES[data.adjustmentType]} · ${product.name}`}
        parents={[ADJUSTMENTS_CRUMB]}
        badge={<StatusBadge status={data.status} />}
        actions={buttons}
      />
      {notice}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <DetailsCard title="Product">
          <DetailsList>
            <Detail label="Name">
              <ProductLink id={product.id} name={product.name} />
            </Detail>
            <Detail label="Code">{product.productCode}</Detail>
            <Detail label="Batch">{batch?.batchNumber}</Detail>
            <Detail label="Expiry date">{batch?.expiryDate ? formatDate(batch.expiryDate) : undefined}</Detail>
          </DetailsList>
        </DetailsCard>
        <DetailsCard title="Adjustment">
          <DetailsList>
            <Detail label="Change of stock">
              <span className="text-xl font-semibold tabular-nums">
                {formatChange(quantity)} {product.unit.symbol}
              </span>{" "}
              {isNegative(quantity) ? "out" : "in"}
            </Detail>
            <Detail label="Date">{formatDate(data.adjustmentDate)}</Detail>
            {countedQuantity !== null && (
              <>
                <Detail label="Counted">{amount(countedQuantity)}</Detail>
                <Detail label="Stock when counted">{amount(stockWhenCounted(countedQuantity, quantity))}</Detail>
              </>
            )}
            <Detail label="Reason">{reason ? REASONS[reason] : undefined}</Detail>
            {unitCost !== undefined && (
              <Detail label="Unit cost, without GST">
                {unitCost !== null
                  ? formatUnitPrice(unitCost)
                  : data.status === "DRAFT"
                    ? "Average cost, when it is confirmed"
                    : undefined}
              </Detail>
            )}
          </DetailsList>
        </DetailsCard>
        <DocumentRecord document={data} />
      </div>
      {dialogs}
    </>
  );
}
