/** Phone numbers are stored without separators, so that they can be found and compared. */
export function normalizePhone(phone: string): string {
  return phone.replace(/[\s()-]/g, "");
}

/** Email addresses are stored in lower case, and mobile numbers without separators. */
export function normalizeIdentifier(identifier: string): string {
  return identifier.includes("@") ? identifier.trim().toLowerCase() : normalizePhone(identifier);
}

export function userByIdentifier(identifier: string): { email: string } | { phone: string } {
  const value = normalizeIdentifier(identifier);
  return value.includes("@") ? { email: value } : { phone: value };
}
