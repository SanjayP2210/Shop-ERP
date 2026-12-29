import { Ban, PackageCheck, Printer, Undo2 } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { AmountSummary, Row } from "@/components/shared/amounts";
import { type Column, DataTable } from "@/components/shared/data-table";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { DocumentRecord } from "@/components/shared/document-record";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { PrintedBill } from "@/components/shared/printed-bill";
import { ReasonDialog } from "@/components/shared/reason-dialog";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { useDraftActions } from "@/components/shared/use-draft-actions";
import { usePrintout } from "@/components/shared/use-printout";
import { AllocationsCard } from "@/features/accounting";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { SUBTOTAL_WITH_GST } from "@/lib/amount-rows";
import { returnable } from "@/lib/amounts";
import { useUserName } from "@/lib/business";
import { NO_NUMBER } from "@/lib/documents";
import {
  NO_VALUE,
  addDecimals,
  formatDate,
  formatMoney,
  formatPercent,
  formatQuantity,
  formatTimestamp,
  formatUnitPrice,
} from "@/lib/format";
import { stateLabel } from "@/lib/gst-states";
import { useCan } from "@/lib/permissions";
import { type SaleDetails, type SaleItem, sales, salesReturns, useCancelSale, useDispatches } from "./api";
import { isExceptionalDiscount, isPositive, pendingDispatch } from "./calculation";
import { SALES_CRUMB } from "./crumbs";
import { EDIT_SALES, ENTER_DISPATCHES, ENTER_RETURNS } from "./permissions";
import { printedSale } from "./print-bill";

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** How far the goods of a line have left the shop, and what came back. */
function Progress({ item, isConfirmed }: { item: SaleItem; isConfirmed: boolean }) {
  if (!isConfirmed) return null;
  const pending = pendingDispatch(item);
  return (
    <span className="block text-xs text-muted-foreground">
      {formatQuantity(item.dispatchedQuantity)} dispatched
      {isPositive(pending) && `, ${formatQuantity(pending)} to go`}
      {isPositive(item.returnedQuantity) && (
        <span className="block">{formatQuantity(item.returnedQuantity)} returned</span>
      )}
    </span>
  );
}

function Lines({ sale }: { sale: SaleDetails }) {
  const isConfirmed = sale.status === "CONFIRMED";
  const tax = ({ cgstAmount, sgstAmount, igstAmount }: SaleItem) => addDecimals([cgstAmount, sgstAmount, igstAmount]);
  const discount = ({ lineDiscountAmount, invoiceDiscountShare }: SaleItem) =>
    addDecimals([lineDiscountAmount, invoiceDiscountShare]);
  const columns: Column<SaleItem>[] = [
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
            <span className="block truncate text-xs text-muted-foreground">
              Batch {batchNumber}
              {expiryDate && `, expires ${formatDate(expiryDate)}`}
            </span>
          )}
        </>
      ),
    },
    {
      id: "quantity",
      header: "Quantity",
      align: "right",
      cell: (item) => (
        <>
          {formatQuantity(item.quantity)} {item.unitSymbol}
          <Progress item={item} isConfirmed={isConfirmed} />
        </>
      ),
    },
    {
      id: "price",
      header: "Price",
      align: "right",
      hideBelow: "2xl",
      cell: ({ unitPrice, mrp }) => (
        <>
          {formatUnitPrice(unitPrice)}
          {mrp && <span className="block text-xs text-muted-foreground">MRP {formatUnitPrice(mrp)}</span>}
        </>
      ),
    },
    {
      id: "discount",
      header: "Discount",
      align: "right",
      hideBelow: "4xl",
      cell: (item) => (isPositive(discount(item)) ? formatMoney(discount(item)) : NO_VALUE),
    },
    {
      id: "taxable",
      header: "Taxable",
      align: "right",
      hideBelow: "5xl",
      cell: ({ taxableAmount }) => formatMoney(taxableAmount),
    },
    {
      id: "gst",
      header: "GST",
      align: "right",
      hideBelow: "3xl",
      cell: (item) => (
        <>
          {formatMoney(tax(item))}
          <span className="block text-xs text-muted-foreground">{formatPercent(item.gstRate)}</span>
        </>
      ),
    },
    { id: "total", header: "Total", align: "right", cell: ({ lineTotal }) => formatMoney(lineTotal) },
  ];
  return (
    <DetailsCard title="Products" isFlush>
      <DataTable label="Products" columns={columns} rows={sale.items} rowKey={({ id }) => id} empty={null} />
    </DetailsCard>
  );
}

