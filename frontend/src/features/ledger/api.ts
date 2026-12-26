import { keepPreviousData, useQuery } from "@tanstack/react-query";
import * as z from "zod";
import { type PartyKind, usePartyBalance } from "@/features/accounting";
import { ApiError, type QueryValues } from "@/lib/api-client";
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
const statementSchema = z.object({
  party: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  openingBalance: z.string().optional(),
  totalDebit: z.string().optional(),
  totalCredit: z.string().optional(),
  closingBalance: z.string().optional(),
  entries: z.array(entrySchema),
});
export type LedgerEntry = z.infer<typeof entrySchema>;

export function useStatement(kind: PartyKind, partyId: string, query: QueryValues) {
  return useQuery({
    queryKey: [`/${kind}-ledgers`, partyId, query],
    queryFn: async ({ signal }) => {
      const path = `/${kind}-ledgers/${encodeURIComponent(partyId)}`;
      const { data, meta } = await api.get(path, statementSchema, { query, signal });
      const page = z.object({ total: z.number() }).safeParse(meta);
      if (!page.success) throw new ApiError(0, "UNEXPECTED_RESPONSE", "The server sent a list without its length.");
      return { ...data, total: page.data.total };
    },
    // Never the entries of another party.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === partyId ? keepPreviousData(previous) : undefined,
    enabled: partyId !== "",
  });
}
