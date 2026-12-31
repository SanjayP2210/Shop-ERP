import {
  type QueryClient,
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as z from "zod";
import { ApiError, type FieldError, type QueryValues } from "./api-client";
import { api } from "./session";

export const recordStatus = z.enum(["ACTIVE", "INACTIVE"]);
export type RecordStatus = z.infer<typeof recordStatus>;

const pageMeta = z.object({ page: z.number(), pageSize: z.number(), total: z.number() });
const savedMeta = z.object({ warnings: z.array(z.object({ field: z.string(), message: z.string() })) });

export interface Page<Row> {
  rows: Row[];
  total: number;
  /** What the list has besides its length, for example a sum. */
  meta?: unknown;
}

export interface Saved<T> {
  data: T;
  message: string;
  /** What the user should check, although the record was saved. */
  warnings: FieldError[];
}

/** How many records a list has on all pages, which the API sends beside them. */
export function totalOf(meta: unknown): number {
  const page = pageMeta.safeParse(meta);
  if (!page.success) throw new ApiError(0, "UNEXPECTED_RESPONSE", "The server sent a list without its length.");
  return page.data.total;
}

/** One page of any list of the API. */
export async function getPage<Row>(
  path: string,
  row: z.ZodType<Row>,
  query: QueryValues,
  signal?: AbortSignal,
): Promise<Page<Row>> {
  const { data, meta } = await api.get(path, z.array(row), { query, signal });
  return { rows: data, total: totalOf(meta), meta };
}

/**
 * One page of a list that the API sends as a whole, because a business has only a few of them. Such a list is also
 * searched here.
 *
 * @param texts What the search looks at.
 */
export function pageOf<Row>(
  rows: readonly Row[],
  { search = "", page = 1, pageSize = 25 }: QueryValues,
  texts: (row: Row) => readonly (string | null)[],
): Page<Row> {
  const wanted = String(search).toLowerCase();
  const found = rows.filter((row) => texts(row).some((text) => text?.toLowerCase().includes(wanted)));
  const end = Number(page) * Number(pageSize);
  return { rows: found.slice(end - Number(pageSize), end), total: found.length };
}

/** How many records a list has. */
export const getCount = async (path: string, query: QueryValues, signal?: AbortSignal): Promise<number> =>
  (await getPage(path, z.unknown(), { ...query, page: 1, pageSize: 1 }, signal)).total;

/** For several counts at once. Alone, `useCount` is simpler. */
export const countQuery = (path: string, query: QueryValues = {}) =>
  queryOptions({ queryKey: [path, "count", query], queryFn: ({ signal }) => getCount(path, query, signal) });

export const useCount = (path: string, query: QueryValues = {}) => useQuery(countQuery(path, query));

/**
 * Loads again what shows changed records.
 *
 * @param paths Of lists. Each includes what is below it, so `/inventory` includes `/inventory/batches`.
 */
export function refresh(client: QueryClient, paths: readonly string[]): void {
  // Not awaited, so that a form closes while the lists reload.
  void client.invalidateQueries({
    predicate: ({ queryKey: [key] }) =>
      typeof key === "string" && paths.some((path) => key === path || key.startsWith(`${path}/`)),
  });
}

/** The answer to a change, with its warnings. */
export function toSaved<T>({ data, message, meta }: { data: T; message: string; meta: unknown }): Saved<T> {
  return { data, message, warnings: savedMeta.safeParse(meta).data?.warnings ?? [] };
}

/** A new record leaves out what is empty. The API refuses null for some of these fields. */
export const withoutEmpty = (values: object) =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null));

/**
 * Queries and mutations of master data, which have the same endpoints everywhere: list, get, create, update,
 * activate and deactivate.
 *
 * @param path Of the list. It also starts every query key, so that saving a record refreshes all that show it.
 * @param shownIn Paths of other lists that contain names or values of these records.
 */
export function createResource<Row, Details extends Row, Input extends object>({
  path,
  row,
  details,
  shownIn = [],
}: {
  path: string;
  row: z.ZodType<Row>;
  details: z.ZodType<Details>;
  shownIn?: readonly string[];
}) {
  function useSave<Values>(save: (values: Values) => ReturnType<typeof api.post<Details>>) {
    const client = useQueryClient();
    return useMutation({
      mutationFn: async (values: Values): Promise<Saved<Details>> => {
        const { warnings, ...saved } = toSaved(await save(values));
        const hint = "Check that it is not a duplicate";
        return { ...saved, warnings: warnings.map((each) => ({ ...each, message: `${each.message}. ${hint}` })) };
      },
      onSuccess: () => refresh(client, [path, ...shownIn]),
    });
  }

  return {
    useList: (query: QueryValues, { enabled = true }: { enabled?: boolean } = {}) =>
      useQuery({
        queryKey: [path, "list", query],
        queryFn: ({ signal }) => getPage(path, row, query, signal),
        placeholderData: keepPreviousData,
        enabled,
      }),
    /** @param fresh Not from the cache. With "once", for a form, nothing is loaded again while it is open. */
    useDetails: (id: string, { fresh = false, enabled = true }: { fresh?: boolean | "once"; enabled?: boolean } = {}) =>
      useQuery({
        queryKey: [path, "details", id],
        queryFn: async ({ signal }) => (await api.get(`${path}/${encodeURIComponent(id)}`, details, { signal })).data,
        enabled,
        ...(fresh && { staleTime: 0 }),
        ...(fresh === "once" && { refetchOnWindowFocus: false, refetchOnReconnect: false }),
      }),
    useCreate: () => useSave((input: Input) => api.post(path, details, withoutEmpty(input))),
    useUpdate: () =>
      useSave(({ id, changes }: { id: string; changes: Partial<Input> }) =>
        api.patch(`${path}/${id}`, details, changes),
      ),
    useSetStatus: () =>
      useSave(({ id, status }: { id: string; status: RecordStatus }) =>
        api.post(`${path}/${id}/${status === "ACTIVE" ? "activate" : "deactivate"}`, details),
      ),
  };
}

export type Resource<Row, Details extends Row, Input extends object> = ReturnType<
  typeof createResource<Row, Details, Input>
>;
