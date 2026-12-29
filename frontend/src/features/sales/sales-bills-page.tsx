import { Eye, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { DocumentNumber } from "@/components/shared/document-number";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { RecordSelect } from "@/components/shared/record-select";
import { ResourceList } from "@/components/shared/resource-list";
import { RowActions } from "@/components/shared/row-actions";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { WhatsAppRowButton } from "@/components/shared/whatsapp-share-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { customers } from "@/features/customers";
import { useUserName } from "@/lib/business";
import { NO_VALUE, formatDate, formatMoney } from "@/lib/format";
import { useListParams } from "@/lib/use-list-params";
import { isBusinessDate } from "@/lib/validation";
import { type Sale, sales } from "./api";
import { EDIT_SALES, ENTER_SALES, SHARE_SALES } from "./permissions";
import { ShareSaleDialog } from "./share-sale-dialog";

const SORTABLE = ["createdAt", "invoiceDate", "invoiceNumber"] as const;
const STATUS_OPTIONS = [
  { value: "DRAFT", label: "Draft" },
  { value: "CONFIRMED", label: "Confirmed" },
  { value: "CANCELLED", label: "Cancelled" },
];
const PAYMENT_OPTIONS = [
  { value: "UNPAID", label: "Unpaid" },
  { value: "PARTIALLY_PAID", label: "Partly paid" },
  { value: "PAID", label: "Paid" },
];
const DISPATCH_OPTIONS = [
  { value: "PENDING", label: "Not dispatched" },
  { value: "PARTIALLY_DISPATCHED", label: "Partly dispatched" },
  { value: "FULLY_DISPATCHED", label: "Dispatched" },
];
const values = (options: readonly { value: string }[]) => options.map(({ value }) => value);
const FILTERS = {
  status: values(STATUS_OPTIONS),
  paymentStatus: values(PAYMENT_OPTIONS),
  dispatchStatus: values(DISPATCH_OPTIONS),
  customerId: null,
  dateFrom: isBusinessDate,
  dateTo: isBusinessDate,
};

const isNotZero = (value: string) => /[1-9]/.test(value);
const Note = ({ children }: { children: string }) => (
  <span className="block text-xs text-muted-foreground">{children}</span>
);

export function SalesBillsPage() {
  const params = useListParams({ sortable: SORTABLE, defaultOrder: "desc", filters: FILTERS });
  const { status, paymentStatus } = params.filters;
  const query = sales.useList({
    ...params.query,
    // Nothing is owed for a draft, but the API would list it as unpaid.
    status: status ?? (paymentStatus && "CONFIRMED"),
  });
  const nameOf = useUserName();
  const [shared, setShared] = useState<Sale>();

  const columns: Column<Sale, (typeof SORTABLE)[number]>[] = [
    {
      id: "bill",
      header: "Bill",
      sort: "invoiceNumber",
      isFlexible: true,
      cell: ({ id, customerName, invoiceNumber, invoiceDate }) => (
        <>
          <Link to={`/sales-bills/${id}`} className="block truncate font-medium text-foreground hover:underline">
            {customerName}
          </Link>
          <DocumentNumber number={invoiceNumber} date={invoiceDate} />
        </>
      ),
    },
    {
      id: "date",
      header: "Date",
      sort: "invoiceDate",
      hideBelow: "2xl",
      cell: ({ invoiceDate }) => formatDate(invoiceDate),
    },
    {
      id: "taxable",
      header: "Taxable",
      align: "right",
      hideBelow: "5xl",
      cell: ({ taxableAmount, discountAmount }) => (
        <>
          {formatMoney(taxableAmount)}
          {isNotZero(discountAmount) && <Note>{`Discount ${formatMoney(discountAmount)}`}</Note>}
        </>
      ),
    },
    { id: "gst", header: "GST", align: "right", hideBelow: "5xl", cell: ({ totalTax }) => formatMoney(totalTax) },
    {
      id: "total",
      header: "Total",
      align: "right",
      cell: ({ grandTotal, roundOff }) => (
        <>
          {formatMoney(grandTotal)}
          {isNotZero(roundOff) && (
            <span className="hidden @5xl:block">
              <Note>{`Round-off ${formatMoney(roundOff)}`}</Note>
            </span>
          )}
        </>
      ),
    },
    {
      id: "outstanding",
      header: "Outstanding",
      align: "right",
      hideBelow: "4xl",
      cell: ({ status, outstandingAmount, paidAmount }) =>
        status === "CONFIRMED" ? (
          <>
            {formatMoney(outstandingAmount)}
            {isNotZero(paidAmount) && <Note>{`Paid ${formatMoney(paidAmount)}`}</Note>}
          </>
        ) : (
          NO_VALUE
        ),
    },
    {
      id: "payment",
      header: "Payment",
      hideBelow: "4xl",
      cell: ({ status, paymentStatus }) => (status === "CONFIRMED" ? <StatusBadge status={paymentStatus} /> : NO_VALUE),
    },
    {
      id: "dispatch",
      header: "Dispatch",
      hideBelow: "3xl",
      cell: ({ dispatchStatus }) => (dispatchStatus ? <StatusBadge status={dispatchStatus} /> : NO_VALUE),
    },
    {
      id: "status",
      header: "Status",
      hideBelow: "sm",
      cell: ({ status, createdById }) => {
        const creator = nameOf(createdById);
        return (
          <>
            <StatusBadge status={status} />
            {creator && (
              <span className="hidden max-w-28 truncate text-xs text-muted-foreground @5xl:block">by {creator}</span>
            )}
          </>
        );
      },
    },
    {
      id: "actions",
      header: "Actions",
      hideHeader: true,
      align: "right",
      cell: (sale) => {
        const { id, status, invoiceNumber, customerName } = sale;
        return (
          <div className="flex justify-end">
            {status === "CONFIRMED" && invoiceNumber && (
              <PermissionGuard require={SHARE_SALES}>
                <WhatsAppRowButton name={invoiceNumber} onClick={() => setShared(sale)} />
              </PermissionGuard>
            )}
            <RowActions name={invoiceNumber ?? `draft for ${customerName}`}>
              <DropdownMenuItem asChild>
                <Link to={`/sales-bills/${id}`}>
                  <Eye /> View
                </Link>
              </DropdownMenuItem>
              {status === "DRAFT" && (
                <PermissionGuard require={EDIT_SALES}>
                  <DropdownMenuItem asChild>
                    <Link to={`/sales-bills/${id}/edit`}>
                      <Pencil /> Edit
                    </Link>
                  </DropdownMenuItem>
                </PermissionGuard>
              )}
            </RowActions>
          </div>
        );
      },
    },
  ];

  const addButton = (
    <PermissionGuard require={ENTER_SALES}>
      <Button asChild>
        <Link to="/sales-bills/new">
          <Plus /> New sales bill
        </Link>
      </Button>
    </PermissionGuard>
  );

  return (
    <>
      <PageHeader
        title="Sales bills"
        description="Invoices to customers. Confirming one takes its goods out of stock."
        actions={addButton}
      />
      <ResourceList
        label="Sales bills"
        searchLabel="Search by bill number or customer"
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
              options={STATUS_OPTIONS}
            />
            <FilterDropdown
              label="Payment"
              all="All payments"
              value={params.filters.paymentStatus}
              onChange={(value) => params.setFilter("paymentStatus", value)}
              options={PAYMENT_OPTIONS}
            />
            <FilterDropdown
              label="Dispatch"
              all="All dispatches"
              value={params.filters.dispatchStatus}
              onChange={(value) => params.setFilter("dispatchStatus", value)}
              options={DISPATCH_OPTIONS}
            />
            <PermissionGuard require={["customers:view"]}>
              <RecordSelect
                resource={customers}
                label="Customer"
                noneLabel="All customers"
                placeholder="All customers"
                value={params.filters.customerId ?? ""}
                onChange={(id) => params.setFilter("customerId", id)}
                className="w-48"
              />
            </PermissionGuard>
            <DateRangeFilter from={params.filters.dateFrom} to={params.filters.dateTo} onChange={params.setFilter} />
          </>
        }
        empty={
          <EmptyState title="No sales bills yet" action={addButton}>
            Bill a customer to sell goods.
          </EmptyState>
        }
      />
      {shared && <ShareSaleDialog sale={shared} onClose={() => setShared(undefined)} />}
    </>
  );
}
