import type { BusinessDate } from "../../common/business-date.ts";
import { invalid } from "../../common/errors.ts";
import type { PaymentMethodKind } from "../../generated/prisma/enums.ts";

/** A cheque counts when it is received or given, but not before its own date (FD-06). */
export function assertChequeDetails(
  kind: PaymentMethodKind,
  details: { paymentDate: BusinessDate; referenceNumber: string | null; chequeDate: BusinessDate | null },
): void {
  const { paymentDate, referenceNumber, chequeDate } = details;
  if (kind !== "CHEQUE") {
    if (chequeDate === null) return;
    throw invalid("CHEQUE_DATE_NOT_ALLOWED", "chequeDate", "Only a cheque has a cheque date");
  }
  if (referenceNumber === null) {
    throw invalid("CHEQUE_DETAILS_REQUIRED", "referenceNumber", "Enter the number of the cheque");
  }
  if (chequeDate === null) throw invalid("CHEQUE_DETAILS_REQUIRED", "chequeDate", "Enter the date of the cheque");
  if (chequeDate > paymentDate) {
    const message = "Record a post-dated cheque when its date has come";
    throw invalid("CHEQUE_POST_DATED", "chequeDate", message);
  }
}
