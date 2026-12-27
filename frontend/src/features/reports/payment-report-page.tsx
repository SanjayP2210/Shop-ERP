import type { Decimal } from "decimal.js";
import { useMemo } from "react";
import type { Column } from "@/components/shared/data-table";
import { MONEY, PAYMENT_TYPES, type PaymentType } from "@/features/accounting";
import { ZERO } from "@/lib/amounts";
import { NO_VALUE } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { type PaymentRow, payments, useReport } from "./api";
import { REPORT_PAGES } from "./catalogue";
import { ColumnChart } from "./column-chart";
import type { CsvColumn } from "./csv";
import { PERIOD_FILTERS, type Interval, type Period, describePeriod, keyOf, slotOf } from "./period";
import { PeriodPage } from "./period-page";
import { Amounts, Figure, Figures, Notice, ReportBody, ReportTable, Small } from "./report-parts";
import { fileName, linkTo, money, plural } from "./texts";
import { groupBy, totalOf } from "./totals";

type View = Interval | "method" | "account";
const HEADERS: Record<View, string> = { day: "Day", month: "Month", method: "Payment method", account: "Account" };

/** The sum of each type. Undefined for money of suppliers, for users who may not see it. */
type Sums = Record<PaymentType, { count: number; amount: Decimal | undefined }>;

function sumsOf(rows: readonly PaymentRow[]): Sums {
  const byType = groupBy(rows, ({ paymentType }) => paymentType);
  const sum = (type: PaymentType) => {
    const group = byType.get(type) ?? [];
    const amounts = group.flatMap(({ amount }) => (amount === undefined ? [] : [amount]));
    return {
      count: group.length,
      amount: amounts.length < group.length ? undefined : totalOf(amounts, (each) => each),
    };
  };
  return {
    CUSTOMER_RECEIPT: sum("CUSTOMER_RECEIPT"),
    SUPPLIER_PAYMENT: sum("SUPPLIER_PAYMENT"),
    CUSTOMER_REFUND: sum("CUSTOMER_REFUND"),
    SUPPLIER_REFUND: sum("SUPPLIER_REFUND"),
  };
}

interface Group {
  key: string;
  name: string;
  note?: string;
  sums: Sums;
}

function groupsOf(view: View, period: Period, rows: readonly PaymentRow[]): Group[] {
  const named = ({ paymentMethod, financialAccount }: PaymentRow) =>
    view === "method" ? paymentMethod : (financialAccount ?? { id: "", name: "No account" });
  const isOverTime = view === "day" || view === "month";
  const groups = groupBy(rows, (row) => (isOverTime ? keyOf(view, row.paymentDate) : named(row).id));
  return [...groups]
    .map(([key, group]): Group => {
      const [first] = group;
      const label = isOverTime ? slotOf(view, key, period) : { name: first ? named(first).name : "" };
      return { ...label, key, sums: sumsOf(group) };
    })
    .sort((a, b) => (isOverTime ? (a.key < b.key ? -1 : 1) : a.name.localeCompare(b.name)));
}

const show = (amount: Decimal | undefined) => (amount === undefined ? NO_VALUE : money(amount));
/** The width below which a type has no column, and is under the name of the row instead. */
const HIDE_BELOW = {
  CUSTOMER_RECEIPT: undefined,
  SUPPLIER_PAYMENT: "md",
  CUSTOMER_REFUND: "3xl",
  SUPPLIER_REFUND: "3xl",
} as const;
const HIDDEN_FROM = { md: "@md:hidden", "3xl": "@3xl:hidden" };

const COLUMNS: Column<Group>[] = [
  {
    id: "name",
    header: "",
    isFlexible: true,
    cell: ({ name, note, sums }) => (
      <>
        <span className="block truncate font-medium">{name}</span>
        {note && <Small>Only {note}</Small>}
        {PAYMENT_TYPES.map((type) => {
          const below = HIDE_BELOW[type];
          return (
            below &&
            sums[type].count > 0 && (
              <Amounts key={type} className={HIDDEN_FROM[below]} of={[[MONEY[type].title, show(sums[type].amount)]]} />
            )
          );
        })}
      </>
    ),
  },
  ...PAYMENT_TYPES.map((type): Column<Group> => ({
    id: type,
    header: MONEY[type].title,
    align: "right",
    hideBelow: HIDE_BELOW[type],
    cell: ({ sums }) => show(sums[type].amount),
  })),
];

function Payments({
  rows,
  view,
  period,
  params,
}: {
  rows: readonly PaymentRow[];
  view: View;
  period: Period;
  params: ReturnType<typeof usePaymentParams>;
}) {
  const mayViewCost = useCan()("inventory:view-cost");
  const sums = useMemo(() => sumsOf(rows), [rows]);
  const groups = useMemo(() => groupsOf(view, period, rows), [view, period, rows]);
  const byKey = useMemo(() => new Map(groups.map((group) => [group.key, group.sums])), [groups]);
  const header = HEADERS[view];
  const title = `By ${header.toLowerCase()}`;
  const csv: CsvColumn<Group>[] = [
    { header, value: ({ key, name }) => (view === "day" || view === "month" ? key : name) },
    ...PAYMENT_TYPES.flatMap((type): CsvColumn<Group>[] => [
      { header: `Number of ${MONEY[type].plural}`, value: ({ sums }) => sums[type].count },
      { header: MONEY[type].title, value: ({ sums }) => sums[type].amount?.toFixed(2) },
    ]),
  ];
  return (
    <>
      {!mayViewCost && <Notice>Your role does not show what suppliers are paid, so those amounts are missing.</Notice>}
      <Figures>
        {PAYMENT_TYPES.map((type) => (
          <Figure
            key={type}
            label={MONEY[type].title}
            value={mayViewCost || MONEY[type].kind === "customer" ? show(sums[type].amount) : NO_VALUE}
            note={plural(sums[type].count, MONEY[type].noun)}
            to={linkTo(MONEY[type].list, { status: "POSTED", dateFrom: period.from, dateTo: period.to })}
          />
        ))}
      </Figures>
      {(view === "day" || view === "month") && (
        <ColumnChart
          title={`Customer receipts ${title.toLowerCase()}`}
          interval={view}
          period={period}
          valueOf={(key) => byKey.get(key)?.CUSTOMER_RECEIPT.amount ?? ZERO}
        />
      )}
      <ReportTable
        title={title}
        columns={COLUMNS.map((column) => (column.id === "name" ? { ...column, header } : column))}
        rows={groups}
        rowKey={({ key }) => key}
        params={params}
        empty="No money of a customer or supplier was recorded in this period."
        file={{ name: fileName(["payment-report", title], period), columns: csv }}
      />
    </>
  );
}

function Report({ period, ...shown }: Omit<Parameters<typeof Payments>[0], "rows">) {
  return (
    <ReportBody report={useReport({ rows: payments(period) })} scope={describePeriod(period)}>
      {({ rows }) => <Payments rows={rows} period={period} {...shown} />}
    </ReportBody>
  );
}

const usePaymentParams = () => useListParams({ searchable: false, filters: PERIOD_FILTERS });

export function PaymentReportPage() {
  const params = usePaymentParams();
  return (
    <PeriodPage
      title={REPORT_PAGES.payments.label}
      description="Money of customers and suppliers. Reversed payments do not count, and expenses have their own report."
      params={params}
      views={[
        { value: "method", label: "By payment method" },
        { value: "account", label: "By account" },
      ]}
    >
      {(period, view) => <Report {...{ view, period, params }} />}
    </PeriodPage>
  );
}
