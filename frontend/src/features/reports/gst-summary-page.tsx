import { cn } from "cn";
import type { Decimal } from "decimal.js";
import { useMemo } from "react";
import type { Column } from "@/components/shared/data-table";
import { useCan, useMembership } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import {
  type Entry,
  type ExpenseRow,
  billedExpenses,
  purchaseBills,
  purchaseReturns,
  salesBills,
  salesReturns,
  useReport,
} from "./api";
import { REPORT_PAGES } from "./catalogue";
import { CorrectedBills } from "./corrected-bills";
import { PERIOD_FILTERS, type Period, describePeriod } from "./period";
import { PeriodPage } from "./period-page";
import { Amounts, Figure, Figures, Notice, ReportBody, ReportTable, Small } from "./report-parts";
import { correctedText, fileName, money, plural } from "./texts";
import { totalOf } from "./totals";

interface Tax {
  taxable: Decimal;
  cgst: Decimal;
  sgst: Decimal;
  igst: Decimal;
  total: Decimal;
}
type Taxed = Pick<ExpenseRow, "taxableAmount" | "cgstAmount" | "sgstAmount" | "igstAmount">;

/** The GST of some documents, less that of their returns. */
function taxOf(documents: readonly Taxed[], returns: readonly Taxed[] = []): Tax {
  const of = (name: keyof Taxed) =>
    totalOf(documents, (row) => row[name] ?? "0").minus(totalOf(returns, (row) => row[name] ?? "0"));
  const [cgst, sgst, igst] = [of("cgstAmount"), of("sgstAmount"), of("igstAmount")];
  return { taxable: of("taxableAmount"), cgst, sgst, igst, total: cgst.plus(sgst).plus(igst) };
}

interface Line extends Tax {
  name: string;
  /** Undefined for what is left after returns. */
  count?: number;
}

/** @param returns Undefined if the user may not see them. What is left after them is then not known. */
function linesOf(
  names: { bills: string; returns: string; net: string },
  bills: readonly Entry[],
  returns: readonly Entry[] | undefined,
): Line[] {
  const billed = { name: names.bills, count: bills.length, ...taxOf(bills) };
  if (!returns) return [billed];
  return [
    billed,
    { name: names.returns, count: returns.length, ...taxOf([], returns) },
    { name: names.net, ...taxOf(bills, returns) },
  ];
}

const amount = (name: keyof Tax) => (line: Line) => (
  <span className={cn(line.count === undefined && "font-semibold")}>{money(line[name])}</span>
);

const COLUMNS: Column<Line>[] = [
  {
    id: "name",
    header: "Documents",
    isFlexible: true,
    cell: ({ name, count, taxable, cgst, sgst, igst }) => (
      <>
        <span className={cn("block truncate", count === undefined ? "font-semibold" : "font-medium")}>{name}</span>
        {count !== undefined && <Small>{plural(count, "document")}</Small>}
        <Amounts className="@md:hidden" of={[["Taxable", money(taxable)]]} />
        <Amounts
          className="@3xl:hidden"
          of={[
            ["CGST", money(cgst)],
            ["SGST", money(sgst)],
            ["IGST", money(igst)],
          ]}
        />
      </>
    ),
  },
  { id: "taxable", header: "Taxable", align: "right", hideBelow: "md", cell: amount("taxable") },
  { id: "cgst", header: "CGST", align: "right", hideBelow: "3xl", cell: amount("cgst") },
  { id: "sgst", header: "SGST", align: "right", hideBelow: "3xl", cell: amount("sgst") },
  { id: "igst", header: "IGST", align: "right", hideBelow: "3xl", cell: amount("igst") },
  { id: "total", header: "Total GST", align: "right", cell: amount("total") },
];

const SALES = { bills: "Sales bills", returns: "Credit notes", net: "Net sales" };
const PURCHASES = { bills: "Purchase bills", returns: "Purchase returns", net: "Net purchases" };

