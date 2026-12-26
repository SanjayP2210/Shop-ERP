import { BookOpen } from "lucide-react";
import { Link, useParams } from "react-router";
import { AmountSummary, Row } from "@/components/shared/amounts";
import { type Column, DataTable } from "@/components/shared/data-table";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { DocumentRecord } from "@/components/shared/document-record";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { useDraftActions } from "@/components/shared/use-draft-actions";
import { Button } from "@/components/ui/button";
import { AllocationsCard, CreditNoteActions } from "@/features/accounting";
import { formatAmount, formatDate, formatQuantity } from "@/lib/format";
import { type ReturnItem, salesReturns } from "./api";
import { RETURNS_CRUMB } from "./crumbs";
import { EDIT_RETURNS } from "./permissions";

const amount = (
  id: string,
  header: string,
  value: (item: ReturnItem) => string,
  hideBelow?: Column<ReturnItem>["hideBelow"],
): Column<ReturnItem> => ({ id, header, align: "right", hideBelow, cell: (item) => formatAmount(value(item)) });

export function SalesReturnDetailsPage() {
  const { id = "" } = useParams();
  const { data, error, refetch, isFetchedAfterMount } = salesReturns.useDetails(id, { fresh: true });
  const { buttons, notice, dialogs } = useDraftActions({
    noun: "sales return",
    document: data,
    date: data?.returnDate,
    documents: salesReturns,
    refetch,
    checkVersion: true,
    isLoaded: isFetchedAfterMount,
    may: { edit: "sales-returns:update", remove: "sales-returns:delete-draft", confirm: "sales-returns:confirm" },
    listPath: "/sales-returns",
    editNeeds: EDIT_RETURNS,
    explanation: "This is a draft. No credit note exists, and the goods are not back in stock.",
    advice: "Check the quantities and conditions, then confirm it.",
    summary: ({ sale, items, grandTotal }) =>
      `${sale.customerName}, bill ${sale.invoiceNumber}, ` +
      `${items.length} line${items.length === 1 ? "" : "s"}, credit of ${formatAmount(grandTotal)}`,
    consequence:
      "A credit note is issued. Sellable goods go back into stock, damaged and expired ones do not become " +
      "sellable. The credit first lowers what is owed for the bill. No money is paid out.",
  });

  if (error && !data) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!data) return <LoadingSkeleton lines={10} />;

  const { sale } = data;
  const isConfirmed = data.status === "CONFIRMED";
  const columns: Column<ReturnItem>[] = [
    {
      id: "product",
      header: "Product",
      isFlexible: true,
      cell: ({ productName, productCode, batchNumber, disposition }) => (
        <>
          <span className="block truncate font-medium">{productName}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {productCode}
            {batchNumber && ` · Batch ${batchNumber}`}
          </span>
          <span className="@md:hidden">
            <StatusBadge status={disposition} />
          </span>
        </>
      ),
    },
    {
      id: "condition",
      header: "Condition",
      hideBelow: "md",
      cell: ({ disposition }) => <StatusBadge status={disposition} />,
    },
    {
      id: "quantity",
      header: "Quantity",
      align: "right",
      cell: ({ quantity, unitSymbol }) => `${formatQuantity(quantity)} ${unitSymbol}`,
    },
    {
      id: "rate",
      header: "GST",
      align: "right",
      hideBelow: "4xl",
      cell: ({ gstRate }) => `${formatQuantity(gstRate)}%`,
    },
    amount("taxable", "Taxable", (item) => item.taxableAmount, "3xl"),
    ...(data.supplyType === "INTRA_STATE"
      ? [
          amount("cgst", "CGST", (item) => item.cgstAmount, "5xl"),
          amount("sgst", "SGST", (item) => item.sgstAmount, "5xl"),
        ]
      : [amount("igst", "IGST", (item) => item.igstAmount, "5xl")]),
    amount("total", "Credit", (item) => item.lineTotal),
  ];

  return (
    <>
      <PageHeader
        title={data.returnNumber ?? "Draft sales return"}
        description={`${isConfirmed ? "Credit note · " : ""}${sale.customerName} · Bill ${sale.invoiceNumber}`}
        parents={[RETURNS_CRUMB]}
        badge={<StatusBadge status={data.status} />}
        actions={
          <>
            <PermissionGuard require={["customer-ledgers:view"]}>
              <Button variant="outline" asChild>
                <Link to={`/customer-ledger?customerId=${data.customerId}`}>
                  <BookOpen /> Customer ledger
                </Link>
              </Button>
            </PermissionGuard>
            {buttons}
          </>
        }
      />
      {notice}
      <DetailsCard title={isConfirmed ? "Credit note" : "Return"}>
        <DetailsList>
          {isConfirmed && <Detail label="Credit note number">{data.returnNumber ?? undefined}</Detail>}
          <Detail label="Original bill">
            <PermissionGuard require={["sales:view"]} fallback={sale.invoiceNumber}>
              <Link to={`/sales-bills/${data.saleId}`} className="hover:underline">
                {sale.invoiceNumber}
              </Link>
            </PermissionGuard>{" "}
            of {formatDate(sale.invoiceDate)}
          </Detail>
          <Detail label="Customer">{sale.customerName}</Detail>
          <Detail label="Customer GSTIN">{sale.customerGstin ?? undefined}</Detail>
          <Detail label="Return date">{formatDate(data.returnDate)}</Detail>
          <Detail label="Reason" wide>
            {data.reason}
          </Detail>
        </DetailsList>
      </DetailsCard>
      <div className="mt-4">
        <DetailsCard title="Goods coming back" isFlush>
          <DataTable
            label="Goods coming back"
            columns={columns}
            rows={data.items}
            rowKey={(item) => item.id}
            empty={null}
          />
        </DetailsCard>
      </div>
      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <DocumentRecord document={data} />
        <DetailsCard title="Credit">
          <AmountSummary amounts={data} />
          {isConfirmed && (
            <>
              <dl className="mt-4 space-y-1.5 border-t pt-4 text-sm">
                <Row label="Set off against this bill" value={formatAmount(data.appliedAmount)} />
                <Row label="Used for other bills" value={formatAmount(data.allocatedAmount)} />
                <Row label="Credit the customer still has" value={formatAmount(data.creditBalance)} />
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">
                No money was paid out with this return. A refund is recorded separately.
              </p>
              <CreditNoteActions
                customerId={data.customerId}
                returnId={data.id}
                number={data.returnNumber ?? "credit note"}
                available={data.creditBalance}
              />
            </>
          )}
        </DetailsCard>
      </div>
      {isConfirmed && (
        <div className="mt-4">
          <AllocationsCard recordType="SALES_RETURN" recordId={data.id} kind="customer" />
        </div>
      )}
      {dialogs}
    </>
  );
}
