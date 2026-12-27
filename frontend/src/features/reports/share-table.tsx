import type { Decimal } from "decimal.js";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { Exact } from "@/lib/amounts";
import { formatPercent } from "@/lib/format";
import { type CsvFile, ReportTable, Small } from "./report-parts";
import { money } from "./texts";

/** A part of a total: a category, a payment method, a day. */
export interface Share {
  key: string;
  name: string;
  /** Under the name, for example how many records it has. */
  note: string;
  count: number;
  amount: Decimal;
  /** The page with the records behind it. */
  to: string;
}

const shareOf = (amount: Decimal, total: Decimal) =>
  total.isZero() ? undefined : new Exact(amount).times(100).dividedBy(total).toDecimalPlaces(1).toFixed();

/**
 * How a total is divided.
 *
 * @param total Missing for days and months, which are not compared with each other.
 */
export function ShareTable({
  header,
  amountHeader,
  countHeader,
  rows,
  total,
  fileName,
  ...table
}: {
  title: string;
  /** What one row is. */
  header: string;
  amountHeader: string;
  /** Only in the download. */
  countHeader: string;
  rows: readonly Share[];
  total?: Decimal;
  params: Parameters<typeof ReportTable>[0]["params"];
  empty: string;
  fileName: string;
}) {
  const percentOf = ({ amount }: Share) => total && shareOf(amount, total);
  const columns: Column<Share>[] = [
    {
      id: "name",
      header,
      isFlexible: true,
      cell: ({ name, note, to }) => (
        <>
          <Link to={to} className="block truncate font-medium hover:underline">
            {name}
          </Link>
          <Small>{note}</Small>
        </>
      ),
    },
    {
      id: "share",
      header: "Share",
      hideBelow: "md",
      cell: (row) => {
        const percent = percentOf(row);
        return (
          percent !== undefined && (
            <span className="flex items-center gap-2">
              <span className="h-2 w-24 overflow-hidden rounded-sm bg-muted @3xl:w-40" aria-hidden>
                <span className="block h-full rounded-r-sm bg-primary" style={{ width: `${percent}%` }} />
              </span>
              <span className="tabular-nums">{formatPercent(percent)}</span>
            </span>
          )
        );
      },
    },
    {
      id: "amount",
      header: amountHeader,
      align: "right",
      cell: (row) => {
        const percent = percentOf(row);
        return (
          <>
            <span className="font-medium">{money(row.amount)}</span>
            {percent !== undefined && <Small className="@md:hidden">{formatPercent(percent)}</Small>}
          </>
        );
      },
    },
  ];
  const file: CsvFile<Share> = {
    name: fileName,
    columns: [
      { header, value: ({ key, name }) => (total ? name : key) },
      { header: countHeader, value: ({ count }) => count },
      { header: amountHeader, value: ({ amount }) => amount.toFixed(2) },
      ...(total ? [{ header: "Share in %", value: percentOf }] : []),
    ],
  };
  return (
    <ReportTable
      {...table}
      columns={total ? columns : columns.filter(({ id }) => id !== "share")}
      rows={rows}
      rowKey={({ key }) => key}
      file={file}
    />
  );
}
