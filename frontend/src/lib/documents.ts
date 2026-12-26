import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import * as z from "zod";
import { type Saved, createResource, refresh, toSaved, withoutEmpty } from "./resource";
import { api } from "./session";

/** Works without HTTPS too, unlike `crypto.randomUUID`. */
const newKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

/**
 * The `Idempotency-Key` of a request. Repeating the same request after an unclear failure, for example a
 * timeout, sends the same key, so the server does not do it twice. Another request gets a new key.
 */
export function useRequestKey() {
  const last = useRef<{ request: string; key: string }>(undefined);
  return {
    of: (request: unknown): string => {
      const text = JSON.stringify(request);
      if (last.current?.request !== text) last.current = { request: text, key: newKey() };
      return last.current.key;
    },
    /** The action is done, so the same request is a new one from now on. */
    finish: () => {
      last.current = undefined;
    },
  };
}

/**
 * Records something that has happened and is never edited, such as a payment. The same request is sent with the same
 * key, so that sending it again after an unclear failure records nothing twice. It is never sent again by itself, also
 * not after being offline.
 *
 * @param list Path of the list that shows it, which starts the keys of its queries.
 * @param affects Paths of everything that changes with it.
 */
export function useRecord<Details extends { id: string }>({
  path,
  list = path,
  details,
  affects,
}: {
  path: string;
  list?: string;
  details: z.ZodType<Details>;
  affects: readonly string[];
}) {
  const client = useQueryClient();
  const key = useRequestKey();
  return useMutation({
    networkMode: "always",
    mutationFn: async (body: object) =>
      (await api.post(path, details, body, { idempotencyKey: key.of([path, body]) })).data,
    onSuccess: (saved) => {
      key.finish();
      client.setQueryData([list, "details", saved.id], saved);
    },
    // It may be recorded although no answer arrived.
    onSettled: () => refresh(client, affects),
  });
}

/** Takes something recorded back with an opposite entry. The API refuses to do it a second time. */
export function useReversal<Details, Body extends { reason: string }>({
  path,
  details,
  affects,
}: {
  path: string;
  details: z.ZodType<Details>;
  affects: readonly string[];
}) {
  const client = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: async ({ id, ...body }: Body & { id: string }) =>
      (await api.post(`${path}/${id}/reverse`, details, body)).data,
    onSettled: () => refresh(client, affects),
  });
}

export interface ConfirmRequest {
  id: string;
  /** Of the draft that the user has seen. */
  updatedAt: string;
}

/**
 * An action on a saved document, such as confirming or cancelling it. Repeating the same one after an unclear
 * failure does not do it twice.
 *
 * @param affects Paths of other lists that change with it.
 */
export function useDocumentAction<Details extends { id: string }, Request extends { id: string }>(
  path: string,
  action: string,
  details: z.ZodType<Details>,
  affects: readonly string[],
  toBody: (request: Request) => object | undefined,
) {
  const client = useQueryClient();
  const key = useRequestKey();
  return useMutation({
    mutationFn: async (request: Request) => {
      const { id } = request;
      const body = toBody(request);
      const idempotencyKey = key.of([id, body]);
      return toSaved(await api.post(`${path}/${id}/${action}`, details, body, { idempotencyKey }));
    },
    onSuccess: (saved) => {
      key.finish();
      client.setQueryData([path, "details", saved.data.id], saved.data);
      refresh(client, [path, ...affects]);
    },
    // It may be done although no answer arrived, or somebody else may have changed the document.
    onError: () => refresh(client, [path, ...affects]),
  });
}

/**
 * Queries and mutations of documents, which are entered as a draft and then confirmed: purchase bills,
 * purchase returns and stock adjustments have the same endpoints.
 *
 * @param path Of the list. It also starts every query key.
 * @param affects Paths of other lists that change when a document is confirmed.
 * @param confirmsVersion Sends the `updatedAt` of the draft that the user has seen with the confirmation, and the
 *   API confirms only that version.
 */
export function createDocuments<Row, Details extends Row & { id: string }, Input extends object>({
  path,
  row,
  details,
  affects,
  confirmsVersion = false,
}: {
  path: string;
  row: z.ZodType<Row>;
  details: z.ZodType<Details>;
  affects: readonly string[];
  confirmsVersion?: boolean;
}) {
  const { useList, useDetails } = createResource<Row, Details, Input>({ path, row, details });

  /** Shows the answer of the server at once, and loads the lists again. */
  const show = (client: QueryClient, { data }: Saved<Details>, paths: readonly string[]) => {
    client.setQueryData([path, "details", data.id], data);
    refresh(client, paths);
  };

  return {
    path,
    useList,
    useDetails,
    useCreate: () => {
      const client = useQueryClient();
      const key = useRequestKey();
      return useMutation({
        mutationFn: async (input: Input) => {
          const body = withoutEmpty(input);
          return toSaved(await api.post(path, details, body, { idempotencyKey: key.of(body) }));
        },
        onSuccess: (saved) => {
          key.finish();
          show(client, saved, [path]);
        },
      });
    },
    useUpdate: () => {
      const client = useQueryClient();
      return useMutation({
        mutationFn: async ({ id, changes }: { id: string; changes: Partial<Input> }) =>
          toSaved(await api.patch(`${path}/${id}`, details, changes)),
        onSuccess: (saved) => show(client, saved, [path]),
      });
    },
    useConfirm: () =>
      useDocumentAction(path, "confirm", details, affects, ({ updatedAt }: ConfirmRequest) =>
        confirmsVersion ? { updatedAt } : undefined,
      ),
    useDelete: () => {
      const client = useQueryClient();
      return useMutation({
        mutationFn: async (id: string) => api.delete(`${path}/${id}`),
        onSuccess: (_, id) => {
          // Its page is still open for a moment and must not ask for it again.
          client.removeQueries({ queryKey: [path, "details", id], type: "inactive" });
          void client.invalidateQueries({ queryKey: [path, "list"] });
          void client.invalidateQueries({ queryKey: [path, "latest"] });
        },
      });
    },
  };
}

export type Documents<Row, Details extends Row & { id: string }, Input extends object> = ReturnType<
  typeof createDocuments<Row, Details, Input>
>;

/** What every document of the API has. */
export const documentFields = {
  id: z.string(),
  status: z.enum(["DRAFT", "CONFIRMED", "CANCELLED"]),
  notes: z.string().nullable(),
  createdAt: z.string(),
  createdById: z.string(),
  updatedAt: z.string(),
  updatedById: z.string().nullable(),
  confirmedAt: z.string().nullable(),
  confirmedById: z.string().nullable(),
};

/** What everything has that is recorded at once and never edited, such as a payment. */
export const postingFields = {
  status: z.enum(["POSTED", "REVERSED"]),
  reversedAt: z.string().nullable(),
  reversedById: z.string().nullable(),
  reversalReason: z.string().nullable(),
  createdAt: z.string(),
  createdById: z.string(),
};

/** A draft gets its number when it is confirmed. */
export const NO_NUMBER = "No number yet";
