import { ConflictException } from "@nestjs/common";
import { containsText } from "../../database/text-filter.ts";
import { violatedIndex } from "../../database/unique-violation.ts";

/** An Indian mobile number, with +91, 91, 0 or nothing in front. */
export const MOBILE = /^(?:\+?91|0)?([6-9][0-9]{9})$/;

/** By the name of the unique index. */
const DUPLICATES: Readonly<Record<string, { code: string; field: string; message: string }>> = {
  suppliers_tenant_id_supplier_code_key: {
    code: "SUPPLIER_CODE_EXISTS",
    field: "supplierCode",
    message: "Another creditor, possibly an inactive one, has this code",
  },
  suppliers_tenant_id_gstin_key: {
    code: "SUPPLIER_GSTIN_EXISTS",
    field: "gstin",
    message: "Another creditor, possibly an inactive one, has this GSTIN",
  },
  customers_tenant_id_customer_code_key: {
    code: "CUSTOMER_CODE_EXISTS",
    field: "customerCode",
    message: "Another debtor, possibly an inactive one, has this code",
  },
  customers_tenant_id_gstin_key: {
    code: "CUSTOMER_GSTIN_EXISTS",
    field: "gstin",
    message: "Another debtor, possibly an inactive one, has this GSTIN",
  },
};

/**
 * Answers `409` when a code or GSTIN is taken. The unique indexes decide, because two requests can use
 * the same value at once.
 */
export async function rejectDuplicates<T>(saving: Promise<T>): Promise<T> {
  try {
    return await saving;
  } catch (error) {
    const duplicate = DUPLICATES[violatedIndex(error) ?? ""];
    if (!duplicate) throw error;
    const { code, field, message } = duplicate;
    throw new ConflictException({ code, message, errors: [{ field, message }] });
  }
}

export interface Warning {
  field: string;
  message: string;
}

/** The same text in any case. Prisma does not escape the wildcards here either. */
export const equalsText = (text: string) => ({ equals: containsText(text).contains, mode: "insensitive" }) as const;

/**
 * How the same Indian mobile number can have been entered: with the country code, with a zero, or without both. Any
 * other number is only the same as itself.
 */
export function samePhones(phone: string): string[] {
  const mobile = MOBILE.exec(phone)?.[1];
  return mobile ? [mobile, `0${mobile}`, `91${mobile}`, `+91${mobile}`] : [phone];
}

type SameParty = { name: ReturnType<typeof equalsText> } | { phone: string };

/**
 * Two parties may share a name or phone number, but often it is the same one entered twice. So this is
 * reported with the saved record and does not prevent saving.
 *
 * @param saved The new values. Only these are compared.
 * @param findOther Finds another party of the same business and kind.
 */
export async function duplicateWarnings(
  kind: "supplier" | "customer",
  saved: { name?: string | null; phone?: string | null },
  findOther: (filter: SameParty) => Promise<object | null>,
): Promise<Warning[]> {
  const warnings: Warning[] = [];
  const noun = kind === "supplier" ? "creditor" : "debtor";
  if (saved.name && (await findOther({ name: equalsText(saved.name) }))) {
    warnings.push({ field: "name", message: `Another ${noun} has this name` });
  }
  if (saved.phone && (await findOther({ phone: saved.phone }))) {
    warnings.push({ field: "phone", message: `Another ${noun} has this phone number` });
  }
  return warnings;
}
