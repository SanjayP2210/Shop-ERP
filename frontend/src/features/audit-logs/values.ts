/** The values of a record are whatever the module stored, so they are read with care. */
export type Values = Readonly<Record<string, unknown>>;

export const isValues = (value: unknown): value is Values =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The same names as in backend/src/modules/audit-logs/value-visibility.ts. The API withholds a record that has
 * such a field, so this only matters if it ever does not.
 */
const SECRET_FIELD = /password|passcode|secret|token|credential|apikey|privatekey|cardnumber|accountnumber$/;

export const isSecret = (field: string) => SECRET_FIELD.test(field.replace(/[^a-z0-9]/gi, "").toLowerCase());

/** Words of field names that users read in another way. */
const WORDS: Readonly<Record<string, string>> = {
  id: "ID",
  gstin: "GSTIN",
  gst: "GST",
  hsn: "HSN",
  mrp: "MRP",
  pan: "PAN",
  ifsc: "IFSC",
  qr: "QR",
  customer: "debtor",
  supplier: "creditor",
};

/** `stateCode` as "State code". */
export function fieldLabel(field: string): string {
  const words = field
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .replace(/\w+/g, (word) => (Object.hasOwn(WORDS, word) ? WORDS[word]! : word));
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The lines of a purchase return are the one value that is stored as JSON in a text. Every other text is evidence
 * as it was entered, also if it looks like JSON, and stays as it is.
 */
export function storedValue(entityType: string, field: string, value: unknown): unknown {
  if (entityType !== "purchase_return" || field !== "items" || typeof value !== "string") return value;
  try {
    const lines: unknown = JSON.parse(value);
    return Array.isArray(lines) ? lines : value;
  } catch {
    return value;
  }
}

/** Whether two values are the same, whatever the order of their fields. */
export function isSame(first: unknown, second: unknown): boolean {
  if (first === second) return true;
  if (Array.isArray(first)) {
    return Array.isArray(second) && first.length === second.length && first.every((each, i) => isSame(each, second[i]));
  }
  if (!isValues(first) || !isValues(second)) return false;
  const fields = Object.keys(first);
  return (
    fields.length === Object.keys(second).length &&
    fields.every((field) => Object.hasOwn(second, field) && isSame(first[field], second[field]))
  );
}
