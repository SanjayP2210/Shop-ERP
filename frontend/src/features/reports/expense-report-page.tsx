import { useMemo } from "react";
import { ZERO } from "@/lib/amounts";
import { formatMoney } from "@/lib/format";
import { useListParams } from "@/lib/use-list-params";
import { type ExpenseRow, useExpenses } from "./api";
import { REPORT_PAGES } from "./catalogue";
import { ColumnChart } from "./column-chart";
import { PERIOD_FILTERS, type Interval, type Period, describePeriod, keyOf, slotOf } from "./period";
import { PeriodPage } from "./period-page";
import { Figure, Figures, Panel, ReportBody, TooMany } from "./report-parts";
import { type Share, ShareTable } from "./share-table";
import { fileName, linkTo, plural } from "./texts";
import { groupBy, totalOf } from "./totals";

type View = Interval | "category" | "method";
const HEADERS: Record<View, string> = { day: "Day", month: "Month", category: "Category", method: "Payment method" };
const listOf = ({ from, to }: Period, filter: { categoryId?: string; paymentMethodId?: string } = {}) =>
  linkTo("/expenses", { status: "POSTED", dateFrom: from, dateTo: to, ...filter });

function sharesOf(view: View, period: Period, rows: readonly ExpenseRow[]): Share[] {
  const keyOfRow = ({ category, paymentMethod, expenseDate }: ExpenseRow) =>
    view === "category" ? category.id : view === "method" ? paymentMethod.id : keyOf(view, expenseDate);
  const shares = [...groupBy(rows, keyOfRow)].map(([key, group]): Share => {
    const count = plural(group.length, "expense");
    const common = { key, count: group.length, amount: totalOf(group, ({ amount }) => amount) };
    if (view === "category" || view === "method") {
      const [first] = group;
      const { name = "" } = (view === "category" ? first?.category : first?.paymentMethod) ?? {};
      const filter = view === "category" ? { categoryId: key } : { paymentMethodId: key };
      return { ...common, name, note: count, to: listOf(period, filter) };
    }
    const { name, note, days } = slotOf(view, key, period);
    return { ...common, name, note: note ? `${count}, only ${note}` : count, to: listOf(days) };
  });
  return view === "category" || view === "method"
    ? shares.sort((a, b) => b.amount.comparedTo(a.amount) || a.name.localeCompare(b.name))
    : shares.sort((a, b) => (a.key < b.key ? -1 : 1));
}

function Breakdown({
  rows,
  view,
  period,
  params,
}: {
  rows: readonly ExpenseRow[];
  view: View;
  period: Period;
  params: ReturnType<typeof useExpenseParams>;
}) {
  const shares = useMemo(() => sharesOf(view, period, rows), [view, period, rows]);
  const byKey = useMemo(() => new Map(shares.map(({ key, amount }) => [key, amount])), [shares]);
  const total = useMemo(() => totalOf(rows, ({ amount }) => amount), [rows]);
  const header = HEADERS[view];
  const title = `By ${header.toLowerCase()}`;
  return (
    <>
      {(view === "day" || view === "month") && (
        <ColumnChart
          title={`Expenses ${title.toLowerCase()}`}
          interval={view}
          period={period}
          valueOf={(key) => byKey.get(key) ?? ZERO}
        />
      )}
      <ShareTable
        title={title}
        header={header}
        amountHeader="Amount"
        countHeader="Expenses"
        rows={shares}
        total={view === "category" || view === "method" ? total : undefined}
        params={params}
        empty="No expense was paid in this period."
        fileName={fileName(["expense-report", title], period)}
      />
    </>
  );
}

function Report({ view, period, params }: { view: View; period: Period; params: ReturnType<typeof useExpenseParams> }) {
  return (
    <ReportBody report={useExpenses(period)} scope={describePeriod(period)}>
      {({ rows, count, amount }) => (
        <>
          <Figures>
            <Figure
              label="Expenses"
              value={formatMoney(amount)}
              note={`${plural(count, "expense")}, with GST`}
              to={listOf(period)}
            />
          </Figures>
          {rows ? (
            <Breakdown {...{ rows, view, period, params }} />
          ) : (
            <Panel>
              <TooMany count={count} />
            </Panel>
          )}
        </>
      )}
    </ReportBody>
  );
}

const useExpenseParams = () => useListParams({ searchable: false, filters: PERIOD_FILTERS });

export function ExpenseReportPage() {
  const params = useExpenseParams();
  return (
    <PeriodPage
      title={REPORT_PAGES.expenses.label}
      description="Recorded expenses by the day of payment. Reversed ones do not count."
      params={params}
      views={[
        { value: "category", label: "By category" },
        { value: "method", label: "By payment method" },
      ]}
    >
      {(period, view) => <Report {...{ view, period, params }} />}
    </PeriodPage>
  );
}
