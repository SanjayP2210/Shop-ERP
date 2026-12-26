import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as z from "zod";
import type { QueryValues } from "@/lib/api-client";
import { postingFields, useRecord, useReversal } from "@/lib/documents";
import { VIEW_ACCOUNTS, useAllowed } from "@/lib/permissions";
import { createResource, pageOf, recordStatus, refresh, toSaved, totalOf } from "@/lib/resource";
import { api } from "@/lib/session";

const ACCOUNTS = "/financial-accounts";
const TRANSFERS = "/account-transfers";
const ADJUSTMENTS = "/account-adjustments";
/** What a transfer or adjustment changes. */
const AFFECTED = [ACCOUNTS, TRANSFERS, ADJUSTMENTS];

const kind = z.enum(["CASH", "BANK"]);
const direction = z.enum(["IN", "OUT"]);
export type AccountKind = z.infer<typeof kind>;
export type Direction = z.infer<typeof direction>;

const nameSchema = z.object({ id: z.string(), name: z.string(), kind });

/** The answer to a change, which has no balance. Only reading an account calculates that. */
const savedAccountSchema = nameSchema.extend({
  bankName: z.string().nullable(),
  accountNumberLast4: z.string().nullable(),
  notes: z.string().nullable(),
  status: recordStatus,
  /** The payment methods that use it by default, inactive ones included. */
  defaultFor: z.array(z.object({ id: z.string(), name: z.string() })),
  createdAt: z.string(),
  createdById: z.string().nullable(),
  updatedAt: z.string(),
  updatedById: z.string().nullable(),
});
const accountSchema = savedAccountSchema.extend({
  balance: z.string(),
  openingBalance: z.object({ id: z.string(), date: z.string(), direction, amount: z.string() }).nullable(),
});
export type Account = z.infer<typeof accountSchema>;

const getAccounts = async (query: QueryValues, signal: AbortSignal) =>
  (await api.get(ACCOUNTS, z.array(accountSchema), { query, signal })).data;

/** The API filters the accounts, and sends all that are left. */
export const useAccountPage = ({ kind, status, ...shown }: QueryValues) =>
  useQuery({
    queryKey: [ACCOUNTS, "list", { kind, status }],
    queryFn: ({ signal }) => getAccounts({ kind, status }, signal),
    placeholderData: keepPreviousData,
    select: (accounts) =>
      pageOf(accounts, shown, ({ name, bankName, accountNumberLast4 }) => [name, bankName, accountNumberLast4]),
  });

/** All accounts, inactive ones included, with their balances. Not asked for users who may not see them. */
export const useAccounts = () =>
  useQuery({
    queryKey: [ACCOUNTS, "list", {}],
    queryFn: ({ signal }) => getAccounts({}, signal),
    enabled: useAllowed(VIEW_ACCOUNTS),
  });

export const { useDetails: useAccount } = createResource({
  path: ACCOUNTS,
  row: accountSchema,
  details: accountSchema,
});

export const {
  useCreate: useCreateAccount,
  useUpdate: useUpdateAccount,
  useSetStatus: useSetAccountStatus,
} = createResource({
  path: ACCOUNTS,
  row: savedAccountSchema,
  details: savedAccountSchema,
  shownIn: ["/payments", "/expenses", TRANSFERS, ADJUSTMENTS],
});

const methodSchema = z.object({ id: z.string(), name: z.string(), kind: z.string(), status: recordStatus });
export type PaymentMethod = z.infer<typeof methodSchema>;

/** The payment methods of this business, inactive ones included. */
export const usePaymentMethods = () =>
  useQuery({
    queryKey: ["/payment-methods"],
    queryFn: async ({ signal }) => (await api.get("/payment-methods", z.array(methodSchema), { signal })).data,
  });

const optionSchema = nameSchema.extend({ defaultForMethodIds: z.array(z.string()) });
export type AccountOption = z.infer<typeof optionSchema>;

/** Names of the active cash and bank accounts, without balances. Everyone who records money may see them. */
export const useAccountOptions = () =>
  useQuery({
    queryKey: [`${ACCOUNTS}/options`],
    queryFn: async ({ signal }) => (await api.get(`${ACCOUNTS}/options`, z.array(optionSchema), { signal })).data,
  });

/** Which account a payment method uses unless another one is chosen. The API cannot take a default away again. */
export function useSetDefaultAccount() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ methodId, accountId }: { methodId: string; accountId: string }) =>
      toSaved(await api.put(`${ACCOUNTS}/defaults/${methodId}`, savedAccountSchema, { financialAccountId: accountId })),
    onSettled: () => refresh(client, [ACCOUNTS]),
  });
}

