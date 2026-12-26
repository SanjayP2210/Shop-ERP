import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as z from "zod";
import { ApiError, type QueryValues } from "@/lib/api-client";
import { useRequestKey } from "@/lib/documents";
import { useCan } from "@/lib/permissions";
import { getPage, refresh } from "@/lib/resource";
import { api } from "@/lib/session";

/** Every list that money, allocations and opening balances change. */
const MONEY = [
  "/payments",
  "/payment-allocations",
  "/opening-balances",
  "/outstanding/customers",
  "/outstanding/suppliers",
  "/customer-ledgers",
  "/supplier-ledgers",
  "/sales",
  "/sales-returns",
  "/purchase-bills",
  "/purchase-returns",
];

export type PartyKind = "customer" | "supplier";
export const PAYMENT_TYPES = ["CUSTOMER_RECEIPT", "SUPPLIER_PAYMENT", "CUSTOMER_REFUND", "SUPPLIER_REFUND"] as const;
export type PaymentType = (typeof PAYMENT_TYPES)[number];
export type SourceType = "PAYMENT" | "SALES_RETURN" | "PURCHASE_RETURN" | "OPENING_BALANCE";
export type TargetType = "SALE" | "PURCHASE" | "PAYMENT" | "OPENING_BALANCE";
export type RecordType = SourceType | TargetType;

const partySchema = z.object({
  kind: z.enum(["customer", "supplier"]),
  id: z.string(),
  code: z.string(),
  name: z.string(),
});
const status = z.enum(["POSTED", "REVERSED"]);

// Amounts of suppliers are absent for users who may not see costs.
const paymentSchema = z.object({
  id: z.string(),
  paymentNumber: z.string(),
  paymentType: z.enum(PAYMENT_TYPES),
  paymentDate: z.string(),
  party: partySchema,
  amount: z.string().optional(),
  allocatedAmount: z.string().optional(),
  unallocatedAmount: z.string().optional(),
  paymentMethod: z.object({ id: z.string(), name: z.string(), kind: z.string() }),
  financialAccount: z.object({ id: z.string(), name: z.string() }).nullable(),
  referenceNumber: z.string().nullable(),
  chequeDate: z.string().nullable(),
  notes: z.string().nullable(),
  status,
  reversedAt: z.string().nullable(),
  reversedById: z.string().nullable(),
  reversalReason: z.string().nullable(),
  createdAt: z.string(),
  createdById: z.string(),
});
const side = <Type extends string>(types: readonly [Type, ...Type[]]) =>
  z.object({ type: z.enum(types), id: z.string(), number: z.string().nullable(), date: z.string() });
const allocationSchema = z.object({
  id: z.string(),
  source: side<SourceType>(["PAYMENT", "SALES_RETURN", "PURCHASE_RETURN", "OPENING_BALANCE"]),
  target: side<TargetType>(["SALE", "PURCHASE", "PAYMENT", "OPENING_BALANCE"]),
  amount: z.string().optional(),
  allocationDate: z.string(),
  releasedAt: z.string().nullable(),
  releaseReason: z.string().nullable(),
});
const paymentDetailsSchema = paymentSchema.extend({ allocations: z.array(allocationSchema) });
export type Payment = z.infer<typeof paymentSchema>;
export type PaymentDetails = z.infer<typeof paymentDetailsSchema>;
export type Allocation = z.infer<typeof allocationSchema>;

export const usePayments = (query: QueryValues, { enabled = true }: { enabled?: boolean } = {}) =>
  useQuery({
    queryKey: ["/payments", "list", query],
    queryFn: ({ signal }) => getPage("/payments", paymentSchema, query, signal),
    placeholderData: keepPreviousData,
    enabled,
  });

export const usePayment = (id: string) =>
  useQuery({
    queryKey: ["/payments", "details", id],
    queryFn: async ({ signal }) =>
      (await api.get(`/payments/${encodeURIComponent(id)}`, paymentDetailsSchema, { signal })).data,
    staleTime: 0,
  });

/**
 * Records money that has moved. The same request is sent with the same key, so that sending it again after an
 * unclear failure records nothing twice. It is never sent again by itself, also not after being offline.
 */
export function useRecordMoney(path: string) {
  const client = useQueryClient();
  const key = useRequestKey();
  return useMutation({
    networkMode: "always",
    mutationFn: async (body: object) =>
      (await api.post(path, paymentDetailsSchema, body, { idempotencyKey: key.of([path, body]) })).data,
    onSuccess: (payment) => {
      key.finish();
      client.setQueryData(["/payments", "details", payment.id], payment);
    },
    // It may be recorded although no answer arrived.
    onSettled: () => refresh(client, MONEY),
  });
}