function Report({ period }: { period: Period }) {
  const can = useCan();
  const report = useReport({
    sales: salesBills(period),
    creditNotes: can("sales-returns:view") ? salesReturns(period) : undefined,
    purchases: purchaseBills(period),
    purchaseReturns: can("purchase-returns:view") ? purchaseReturns(period) : undefined,
    expenses: can("expenses:view") ? billedExpenses(period) : undefined,
  });
  return (
    <ReportBody report={report} scope={describePeriod(period)}>
      {(documents) => <Summary period={period} {...documents} />}
    </ReportBody>
  );
}

function Summary({
  period,
  sales,
  creditNotes,
  purchases,
  purchaseReturns: goodsReturned,
  expenses,
}: {
  period: Period;
  sales: Entry[];
  creditNotes: Entry[] | undefined;
  purchases: Entry[];
  purchaseReturns: Entry[] | undefined;
  expenses: ExpenseRow[] | undefined;
}) {
  const businessName = useMembership()?.businessName ?? "";
  const parts = useMemo(() => {
    const taxed = expenses?.filter(({ taxableAmount }) => taxableAmount !== null);
    return {
      sales: linesOf(SALES, sales, creditNotes),
      purchases: linesOf(PURCHASES, purchases, goodsReturned),
      expenses: taxed ? [{ name: "Expenses with GST", count: taxed.length, ...taxOf(taxed) }] : [],
    };
  }, [sales, creditNotes, purchases, goodsReturned, expenses]);
  const missing = [
    ...(creditNotes ? [] : ["credit notes"]),
    ...(goodsReturned ? [] : ["purchase returns"]),
    ...(expenses ? [] : ["expenses"]),
  ];
  const missingText = new Intl.ListFormat("en-IN").format(missing);
  const corrected = correctedText(purchases);
  return (
    <>
      {missing.length > 0 && (
        <Notice>Your role does not show {missingText}, so they are missing in this summary.</Notice>
      )}
      <CorrectedBills bills={purchases} isGst />
      <Figures>
        {[parts.sales, parts.purchases, parts.expenses].map((lines) => {
          const last = lines.at(-1);
          return (
            last && (
              <Figure
                key={last.name}
                label={`GST on ${last.name.replace(" with GST", "").toLowerCase()}`}
                value={money(last.total)}
                note={`Taxable ${money(last.taxable)}`}
              />
            )
          );
        })}
      </Figures>
      <ReportTable
        title="GST by kind of document"
        columns={COLUMNS}
        rows={[...parts.sales, ...parts.purchases, ...parts.expenses]}
        rowKey={({ name }) => name}
        empty=""
        share={{
          type: "GST summary",
          message: [
            `Please find the GST summary of ${businessName} for ${describePeriod(period)}.`,
            // The file itself does not say that something is missing.
            ...(missing.length > 0 ? [`It does not include ${missingText}.`] : []),
            ...(corrected ? [corrected] : []),
            "Thank you.",
          ].join("\n\n"),
        }}
        file={{
          name: fileName(["gst-summary"], period),
          columns: [
            { header: "Documents", value: ({ name }) => name },
            { header: "Number", value: ({ count }) => count },
            { header: "Taxable amount", value: ({ taxable }) => taxable.toFixed(2) },
            { header: "CGST", value: ({ cgst }) => cgst.toFixed(2) },
            { header: "SGST", value: ({ sgst }) => sgst.toFixed(2) },
            { header: "IGST", value: ({ igst }) => igst.toFixed(2) },
            { header: "Total GST", value: ({ total }) => total.toFixed(2) },
            ...(corrected
              ? [{ header: "Note", value: ({ name }: Line) => (name === PURCHASES.bills ? corrected : undefined) }]
              : []),
          ],
        }}
      />
      <p className="mt-4 text-sm text-muted-foreground">
        Bills and returns count on their own date, purchases on the day of purchase, and expenses on the date of the
        bill. This adds up what is recorded here. It is not a GST return, and it does not decide which input tax credit
        can be claimed.
      </p>
    </>
  );
}

export function GstSummaryPage() {
  const params = useListParams({ searchable: false, filters: PERIOD_FILTERS });
  return (
    <PeriodPage
      title={REPORT_PAGES.gst.label}
      description="GST of confirmed sales, confirmed purchases and recorded expenses."
      params={params}
    >
      {(period) => <Report period={period} />}
    </PeriodPage>
  );
}
