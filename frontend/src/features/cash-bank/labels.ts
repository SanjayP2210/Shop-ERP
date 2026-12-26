import { Exact } from "@/lib/amounts";
import { formatMoney } from "@/lib/format";
import { ADJUSTMENT_TYPES, type AccountKind, type AdjustmentType, type Direction } from "./api";

export const ACCOUNT_KINDS: Record<AccountKind, string> = { CASH: "Cash account", BANK: "Bank account" };
export const ACCOUNT_KIND_OPTIONS = (["CASH", "BANK"] as const).map((value) => ({
  value,
  label: ACCOUNT_KINDS[value],
}));

/** What the API stores of an account number, as banks write it. */
export const maskedNumber = (lastDigits: string) => `•••• ${lastDigits}`;

interface Change {
  direction: Direction;
  amount: string;
}

/** An opening balance as a number. A bank account can open overdrawn. */
export const signedAmount = ({ direction, amount }: Change) =>
  direction === "OUT" ? new Exact(amount).negated().toFixed() : amount;

/** What an adjustment does to the balance, with its sign. An opening balance is the balance itself. */
export const formatChange = ({ adjustmentType, ...change }: Change & { adjustmentType: AdjustmentType }) =>
  (change.direction === "IN" && adjustmentType !== "OPENING_BALANCE" ? "+" : "") + formatMoney(signedAmount(change));

/** Entries of a statement. */
export const ENTRY_TYPES: Record<string, string> = {
  OPENING_BALANCE: "Opening balance",
  CUSTOMER_RECEIPT: "Customer receipt",
  SUPPLIER_PAYMENT: "Supplier payment",
  CUSTOMER_REFUND: "Customer refund",
  SUPPLIER_REFUND: "Supplier refund",
  EXPENSE: "Expense",
  TRANSFER: "Transfer",
  OWNER_CONTRIBUTION: "Owner contribution",
  OWNER_WITHDRAWAL: "Owner withdrawal",
  COUNT_DIFFERENCE: "Count difference",
  OTHER: "Other money",
  REVERSAL: "Reversal",
};

export const ADJUSTMENT_TYPE_OPTIONS = ADJUSTMENT_TYPES.map((value) => ({
  value,
  label: ENTRY_TYPES[value] ?? value,
}));

interface AdjustmentKind {
  explanation: string;
  /** Which way the money goes, if the type decides it. */
  direction?: Direction;
  /** Otherwise, what the user chooses between. */
  choices?: Record<Direction, string>;
}

/** As in backend/src/modules/cash-bank/account-rules.ts. */
export const ADJUSTMENT_KINDS: Record<AdjustmentType, AdjustmentKind> = {
  OPENING_BALANCE: {
    explanation:
      "What was in the account at the start of a day. Whatever is dated before that day no longer counts, because the opening balance already contains it.",
    choices: { IN: "Money was in the account", OUT: "The account was overdrawn" },
  },
  OWNER_CONTRIBUTION: {
    explanation: "Money that the owner put into the business. It always increases the balance, and is not income.",
    direction: "IN",
  },
  OWNER_WITHDRAWAL: {
    explanation: "Money that the owner took out. It always decreases the balance, and is not an expense.",
    direction: "OUT",
  },
  COUNT_DIFFERENCE: {
    explanation: "The counted cash or the bank says something else than the records. It is neither income nor expense.",
    choices: { IN: "There is more than recorded", OUT: "There is less than recorded" },
  },
  OTHER: {
    explanation: "Money that is neither a payment, an expense nor a transfer. It is neither income nor expense.",
    choices: { IN: "Money came in", OUT: "Money went out" },
  },
};
