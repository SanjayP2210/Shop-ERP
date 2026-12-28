import { Pencil, Printer, Undo2 } from "lucide-react";
import { Link, useParams } from "react-router";
import { type Column, DataTable } from "@/components/shared/data-table";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { DocumentRecord } from "@/components/shared/document-record";
import { AmountSummary, Row } from "@/components/shared/amounts";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { PrintedBill } from "@/components/shared/printed-bill";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { useDraftActions } from "@/components/shared/use-draft-actions";
import { usePrintout } from "@/components/shared/use-printout";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AllocationsCard } from "@/features/accounting";
import { Button } from "@/components/ui/button";
import { NO_NUMBER } from "@/lib/documents";
import { useBusinessIdentity, useUserName } from "@/lib/business";
import {
  NO_VALUE,
  formatAmount,
  formatDate,
  formatPercent,
  formatQuantity,
  formatTimestamp,
  formatUnitPrice,
} from "@/lib/format";
import { stateLabel } from "@/lib/gst-states";
import { useAllowed, useCan } from "@/lib/permissions";
import { type BillDetails, type BillItem, bills, returns } from "./api";
import { returnable } from "./calculation";
import { BILLS_CRUMB } from "./crumbs";
import { AMEND_BILLS, ENTER_RETURNS } from "./permissions";
import { printedBill } from "./print-bill";

function Lines({ bill }: { bill: BillDetails }) {
  const canViewCost = useCan()("inventory:view-cost");
  const isReturned = (item: BillItem) => /[1-9]/.test(item.returnedQuantity);
  const columns: Column<BillItem>[] = [
    { id: "line", header: "No.", hideBelow: "2xl", cell: ({ lineNumber }) => lineNumber },
    {
      id: "product",
      header: "Product",
      isFlexible: true,
      cell: ({ productName, productCode, hsnCode, batchNumber, expiryDate }) => (
        <>
          <span className="block truncate font-medium">{productName}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {productCode}
            {hsnCode && ` · HSN ${hsnCode}`}
          </span>
          {batchNumber && (
            <span className="block truncate text-xs text-muted-foreground @3xl:hidden">
              Batch {batchNumber}
              {expiryDate && `, expires ${formatDate(expiryDate)}`}
            </span>
          )}
        </>
      ),
    },
    {
      id: "batch",
      header: "Batch",
      hideBelow: "3xl",
      cell: ({ batchNumber, expiryDate }) =>
        batchNumber === null ? (
          NO_VALUE
        ) : (
          <>
            <span className="block max-w-32 truncate">{batchNumber}</span>
            <span className="block text-xs text-muted-foreground">
              {expiryDate ? `Expires ${formatDate(expiryDate)}` : "No expiry date"}
            </span>
          </>
        ),
    },
    {
      id: "mrp",
      header: "MRP",
      align: "right",
      hideBelow: "5xl",
      cell: ({ mrp }) => (mrp === null ? NO_VALUE : formatUnitPrice(mrp)),
    },
    {
      id: "quantity",
      header: "Quantity",
      align: "right",
      cell: (item) => (
        <>
          {formatQuantity(item.quantity)} {item.unitSymbol}
          {isReturned(item) && (
            <span className="block text-xs text-muted-foreground">
              {formatQuantity(item.returnedQuantity)} returned
            </span>
          )}
        </>
      ),
    },
  ];
  if (canViewCost) {
    columns.push(
      {
        id: "price",
        header: "Price",
        align: "right",
        hideBelow: "2xl",
        cell: ({ unitPrice }) => (unitPrice === undefined ? NO_VALUE : formatUnitPrice(unitPrice)),
      },
      {
        id: "discount",
        header: "Discount",
        align: "right",
        hideBelow: "5xl",
        cell: ({ lineDiscountAmount }) => formatAmount(lineDiscountAmount),
      },
      {
        id: "taxable",
        header: "Taxable",
        align: "right",
        hideBelow: "4xl",
        cell: ({ taxableAmount }) => formatAmount(taxableAmount),
      },
    );
  }
  columns.push({
    id: "gst",
    header: "GST",
    align: "right",
    hideBelow: "3xl",
    cell: ({ gstRate }) => formatPercent(gstRate),
  });
  if (canViewCost) {
    columns.push({ id: "total", header: "Total", align: "right", cell: ({ lineTotal }) => formatAmount(lineTotal) });
  }
  return (
    <DetailsCard title="Products" isFlush>
      <DataTable label="Products" columns={columns} rows={bill.items} rowKey={({ id }) => id} empty={null} />
    </DetailsCard>
  );
}

