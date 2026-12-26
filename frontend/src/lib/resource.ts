import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
}

export interface Saved<T> {
  data: T;
  message: string;
  /** What the user should check, although the record was saved. */
  warnings: FieldError[];
}

/** One page of any list of the API. */
export async function getPage<Row>(
  path: string,
  row: z.ZodType<Row>,
  query: QueryValues,
  signal?: AbortSignal,
): Promise<Page<Row>> {
  const { data, meta } = await api.get(path, z.array(row), { query, signal });
  const page = pageMeta.safeParse(meta);
  if (!page.success) throw new ApiError(0, "UNEXPECTED_RESPONSE", "The server sent a list without its length.");
  return { rows: data, total: page.data.total };
}

/** A new record leaves out what is empty. The API refuses null for some of these fields. */
const withoutEmpty = (values: object) =>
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
        const { data, message, meta } = await save(values);
        return { data, message, warnings: savedMeta.safeParse(meta).data?.warnings ?? [] };
      },
      onSuccess: () => {
        // Not awaited, so that a form closes while the lists reload.
        for (const key of [path, ...shownIn]) void client.invalidateQueries({ queryKey: [key] });
      },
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
    useDetails: (id: string, { fresh = false, enabled = true }: { fresh?: boolean; enabled?: boolean } = {}) =>
      useQuery({
        queryKey: [path, "details", id],
        queryFn: async ({ signal }) => (await api.get(`${path}/${encodeURIComponent(id)}`, details, { signal })).data,
        enabled,
        ...(fresh && { staleTime: 0 }),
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
