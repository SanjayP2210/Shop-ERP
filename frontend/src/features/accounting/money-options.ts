import { type MethodValues, NO_METHOD, methodShape } from "@/features/cash-bank";
import { optionalText, requiredDate } from "@/lib/validation";

/** What every form that records money has. */
export interface MoneyValues extends MethodValues {
  paymentDate: string;
  notes: string;
}

export const moneyValues = (today: string): MoneyValues => ({ paymentDate: today, ...NO_METHOD, notes: "" });

export const moneyShape = (today: string) => ({
  paymentDate: requiredDate.refine((date) => date <= today, "The date must not be in the future"),
  ...methodShape,
  notes: optionalText(2000),
});
