import * as z from "zod";
import { optionalDate, optionalLine } from "@/lib/validation";
import { type AccountKind, type PaymentMethod, useAccountOptions, usePaymentMethods } from "./api";

/** How money moved. The names are those of the API. */
export interface MethodValues {
  paymentMethodId: string;
  financialAccountId: string;
  referenceNumber: string;
  chequeDate: string;
}

export const NO_METHOD: MethodValues = {
  paymentMethodId: "",
  financialAccountId: "",
  referenceNumber: "",
  chequeDate: "",
};

export const methodShape = {
  paymentMethodId: z.string().min(1, "Choose a payment method"),
  financialAccountId: z.string(),
  referenceNumber: optionalLine(100),
  chequeDate: optionalDate,
};

/** As in backend/src/modules/cash-bank/account-rules.ts. */
export const fitsMethod = (method: { kind: string }, account: { kind: AccountKind }) =>
  method.kind === "OTHER" || (method.kind === "CASH") === (account.kind === "CASH");

/** As in backend/src/modules/settings/cheque-details.ts. */
export function chequeProblems(
  paidOn: string,
  { referenceNumber, chequeDate }: { referenceNumber: string | null; chequeDate: string | null },
  method: PaymentMethod | undefined,
): { field: "referenceNumber" | "chequeDate"; message: string }[] {
  if (method?.kind !== "CHEQUE") return [];
  return [
    ...(referenceNumber === null
      ? [{ field: "referenceNumber" as const, message: "Enter the number of the cheque" }]
      : []),
    ...(chequeDate === null
      ? [{ field: "chequeDate" as const, message: "Enter the date of the cheque" }]
      : chequeDate > paidOn
        ? [{ field: "chequeDate" as const, message: "Record a post-dated cheque when its date has come" }]
        : []),
  ];
}

/** The methods and accounts of this business, and which account a method uses. */
export function useMethodOptions(methodId: string, accountId: string) {
  const methods = usePaymentMethods();
  const accounts = useAccountOptions();
  const method = methods.data?.find(({ id }) => id === methodId);
  const fitting = (accounts.data ?? []).filter((account) => method && fitsMethod(method, account));
  const usual = fitting.find(({ defaultForMethodIds }) => defaultForMethodIds.includes(methodId));
  const account = fitting.find(({ id }) => id === accountId) ?? usual;
  return {
    methods: (methods.data ?? []).filter(({ status }) => status === "ACTIVE"),
    method,
    accounts: fitting,
    account,
    // A failed refresh keeps what was loaded, so it does not take the form away.
    error: (methods.data ? null : methods.error) ?? (accounts.data ? null : accounts.error),
    retry: () => {
      void methods.refetch();
      void accounts.refetch();
    },
  };
}
export type MethodOptions = ReturnType<typeof useMethodOptions>;
