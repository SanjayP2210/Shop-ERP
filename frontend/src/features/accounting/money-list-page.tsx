import { Plus } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ResourceList } from "@/components/shared/resource-list";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { useUserName } from "@/lib/business";
import { NO_VALUE, formatAmount, formatDate } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { isBusinessDate } from "@/lib/validation";
import { type Payment, type PaymentType, usePaymentMethods, usePayments } from "./api";
import { POSTING_STATUS_OPTIONS } from "./labels";
import { MONEY, PARTIES, requirementOf } from "./parties";
import { PartySelect } from "./party-select";

const FILTERS = {
  status: POSTING_STATUS_OPTIONS.map(({ value }) => value),
  customerId: null,
  supplierId: null,
  paymentMethodId: null,
  dateFrom: isBusinessDate,
  dateTo: isBusinessDate,
  order: ["asc"],
};

const DESCRIPTIONS: Record<PaymentType, string> = {
  CUSTOMER_RECEIPT: "Money that customers paid, and what of it is still an advance.",
  SUPPLIER_PAYMENT: "Money that was paid to suppliers, and what of it is still an advance.",
  CUSTOMER_REFUND: "Money that was paid back to customers.",
  SUPPLIER_REFUND: "Money that suppliers paid back.",
};

function MoneyTable({ type, addButton }: { type: PaymentType; addButton: ReactNode }) {
  const { kind, isRefund, noun, plural, title } = MONEY[type];
  const params = useListParams({ filters: FILTERS });
  const { order, ...query } = params.query;
  const payments = usePayments({ ...query, paymentType: type, sortOrder: order ? "asc" : "desc" });
  const methods = usePaymentMethods();
  const nameOf = useUserName();
  const partyFilter = `${kind}Id` as const;

  const columns: Column<Payment>[] = [
    {
      id: "party",
      header: PARTIES[kind].label,
      isFlexible: true,
      cell: ({ id, party, paymentNumber, paymentDate }) => (
        <>
          <Link to={`/payments/${id}`} className="block truncate font-medium hover:underline">
            {party.name}
          </Link>
          <span className="block truncate text-xs text-muted-foreground">
            {paymentNumber}
            <span className="@2xl:hidden"> · {formatDate(paymentDate)}</span>
          </span>
        </>
      ),
    },
    { id: "date", header: "Date", hideBelow: "2xl", cell: ({ paymentDate }) => formatDate(paymentDate) },
    { id: "method", header: "Method", hideBelow: "3xl", cell: ({ paymentMethod }) => paymentMethod.name },
    {
      id: "reference",
      header: "Reference",
      hideBelow: "5xl",
      cell: ({ referenceNumber }) => (
        <span className="block max-w-36 truncate" title={referenceNumber ?? undefined}>
          {referenceNumber ?? NO_VALUE}
        </span>
      ),
    },
    {
      id: "createdBy",
      header: "Created by",
      hideBelow: "5xl",
      cell: ({ createdById }) => nameOf(createdById) ?? NO_VALUE,
    },
    { id: "amount", header: "Amount", align: "right", cell: ({ amount }) => formatAmount(amount) },
    {
      id: "allocated",
      header: isRefund ? "Covered" : "Allocated",
      align: "right",
      hideBelow: "4xl",
      cell: ({ allocatedAmount }) => formatAmount(allocatedAmount),
    },
    {
      id: "unallocated",
      header: isRefund ? "Owed again" : "Unallocated",
      align: "right",
      hideBelow: "2xl",
      cell: ({ unallocatedAmount }) => formatAmount(unallocatedAmount),
    },
    { id: "status", header: "Status", hideBelow: "sm", cell: ({ status }) => <StatusBadge status={status} /> },
  ];

  return (
    <ResourceList
      label={title}
      searchLabel={`Search by number, reference or ${kind}`}
      params={params}
      query={payments}
      columns={columns}
      filters={
        <>
          <PermissionGuard require={[PARTIES[kind].view]}>
            <PartySelect
              kind={kind}
              noneLabel={`All ${kind}s`}
              placeholder={`All ${kind}s`}
              value={params.filters[partyFilter] ?? ""}
              onChange={(id) => params.setFilter(partyFilter, id)}
              className="w-48"
            />
          </PermissionGuard>
          <FilterDropdown
            label="Payment method"
            all="All methods"
            value={params.filters.paymentMethodId}
            onChange={(value) => params.setFilter("paymentMethodId", value)}
            options={(methods.data ?? []).map(({ id, name }) => ({ value: id, label: name }))}
          />
          <FilterDropdown
            label="Status"
            all="All statuses"
            value={params.filters.status}
            onChange={(value) => params.setFilter("status", value)}
            options={POSTING_STATUS_OPTIONS}
          />
          <FilterDropdown
            label="Order"
            all="Newest first"
            value={params.filters.order}
            onChange={(value) => params.setFilter("order", value)}
            options={[{ value: "asc", label: "Oldest first" }]}
          />
          <DateRangeFilter from={params.filters.dateFrom} to={params.filters.dateTo} onChange={params.setFilter} />
        </>
      }
      empty={
        <EmptyState title={`No ${plural} yet`} action={addButton}>
          Record a {noun} when the money has moved.
        </EmptyState>
      }
    />
  );
}

function MoneyListPage({ type }: { type: PaymentType }) {
  const { create, createNeeds, noun, title } = MONEY[type];
  const canView = useCan()("payments:view");
  const addButton = (
    <PermissionGuard require={requirementOf(createNeeds)}>
      <Button asChild>
        <Link to={create}>
          <Plus /> New {noun}
        </Link>
      </Button>
    </PermissionGuard>
  );
  return (
    <>
      <PageHeader title={title} description={DESCRIPTIONS[type]} actions={canView && addButton} />
      {canView ? (
        <MoneyTable key={type} type={type} addButton={addButton} />
      ) : (
        <div className="rounded-lg border bg-card shadow-xs">
          <EmptyState title={`You can record a ${noun}`} action={addButton}>
            Your role does not show the list of what was recorded.
          </EmptyState>
        </div>
      )}
    </>
  );
}

export const CustomerReceiptsPage = () => <MoneyListPage type="CUSTOMER_RECEIPT" />;
export const SupplierPaymentsPage = () => <MoneyListPage type="SUPPLIER_PAYMENT" />;
export const CustomerRefundsPage = () => <MoneyListPage type="CUSTOMER_REFUND" />;
export const SupplierRefundsPage = () => <MoneyListPage type="SUPPLIER_REFUND" />;