function DispatchesOfSale({ sale }: { sale: SaleDetails }) {
  const { data, error, refetch } = useDispatches({ saleId: sale.id, page: 1, pageSize: 100, sortOrder: "asc" });
  if (!error && !data?.rows.length) return null;
  return (
    <DetailsCard title="Dispatches" isFlush>
      <DataTable
        label="Dispatches of this bill"
        rows={data?.rows}
        rowKey={({ id }) => id}
        error={error}
        onRetry={() => void refetch()}
        empty={null}
        columns={[
          {
            id: "number",
            header: "Dispatch",
            isFlexible: true,
            cell: ({ id, dispatchNumber }) => (
              <Link to={`/dispatches/${id}`} className="block truncate font-medium hover:underline">
                {dispatchNumber}
              </Link>
            ),
          },
          { id: "date", header: "Date", hideBelow: "sm", cell: ({ dispatchDate }) => formatDate(dispatchDate) },
          { id: "status", header: "Status", cell: ({ status }) => <StatusBadge status={status} /> },
        ]}
      />
    </DetailsCard>
  );
}

const useReturnsOfSale = (saleId: string) =>
  salesReturns.useList(
    { saleId, page: 1, pageSize: 100, sortBy: "createdAt", sortOrder: "desc" },
    { enabled: useCan()("sales-returns:view") && saleId !== "" },
  );

function ReturnsOfSale({ query }: { query: ReturnType<typeof useReturnsOfSale> }) {
  const { data, error, refetch } = query;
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
            header: "Credit note",
            isFlexible: true,
            cell: ({ id, returnNumber }) => (
              <Link to={`/sales-returns/${id}`} className="block truncate font-medium hover:underline">
                {returnNumber ?? NO_NUMBER}
              </Link>
            ),
          },
          { id: "date", header: "Date", hideBelow: "sm", cell: ({ returnDate }) => formatDate(returnDate) },
          { id: "total", header: "Credit", align: "right", cell: ({ grandTotal }) => formatMoney(grandTotal) },
          { id: "status", header: "Status", cell: ({ status }) => <StatusBadge status={status} /> },
        ]}
      />
    </DetailsCard>
  );
}

/**
 * Why the API would refuse to cancel a confirmed sale, or undefined if nothing shown here prevents it. Also the
 * API refuses it in a closed financial year.
 */
function whyNotCancel(sale: SaleDetails, hasReturn: boolean): string | undefined {
  // A confirmed return cannot be undone.
  if (sale.items.some((item) => isPositive(item.returnedQuantity))) return "Goods of it were returned.";
  if (hasReturn) return "It has a draft return, which has to be deleted first.";
  if (sale.items.some((item) => isPositive(item.dispatchedQuantity))) {
    return "Goods of it have been dispatched. Cancel the dispatches first.";
  }
  if (isPositive(sale.paidAmount) || isPositive(sale.creditedAmount)) {
    return "Payments or credits are allocated to it. They have to be released first.";
  }
  return undefined;
}

function Payment({ sale }: { sale: SaleDetails }) {
  const can = useCan();
  return (
    <dl className="mt-4 space-y-1.5 border-t pt-4 text-sm">
      <div className="flex justify-between gap-4">
        <dt className="text-muted-foreground">Payment</dt>
        <dd>
          <StatusBadge status={sale.paymentStatus} />
        </dd>
      </div>
      <Row label="Paid by receipts" value={formatMoney(sale.paidAmount)} />
      <Row label="Credited for returns" value={formatMoney(sale.creditedAmount)} />
      <Row label="Outstanding" value={formatMoney(sale.outstandingAmount)} isTotal />
      {can("customer-ledgers:view") && (
        <Link to={`/customer-ledger?customerId=${sale.customerId}`} className="block pt-1 hover:underline">
          Debtor ledger
        </Link>
      )}
    </dl>
  );
}

