import { cn } from "cn";
import { Download, RefreshCw, TriangleAlert } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { type Column, DataTable } from "@/components/shared/data-table";
import { Pagination } from "@/components/shared/pagination";
import { EmptyState, ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { formatCount, formatTimestamp } from "@/lib/format";
import { MOST_RECORDS } from "@/lib/whole-list";
import type { Report } from "./api";
import { saveFile } from "@/lib/files";
import { type CsvColumn, csvFile, toCsv } from "./csv";
import { ShareExportButton } from "./share-export-button";

/** What stands under the main text of a table cell. */
export const Small = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={cn("block text-xs whitespace-normal text-muted-foreground", className)}>{children}</span>
);

/** Amounts that have no column of their own in a narrow table. No line ends inside an amount. */
export const Amounts = ({
  of,
  className,
}: {
  of: readonly (readonly [label: string, amount: string])[];
  className: string;
}) => (
  <Small className={className}>
    {of.map(([label, amount], index) => (
      <Fragment key={label}>
        <span className="inline-block">
          {label} <span className="whitespace-nowrap">{amount}</span>
          {index < of.length - 1 && ","}
        </span>{" "}
      </Fragment>
    ))}
  </Small>
);

export const Panel = ({ children }: { children: ReactNode }) => (
  <div className="overflow-hidden rounded-lg border bg-card shadow-xs">{children}</div>
);

/** Something that the figures leave out, which the user must know to read them. */
export const Notice = ({ children }: { children: ReactNode }) => (
  <p className="mb-4 flex items-start gap-2 rounded-lg border bg-muted/40 px-4 py-3 text-sm">
    <TriangleAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
    <span>{children}</span>
  </p>
);

export const TooMany = ({ count, children }: { count: number; children?: ReactNode }) => (
  <EmptyState title="Too many records to add up here">
    {children ?? (
      <>
        These dates have {formatCount(count)} records, and a report reads at most {formatCount(MOST_RECORDS)}. Choose a
        shorter period.
      </>
    )}
  </EmptyState>
);

/**
 * Shows a report once all of it is there. While other dates are read, the figures of the ones before are gone, so that
 * nobody takes them for the new ones.
 *
 * @param scope What the figures cover.
 */
export function ReportBody<Data>({
  report,
  scope,
  children,
}: {
  report: Report<Data>;
  scope: string;
  children: (data: Data) => ReactNode;
}) {
  const { data, error, tooMany, readAt, isReading, readAgain } = report;
  if (error) {
    return (
      <Panel>
        <ErrorState error={error} onRetry={readAgain} />
      </Panel>
    );
  }
  if (tooMany !== undefined) {
    return (
      <Panel>
        <TooMany count={tooMany} />
      </Panel>
    );
  }
  if (data === undefined) {
    return (
      <Panel>
        <LoadingSkeleton lines={8} label="Loading the report" />
      </Panel>
    );
  }
  return (
    <div className="@container">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
        <p className="font-medium">{scope}</p>
        <div className="flex flex-wrap items-center gap-1 text-muted-foreground">
          <span>As of {formatTimestamp(new Date(readAt).toISOString())}</span>
          <Button variant="ghost" size="sm" disabled={isReading} onClick={readAgain}>
            <RefreshCw className={cn(isReading && "animate-spin")} /> Refresh
          </Button>
        </div>
      </div>
      {children(data)}
    </div>
  );
}

/** The main figures of a report, in a row that wraps. */
export const Figures = ({ children }: { children: ReactNode }) => (
  <dl className="mb-4 grid gap-3 @xs:grid-cols-2 @3xl:grid-cols-4">{children}</dl>
);

export function Figure({ label, value, note, to }: { label: string; value: string; note?: ReactNode; to?: string }) {
  return (
    <div className="relative rounded-lg border bg-card p-3 shadow-xs @3xl:p-4">
      <dt className="text-sm text-muted-foreground">
        {to ? (
          <Link to={to} className="rounded-sm after:absolute after:inset-0 hover:text-foreground">
            {label}
          </Link>
        ) : (
          label
        )}
      </dt>
      <dd className="mt-1 text-lg font-semibold tracking-tight break-words @3xl:text-xl">{value}</dd>
      {note && <dd className="mt-0.5 text-xs text-muted-foreground">{note}</dd>}
    </div>
  );
}

export interface CsvFile<Row> {
  /** Without its ending. */
  name: string;
  columns: readonly CsvColumn<Row>[];
}

/** The rows of a report, page by page. The download always has all of them. */
export function ReportTable<Row>({
  title,
  columns,
  rows,
  rowKey,
  params,
  empty,
  file,
  share,
}: {
  title: string;
  columns: readonly Column<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  /** Missing if the table never has more than a few rows. */
  params?: {
    page: number;
    pageSize: number;
    setPage: (page: number, replace?: boolean) => void;
    setPageSize: (size: number) => void;
  };
  empty: string;
  file: CsvFile<Row>;
  /** Offers the same file for WhatsApp, with this message after the greeting. */
  share?: { type: string; message: string };
}) {
  const makeFile = () => csvFile(file.name, toCsv(file.columns, rows));
  return (
    <section aria-label={title}>
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <h2 className="font-semibold">{title}</h2>
          {rows.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                title="All rows of this table, not only this page"
                onClick={() => saveFile(makeFile())}
              >
                <Download /> Download CSV
              </Button>
              {share && (
                <ShareExportButton
                  title={`Share the ${share.type} on WhatsApp`}
                  prepare={() => ({ file: makeFile(), type: `${share.type} (CSV)`, message: share.message })}
                />
              )}
            </div>
          )}
        </div>
        <DataTable
          label={title}
          columns={columns}
          rows={params ? rows.slice((params.page - 1) * params.pageSize, params.page * params.pageSize) : rows}
          rowKey={rowKey}
          empty={<EmptyState title="Nothing in this period">{empty}</EmptyState>}
        />
        {params && (
          <Pagination
            page={params.page}
            pageSize={params.pageSize}
            total={rows.length}
            onPage={params.setPage}
            onPageSize={params.setPageSize}
          />
        )}
      </Panel>
    </section>
  );
}
