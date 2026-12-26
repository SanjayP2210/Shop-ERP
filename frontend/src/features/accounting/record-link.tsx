import { Link } from "react-router";
import { formatDate } from "@/lib/format";
import { useAllowed } from "@/lib/permissions";
import type { RecordType } from "./api";
import { RECORDS, recordName } from "./parties";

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
        <Link to={`${path}/${id}`} className="block truncate font-medium hover:underline">
          {name}
        </Link>
      ) : (
        <span className="block truncate font-medium">{name}</span>
      )}
      {date && <span className="block truncate text-xs text-muted-foreground">{formatDate(date)}</span>}
    </>
  );
}
