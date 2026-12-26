import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import type { ReactNode } from "react";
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
  /** Leaves the column out on narrow screens. The details page still has the value. */
  hideBelow?: "md" | "lg" | "xl" | "2xl";
}

const HIDE = {
  md: "hidden md:table-cell",
  lg: "hidden lg:table-cell",
  xl: "hidden xl:table-cell",
  "2xl": "hidden 2xl:table-cell",
};

const style = ({ align, hideBelow }: Pick<Column<unknown>, "align" | "hideBelow">) =>
  cn("px-4", align === "right" && "text-right tabular-nums", hideBelow && HIDE[hideBelow]);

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
}) {
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (rows?.length === 0) return empty;

  return (
    <Table aria-label={label} aria-busy={!rows || isRefreshing}>
      <TableHeader>
        <TableRow className="bg-muted/40 hover:bg-muted/40">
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
              <TableRow key={rowKey(row)}>
                {columns.map((column) => (
                  <TableCell key={column.id} className={cn(style(column), "py-2.5")}>
                    {column.cell(row)}
                  </TableCell>
                ))}
              </TableRow>
            ))
          : Array.from({ length: skeletonRows }, (_, index) => (
              <TableRow key={index}>
                {columns.map((column) => (
                  <TableCell key={column.id} className={cn(style(column), "py-3")}>
                    <Skeleton className="h-4 w-full max-w-32" />
                  </TableCell>
                ))}
              </TableRow>
            ))}
      </TableBody>
    </Table>
  );
}
