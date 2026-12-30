import { Link, useParams } from "react-router";
import { type Column, DataTable } from "@/components/shared/data-table";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { DocumentRecord } from "@/components/shared/document-record";
import { AmountSummary, Row } from "@/components/shared/amounts";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { useDraftActions } from "@/components/shared/use-draft-actions";
import { AllocationsCard } from "@/features/accounting";
import { NO_VALUE, formatAmount, formatDate, formatQuantity } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { type ReturnItem, returns } from "./api";
import { RETURNS_CRUMB } from "./crumbs";

export function PurchaseReturnDetailsPage() {
  const { id = "" } = useParams();
  const { data, error, refetch } = returns.useDetails(id, { fresh: true });
  const canViewCost = useCan()("inventory:view-cost");
  const { buttons, notice, dialogs } = useDraftActions({
    noun: "purchase return",
    document: data,
    date: data?.returnDate,
    documents: returns,
    refetch,
    may: {
      edit: "purchase-returns:update",
      remove: "purchase-returns:delete-draft",
      confirm: "purchase-returns:confirm",
    },
    listPath: "/purchase-returns",
    explanation: "This is a draft. The goods are still in stock.",
    advice: "Check the quantities, then confirm it.",
    summary: ({ purchase, items, grandTotal }) =>
      `${purchase.supplierName}, bill ${purchase.purchaseNumber}, ` +
      `${items.length} product line${items.length === 1 ? "" : "s"}` +
      (grandTotal === undefined ? "" : `, credit of ${formatAmount(grandTotal)}`),
    consequence: "The goods leave the stock, and the credit lowers what is owed to the creditor.",
  });

  if (error && !data) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!data) return <LoadingSkeleton lines={10} />;

  const { purchase } = data;
  const columns: Column<ReturnItem>[] = [
    { id: "line", header: "Bill line", hideBelow: "2xl", cell: ({ lineNumber }) => lineNumber },
    {
      id: "product",
      header: "Product",
      isFlexible: true,
      cell: ({ productName, productCode, batchNumber }) => (
        <>
          <span className="block truncate font-medium">{productName}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {productCode}
            {batchNumber && <span className="@2xl:hidden"> · Batch {batchNumber}</span>}
          </span>
        </>
      ),
    },
    { id: "batch", header: "Batch", hideBelow: "2xl", cell: ({ batchNumber }) => batchNumber ?? NO_VALUE },
    {
      id: "quantity",
      header: "Quantity",
      align: "right",
      cell: ({ quantity, unitSymbol }) => `${formatQuantity(quantity)} ${unitSymbol}`,
    },
  ];
  if (canViewCost) {
    columns.push(
      {
        id: "taxable",
        header: "Taxable",
        align: "right",
        hideBelow: "3xl",
        cell: ({ taxableAmount }) => formatAmount(taxableAmount),
      },
      { id: "total", header: "Credit", align: "right", cell: ({ lineTotal }) => formatAmount(lineTotal) },
    );
  }

  return (
    <>
      <PageHeader
        title={data.returnNumber ?? "Draft purchase return"}
        description={`${purchase.supplierName} · Bill ${purchase.purchaseNumber}`}
        parents={[RETURNS_CRUMB]}
        badge={<StatusBadge status={data.status} />}
        actions={buttons}
      />
      {notice}
      <DetailsCard title="Return">
        <DetailsList>
          <Detail label="Creditor">{purchase.supplierName}</Detail>
          <Detail label="Purchase bill">
            <PermissionGuard require={["purchases:view"]} fallback={purchase.purchaseNumber}>
              <Link to={`/purchase-bills/${purchase.id}`} className="hover:underline">
                {purchase.purchaseNumber}
              </Link>
            </PermissionGuard>{" "}
            (invoice {purchase.supplierInvoiceNumber})
          </Detail>
          <Detail label="Return date">{formatDate(data.returnDate)}</Detail>
          <Detail label="Creditor credit note number">{data.supplierCreditNoteNumber ?? undefined}</Detail>
          <Detail label="Reason" wide>
            {data.reason}
          </Detail>
        </DetailsList>
      </DetailsCard>
      <div className="mt-4">
        <DetailsCard title="Products going back" isFlush>
          <DataTable
            label="Products going back"
            columns={columns}
            rows={data.items}
            rowKey={(item) => item.id}
            empty={null}
          />
        </DetailsCard>
      </div>
      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <DocumentRecord document={data} />
        {canViewCost ? (
          <DetailsCard title="Credit">
            <AmountSummary amounts={data} />
            {data.status === "CONFIRMED" && (
              <dl className="mt-4 border-t pt-4 text-sm">
                <Row label="Set off against this bill" value={formatAmount(data.appliedAmount)} />
              </dl>
            )}
            {data.status === "CONFIRMED" && (
              <PermissionGuard require={["supplier-ledgers:view"]}>
                <Link
                  to={`/supplier-advances?supplierId=${data.supplierId}`}
                  className="mt-3 block text-sm hover:underline"
                >
                  Unused credits of this creditor
                </Link>
              </PermissionGuard>
            )}
          </DetailsCard>
        ) : (
          <p className="text-sm text-muted-foreground">Your role does not show purchase prices and amounts.</p>
        )}
      </div>
      {data.status === "CONFIRMED" && (
        <div className="mt-4">
          <AllocationsCard recordType="PURCHASE_RETURN" recordId={data.id} kind="supplier" />
        </div>
      )}
      {dialogs}
    </>
  );
}
