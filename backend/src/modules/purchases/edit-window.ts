import { type BusinessDate, addDays, today } from "../../common/business-date.ts";

/** How long a purchase bill can be edited, from the day on which it was entered. */
export const EDIT_DAYS = 30;

/** When a bill was entered. Corrections do not change that, so they do not extend the time. */
interface Entered {
  createdAt: Date;
}

/** The last day on which a bill can be edited, in the time zone of the business. */
export const editableUntil = ({ createdAt }: Entered, timezone: string): BusinessDate =>
  addDays(today(timezone, createdAt), EDIT_DAYS);

export const isEditWindowOpen = (bill: Entered, timezone: string, now = new Date()): boolean =>
  today(timezone, now) <= editableUntil(bill, timezone);
