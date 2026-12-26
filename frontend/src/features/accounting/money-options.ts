import * as z from "zod";
import { optionalDate, optionalLine, optionalText, requiredDate } from "@/lib/validation";
import { type PaymentMethod, useAccountOptions, usePaymentMethods } from "./api";

/** What every form that records money has. */
export interface MoneyValues {
  paymentDate: string;
  paymentMethodId: string;
  financialAccountId: string;
  referenceNumber: string;
  chequeDate: string;
  notes: string;
}

export const moneyValues = (today: string): MoneyValues => ({
  paymentDate: today,
  paymentMethodId: "",
  financialAccountId: "",
  referenceNumber: "",
  chequeDate: "",
  notes: "",
});

export const moneyShape = (today: string) => ({
  paymentDate: requiredDate.refine((date) => date <= today, "The date must not be in the future"),
  paymentMethodId: z.string().min(1, "Choose a payment method"),
  financialAccountId: z.string(),
  referenceNumber: optionalLine(100),
  chequeDate: optionalDate,
  notes: optionalText(2000),
});

/** As in backend/src/modules/settings/cheque-details.ts. */
export function chequeProblems(
  values: { paymentDate: string; referenceNumber: string | null; chequeDate: string | null },
  method: PaymentMethod | undefined,
): { field: "referenceNumber" | "chequeDate"; message: string }[] {
  if (method?.kind !== "CHEQUE") return [];
  const { paymentDate, referenceNumber, chequeDate } = values;
  return [
    ...(referenceNumber === null
      ? [{ field: "referenceNumber" as const, message: "Enter the number of the cheque" }]
      : []),
    ...(chequeDate === null
      ? [{ field: "chequeDate" as const, message: "Enter the date of the cheque" }]
      : chequeDate > paymentDate
        ? [{ field: "chequeDate" as const, message: "Record a post-dated cheque when its date has come" }]
        : []),
  ];
}

/** The methods and accounts of this business, and which account a method uses. */
export function useMoneyOptions(methodId: string, accountId: string) {
  const methods = usePaymentMethods();
  const accounts = useAccountOptions();
  const method = methods.data?.find(({ id }) => id === methodId);
  // As in backend/src/modules/cash-bank/account-rules.ts.
  const fitting = (accounts.data ?? []).filter(
    ({ kind }) => method && (method.kind === "OTHER" || (method.kind === "CASH") === (kind === "CASH")),
  );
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
