import type { PaymentType } from "../../generated/prisma/enums.ts";
import type { PartyKind } from "../parties/index.ts";

/** The type of a payment that a source of money is, and of one that pays credit back. */
export const PAYMENT_TYPES = {
  customer: { payment: "CUSTOMER_RECEIPT", refund: "CUSTOMER_REFUND" },
  supplier: { payment: "SUPPLIER_PAYMENT", refund: "SUPPLIER_REFUND" },
} as const satisfies Record<PartyKind, Record<"payment" | "refund", PaymentType>>;
