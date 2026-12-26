import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router";
import type { QueryValues } from "./api-client";

export const PAGE_SIZES = [25, 50, 100] as const;
export type SortOrder = "asc" | "desc";

/**
 * Page, search, sorting and filters of a list. They are in the URL, so that the back button and a copied link
 * show the same list. Values that the list does not know are ignored.
 */
export function useListParams<Sort extends string, Filter extends string>({
  sortable,
  filters: allowed,
}: {
  /** The first is the default. */
  sortable: readonly [Sort, ...Sort[]];
  /** The values of each filter, or null if any is possible. */
  filters: Readonly<Record<Filter, readonly string[] | null>>;
}) {
  const [params, setParams] = useSearchParams();

  const current = useMemo(() => {
    const sortOrder: SortOrder = params.get("sortOrder") === "desc" ? "desc" : "asc";
    const page = Number(params.get("page"));
    const pageSize = Number(params.get("pageSize"));
    const sortBy = params.get("sortBy");
    const filters: Partial<Record<Filter, string>> = {};
    for (const name of Object.keys(allowed) as Filter[]) {
      const value = params.get(name);
      if (value && (allowed[name]?.includes(value) ?? true)) filters[name] = value;
    }
    return {
      page: Number.isInteger(page) && page >= 1 && page <= 100_000 ? page : 1,
      pageSize: PAGE_SIZES.find((size) => size === pageSize) ?? PAGE_SIZES[0],
      search: (params.get("search") ?? "").slice(0, 200),
      sortBy: sortable.find((name) => name === sortBy) ?? sortable[0],
      sortOrder,
      filters,
    };
    // Both are constants of the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  /** Anything but another page starts again on the first one. */
  const change = useCallback(
    (values: Record<string, string | undefined>, replace = false) =>
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          for (const [name, value] of Object.entries({ page: undefined, ...values })) {
            if (value) next.set(name, value);
            else next.delete(name);
          }
          return next;
        },
        { replace },
      ),
    [setParams],
  );

  const setPage = useCallback(
    (page: number, replace = false) => change({ page: page > 1 ? String(page) : undefined }, replace),
    [change],
  );
  const setSearch = useCallback((search: string) => change({ search }, true), [change]);

  const { filters, ...rest } = current;
  const query: QueryValues = { ...rest, ...filters };
  return {
    ...current,
    query,
    isFiltered: current.search !== "" || Object.keys(filters).length > 0,
    setPage,
    setSearch,
    setPageSize: (size: number) => change({ pageSize: String(size) }),
    setFilter: (name: Filter, value: string | undefined) => change({ [name]: value }),
    toggleSort: (by: Sort) =>
      change({ sortBy: by, sortOrder: current.sortBy === by && current.sortOrder === "asc" ? "desc" : "asc" }),
    clearFilters: () =>
      change(Object.fromEntries(["search", ...Object.keys(allowed)].map((name) => [name, undefined]))),
  };
}
