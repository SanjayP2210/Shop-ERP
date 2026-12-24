/** Email addresses are stored in lower case, and mobile numbers without separators. */
export function normalizeIdentifier(identifier: string): string {
  return identifier.includes("@") ? identifier.trim().toLowerCase() : identifier.replace(/[\s()-]/g, "");
}

export function userByIdentifier(identifier: string): { email: string } | { phone: string } {
  const value = normalizeIdentifier(identifier);
  return value.includes("@") ? { email: value } : { phone: value };
}
