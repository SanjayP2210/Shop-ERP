import type { UseQueryResult } from "@tanstack/react-query";
import { ListFilter, X } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import type { Page } from "@/lib/resource";
import type { SortOrder } from "@/lib/use-list-params";
import { type Column, DataTable } from "./data-table";
import { Pagination } from "./pagination";
import { SURFACE } from "./panel";
import { SearchInput } from "./search-input";
import { NoMatchState } from "./states";

interface ListParams<Sort extends string> {
  page: number;
  pageSize: number;
  search: string;
  /** Missing if the API has a fixed order. */
  sortBy?: Sort;
  sortOrder: SortOrder;
  isFiltered: boolean;
  setPage: (page: number, replace?: boolean) => void;
  setPageSize: (size: number) => void;
  setSearch: (search: string) => void;
  toggleSort: (by: Sort) => void;
  clearFilters: () => void;
}

/** Filters that are needed less often, behind a button. They are open while one of them is on. */
export interface MoreFilters {
  /** How many of them are on. */
  active: number;
  children: ReactNode;
}

/** The list of every module: search and filters, the table, and the pages. */
export function ResourceList<Row extends { id: string }, Sort extends string = never>({
  label,
  searchLabel,
  params,
  query,
  columns,
  filters,
  moreFilters,
  empty,
  onRowActive,
}: {
  label: string;
  /** Missing if the API cannot search the list. */
  searchLabel?: string;
  params: ListParams<Sort>;
  query: UseQueryResult<Page<Row>>;
  columns: readonly Column<Row, Sort>[];
  filters?: ReactNode;
  moreFilters?: MoreFilters;
  /** While the business has no records at all. */
  empty: ReactNode;
  onRowActive?: (row: Row) => void;
}) {
  const [choice, setChoice] = useState<boolean>();
  const moreId = useId();
  const isMoreOpen = moreFilters !== undefined && (choice ?? moreFilters.active > 0);
  return (
    <div className={cn(SURFACE, "overflow-hidden")}>
      {(searchLabel || filters || moreFilters) && (
        <div className="space-y-3 border-b p-3">
          <div className="flex flex-wrap items-center gap-2">
            {searchLabel && <SearchInput label={searchLabel} value={params.search} onSearch={params.setSearch} />}
            {filters}
            {moreFilters && (
              <Button
                variant="outline"
                aria-expanded={isMoreOpen}
                aria-controls={isMoreOpen ? moreId : undefined}
                className={cn("font-normal", isMoreOpen && "border-primary/40 bg-accent")}
                onClick={() => setChoice(!isMoreOpen)}
              >
                <ListFilter /> More filters
                {moreFilters.active > 0 && (
                  <span className="rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground">
                    {moreFilters.active}
                    <span className="sr-only"> on</span>
                  </span>
                )}
              </Button>
            )}
            {params.isFiltered && (
              <Button variant="ghost" className="text-muted-foreground" onClick={params.clearFilters}>
                <X /> Clear
              </Button>
            )}
          </div>
          {isMoreOpen && (
            <div id={moreId} className="flex flex-wrap items-center gap-2">
              {moreFilters.children}
            </div>
          )}
        </div>
      )}
      <DataTable
        label={label}
        columns={columns}
        rows={query.data?.rows}
        rowKey={(row) => row.id}
        onRowActive={onRowActive}
        error={query.error}
        onRetry={() => void query.refetch()}
        isRefreshing={query.isPlaceholderData}
        sort={params.sortBy && { by: params.sortBy, order: params.sortOrder, onChange: params.toggleSort }}
        empty={params.isFiltered ? <NoMatchState onClear={params.clearFilters} /> : empty}
      />
      {query.data && !query.error && (
        <Pagination
          page={params.page}
          pageSize={params.pageSize}
          total={query.data.total}
          onPage={params.setPage}
          onPageSize={params.setPageSize}
        />
      )}
    </div>
  );
}
