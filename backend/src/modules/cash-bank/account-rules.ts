import type { Decimal } from "../../common/decimal.ts";
import { invalid } from "../../common/errors.ts";
import type {
  AccountAdjustmentType,
  FinancialAccountKind,
  MoneyDirection,
  PaymentMethodKind,
} from "../../generated/prisma/enums.ts";

/** Cash is in a drawer. UPI, bank transfers and cheques go through a bank. Anything else may use either (CB-03). */
export const fitsMethod = (method: PaymentMethodKind, account: FinancialAccountKind): boolean =>
  method === "OTHER" || (method === "CASH") === (account === "CASH");

/** Whether a reference names one transaction. One user may call it UPI and another one a bank transfer. */
export const isUniqueReference = (method: PaymentMethodKind): boolean => method === "UPI" || method === "BANK_TRANSFER";

const DIRECTIONS: Partial<Record<AccountAdjustmentType, MoneyDirection>> = {
  OWNER_CONTRIBUTION: "IN",
  OWNER_WITHDRAWAL: "OUT",
};

/** Which way the money goes. The type decides it, unless both ways are possible (CB-23). */
export function directionOf(type: AccountAdjustmentType, requested: MoneyDirection | undefined): MoneyDirection {
  const only = DIRECTIONS[type];
  if (only && requested !== undefined && requested !== only) {
    throw invalid("DIRECTION_NOT_ALLOWED", "direction", `This type of adjustment is always ${only}`);
  }
  const direction = requested ?? only ?? (type === "OPENING_BALANCE" ? "IN" : undefined);
  if (!direction) throw invalid("DIRECTION_REQUIRED", "direction", "Say whether money came IN or went OUT");
  return direction;
}

/** An account may open with nothing in it. Everything but an opening balance says what it was. */
export function assertAdjustment(type: AccountAdjustmentType, amount: Decimal, notes: string | null): void {
  if (type === "OPENING_BALANCE") return;
  if (amount.isZero()) throw invalid("AMOUNT_REQUIRED", "amount", "The amount must be above 0");
  if (notes === null) throw invalid("NOTES_REQUIRED", "notes", "Say in the notes what this money was");
}

/** Only a bank lets an account be overdrawn when it opens. */
export function assertOpening(kind: FinancialAccountKind, direction: MoneyDirection, amount: Decimal): void {
  if (direction === "IN") return;
  if (kind === "CASH") {
    throw invalid("DIRECTION_NOT_ALLOWED", "direction", "A cash account cannot open below zero");
  }
  if (amount.isZero()) throw invalid("AMOUNT_REQUIRED", "amount", "The amount must be above 0");
}
