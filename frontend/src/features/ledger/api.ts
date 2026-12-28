import { keepPreviousData, useQuery } from "@tanstack/react-query";
import * as z from "zod";
import { type PartyKind, usePartyBalance } from "@/features/accounting";
import type { QueryValues } from "@/lib/api-client";
import { getPage } from "@/lib/resource";
import { api } from "@/lib/session";

// Read only. Receipts and refunds are recorded by their own workflows, and every balance is that of the API.

/** What one customer has open. Nothing is asked for users who may not see ledgers. */
export const useCustomerOutstanding = (customerId: string) => usePartyBalance("customer", customerId);

// Users who may not see what suppliers are paid get the entries without amounts.
const entrySchema = z.object({
  id: z.string(),
  date: z.string(),
  type: z.string(),
  description: z.string().nullable(),
  document: z.object({ type: z.string(), id: z.string() }),
  debit: z.string().optional(),
  credit: z.string().optional(),
  /** After this entry, as the API calculates it. */
  balance: z.string().optional(),
});
const partyEntrySchema = entrySchema.extend({
  party: z.object({ id: z.string(), name: z.string() }),
  /** Without a number for an opening balance. */
  document: z.object({ type: z.string(), id: z.string(), number: z.string().nullable() }),
});
/** Only the sums. The entries come from {@link useLedgerEntries}, which can filter them. */
const statementSchema = z.object({
  openingBalance: z.string().optional(),
  totalDebit: z.string().optional(),
  totalCredit: z.string().optional(),
  closingBalance: z.string().optional(),
});
export type LedgerEntry = z.infer<typeof partyEntrySchema>;

/** Entries of all debtors or creditors, or of one. Each has the balance of its party after it. */
export const useLedgerEntries = (kind: PartyKind, query: QueryValues, enabled: boolean) =>
  useQuery({
    enabled,
    queryKey: [`/${kind}-ledgers`, "entries", query],
    queryFn: ({ signal }) => getPage(`/${kind}-ledgers`, partyEntrySchema, query, signal),
    // Never the entries of another party.
    placeholderData: (previous, previousQuery) =>
      (previousQuery?.queryKey[2] as QueryValues | undefined)?.partyId === query.partyId
        ? keepPreviousData(previous)
        : undefined,
  });

/** What one party owed before the first date and after the last one, and the sums between them. */
export function useStatement(kind: PartyKind, partyId: string, dates: { dateFrom?: string; dateTo?: string }) {
  return useQuery({
    queryKey: [`/${kind}-ledgers`, "statement", partyId, dates],
    queryFn: async ({ signal }) => {
      const path = `/${kind}-ledgers/${encodeURIComponent(partyId)}`;
      return (await api.get(path, statementSchema, { query: { ...dates, page: 1, pageSize: 1 }, signal })).data;
    },
  });
}
