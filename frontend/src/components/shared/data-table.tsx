import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { cn } from "cn";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { SortOrder } from "@/lib/use-list-params";
import { ErrorState } from "./states";

export interface Column<Row, Sort extends string = never> {
  id: string;
  header: string;
  /** The header is only for screen readers. */
  hideHeader?: boolean;
  cell: (row: Row) => ReactNode;
  /** The value of `sortBy` for this column, if the API can sort by it. */
  sort?: Sort;
  align?: "right";
  /** Takes the space that the other columns leave. Its content has to `truncate`. At most one column. */
  isFlexible?: boolean;
  /** Leaves the column out while the table is narrower than this. The details page still has the value. */
  hideBelow?: keyof typeof HIDE;
}

// The width of the table counts, not that of the screen: it may be beside the sidebar or in half of the page.
const HIDE = {
  sm: "hidden @sm:table-cell",
  md: "hidden @md:table-cell",
  "2xl": "hidden @2xl:table-cell",
  "3xl": "hidden @3xl:table-cell",
  "4xl": "hidden @4xl:table-cell",
  "5xl": "hidden @5xl:table-cell",
  "6xl": "hidden @6xl:table-cell",
};

const style = ({ align, isFlexible, hideBelow }: Pick<Column<unknown>, "align" | "isFlexible" | "hideBelow">) =>
  cn(
    "px-2.5 first:pl-4 last:pr-4",
    isFlexible && "w-full max-w-0 min-w-32 @2xl:min-w-40",
    align === "right" && "text-right tabular-nums",
    hideBelow && HIDE[hideBelow],
  );

/**
 * Opens the record of a row, if the row has a `RowLink` and the click was not meant for something else in it. Clicks in
 * menus and dialogs of the row arrive here too, although they are elsewhere on the page.
 */
function openRow({ currentTarget, target }: MouseEvent<HTMLTableRowElement>) {
  if (!(target instanceof Element) || !currentTarget.contains(target)) return;
  if (target.closest("a, button, input, label, [role=combobox]") || window.getSelection()?.toString()) return;
  currentTarget.querySelector<HTMLAnchorElement>("a[data-row-link]")?.click();
}

/** The table of every list: rows, or why there are none. */
export function DataTable<Row, Sort extends string = never>({
  label,
  columns,
  rows,
  rowKey,
  error,
  onRetry,
  isRefreshing = false,
  sort,
  empty,
  skeletonRows = 8,
  onRowActive,
}: {
  label: string;
  columns: readonly Column<Row, Sort>[];
  /** Undefined while loading. */
  rows: readonly Row[] | undefined;
  rowKey: (row: Row) => string;
  error?: unknown;
  onRetry?: () => void;
  /** The rows still belong to the previous search or page. */
  isRefreshing?: boolean;
  sort?: { by: Sort; order: SortOrder; onChange: (by: Sort) => void };
  empty: ReactNode;
  skeletonRows?: number;
  /** The row that the mouse, the keyboard or a tap is on. */
  onRowActive?: (row: Row) => void;
}) {
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (rows?.length === 0) return empty;

  return (
    <div className="@container">
      <Table aria-label={label} aria-busy={!rows || isRefreshing}>
        <TableHeader>
          <TableRow className="bg-muted/60 hover:bg-muted/60">
            {columns.map((column) => {
              const sorted = column.sort && sort?.by === column.sort ? sort.order : undefined;
              const Icon = sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ChevronsUpDown;
              return (
                <TableHead
                  key={column.id}
                  className={cn(style(column), "text-xs text-muted-foreground")}
                  aria-sort={sorted && (sorted === "asc" ? "ascending" : "descending")}
                >
                  {column.sort && sort ? (
                    <button
                      type="button"
                      onClick={() => column.sort && sort.onChange(column.sort)}
                      className="-mx-1 inline-flex items-center gap-1 rounded-sm px-1 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      {column.header}
                      <Icon className={cn("size-3.5", !sorted && "opacity-40")} aria-hidden />
                    </button>
                  ) : (
                    <span className={cn(column.hideHeader && "sr-only")}>{column.header}</span>
                  )}
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody className={cn("transition-opacity", isRefreshing && "opacity-50")}>
          {rows
            ? rows.map((row) => (
                <TableRow
                  key={rowKey(row)}
                  className="has-[a[data-row-link]]:cursor-pointer"
                  onClick={(event) => {
                    onRowActive?.(row);
                    openRow(event);
                  }}
                  onPointerEnter={() => onRowActive?.(row)}
                  onFocus={() => onRowActive?.(row)}
                >
                  {columns.map((column) => (
                    <TableCell key={column.id} className={cn(style(column), "py-3")}>
                      {column.cell(row)}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            : Array.from({ length: skeletonRows }, (_, index) => (
                <TableRow key={index}>
                  {columns.map((column) => (
                    <TableCell key={column.id} className={cn(style(column), "py-4")}>
                      <Skeleton className="h-4 w-full max-w-32" />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
        </TableBody>
      </Table>
    </div>
  );
}