const entrySchema = z.object({
  id: z.string(),
  date: z.string(),
  type: z.string(),
  moneyIn: z.string(),
  moneyOut: z.string(),
  /** False before the opening balance, which already contains the entry. */
  counted: z.boolean(),
  /** After this entry, as the API calculates it. Null if it does not count. */
  balance: z.string().nullable(),
  documentNumber: z.string(),
  referenceNumber: z.string().nullable(),
  /** That of the original, for a reversal. */
  document: z.object({ type: z.string(), id: z.string() }),
});
/** The balances and totals are those of the whole period, whatever page was asked for. */
const statementSchema = z.object({
  account: nameSchema,
  openingBalance: z.string(),
  totalMoneyIn: z.string(),
  totalMoneyOut: z.string(),
  closingBalance: z.string(),
  entries: z.array(entrySchema),
});
export type StatementEntry = z.infer<typeof entrySchema>;

async function getStatement(accountId: string, query: QueryValues, signal: AbortSignal) {
  const path = `${ACCOUNTS}/${encodeURIComponent(accountId)}/statement`;
  const { data, meta } = await api.get(path, statementSchema, { query, signal });
  return { ...data, total: totalOf(meta) };
}

export const useStatement = (accountId: string, query: QueryValues) =>
  useQuery({
    queryKey: [`${ACCOUNTS}/statement`, accountId, query],
    queryFn: ({ signal }) => getStatement(accountId, query, signal),
    staleTime: 0,
    // Never the entries of another account.
    placeholderData: (previous, before) => (before?.queryKey[1] === accountId ? previous : undefined),
    enabled: accountId !== "",
  });

const RECENT = 10;

/** The last entries, newest first. A statement starts with the oldest one, so they are on its last two pages. */
export const useRecentEntries = (accountId: string) =>
  useQuery({
    queryKey: [`${ACCOUNTS}/recent`, accountId],
    queryFn: async ({ signal }) => {
      const { total } = await getStatement(accountId, { page: 1, pageSize: 1 }, signal);
      const last = Math.max(1, Math.ceil(total / RECENT));
      const pages = await Promise.all(
        [last - 1, last]
          .filter((page) => page > 0)
          .map((page) => getStatement(accountId, { page, pageSize: RECENT }, signal)),
      );
      return pages
        .flatMap(({ entries }) => entries)
        .slice(-RECENT)
        .reverse();
    },
    staleTime: 0,
  });

const transferSchema = z.object({
  id: z.string(),
  transferNumber: z.string(),
  transferDate: z.string(),
  fromAccount: nameSchema,
  toAccount: nameSchema,
  amount: z.string(),
  referenceNumber: z.string().nullable(),
  notes: z.string().nullable(),
  ...postingFields,
});
export type Transfer = z.infer<typeof transferSchema>;

export const { useList: useTransfers, useDetails: useTransfer } = createResource({
  path: TRANSFERS,
  row: transferSchema,
  details: transferSchema,
});
export const useRecordTransfer = () => useRecord({ path: TRANSFERS, details: transferSchema, affects: AFFECTED });
export const useReverseTransfer = () => useReversal({ path: TRANSFERS, details: transferSchema, affects: AFFECTED });

export const ADJUSTMENT_TYPES = [
  "OPENING_BALANCE",
  "OWNER_CONTRIBUTION",
  "OWNER_WITHDRAWAL",
  "COUNT_DIFFERENCE",
  "OTHER",
] as const;
export type AdjustmentType = (typeof ADJUSTMENT_TYPES)[number];

const adjustmentSchema = z.object({
  id: z.string(),
  adjustmentNumber: z.string(),
  adjustmentType: z.enum(ADJUSTMENT_TYPES),
  adjustmentDate: z.string(),
  financialAccount: nameSchema,
  direction,
  amount: z.string(),
  notes: z.string().nullable(),
  ...postingFields,
});
export type Adjustment = z.infer<typeof adjustmentSchema>;

export const { useList: useAdjustments, useDetails: useAdjustment } = createResource({
  path: ADJUSTMENTS,
  row: adjustmentSchema,
  details: adjustmentSchema,
});
export const useRecordAdjustment = () => useRecord({ path: ADJUSTMENTS, details: adjustmentSchema, affects: AFFECTED });
export const useReverseAdjustment = () =>
  useReversal({ path: ADJUSTMENTS, details: adjustmentSchema, affects: AFFECTED });