function ReturnsOfBill({ bill }: { bill: BillDetails }) {
  const { data, error, refetch } = returns.useList({
    purchaseId: bill.id,
    page: 1,
    pageSize: 25,
    sortBy: "createdAt",
    sortOrder: "desc",
  });
  if (!error && !data?.rows.length) return null;
  return (
    <DetailsCard title="Returns" isFlush>
      <DataTable
        label="Returns of this bill"
        rows={data?.rows}
        rowKey={({ id }) => id}
        error={error}
        onRetry={() => void refetch()}
        empty={null}
        columns={[
          {
            id: "number",
            header: "Return",
            isFlexible: true,
            cell: ({ id, returnNumber }) => (
              <Link to={`/purchase-returns/${id}`} className="block truncate font-medium hover:underline">
                {returnNumber ?? NO_NUMBER}
              </Link>
            ),
          },
          { id: "date", header: "Date", hideBelow: "sm", cell: ({ returnDate }) => formatDate(returnDate) },
          { id: "total", header: "Credit", align: "right", cell: ({ grandTotal }) => formatAmount(grandTotal) },
          { id: "status", header: "Status", cell: ({ status }) => <StatusBadge status={status} /> },
        ]}
      />
    </DetailsCard>
  );
}

const WINDOW_CLOSED = "It was entered more than 30 days ago, so it can no longer be edited.";
/** Why a confirmed bill cannot be corrected, for users who otherwise could. */
const NOT_AMENDABLE: Record<NonNullable<BillDetails["editBlockedBy"]>, string | undefined> = {
  CANCELLED: undefined,
  WINDOW_CLOSED,
  RETURNS: "It cannot be edited because it has a return. A draft return can be deleted.",
  PAYMENTS: "It cannot be edited while payments or credits are allocated to it. Release them first.",
};

