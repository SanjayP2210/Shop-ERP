import { Prisma } from "../../generated/prisma/client.ts";

type AuditValue<Value> = Value extends Prisma.Decimal ? string : Value;

/** Values of a record as the audit log keeps them. A decimal is text, which keeps it exact. */
export type AuditValues<Values> = { [Field in keyof Values]?: AuditValue<Values[Field]> };

export interface ChangedValues<Values> {
  before: AuditValues<Values>;
  after: AuditValues<Values>;
}

const auditValue = <Value>(value: Value) =>
  (Prisma.Decimal.isDecimal(value) ? value.toFixed() : value) as AuditValue<Value>;

/** All the given values, for a record that is new. */
export function auditValues<Values extends object>(values: Values): AuditValues<Values> {
  return changedValues<Partial<Values>>({}, values).after;
}

/**
 * What a request really changes, for the update and for its audit entry. A field that is left out
 * (`undefined`) stays as it is, and so does one that already has the value.
 */
export function changedValues<Values extends object>(
  current: Values,
  requested: Partial<Values>,
): ChangedValues<Values> {
  const before: AuditValues<Values> = {};
  const after: AuditValues<Values> = {};
  for (const field of Object.keys(requested) as (keyof Values)[]) {
    if (requested[field] === undefined) continue;
    const [from, to] = [auditValue(current[field]), auditValue(requested[field] as Values[keyof Values])];
    if (from === to) continue;
    before[field] = from;
    after[field] = to;
  }
  return { before, after };
}
