import { describe, expect, it } from "@jest/globals";
import type { PaymentMethodKind } from "../../generated/prisma/enums.ts";
import { assertChequeDetails } from "./cheque-details.ts";

const check = (kind: PaymentMethodKind, referenceNumber: string | null, chequeDate: string | null) => {
  try {
    assertChequeDetails(kind, { paymentDate: "2026-12-25", referenceNumber, chequeDate });
  } catch (error) {
    return (error as { getResponse(): { code: string } }).getResponse().code;
  }
  return "allowed";
};

describe("assertChequeDetails", () => {
  it.each([
    ["CHEQUE", "000123", "2026-12-25", "allowed"],
    ["CHEQUE", "000123", "2026-12-01", "allowed"],
    ["CHEQUE", "000123", "2026-12-26", "CHEQUE_POST_DATED"],
    ["CHEQUE", null, "2026-12-25", "CHEQUE_DETAILS_REQUIRED"],
    ["CHEQUE", "000123", null, "CHEQUE_DETAILS_REQUIRED"],
    ["CASH", null, null, "allowed"],
    ["UPI", "412345678901", null, "allowed"],
    ["UPI", "412345678901", "2026-12-25", "CHEQUE_DATE_NOT_ALLOWED"],
  ] as const)("%s with number %s and date %s: %s", (kind, reference, date, expected) => {
    expect(check(kind, reference, date)).toBe(expected);
  });
});
