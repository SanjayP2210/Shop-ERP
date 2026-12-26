import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { Page } from "@/lib/resource";
import type { SortOrder } from "@/lib/use-list-params";
import { type Column, DataTable } from "./data-table";
import { Pagination } from "./pagination";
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

/** The list of every module: search and filters, the table, and the pages. */
export function ResourceList<Row extends { id: string }, Sort extends string = never>({
  label,
  searchLabel,
  params,
  query,
  columns,
  filters,
  empty,
}: {
  label: string;
  /** Missing if the API cannot search the list. */
  searchLabel?: string;
  params: ListParams<Sort>;
  query: UseQueryResult<Page<Row>>;
  columns: readonly Column<Row, Sort>[];
  filters?: ReactNode;
  /** While the business has no records at all. */
  empty: ReactNode;
}) {
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {searchLabel && <SearchInput label={searchLabel} value={params.search} onSearch={params.setSearch} />}
        {filters}
      </div>
      <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
        <DataTable
          label={label}
          columns={columns}
          rows={query.data?.rows}
          rowKey={(row) => row.id}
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
    </>
  );
}
