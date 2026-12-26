import { keepPreviousData, useQuery } from "@tanstack/react-query";
import * as z from "zod";
import { ApiError, type QueryValues } from "@/lib/api-client";
import { useCan } from "@/lib/permissions";
import { api } from "@/lib/session";

// Read only. Receipts and refunds are recorded by their own workflows, and every balance is that of the API.

const outstandingSchema = z.object({
  /** What the customer owes, from the ledger. Negative for an advance. */
  balance: z.string(),
  /** Of all unpaid documents. */
  dueAmount: z.string(),
  /** Advances and credits that are not used yet. */
  creditAmount: z.string(),
});
export type Outstanding = z.infer<typeof outstandingSchema>;

/** What one customer has open. Nothing is asked for users who may not see ledgers. */
export function useCustomerOutstanding(customerId: string) {
  const canView = useCan()("customer-ledgers:view");
  return useQuery({
    queryKey: ["/outstanding/customers", "details", customerId],
    queryFn: async ({ signal }) =>
      (
        await api.get(`/outstanding/customers/${encodeURIComponent(customerId)}`, outstandingSchema, {
          query: { page: 1, pageSize: 1 },
          signal,
        })
      ).data,
    enabled: canView && customerId !== "",
  });
}

const entrySchema = z.object({
  id: z.string(),
  date: z.string(),
  type: z.string(),
  description: z.string().nullable(),
  document: z.object({ type: z.string(), id: z.string() }),
  debit: z.string(),
  credit: z.string(),
  /** After this entry. */
  balance: z.string(),
});
const statementSchema = z.object({
  party: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  openingBalance: z.string(),
  totalDebit: z.string(),
  totalCredit: z.string(),
  closingBalance: z.string(),
  entries: z.array(entrySchema),
});
export type LedgerEntry = z.infer<typeof entrySchema>;

export function useStatement(customerId: string, query: QueryValues) {
  return useQuery({
    queryKey: ["/customer-ledgers", customerId, query],
    queryFn: async ({ signal }) => {
      const path = `/customer-ledgers/${encodeURIComponent(customerId)}`;
      const { data, meta } = await api.get(path, statementSchema, { query, signal });
      const page = z.object({ total: z.number() }).safeParse(meta);
      if (!page.success) throw new ApiError(0, "UNEXPECTED_RESPONSE", "The server sent a list without its length.");
      return { ...data, total: page.data.total };
    },
    // Never the entries of another customer.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === customerId ? keepPreviousData(previous) : undefined,
    enabled: customerId !== "",
  });
}
