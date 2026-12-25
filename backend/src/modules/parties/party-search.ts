import { normalizePhone } from "../../common/identifier.ts";
import { containsText } from "../../database/text-filter.ts";

/** Filters of which one must match. The code is missing, because its column differs. */
export function partyMatches(search: string) {
  const text = containsText(search);
  const phone = normalizePhone(search);
  return [
    { name: text },
    { contactPerson: text },
    { gstin: text },
    // Phone numbers are stored without separators. Anything else would match none, or all if empty.
    ...(/^\+?[0-9]+$/.test(phone) ? [{ phone: { contains: phone } }, { alternatePhone: { contains: phone } }] : []),
  ];
}