export function SalesBillDetailsPage() {
  const { id = "" } = useParams();
  const { data: sale, error, refetch, isFetchedAfterMount } = sales.useDetails(id, { fresh: true });
  const can = useCan();
  const nameOf = useUserName();
  const returnsQuery = useReturnsOfSale(sale?.status === "CONFIRMED" ? id : "");
  const cancel = useCancelSale();
  const [isCancelling, setIsCancelling] = useState(false);
  const { print, printout } = usePrintout();

  const percent = sale?.effectiveDiscountPercent ?? "0";
  const isExceptional = isExceptionalDiscount(percent);
  const { buttons, notice, dialogs } = useDraftActions({
    noun: "sales bill",
    document: sale,
    date: sale?.invoiceDate,
    documents: sales,
    refetch,
    checkVersion: true,
    isLoaded: isFetchedAfterMount,
    blocked:
      isExceptional && !can("sales:authorize-discount")
        ? `The discount is ${formatPercent(percent)}. Above 5%, an owner or admin has to confirm the bill.`
        : undefined,
    may: { edit: "sales:update", remove: "sales:delete-draft", confirm: "sales:confirm" },
    editNeeds: EDIT_SALES,
    listPath: "/sales-bills",
    explanation: "This is a draft. It has changed no stock, and the debtor owes nothing for it yet.",
    advice: "Check it, then confirm it.",
    summary: ({ customerName, items, grandTotal }) =>
      `${customerName}, ${plural(items.length, "product line")}, ${formatMoney(grandTotal)}`,
    consequence: (
      <>
        The goods leave stock, and the debtor owes the total.
        {isExceptional && ` You are recorded as having authorized a discount of ${formatPercent(percent)}.`}
        {sale?.gstWarnings?.map((text) => (
          <span key={text} className="my-2 block text-warning">
            {text}.
          </span>
        ))}
      </>
    ),
  });

  if (error && !sale) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!sale) return <LoadingSkeleton lines={10} />;

  const isConfirmed = sale.status === "CONFIRMED";
  const canDispatch = isConfirmed && sale.items.some((item) => isPositive(pendingDispatch(item)));
  const canReturn = isConfirmed && sale.items.some((item) => returnable(item) !== "0");
  const hasReturn = Boolean(returnsQuery.data?.rows.some(({ status }) => status !== "CANCELLED"));
  const notCancellable = isConfirmed ? whyNotCancel(sale, hasReturn) : undefined;
  // Not before it is known whether it has a return.
  const areReturnsKnown = !can("sales-returns:view") || returnsQuery.data !== undefined;
  const mayCancel = isConfirmed && can("sales:cancel") && areReturnsKnown && notCancellable === undefined;

  return (
    <>
      <PageHeader
        title={sale.invoiceNumber ?? "Draft sales bill"}
        description={`${sale.customerName} · ${formatDate(sale.invoiceDate)}`}
        parents={[SALES_CRUMB]}
        badge={
          <>
            <StatusBadge status={sale.status} />
            {sale.dispatchStatus && <StatusBadge status={sale.dispatchStatus} />}
          </>
        }
        actions={
          <>
            {buttons}
            {isConfirmed ? (
              <Button variant="outline" asChild>
                <Link to={`/sales-bills/${sale.id}/invoice`}>
                  <Printer /> Print invoice
                </Link>
              </Button>
            ) : (
              <Button variant="outline" onClick={() => print(<PrintedBill {...printedSale(sale)} />)}>
                <Printer /> Print
              </Button>
            )}
            {mayCancel && (
              <Button variant="outline" onClick={() => setIsCancelling(true)}>
                <Ban /> Cancel bill
              </Button>
            )}
            {canReturn && (
              <PermissionGuard require={ENTER_RETURNS}>
                <Button variant="outline" asChild>
                  <Link to={`/sales-returns/new?saleId=${sale.id}`}>
                    <Undo2 /> Return goods
                  </Link>
                </Button>
              </PermissionGuard>
            )}
            {canDispatch && (
              <PermissionGuard require={ENTER_DISPATCHES}>
                <Button asChild>
                  <Link to={`/dispatches/new?saleId=${sale.id}`}>
                    <PackageCheck /> Dispatch goods
                  </Link>
                </Button>
              </PermissionGuard>
            )}
          </>
        }
      />
      {notice}
      {sale.status === "CANCELLED" && (
        <Alert role="note" className="mb-4">
          <AlertDescription>
            This bill was cancelled. Its goods are back in stock, and nothing is owed for it. Its number stays used.
          </AlertDescription>
        </Alert>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <DetailsCard title="Debtor">
          <DetailsList>
            <Detail label="Name">
              <PermissionGuard require={["customers:view"]} fallback={sale.customerName}>
                <Link to={`/customers/${sale.customerId}`} className="hover:underline">
                  {sale.customerName}
                </Link>
              </PermissionGuard>
            </Detail>
            <Detail label="Phone">{sale.customerPhone ?? undefined}</Detail>
            <Detail label="GSTIN">{sale.customerGstin ?? undefined}</Detail>
            <Detail label="Place of supply">{sale.placeOfSupply ? stateLabel(sale.placeOfSupply) : undefined}</Detail>
            <Detail label="Billing address">{sale.billingAddress ?? undefined}</Detail>
            <Detail label="Delivery address">{sale.shippingAddress ?? "The billing address"}</Detail>
          </DetailsList>
        </DetailsCard>
        <DetailsCard title="Bill">
          <DetailsList>
            <Detail label="Bill date">{formatDate(sale.invoiceDate)}</Detail>
            <Detail label="Financial year">{sale.financialYear?.name}</Detail>
            <Detail label="GST">{sale.supplyType === "INTRA_STATE" ? "CGST and SGST" : "IGST"}</Detail>
            <Detail label="Prices">{sale.pricesIncludeTax ? "Include GST" : "Without GST"}</Detail>
            {sale.sellerGstin && <Detail label="Our GSTIN">{sale.sellerGstin}</Detail>}
            {isPositive(sale.effectiveDiscountPercent) && (
              <Detail label="Discount below list prices">{formatPercent(sale.effectiveDiscountPercent)}</Detail>
            )}
          </DetailsList>
        </DetailsCard>
      </div>
      <div className="mt-4">
        <Lines sale={sale} />
      </div>
      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <div className="grid gap-4">
          <DocumentRecord document={sale}>
            {sale.discountAuthorizedById && (
              <Detail label="Discount authorized by">
                {nameOf(sale.discountAuthorizedById) ?? "An owner or admin"}
              </Detail>
            )}
            {sale.cancelledAt && (
              <>
                <Detail label="Cancelled">
                  {[formatTimestamp(sale.cancelledAt), nameOf(sale.cancelledById)].filter(Boolean).join(", by ")}
                </Detail>
                <Detail label="Reason for cancelling" wide>
                  {sale.cancellationReason ?? undefined}
                </Detail>
              </>
            )}
          </DocumentRecord>
          <PermissionGuard require={["dispatches:view"]}>
            {sale.status !== "DRAFT" && <DispatchesOfSale sale={sale} />}
          </PermissionGuard>
          {isConfirmed && can("sales-returns:view") && <ReturnsOfSale query={returnsQuery} />}
          {isConfirmed && <AllocationsCard recordType="SALE" recordId={sale.id} kind="customer" />}
        </div>
        <div className="grid gap-2">
          <DetailsCard title="Amounts">
            <AmountSummary
              amounts={sale}
              splitsDiscount
              subtotalLabel={sale.pricesIncludeTax ? SUBTOTAL_WITH_GST : undefined}
            />
            {isConfirmed && <Payment sale={sale} />}
          </DetailsCard>
          {can("sales:cancel") && notCancellable && (
            <p className="text-sm text-muted-foreground">This bill cannot be cancelled. {notCancellable}</p>
          )}
        </div>
      </div>
      {dialogs}
      {printout}
      {isCancelling && (
        <ReasonDialog
          title={`Cancel ${sale.invoiceNumber}?`}
          description="The goods come back into stock and the debtor no longer owes the total. The bill stays on record, and its number is not used again."
          submitLabel="Cancel bill"
          onClose={() => setIsCancelling(false)}
          onSubmit={async (reason) => {
            await cancel.mutateAsync({ id, reason });
            setIsCancelling(false);
            toast.success("Sale cancelled");
          }}
        />
      )}
    </>
  );
}
