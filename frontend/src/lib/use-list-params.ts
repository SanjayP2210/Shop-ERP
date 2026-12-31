import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router";
import type { QueryValues } from "./api-client";

export const PAGE_SIZES = [25, 50, 100] as const;
export type SortOrder = "asc" | "desc";

/**
 * Page, search, sorting and filters of a list. They are in the URL, so that the back button and a copied link
 * show the same list. Values that the list does not know are ignored.
 */
export function useListParams<Filter extends string, Sort extends string = never>({
  sortable,
  defaultOrder = "asc",
  searchable = true,
  filters: allowed,
}: {
  /** The first is the default. Missing if the API has a fixed order. */
  sortable?: readonly [Sort, ...Sort[]];
  defaultOrder?: SortOrder;
  searchable?: boolean;
  /** The values of each filter, a check of them, or null if any is possible. */
  filters: Readonly<Record<Filter, readonly string[] | ((value: string) => boolean) | null>>;
}) {
  const [params, setParams] = useSearchParams();

  const current = useMemo(() => {
    const order = params.get("sortOrder");
    const sortOrder: SortOrder = order === "asc" || order === "desc" ? order : defaultOrder;
    const page = Number(params.get("page"));
    const pageSize = Number(params.get("pageSize"));
    const sortBy = params.get("sortBy");
    const filters: Partial<Record<Filter, string>> = {};
    for (const name of Object.keys(allowed) as Filter[]) {
      const value = params.get(name);
      const values = allowed[name];
      if (value && (values === null || (typeof values === "function" ? values(value) : values.includes(value)))) {
        filters[name] = value;
      }
    }
    return {
      page: Number.isInteger(page) && page >= 1 && page <= 100_000 ? page : 1,
      pageSize: PAGE_SIZES.find((size) => size === pageSize) ?? PAGE_SIZES[0],
      search: searchable ? (params.get("search") ?? "").slice(0, 200) : "",
      sortBy: sortable && (sortable.find((name) => name === sortBy) ?? sortable[0]),
      sortOrder,
      filters,
    };
    // The rest are constants of the page.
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
  const names = Object.keys(allowed) as Filter[];
  const query: QueryValues = { ...rest, ...(!sortable && { sortOrder: undefined }), ...filters };
  return {
    ...current,
    query,
    isFiltered: current.search !== "" || Object.keys(filters).length > 0,
    setPage,
    setSearch,
    setPageSize: (size: number) => change({ pageSize: String(size) }),
    setFilter: (name: Filter, value: string | undefined) => change({ [name]: value }),
    /** Several at once, which is one step for the back button. */
    setFilters: (values: Partial<Record<Filter, string>>) => change(values),
    toggleSort: (by: Sort) =>
      change({
        sortBy: by,
        sortOrder: current.sortBy !== by ? defaultOrder : current.sortOrder === "asc" ? "desc" : "asc",
      }),
    clearFilters: () => change(Object.fromEntries(["search", ...names].map((name) => [name, undefined]))),
    /** Exactly these filters, without a search. */
    showOnly: (values: Partial<Record<Filter, string>>) =>
      change(
        Object.fromEntries<string | undefined>([
          ["search", undefined],
          ...names.map((name) => [name, values[name]] as const),
        ]),
      ),
    isShowingOnly: (values: Partial<Record<Filter, string>>) =>
      current.search === "" && names.every((name) => filters[name] === values[name]),
  };
}
