import { type BusinessDate, addDays, today } from "../../common/business-date.ts";

/** How long a purchase bill can be edited, from the day on which it was entered. */
export const EDIT_DAYS = 30;

/** When a bill was entered. A correction counts from the first bill, so that it does not extend the time. */
interface Entered {
  createdAt: Date;
  firstEnteredAt: Date | null;
}

/** The last day on which a bill can be edited, in the time zone of the business. */
export const editableUntil = ({ createdAt, firstEnteredAt }: Entered, timezone: string): BusinessDate =>
  addDays(today(timezone, firstEnteredAt ?? createdAt), EDIT_DAYS);

export const isEditWindowOpen = (bill: Entered, timezone: string, now = new Date()): boolean =>
  today(timezone, now) <= editableUntil(bill, timezone);
