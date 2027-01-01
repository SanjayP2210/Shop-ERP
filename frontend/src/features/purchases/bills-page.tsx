import { Eye, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { DocumentNumber } from "@/components/shared/document-number";
import { DOCUMENT_STATUS_OPTIONS } from "@/components/shared/options";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { RecordSelect } from "@/components/shared/record-select";
import { ResourceList } from "@/components/shared/resource-list";
import { RowActions } from "@/components/shared/row-actions";
import { RowLink } from "@/components/shared/row-link";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { SummaryFilter, SummaryFilters } from "@/components/shared/summary-filters";
import { WhatsAppRowButton } from "@/components/shared/whatsapp-share-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { suppliers } from "@/features/suppliers";
import { NO_VALUE, formatAmount, formatDate } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { isBusinessDate } from "@/lib/validation";
import { type Bill, bills } from "./api";
import { ENTER_BILLS, SHARE_BILLS } from "./permissions";
import { SharePurchaseBillDialog } from "./share-bill-dialog";

const SORTABLE = ["createdAt", "purchaseDate", "invoiceDate"] as const;
const PAYMENT_OPTIONS = [
  { value: "UNPAID", label: "Unpaid" },
  { value: "PARTIALLY_PAID", label: "Partly paid" },
  { value: "PAID", label: "Paid" },
];
const FILTERS = {
  status: DOCUMENT_STATUS_OPTIONS.map(({ value }) => value),
  paymentStatus: PAYMENT_OPTIONS.map(({ value }) => value),
  supplierId: null,
  dateFrom: isBusinessDate,
  dateTo: isBusinessDate,
};

export function PurchaseBillsPage() {
  const params = useListParams({ sortable: SORTABLE, defaultOrder: "desc", filters: FILTERS });
  const { status, paymentStatus, supplierId, dateFrom, dateTo } = params.filters;
  const query = bills.useList({
    ...params.query,
    // Nothing is owed for a draft, but the API would list it as unpaid.
    status: status ?? (paymentStatus && "CONFIRMED"),
  });
  const can = useCan();
  const [shared, setShared] = useState<Bill>();

  const columns: Column<Bill, (typeof SORTABLE)[number]>[] = [
    {
      id: "supplier",
      header: "Creditor",
      isFlexible: true,
      cell: ({ id, supplierName, purchaseNumber, purchaseDate }) => (
        <>
          <RowLink to={`/purchase-bills/${id}`}>{supplierName}</RowLink>
          <DocumentNumber number={purchaseNumber} date={purchaseDate} />
        </>
      ),
    },
    {
      id: "invoice",
      header: "Creditor invoice",
      hideBelow: "3xl",
      cell: ({ supplierInvoiceNumber }) => <span className="block max-w-40 truncate">{supplierInvoiceNumber}</span>,
    },
    {
      id: "invoiceDate",
      header: "Bill date",
      sort: "invoiceDate",
      hideBelow: "6xl",
      cell: ({ invoiceDate, modifiedBillDate }) => (
        <>
          {formatDate(invoiceDate)}
          {modifiedBillDate && (
            <span className="block text-xs text-muted-foreground">Modified {formatDate(modifiedBillDate)}</span>
          )}
        </>
      ),
    },
    {
      id: "purchaseDate",
      header: "Purchase date",
      sort: "purchaseDate",
      hideBelow: "2xl",
      cell: ({ purchaseDate }) => formatDate(purchaseDate),
    },
  ];
  if (can("inventory:view-cost")) {
    columns.push(
      {
        id: "taxable",
        header: "Taxable",
        align: "right",
        hideBelow: "6xl",
        cell: ({ taxableAmount }) => formatAmount(taxableAmount),
      },
      {
        id: "total",
        header: "Bill amount",
        align: "right",
        cell: ({ grandTotal, totalTax }) => (
          <>
            <span className="font-semibold">{formatAmount(grandTotal)}</span>
            <span className="hidden text-xs text-muted-foreground @3xl:block">GST {formatAmount(totalTax)}</span>
          </>
        ),
      },
      {
        id: "outstanding",
        header: "Outstanding",
        align: "right",
        hideBelow: "4xl",
        cell: ({ status, outstandingAmount }) => (status === "CONFIRMED" ? formatAmount(outstandingAmount) : NO_VALUE),
      },
    );
  }
  columns.push(
    {
      id: "payment",
      header: "Payment",
      hideBelow: "4xl",
      // Nothing is owed for a draft.
      cell: ({ status, paymentStatus }) => (status === "CONFIRMED" ? <StatusBadge status={paymentStatus} /> : NO_VALUE),
    },
    { id: "status", header: "Status", hideBelow: "sm", cell: ({ status }) => <StatusBadge status={status} /> },
    {
      id: "actions",
      header: "Actions",
      hideHeader: true,
      align: "right",
      cell: (bill) => {
        const { id, status, purchaseNumber, supplierInvoiceNumber } = bill;
        return (
          <div className="flex justify-end">
            {status === "CONFIRMED" && purchaseNumber && can(...SHARE_BILLS) && (
              <WhatsAppRowButton name={purchaseNumber} onClick={() => setShared(bill)} />
            )}
            <RowActions
              name={purchaseNumber ?? `invoice ${supplierInvoiceNumber}`}
              viewOnly={status === "DRAFT" && can("purchases:update") ? undefined : `/purchase-bills/${id}`}
            >
              <DropdownMenuItem asChild>
                <Link to={`/purchase-bills/${id}`}>
                  <Eye /> View
                </Link>
              </DropdownMenuItem>
              {status === "DRAFT" && can("purchases:update") && (
                <DropdownMenuItem asChild>
                  <Link to={`/purchase-bills/${id}/edit`}>
                    <Pencil /> Edit
                  </Link>
                </DropdownMenuItem>
              )}
            </RowActions>
          </div>
        );
      },
    },
  );

  const addButton = (
    <PermissionGuard require={ENTER_BILLS}>
      <Button asChild>
        <Link to="/purchase-bills/new">
          <Plus /> New purchase bill
        </Link>
      </Button>
    </PermissionGuard>
  );

  return (
    <>
      <PageHeader
        title="Purchase bills"
        description="Invoices of creditors. Confirming one brings its goods into stock."
        actions={addButton}
      />
      <SummaryFilters label="Purchase bills by state">
        <SummaryFilter label="All bills" path="/purchase-bills" filters={{}} params={params} />
        <SummaryFilter label="Drafts" path="/purchase-bills" filters={{ status: "DRAFT" }} params={params} />
        <SummaryFilter
          label="Unpaid"
          tone="bad"
          path="/purchase-bills"
          // Nothing is owed for a draft, but the API would count it as unpaid.
          filters={{ status: "CONFIRMED", paymentStatus: "UNPAID" }}
          params={params}
        />
        <SummaryFilter
          label="Partly paid"
          tone="warning"
          path="/purchase-bills"
          filters={{ status: "CONFIRMED", paymentStatus: "PARTIALLY_PAID" }}
          params={params}
        />
      </SummaryFilters>
      <ResourceList
        label="Purchase bills"
        searchLabel="Search by number, invoice or creditor"
        params={params}
        query={query}
        columns={columns}
        filters={
          <>
            <FilterDropdown
              label="Status"
              all="All statuses"
              value={params.filters.status}
              onChange={(value) => params.setFilter("status", value)}
              options={DOCUMENT_STATUS_OPTIONS}
            />
            <FilterDropdown
              label="Payment"
              all="All payments"
              value={params.filters.paymentStatus}
              onChange={(value) => params.setFilter("paymentStatus", value)}
              options={PAYMENT_OPTIONS}
            />
          </>
        }
        moreFilters={{
          active: [supplierId, dateFrom, dateTo].filter(Boolean).length,
          children: (
            <>
              <PermissionGuard require={["suppliers:view"]}>
                <RecordSelect
                  resource={suppliers}
                  label="Creditor"
                  noneLabel="All creditors"
                  placeholder="All creditors"
                  value={supplierId ?? ""}
                  onChange={(id) => params.setFilter("supplierId", id)}
                  className="w-48"
                />
              </PermissionGuard>
              <DateRangeFilter from={dateFrom} to={dateTo} onChange={params.setFilter} />
            </>
          ),
        }}
        empty={
          <EmptyState title="No purchase bills yet" action={addButton}>
            Enter the invoice of a creditor to bring goods into stock.
          </EmptyState>
        }
      />
      {shared && <SharePurchaseBillDialog bill={shared} onClose={() => setShared(undefined)} />}
    </>
  );
}