export function useReversePayment(id: string) {
  const client = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: async (body: { reason: string; confirmMoneyReturned?: true; moneyMoved?: boolean }) =>
      (await api.post(`/payments/${id}/reverse`, paymentDetailsSchema, body)).data,
    onSettled: () => refresh(client, MONEY),
  });
}

/** What was allocated from or to one record, released allocations included. */
export const useAllocations = (recordType: RecordType, recordId: string, page: number, pageSize: number) =>
  useQuery({
    queryKey: ["/payment-allocations", recordType, recordId, page, pageSize],
    queryFn: ({ signal }) =>
      getPage("/payment-allocations", allocationSchema, { recordType, recordId, page, pageSize }, signal),
  });

export function useAllocate() {
  const client = useQueryClient();
  const key = useRequestKey();
  return useMutation({
    networkMode: "always",
    mutationFn: async (body: {
      partyKind: PartyKind;
      source: { type: SourceType; id: string };
      targets: { type: TargetType; id: string; amount: string }[];
    }) => api.post("/payment-allocations", z.array(allocationSchema), body, { idempotencyKey: key.of(body) }),
    onSuccess: () => key.finish(),
    onSettled: () => refresh(client, MONEY),
  });
}

export function useReleaseAllocation() {
  const client = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api.post(`/payment-allocations/${id}/release`, allocationSchema, { reason }),
    onSettled: () => refresh(client, MONEY),
  });
}

const open = <Type extends string>(types: readonly [Type, ...Type[]]) =>
  z.object({
    type: z.enum(types),
    id: z.string(),
    /** Null for an opening balance. */
    number: z.string().nullable(),
    date: z.string(),
    totalAmount: z.string(),
  });
const amounts = {
  /** From the ledger. Negative for an advance. */
  balance: z.string(),
  /** Of all unpaid documents. */
  dueAmount: z.string(),
  /** Advances and credits that are not used yet. */
  creditAmount: z.string(),
};
const dueSchema = open<TargetType>(["SALE", "PURCHASE", "PAYMENT", "OPENING_BALANCE"]).extend({
  outstandingAmount: z.string(),
  ageDays: z.number(),
});
const creditSchema = open<SourceType>(["PAYMENT", "SALES_RETURN", "PURCHASE_RETURN", "OPENING_BALANCE"]).extend({
  availableAmount: z.string(),
});
const partyOutstandingSchema = z.object({
  ...amounts,
  documents: z.array(dueSchema),
  credits: z.array(creditSchema),
});
export type OpenDocument = z.infer<typeof dueSchema>;
export type Credit = z.infer<typeof creditSchema>;

const outstandingRowSchema = z.object({
  ...amounts,
  id: z.string(),
  code: z.string(),
  name: z.string(),
  oldestDueDate: z.string().nullable(),
});
export type OutstandingRow = z.infer<typeof outstandingRowSchema>;

export const useOutstandingParties = (kind: PartyKind, query: QueryValues, { enabled = true } = {}) =>
  useQuery({
    queryKey: [`/outstanding/${kind}s`, "list", query],
    queryFn: ({ signal }) => getPage(`/outstanding/${kind}s`, outstandingRowSchema, query, signal),
    placeholderData: keepPreviousData,
    enabled,
  });

/** What one customer or supplier has open: a page of unpaid documents, and all unused advances and credits. */
export function usePartyOutstanding(kind: PartyKind, partyId: string, page = 1, pageSize = 25) {
  return useQuery({
    queryKey: [`/outstanding/${kind}s`, "documents", partyId, page, pageSize],
    queryFn: async ({ signal }) => {
      const path = `/outstanding/${kind}s/${encodeURIComponent(partyId)}`;
      const { data, meta } = await api.get(path, partyOutstandingSchema, { query: { page, pageSize }, signal });
      const length = z.object({ total: z.number() }).safeParse(meta);
      if (!length.success) throw new ApiError(0, "UNEXPECTED_RESPONSE", "The server sent a list without its length.");
      return { ...data, total: length.data.total };
    },
    staleTime: 0,
    // Never the documents of another party.
    placeholderData: (previous, query) => (query?.queryKey[2] === partyId ? previous : undefined),
    enabled: partyId !== "",
  });
}

const methodSchema = z.object({ id: z.string(), name: z.string(), kind: z.string(), status: z.string() });
export type PaymentMethod = z.infer<typeof methodSchema>;

