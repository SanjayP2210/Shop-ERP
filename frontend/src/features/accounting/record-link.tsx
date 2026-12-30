import { formatDate } from "@/lib/format";
import { useAllowed } from "@/lib/permissions";
import type { RecordType } from "./api";
import { RECORDS, recordName } from "./parties";
import { RowLink } from "@/components/shared/row-link";

/** A link to a document, payment or opening balance, for users who may open it. */
export function RecordLink({
  type,
  id,
  number,
  date,
  asTarget,
}: {
  type: RecordType;
  id: string;
  number: string | null;
  date?: string;
  /** A payment as the target of an allocation is a refund that is owed again. */
  asTarget?: boolean;
}) {
  const { path, view } = RECORDS[type];
  const mayOpen = useAllowed(view);
  const name = recordName(type, number, asTarget);
  return (
    <>
      {mayOpen ? (
        <RowLink to={`${path}/${id}`}>{name}</RowLink>
      ) : (
        <span className="block truncate font-medium">{name}</span>
      )}
      {date && <span className="block truncate text-xs text-muted-foreground">{formatDate(date)}</span>}
    </>
  );
}
