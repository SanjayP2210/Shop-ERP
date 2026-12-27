import type * as z from "zod";
import { ApiError, type QueryValues } from "./api-client";
import { type Page, getPage } from "./resource";

/** The most records that the API sends at once. */
const PAGE_SIZE = 100;
const PAGES_AT_ONCE = 4;
/** What a report reads at most: a year of a busy shop. More would keep the user and the server busy for too long. */
export const MOST_RECORDS = 10_000;
const ATTEMPTS = 3;

/**
 * Reads something that takes several requests. Somebody can record or cancel something between two of them.
 *
 * @param read Undefined if the answers do not fit together. Everything is then read again.
 */
export async function readTogether<T>(read: () => Promise<T | undefined>): Promise<T> {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const result = await read();
    if (result !== undefined) return result;
  }
  throw new ApiError(0, "LIST_CHANGED", "Something was recorded or changed while this was read. Try again.");
}

/** Calls the API for each item, a few at once and in the same order. */
export async function forEachOf<Item, T>(items: readonly Item[], call: (item: Item) => Promise<T>): Promise<T[]> {
  const results: T[] = [];
  for (let start = 0; start < items.length; start += PAGES_AT_ONCE) {
    results.push(...(await Promise.all(items.slice(start, start + PAGES_AT_ONCE).map(call))));
  }
  return results;
}

export interface WholeList<Row> {
  /** Undefined if there are too many to read. A sum of some of them would look like a total and be wrong. */
  rows: Row[] | undefined;
  /** How many there are, also if they are too many to read. */
  total: number;
  /** What the API says about the whole list besides its length, for example a sum. */
  meta: unknown;
}

/**
 * Every record of a list, for what the API cannot add up, search or filter itself. With every page the API must say
 * the same about the whole list, and each record must be there once. Otherwise one is missing or counted twice.
 *
 * @param query Without a page. It should sort by something that does not change.
 */
export function getWholeList<Row extends { id: string }>(
  path: string,
  row: z.ZodType<Row>,
  query: QueryValues,
  signal?: AbortSignal,
): Promise<WholeList<Row>> {
  const load = (page: number) => getPage(path, row, { ...query, page, pageSize: PAGE_SIZE }, signal);
  return readTogether(async () => {
    const first = await load(1);
    const { total, meta } = first;
    if (total > MOST_RECORDS) return { rows: undefined, total, meta };
    const others = Array.from({ length: Math.max(0, Math.ceil(total / PAGE_SIZE) - 1) }, (_, index) => index + 2);
    const pages = [first, ...(await forEachOf(others, load))];
    const rows = pages.flatMap((page) => page.rows);
    const isWhole = rows.length === total && new Set(rows.map(({ id }) => id)).size === total;
    return isWhole && pages.every((page) => aboutAll(page) === aboutAll(first)) ? { rows, total, meta } : undefined;
  });
}

/** Everything but the number of the page. */
const aboutAll = ({ meta }: Page<unknown>) => JSON.stringify({ ...(meta as object), page: undefined });