export const usePaymentMethods = () =>
  useQuery({
    queryKey: ["/payment-methods"],
    queryFn: async ({ signal }) => (await api.get("/payment-methods", z.array(methodSchema), { signal })).data,
  });

const accountSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["CASH", "BANK"]),
  defaultForMethodIds: z.array(z.string()),
});

/** Names of the active cash and bank accounts, without balances. */
export const useAccountOptions = () =>
  useQuery({
    queryKey: ["/financial-accounts/options"],
    queryFn: async ({ signal }) =>
      (await api.get("/financial-accounts/options", z.array(accountSchema), { signal })).data,
  });

const openingSchema = z.object({
  id: z.string(),
  party: partySchema,
  kind: z.enum(["DUE", "ADVANCE"]),
  balanceDate: z.string(),
  amount: z.string().optional(),
  allocatedAmount: z.string().optional(),
  remainingAmount: z.string().optional(),
  notes: z.string().nullable(),
  status,
  reversedAt: z.string().nullable(),
  reversalReason: z.string().nullable(),
  createdAt: z.string(),
  createdById: z.string(),
});
export type OpeningBalance = z.infer<typeof openingSchema>;

export const useOpeningBalances = (query: QueryValues) =>
  useQuery({
    queryKey: ["/opening-balances", "list", query],
    queryFn: ({ signal }) => getPage("/opening-balances", openingSchema, query, signal),
    placeholderData: keepPreviousData,
  });

export const useOpeningBalance = (id: string) =>
  useQuery({
    queryKey: ["/opening-balances", "details", id],
    queryFn: async ({ signal }) =>
      (await api.get(`/opening-balances/${encodeURIComponent(id)}`, openingSchema, { signal })).data,
    staleTime: 0,
  });

export function useCreateOpeningBalance() {
  const client = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: (body: object) => api.post("/opening-balances", openingSchema, body),
    onSettled: () => refresh(client, MONEY),
  });
}

export function useReverseOpeningBalance() {
  const client = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api.post(`/opening-balances/${id}/reverse`, openingSchema, { reason }),
    onSettled: () => refresh(client, MONEY),
  });
}

const RETURNS = {
  SALES_RETURN: { path: "/sales-returns", document: "/sales", type: "SALE" },
  PURCHASE_RETURN: { path: "/purchase-returns", document: "/purchase-bills", type: "PURCHASE" },
} as const;
const returnOfSchema = z.union([
  z.object({ saleId: z.string(), appliedAmount: z.string().optional() }),
  z.object({ purchase: z.object({ id: z.string() }), appliedAmount: z.string().optional() }),
]);
const returnedDocumentSchema = z.object({
  id: z.string(),
  invoiceNumber: z.string().nullish(),
  purchaseNumber: z.string().nullish(),
  outstandingAmount: z.string().optional(),
});

/**
 * The bill behind the credit of a return. While anything is outstanding on it, the API refuses to pay the credit out.
 *
 * @param enabled False for users who may not open both.
 */
export const useReturnedDocument = (type: "SALES_RETURN" | "PURCHASE_RETURN", returnId: string, enabled: boolean) => {
  const { path, document, type: documentType } = RETURNS[type];
  return useQuery({
    queryKey: [path, "document", returnId],
    queryFn: async ({ signal }) => {
      const { data } = await api.get(`${path}/${encodeURIComponent(returnId)}`, returnOfSchema, { signal });
      const id = "saleId" in data ? data.saleId : data.purchase.id;
      const bill = (await api.get(`${document}/${encodeURIComponent(id)}`, returnedDocumentSchema, { signal })).data;
      return {
        type: documentType,
        id,
        number: bill.invoiceNumber ?? bill.purchaseNumber ?? null,
        outstandingAmount: bill.outstandingAmount,
        appliedAmount: data.appliedAmount,
      };
    },
    staleTime: 0,
    enabled,
  });
};

/** What a customer owes, or what is owed to a supplier. Nothing is asked for users who may not see it. */
export function usePartyBalance(kind: PartyKind, partyId: string) {
  const can = useCan();
  const mayView =
    kind === "customer" ? can("customer-ledgers:view") : can("supplier-ledgers:view", "inventory:view-cost");
  return useQuery({
    queryKey: [`/outstanding/${kind}s`, "details", partyId],
    queryFn: async ({ signal }) =>
      (
        await api.get(`/outstanding/${kind}s/${encodeURIComponent(partyId)}`, z.object(amounts), {
          query: { page: 1, pageSize: 1 },
          signal,
        })
      ).data,
    enabled: mayView && partyId !== "",
  });
}
