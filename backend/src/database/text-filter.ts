/** Finds text that contains `part`, ignoring case. Prisma does not escape the wildcards of LIKE. */
export const containsText = (part: string) =>
  ({ contains: part.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" }) as const;
