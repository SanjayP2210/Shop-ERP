import { Eye, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { cn } from "cn";
import type { Column } from "@/components/shared/data-table";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { DocumentNumber } from "@/components/shared/document-number";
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
import { customers } from "@/features/customers";
import { useUserName } from "@/lib/business";
import { NO_VALUE, formatDate, formatMoney } from "@/lib/format";
import { useAllowed } from "@/lib/permissions";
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
  const { status, paymentStatus, customerId, dateFrom, dateTo } = params.filters;
  const query = sales.useList({
    ...params.query,
    // Nothing is owed for a draft, but the API would list it as unpaid.
    status: status ?? (paymentStatus && "CONFIRMED"),
  });
  const nameOf = useUserName();
  const mayEdit = useAllowed(EDIT_SALES);
  const [shared, setShared] = useState<Sale>();

  const columns: Column<Sale, (typeof SORTABLE)[number]>[] = [
    {
      id: "bill",
      header: "Bill",
      sort: "invoiceNumber",
      isFlexible: true,
      cell: ({ id, customerName, invoiceNumber, invoiceDate }) => (
        <>
          <RowLink to={`/sales-bills/${id}`}>{customerName}</RowLink>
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
      hideBelow: "6xl",
      cell: ({ taxableAmount, discountAmount }) => (
        <>
          {formatMoney(taxableAmount)}
          {isNotZero(discountAmount) && <Note>{`Discount ${formatMoney(discountAmount)}`}</Note>}
        </>
      ),
    },
    {
      id: "total",
      header: "Bill amount",
      align: "right",
      cell: ({ grandTotal, totalTax, roundOff }) => (
        <>
          <span className="font-semibold">{formatMoney(grandTotal)}</span>
          <span className="hidden @3xl:block">
            <Note>{`GST ${formatMoney(totalTax)}`}</Note>
          </span>
          {isNotZero(roundOff) && (
            <span className="hidden @6xl:block">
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
            <span className={cn(isNotZero(outstandingAmount) ? "font-semibold" : "text-muted-foreground")}>
              {formatMoney(outstandingAmount)}
            </span>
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
              <span className="hidden max-w-28 truncate text-xs text-muted-foreground @6xl:block">by {creator}</span>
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
            <RowActions
              name={invoiceNumber ?? `draft for ${customerName}`}
              viewOnly={status === "DRAFT" && mayEdit ? undefined : `/sales-bills/${id}`}
            >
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
        description="What was sold, what is paid and what still has to leave the shop. Confirming a bill takes its goods out of stock."
        actions={addButton}
      />
      <SummaryFilters label="Sales bills by state">
        <SummaryFilter label="All bills" path="/sales" filters={{}} params={params} />
        <SummaryFilter
          label="Unpaid"
          tone="bad"
          path="/sales"
          // Nothing is owed for a draft, but the API would count it as unpaid.
          filters={{ status: "CONFIRMED", paymentStatus: "UNPAID" }}
          params={params}
        />
        <SummaryFilter
          label="Partly paid"
          tone="warning"
          path="/sales"
          filters={{ status: "CONFIRMED", paymentStatus: "PARTIALLY_PAID" }}
          params={params}
        />
        <SummaryFilter
          label="Not dispatched"
          tone="info"
          path="/sales"
          filters={{ status: "CONFIRMED", dispatchStatus: "PENDING" }}
          params={params}
        />
      </SummaryFilters>
      <ResourceList
        label="Sales bills"
        searchLabel="Search by bill number or debtor"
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
          </>
        }
        moreFilters={{
          active: [customerId, dateFrom, dateTo].filter(Boolean).length,
          children: (
            <>
              <PermissionGuard require={["customers:view"]}>
                <RecordSelect
                  resource={customers}
                  label="Debtor"
                  noneLabel="All debtors"
                  placeholder="All debtors"
                  value={customerId ?? ""}
                  onChange={(id) => params.setFilter("customerId", id)}
                  className="w-48"
                />
              </PermissionGuard>
              <DateRangeFilter from={dateFrom} to={dateTo} onChange={params.setFilter} />
            </>
          ),
        }}
        empty={
          <EmptyState title="No sales bills yet" action={addButton}>
            Bill a debtor to sell goods.
          </EmptyState>
        }
      />
      {shared && <ShareSaleDialog sale={shared} onClose={() => setShared(undefined)} />}
    </>
  );
}