/** The other bills of a correction. */
function Corrections({ bill }: { bill: BillDetails }) {
  const { amends, amendedBy, status } = bill;
  if (!amends && status !== "CANCELLED") return null;
  const link = ({ id, purchaseNumber }: NonNullable<BillDetails["amends"]>) => (
    <Link to={`/purchase-bills/${id}`} className="font-medium text-foreground underline">
      {purchaseNumber ?? NO_NUMBER}
    </Link>
  );
  return (
    <Alert role="note" className="mb-4">
      <AlertDescription>
        {amends && <p>This bill corrects {link(amends)}.</p>}
        {status === "CANCELLED" && (
          <p>
            This bill was corrected{amendedBy && <> and replaced by {link(amendedBy)}</>}. Its stock and ledger entries
            were taken back, and its number stays used.
          </p>
        )}
      </AlertDescription>
    </Alert>
  );
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

export function PurchaseBillDetailsPage() {
  const { id = "" } = useParams();
  const { data: bill, error, refetch } = bills.useDetails(id, { fresh: true });
  const canViewCost = useCan()("inventory:view-cost");
  const mayAmend = useAllowed(AMEND_BILLS);
  const business = useBusinessIdentity();
  const nameOf = useUserName();
  const { print, printout } = usePrintout();
  const { buttons, notice, dialogs } = useDraftActions({
    noun: "purchase bill",
    document: bill,
    date: bill?.purchaseDate,
    documents: bills,
    refetch,
    may: { edit: "purchases:update", remove: "purchases:delete-draft", confirm: "purchases:confirm" },
    listPath: "/purchase-bills",
    explanation: "This is a draft. It has changed no stock yet.",
    advice: "Compare it with the creditor's invoice, then confirm it.",
    summary: ({ supplierName, supplierInvoiceNumber, items, grandTotal }) =>
      `${supplierName}, invoice ${supplierInvoiceNumber}, ${plural(items.length, "product line")}` +
      (grandTotal === undefined ? "" : `, ${formatAmount(grandTotal)}`),
    consequence: "The goods come into stock, and the total is owed to the creditor.",
    editBlocked: bill?.editBlockedBy === "WINDOW_CLOSED" ? WINDOW_CLOSED : undefined,
    finality: "It can be corrected for 30 days after it was entered, and is never deleted.",
  });

  if (error && !bill) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!bill) return <LoadingSkeleton lines={10} />;

  const isConfirmed = bill.status === "CONFIRMED";
  const canReturn = isConfirmed && bill.items.some((item) => returnable(item) !== "0");
  return (
    <>
      <PageHeader
        title={bill.purchaseNumber ?? "Draft purchase bill"}
        description={`${bill.supplierName} · Invoice ${bill.supplierInvoiceNumber}`}
        parents={[BILLS_CRUMB]}
        badge={<StatusBadge status={bill.status} />}
        actions={
          <>
            {buttons}
            <Button variant="outline" onClick={() => print(<PrintedBill {...printedBill(bill, business)} />)}>
              <Printer /> Print
            </Button>
            {isConfirmed && mayAmend && bill.editBlockedBy === null && (
              <Button variant="outline" asChild>
                <Link to={`/purchase-bills/${bill.id}/edit`}>
                  <Pencil /> Edit bill
                </Link>
              </Button>
            )}
            {canReturn && (
              <PermissionGuard require={ENTER_RETURNS}>
                <Button variant="outline" asChild>
                  <Link to={`/purchase-returns/new?purchaseId=${bill.id}`}>
                    <Undo2 /> Return goods
                  </Link>
                </Button>
              </PermissionGuard>
            )}
          </>
        }
      />
      {notice}
      <Corrections bill={bill} />
      {isConfirmed && mayAmend && (
        <p className="mb-4 text-sm text-muted-foreground">
          {bill.editBlockedBy === null
            ? `This bill can be edited until ${formatDate(bill.editableUntil)}.`
            : NOT_AMENDABLE[bill.editBlockedBy]}
        </p>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <DetailsCard title="Creditor">
          <DetailsList>
            <Detail label="Name">
              <PermissionGuard require={["suppliers:view"]} fallback={bill.supplierName}>
                <Link to={`/suppliers/${bill.supplierId}`} className="hover:underline">
                  {bill.supplierName}
                </Link>
              </PermissionGuard>
            </Detail>
            <Detail label="GSTIN">{bill.supplierGstin ?? undefined}</Detail>
            <Detail label="State">{bill.supplierStateCode ? stateLabel(bill.supplierStateCode) : undefined}</Detail>
            <Detail label="Address">{bill.supplierAddress ?? undefined}</Detail>
          </DetailsList>
        </DetailsCard>
        <DetailsCard title="Bill">
          <DetailsList>
            <Detail label="Creditor invoice number">{bill.supplierInvoiceNumber}</Detail>
            <Detail label="Invoice date">{formatDate(bill.invoiceDate)}</Detail>
            <Detail label="Purchase date">{formatDate(bill.purchaseDate)}</Detail>
            <Detail label="Financial year">{bill.financialYear?.name}</Detail>
          </DetailsList>
        </DetailsCard>
      </div>
      <div className="mt-4">
        <Lines bill={bill} />
      </div>
      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <div className="grid gap-4">
          <DocumentRecord document={bill}>
            {bill.cancelledAt && (
              <>
                <Detail label="Corrected">
                  {[formatTimestamp(bill.cancelledAt), nameOf(bill.cancelledById)].filter(Boolean).join(", by ")}
                </Detail>
                <Detail label="Reason for the correction" wide>
                  {bill.cancellationReason ?? undefined}
                </Detail>
              </>
            )}
          </DocumentRecord>
          <PermissionGuard require={["purchase-returns:view"]}>
            {isConfirmed && <ReturnsOfBill bill={bill} />}
          </PermissionGuard>
          {isConfirmed && <AllocationsCard recordType="PURCHASE" recordId={bill.id} kind="supplier" />}
        </div>
        {canViewCost ? (
          <DetailsCard title="Amounts">
            <AmountSummary amounts={bill} />
            {isConfirmed && (
              <dl className="mt-4 space-y-1.5 border-t pt-4 text-sm">
                <Row label="Paid" value={formatAmount(bill.paidAmount)} />
                <Row label="Credited for returns" value={formatAmount(bill.creditedAmount)} />
                <Row label="Outstanding" value={formatAmount(bill.outstandingAmount)} isTotal />
              </dl>
            )}
          </DetailsCard>
        ) : (
          <p className="text-sm text-muted-foreground">Your role does not show purchase prices and amounts.</p>
        )}
      </div>
      {dialogs}
      {printout}
    </>
  );
}
