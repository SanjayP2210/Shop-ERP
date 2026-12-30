import { Plus } from "lucide-react";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { RecordNumber } from "@/components/shared/document-number";
import { POSTING_FILTERS } from "@/components/shared/options";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { PostingFilters } from "@/components/shared/posting-filters";
import { ResourceList } from "@/components/shared/resource-list";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { AccountFilter, usePaymentMethods } from "@/features/cash-bank";
import { useUserName } from "@/lib/business";
import { NO_VALUE, addDecimals, formatDate, formatMoney } from "@/lib/format";
import { VIEW_ACCOUNTS, useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { type Expense, totalAmount, useExpenseCategories, useExpenses } from "./api";

const FILTERS = {
  ...POSTING_FILTERS,
  /** Which date the period is about. The day of payment, if missing. */
  dateOf: ["bill"],
  categoryId: null,
  paymentMethodId: null,
  financialAccountId: null,
};

const newButton = (
  <PermissionGuard require={["expenses:create"]}>
    <Button asChild>
      <Link to="/expenses/new">
        <Plus /> New expense
      </Link>
    </Button>
  </PermissionGuard>
);

/** Two short lines in one column. */
function Lines({ first, second }: { first: string | null; second: string | null }) {
  return (
    <span className="block max-w-44">
      <span className="block truncate">{first ?? NO_VALUE}</span>
      {second && <span className="block truncate text-xs text-muted-foreground">{second}</span>}
    </span>
  );
}

function ExpenseTable() {
  const params = useListParams({ filters: FILTERS });
  const { page, pageSize, search, filters } = params;
  const { order, dateOf, dateFrom, dateTo, ...query } = filters;
  const isBillDate = dateOf === "bill";
  const expenses = useExpenses({
    page,
    pageSize,
    search,
    ...query,
    ...(isBillDate
      ? { billDateFrom: dateFrom, billDateTo: dateTo }
      : { expenseDateFrom: dateFrom, expenseDateTo: dateTo }),
    sortBy: isBillDate ? "billDate" : "expenseDate",
    sortOrder: order ? "asc" : "desc",
  });
  const categories = useExpenseCategories();
  const methods = usePaymentMethods();
  const nameOf = useUserName();
  const total = totalAmount(expenses.data);

  const columns: Column<Expense>[] = [
    {
      id: "expense",
      header: "Expense",
      isFlexible: true,
      cell: ({ id, category, expenseNumber, expenseDate, payeeName, description, status }) => (
        <>
          <Link to={`/expenses/${id}`} className="block truncate font-medium hover:underline">
            {category.name}
          </Link>
          <RecordNumber number={expenseNumber} date={expenseDate} status={status}>
            <span className="@3xl:hidden">{(payeeName ?? description) && ` · ${payeeName ?? description}`}</span>
          </RecordNumber>
        </>
      ),
    },
    {
      id: "date",
      header: "Paid on",
      hideBelow: "2xl",
      cell: ({ expenseDate, billDate }) => (
        <Lines first={formatDate(expenseDate)} second={billDate && `Bill ${formatDate(billDate)}`} />
      ),
    },
    {
      id: "payee",
      header: "Paid to",
      hideBelow: "3xl",
      cell: ({ payeeName, description }) => <Lines first={payeeName} second={description} />,
    },
    {
      id: "method",
      header: "Paid by",
      hideBelow: "4xl",
      cell: ({ paymentMethod, financialAccount }) => (
        <Lines first={paymentMethod.name} second={financialAccount.name} />
      ),
    },
    {
      id: "createdBy",
      header: "Created by",
      hideBelow: "5xl",
      cell: ({ createdById }) => <Lines first={nameOf(createdById) ?? null} second={null} />,
    },
    {
      id: "gst",
      header: "Taxable and GST",
      align: "right",
      hideBelow: "5xl",
      cell: ({ taxableAmount, cgstAmount, sgstAmount, igstAmount, roundOff }) =>
        taxableAmount === null ? (
          <span className="text-muted-foreground">No GST</span>
        ) : (
          <>
            {formatMoney(taxableAmount)}
            <span className="block text-xs text-muted-foreground">
              GST {formatMoney(addDecimals([cgstAmount ?? "0", sgstAmount ?? "0", igstAmount ?? "0"]))}
              {roundOff && /[1-9]/.test(roundOff) && `, round-off ${formatMoney(roundOff)}`}
            </span>
          </>
        ),
    },
    { id: "amount", header: "Amount", align: "right", cell: ({ amount }) => formatMoney(amount) },
    { id: "status", header: "Status", hideBelow: "sm", cell: ({ status }) => <StatusBadge status={status} /> },
  ];

  const toOptions = (records: readonly { id: string; name: string }[] | undefined) =>
    (records ?? []).map(({ id, name }) => ({ value: id, label: name }));
  return (
    <>
      {total !== undefined && !expenses.error && (
        <p className="mb-4 text-sm" aria-live="polite">
          {params.isFiltered ? "Total of the expenses found: " : "Total of all expenses: "}
          <strong className="text-base tabular-nums">{formatMoney(total)}</strong>
          <span className="text-muted-foreground"> without reversed ones</span>
        </p>
      )}
      <ResourceList
        label="Expenses"
        searchLabel="Search by payee, bill or description"
        params={params}
        query={expenses}
        columns={columns}
        filters={
          <>
            <FilterDropdown
              label="Category"
              all="All categories"
              value={filters.categoryId}
              onChange={(value) => params.setFilter("categoryId", value)}
              options={toOptions(categories.data)}
            />
            <FilterDropdown
              label="Payment method"
              all="All methods"
              value={filters.paymentMethodId}
              onChange={(value) => params.setFilter("paymentMethodId", value)}
              options={toOptions(methods.data)}
            />
            <PermissionGuard require={VIEW_ACCOUNTS}>
              <AccountFilter
                value={filters.financialAccountId}
                onChange={(id) => params.setFilter("financialAccountId", id)}
              />
            </PermissionGuard>
            <FilterDropdown
              label="Dates"
              all="By date of payment"
              value={dateOf}
              onChange={(value) => params.setFilter("dateOf", value)}
              options={[{ value: "bill", label: "By date of the bill" }]}
            />
            <PostingFilters params={params} />
          </>
        }
        empty={
          <EmptyState title="No expenses yet" action={newButton}>
            Record rent, electricity and everything else that is not goods when it is paid.
          </EmptyState>
        }
      />
    </>
  );
}

export function ExpensesPage() {
  const mayView = useCan()("expenses:view");
  return (
    <>
      <PageHeader
        title="Expenses"
        description="What the business has paid besides goods. Goods are recorded as purchase bills and creditor payments."
        actions={mayView && newButton}
      />
      {mayView ? (
        <ExpenseTable />
      ) : (
        <div className="rounded-lg border bg-card shadow-xs">
          <EmptyState title="You can record an expense" action={newButton}>
            Your role does not show the list of what was recorded.
          </EmptyState>
        </div>
      )}
    </>
  );
}
