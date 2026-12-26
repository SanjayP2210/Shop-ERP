import { Ban } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/shared/data-table";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useUserName } from "@/lib/business";
import { formatDate, formatQuantity, formatTimestamp } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { type DispatchDetails, useCancelDispatch, useDispatch } from "./api";
import { DISPATCHES_CRUMB } from "./crumbs";

type Item = DispatchDetails["items"][number];

const quantity = (
  id: string,
  header: string,
  value: (item: Item) => string,
  hideBelow?: Column<Item>["hideBelow"],
) => ({
  id,
  header,
  align: "right" as const,
  hideBelow,
  cell: (item: Item) => `${formatQuantity(value(item))} ${item.unitSymbol}`,
});

const COLUMNS: Column<Item>[] = [
  {
    id: "product",
    header: "Product",
    isFlexible: true,
    cell: ({ productName, productCode, batchNumber }) => (
      <>
        <span className="block truncate font-medium">{productName}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {productCode}
          {batchNumber && ` · Batch ${batchNumber}`}
        </span>
      </>
    ),
  },
  quantity("quantity", "In this dispatch", (item) => item.quantity),
  quantity("billed", "Billed", (item) => item.invoiceQuantity, "2xl"),
  quantity("dispatched", "Dispatched in all", (item) => item.dispatchedQuantity, "3xl"),
  quantity("pending", "Still to go", (item) => item.pendingQuantity, "md"),
];

export function DispatchDetailsPage() {
  const { id = "" } = useParams();
  const { data: dispatch, error, refetch } = useDispatch(id, { fresh: true });
  const can = useCan();
  const nameOf = useUserName();
  const cancel = useCancelDispatch();
  const [isCancelling, setIsCancelling] = useState(false);

  if (error && !dispatch) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!dispatch) return <LoadingSkeleton lines={8} />;

  const event = (at: string, by: string | null) => [formatTimestamp(at), nameOf(by)].filter(Boolean).join(", by ");
  const isActive = dispatch.status === "ACTIVE";
  const hasReturns = dispatch.items.some((item) => /[1-9]/.test(item.returnedQuantity));
  return (
    <>
      <PageHeader
        title={dispatch.dispatchNumber}
        description={`${dispatch.sale.customerName} · ${formatDate(dispatch.dispatchDate)}`}
        parents={[DISPATCHES_CRUMB]}
        badge={<StatusBadge status={dispatch.status} />}
        actions={
          isActive &&
          can("dispatches:cancel") && (
            <Button variant="outline" onClick={() => setIsCancelling(true)}>
              <Ban /> Cancel dispatch
            </Button>
          )
        }
      />
      {!isActive && (
        <Alert role="note" className="mb-4">
          <AlertDescription>This dispatch was cancelled. Its goods count as still to be sent.</AlertDescription>
        </Alert>
      )}
      {isActive && hasReturns && can("dispatches:cancel") && (
        <p className="mb-4 text-sm text-muted-foreground">
          Goods of this bill have come back. A dispatch cannot be cancelled once goods of its lines were returned after
          it.
        </p>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <DetailsCard title="Dispatch">
          <DetailsList>
            <Detail label="Sales bill">
              <PermissionGuard require={["sales:view"]} fallback={dispatch.sale.invoiceNumber}>
                <Link to={`/sales-bills/${dispatch.saleId}`} className="hover:underline">
                  {dispatch.sale.invoiceNumber}
                </Link>
              </PermissionGuard>
            </Detail>
            <Detail label="Customer">{dispatch.sale.customerName}</Detail>
            <Detail label="Dispatch date">{formatDate(dispatch.dispatchDate)}</Detail>
            <Detail label="Delivery address">{dispatch.sale.shippingAddress ?? "The billing address"}</Detail>
            <Detail label="Remarks" wide>
              {dispatch.remarks ?? undefined}
            </Detail>
          </DetailsList>
        </DetailsCard>
        <DetailsCard title="Record">
          <DetailsList>
            <Detail label="Recorded">{event(dispatch.createdAt, dispatch.createdById)}</Detail>
            {dispatch.cancelledAt && (
              <>
                <Detail label="Cancelled">{event(dispatch.cancelledAt, dispatch.cancelledById)}</Detail>
                <Detail label="Reason for cancelling" wide>
                  {dispatch.cancellationReason ?? undefined}
                </Detail>
              </>
            )}
          </DetailsList>
        </DetailsCard>
      </div>
      <div className="mt-4">
        <DetailsCard title="Products" isFlush>
          <DataTable label="Products" columns={COLUMNS} rows={dispatch.items} rowKey={(item) => item.id} empty={null} />
        </DetailsCard>
      </div>
      {isCancelling && (
        <ReasonDialog
          title={`Cancel ${dispatch.dispatchNumber}?`}
          description="Its goods count as still to be sent again. The bill and the stock do not change."
          submitLabel="Cancel dispatch"
          onClose={() => setIsCancelling(false)}
          onSubmit={async (reason) => {
            await cancel.mutateAsync({ id, reason });
            setIsCancelling(false);
            toast.success("Dispatch cancelled");
          }}
        />
      )}
    </>
  );
}
