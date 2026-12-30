import { useMemo } from "react";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { PARTIES, PartySelect } from "@/features/accounting";
import { ZERO } from "@/lib/amounts";
import { formatDate, formatMoney } from "@/lib/format";
import { type PermissionCode, useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { type Entry, purchaseBills, purchaseReturns, salesBills, salesReturns, useReport } from "./api";
import { REPORT_PAGES } from "./catalogue";
import { ColumnChart } from "./column-chart";
import { CorrectedBills } from "./corrected-bills";
import type { CsvColumn } from "./csv";
import { PERIOD_FILTERS, type Interval, type Period, describePeriod, keyOf, slotOf } from "./period";
import { PeriodPage } from "./period-page";
import { Amounts, Figure, Figures, Notice, ReportBody, ReportTable, Small } from "./report-parts";
import { fileName, linkTo, money, plural } from "./texts";
import { type Totals, groupTotals, totalsOf } from "./totals";

const FILTERS = { ...PERIOD_FILTERS, customerId: null, supplierId: null };

/** Sales and purchases are reported in the same way: what was billed, less what came back. */
interface Kind {
  title: string;
  description: string;
  file: string;
  billed: string;
  returned: string;
  returnName: string;
  net: string;
  party: { kind: "customer" | "supplier"; label: string; all: string; path: string; view: PermissionCode };
  bills: { path: string; source: typeof salesBills };
  returns: { path: string; source: typeof salesReturns; view: PermissionCode; missing: string };
}

const SALES: Kind = {
  title: REPORT_PAGES.sales.label,
  description: "Confirmed bills less confirmed credit notes. Each counts on its own date.",
  file: "sales-report",
  billed: "Sales",
  returned: "Credit notes",
  returnName: "Credit note",
  net: "Net sales",
  party: {
    kind: "customer",
    label: "Debtor",
    all: "All debtors",
    path: "/customers",
    view: "customers:view",
  },
  bills: { path: "/sales-bills", source: salesBills },
  returns: {
    path: "/sales-returns",
    source: salesReturns,
    view: "sales-returns:view",
    missing: "Your role does not show sales returns, so credit notes are not taken off these figures.",
  },
};
const PURCHASES: Kind = {
  title: REPORT_PAGES.purchases.label,
  description: "Confirmed bills by the day of purchase, less confirmed returns by the day of return.",
  file: "purchase-report",
  billed: "Purchases",
  returned: "Returns",
  returnName: "Return",
  net: "Net purchases",
  party: {
    kind: "supplier",
    label: "Creditor",
    all: "All creditors",
    path: "/suppliers",
    view: "suppliers:view",
  },
  bills: { path: "/purchase-bills", source: purchaseBills },
  returns: {
    path: "/purchase-returns",
    source: purchaseReturns,
    view: "purchase-returns:view",
    missing: "Your role does not show purchase returns, so they are not taken off these figures.",
  },
};

/** One return, in a sentence. */
const nounOf = ({ returnName }: Kind) => returnName.toLowerCase();

const useReportParams = () => useListParams({ searchable: false, filters: FILTERS });

/** What every part of the report gets. */
interface Shown {
  kind: Kind;
  period: Period;
  /** If it is only about one customer or supplier. */
  partyId: string | undefined;
  bills: Entry[];
  /** Undefined if the user may not see them. */
  returns: Entry[] | undefined;
  params: ReturnType<typeof useReportParams>;
}

/** A day, a month, a customer or a supplier. */
interface Group extends Totals {
  key: string;
  name: string;
  note?: string;
  gstin?: string | null;
  days: Period;
  partyId?: string;
}

function groupsOf(view: Interval | "party", period: Period, bills: Entry[], returns: Entry[]): Group[] {
  if (view === "party") {
    // The last document that was entered has the latest name.
    const latest = new Map([...returns, ...bills].map((entry) => [entry.partyId, entry]));
    return [...groupTotals(bills, returns, ({ partyId }) => partyId)]
      .map(([partyId, totals]) => {
        const { partyName = "", gstin } = latest.get(partyId) ?? {};
        return { ...totals, key: partyId, partyId, name: partyName, gstin, days: period };
      })
      .sort((a, b) => b.net.comparedTo(a.net) || a.name.localeCompare(b.name));
  }
  return [...groupTotals(bills, returns, ({ date }) => keyOf(view, date))]
    .map(([key, totals]) => ({ ...totals, ...slotOf(view, key, period) }))
    .sort((a, b) => (a.key < b.key ? -1 : 1));
}

function Groups({ view, kind, period, partyId, bills, returns, params }: Shown & { view: Interval | "party" }) {
  const mayOpenParty = useCan()(kind.party.view);
  const groups = useMemo(() => groupsOf(view, period, bills, returns ?? []), [view, period, bills, returns]);
  const byKey = useMemo(() => new Map(groups.map((group) => [group.key, group])), [groups]);
  const first = { day: "Day", month: "Month", party: kind.party.label }[view];
  const title = `By ${first.toLowerCase()}`;
  const net = returns ? kind.net : kind.billed;
  const [taxable, tax] = returns ? ["Net taxable", "Net GST"] : ["Taxable", "GST"];
  const documentsOf = (path: string, { days, partyId: ofGroup = partyId }: Group) =>
    linkTo(path, {
      status: "CONFIRMED",
      dateFrom: days.from,
      dateTo: days.to,
      [`${kind.party.kind}Id`]: ofGroup,
    });

  const columns: Column<Group>[] = [
    {
      id: "name",
      header: first,
      isFlexible: true,
      cell: (group) => (
        <>
          {view === "party" && mayOpenParty ? (
            <Link to={`${kind.party.path}/${group.key}`} className="block truncate font-medium hover:underline">
              {group.name}
            </Link>
          ) : (
            <span className="block truncate font-medium">{group.name}</span>
          )}
          {group.note && <Small>Only {group.note}</Small>}
          <Small>
            {group.bills > 0 && (
              <Link to={documentsOf(kind.bills.path, group)} className="hover:underline">
                {plural(group.bills, "bill")}
              </Link>
            )}
            {group.bills > 0 && group.returns > 0 && " · "}
            {group.returns > 0 && (
              <Link to={documentsOf(kind.returns.path, group)} className="hover:underline">
                {plural(group.returns, nounOf(kind))}
              </Link>
            )}
          </Small>
          {group.returns > 0 && (
            <Amounts
              className="@2xl:hidden"
              of={[
                [kind.billed, money(group.billed)],
                [kind.returned.toLowerCase(), money(group.returned)],
              ]}
            />
          )}
          <Amounts
            className="@4xl:hidden"
            of={[
              [taxable, money(group.taxable)],
              [tax, money(group.tax)],
            ]}
          />
        </>
      ),
    },
    ...(returns
      ? ([
          {
            id: "billed",
            header: kind.billed,
            align: "right",
            hideBelow: "2xl",
            cell: ({ billed }) => money(billed),
          },
          {
            id: "returned",
            header: kind.returned,
            align: "right",
            hideBelow: "2xl",
            cell: ({ returned }) => money(returned),
          },
        ] satisfies Column<Group>[])
      : []),
    { id: "taxable", header: taxable, align: "right", hideBelow: "4xl", cell: (group) => money(group.taxable) },
    { id: "tax", header: tax, align: "right", hideBelow: "4xl", cell: (group) => money(group.tax) },
    {
      id: "net",
      header: net,
      align: "right",
      cell: (group) => <span className="font-medium">{money(group.net)}</span>,
    },
  ];

  const csv: CsvColumn<Group>[] = [
    ...(view === "party"
      ? [
          { header: kind.party.label, value: ({ name }: Group) => name },
          { header: "GSTIN", value: ({ gstin }: Group) => gstin ?? undefined },
        ]
      : view === "month"
        ? [
            { header: "Month", value: ({ key }: Group) => key },
            { header: "From", value: ({ days }: Group) => days.from },
            { header: "To", value: ({ days }: Group) => days.to },
          ]
        : [{ header: "Day", value: ({ key }: Group) => key }]),
    { header: "Bills", value: ({ bills: count }) => count },
    ...(returns
      ? [
          { header: `${kind.billed} with GST`, value: ({ billed }: Group) => billed.toFixed(2) },
          { header: `Number of ${nounOf(kind)}s`, value: ({ returns: count }: Group) => count },
          { header: `${kind.returned} with GST`, value: ({ returned }: Group) => returned.toFixed(2) },
        ]
      : []),
    { header: `${taxable} amount`, value: (group) => group.taxable.toFixed(2) },
    { header: tax, value: (group) => group.tax.toFixed(2) },
    { header: `${net} with GST`, value: (group) => group.net.toFixed(2) },
  ];

  return (
    <>
      {view !== "party" && (
        <ColumnChart
          title={`${net} ${title.toLowerCase()}`}
          interval={view}
          period={period}
          valueOf={(key) => byKey.get(key)?.net ?? ZERO}
        />
      )}
      <ReportTable
        title={title}
        columns={columns}
        rows={groups}
        rowKey={({ key }) => key}
        params={params}
        empty={`No confirmed bill or ${nounOf(kind)} has a date in this period.`}
        file={{
          name: fileName([kind.file, title, partyId && `one ${PARTIES[kind.party.kind].noun}`], period),
          columns: csv,
        }}
      />
    </>
  );
}

interface Line {
  entry: Entry;
  isReturn: boolean;
}

/** The amount of a return is taken off. */
const signed = (value: string, isReturn: boolean) => (isReturn ? ZERO.minus(value) : ZERO.plus(value)).toFixed(2);

function Documents({ kind, period, partyId, bills, returns, params }: Shown) {
  const lines = useMemo(
    () =>
      [
        ...bills.map((entry): Line => ({ entry, isReturn: false })),
        ...(returns ?? []).map((entry): Line => ({ entry, isReturn: true })),
        // Documents of one day stay in the order in which they were entered.
      ].sort((a, b) => (a.entry.date < b.entry.date ? -1 : a.entry.date > b.entry.date ? 1 : 0)),
    [bills, returns],
  );
  const nameOf = ({ isReturn }: Line) => (isReturn ? nounOf(kind) : "bill");
  const amount =
    (name: "taxableAmount" | "totalTax" | "grandTotal") =>
    ({ entry, isReturn }: Line) =>
      formatMoney(signed(entry[name], isReturn));
  const columns: Column<Line>[] = [
    {
      id: "document",
      header: kind.party.label,
      isFlexible: true,
      cell: ({ entry, isReturn }) => {
        const { path } = isReturn ? kind.returns : kind.bills;
        return (
          <>
            <Link to={`${path}/${entry.id}`} className="block truncate font-medium hover:underline">
              {entry.partyName}
            </Link>
            <Small>
              {isReturn && `${kind.returnName} `}
              {entry.number}
              <span className="@2xl:hidden">
                {" · "}
                <span className="whitespace-nowrap">{formatDate(entry.date)}</span>
              </span>
            </Small>
            <Amounts
              className="@2xl:hidden"
              of={[
                ["Taxable", formatMoney(signed(entry.taxableAmount, isReturn))],
                ["GST", formatMoney(signed(entry.totalTax, isReturn))],
              ]}
            />
          </>
        );
      },
    },
    { id: "date", header: "Date", hideBelow: "2xl", cell: ({ entry }) => formatDate(entry.date) },
    { id: "taxable", header: "Taxable", align: "right", hideBelow: "2xl", cell: amount("taxableAmount") },
    { id: "tax", header: "GST", align: "right", hideBelow: "2xl", cell: amount("totalTax") },
    { id: "total", header: "Total", align: "right", cell: amount("grandTotal") },
  ];

  const amountColumns = [
    ["Taxable amount", "taxableAmount"],
    ["CGST", "cgstAmount"],
    ["SGST", "sgstAmount"],
    ["IGST", "igstAmount"],
    ["Total GST", "totalTax"],
    ["Round-off", "roundOff"],
    ["Total", "grandTotal"],
  ] as const;
  const csv: CsvColumn<Line>[] = [
    { header: "Type", value: nameOf },
    { header: "Number", value: ({ entry }) => entry.number },
    { header: "Date", value: ({ entry }) => entry.date },
    ...(kind.party.kind === "supplier"
      ? [
          { header: "Bill number of creditor", value: ({ entry }: Line) => entry.supplierNumber },
          { header: "Modified bill date", value: ({ entry }: Line) => entry.modifiedDate ?? undefined },
        ]
      : []),
    { header: "Against bill", value: ({ entry }) => entry.againstBill ?? undefined },
    { header: kind.party.label, value: ({ entry }) => entry.partyName },
    {
      // The API names the supplier of a return, but not the GSTIN.
      header: kind.party.kind === "supplier" ? "GSTIN (bills only)" : "GSTIN",
      value: ({ entry }) => entry.gstin ?? undefined,
    },
    ...amountColumns.map(([header, name]) => ({
      header,
      value: ({ entry, isReturn }: Line) => signed(entry[name], isReturn),
    })),
  ];
  const title = `Every bill and ${nounOf(kind)}`;
  return (
    <ReportTable
      title={title}
      columns={columns}
      rows={lines}
      rowKey={({ entry }) => entry.id}
      params={params}
      empty={`No confirmed bill or ${nounOf(kind)} has a date in this period.`}
      file={{
        name: fileName([kind.file, title, partyId && `one ${PARTIES[kind.party.kind].noun}`], period),
        columns: csv,
      }}
    />
  );
}

function Report({ view, ...shown }: Omit<Shown, "bills" | "returns"> & { view: Interval | "party" | "document" }) {
  const { kind, period, partyId } = shown;
  const mayViewReturns = useCan()(kind.returns.view);
  const report = useReport({
    bills: kind.bills.source(period, partyId),
    returns: mayViewReturns ? kind.returns.source(period, partyId) : undefined,
  });
  return (
    <ReportBody
      report={report}
      scope={`${describePeriod(period)}${partyId ? `, one ${PARTIES[kind.party.kind].noun}` : ""}`}
    >
      {(documents) => (
        <>
          {!documents.returns && <Notice>{kind.returns.missing}</Notice>}
          <CorrectedBills bills={documents.bills} />
          <Summary kind={kind} {...documents} />
          {view === "document" ? (
            <Documents {...shown} {...documents} />
          ) : (
            <Groups view={view} {...shown} {...documents} />
          )}
        </>
      )}
    </ReportBody>
  );
}

function DocumentReportPage({ kind }: { kind: Kind }) {
  const params = useReportParams();
  const { party } = kind;
  const filter = `${party.kind}Id` as const;
  // A filter that the user cannot see must not change the figures.
  const mayChooseParty = useCan()(party.view);
  const partyId = mayChooseParty ? params.filters[filter] : undefined;
  return (
    <PeriodPage
      title={kind.title}
      description={kind.description}
      params={params}
      moreFilters={
        mayChooseParty && (
          <PartySelect
            kind={party.kind}
            value={partyId ?? ""}
            onChange={(id) => params.setFilter(filter, id)}
            noneLabel={party.all}
            placeholder={party.all}
            className="w-full sm:w-56"
          />
        )
      }
      views={[
        { value: "party", label: `By ${PARTIES[party.kind].noun}` },
        { value: "document", label: `Every bill and ${nounOf(kind)}` },
      ]}
    >
      {(period, view) => <Report {...{ kind, view, period, partyId, params }} />}
    </PeriodPage>
  );
}

function Summary({ kind, bills, returns }: Pick<Shown, "kind" | "bills" | "returns">) {
  const totals = useMemo(() => totalsOf(bills, returns ?? []), [bills, returns]);
  return (
    <Figures>
      <Figure label={kind.billed} value={money(totals.billed)} note={`${plural(totals.bills, "bill")}, with GST`} />
      {returns && (
        <>
          <Figure
            label={kind.returned}
            value={money(totals.returned)}
            note={`${plural(totals.returns, nounOf(kind))}, with GST`}
          />
          <Figure label={kind.net} value={money(totals.net)} note="With GST and round-off" />
        </>
      )}
      <Figure
        label={returns ? "Net taxable amount" : "Taxable amount"}
        value={money(totals.taxable)}
        note={`GST ${money(totals.tax)}`}
      />
    </Figures>
  );
}

export const SalesReportPage = () => <DocumentReportPage key="sales" kind={SALES} />;
export const PurchaseReportPage = () => <DocumentReportPage key="purchases" kind={PURCHASES} />;
