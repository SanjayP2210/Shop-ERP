import { Link } from "react-router";
import { formatDate } from "@/lib/format";
import type { Entry } from "./api";
import { Notice } from "./report-parts";
import { plural } from "./texts";

const SHOWN = 10;

/**
 * Names the purchase bills whose amounts were corrected after they were entered. They count on their own date with the
 * amounts of now, so a month that was already reported can look different. What the GST law asks for then is not
 * decided here: an accountant has to say it.
 */
export function CorrectedBills({ bills, isGst = false }: { bills: readonly Entry[]; isGst?: boolean }) {
  const corrected = bills.filter(({ modifiedDate }) => modifiedDate);
  if (corrected.length === 0) return null;
  return (
    <Notice>
      {plural(corrected.length, "purchase bill")} of this period {corrected.length === 1 ? "was" : "were"} corrected
      later:{" "}
      {corrected.slice(0, SHOWN).map(({ id, number, modifiedDate }, index) => (
        <span key={id}>
          {index > 0 && ", "}
          <Link to={`/purchase-bills/${id}`} className="underline">
            {number}
          </Link>{" "}
          on {formatDate(modifiedDate!)}
        </span>
      ))}
      {corrected.length > SHOWN && ` and ${corrected.length - SHOWN} more`}. The figures here have the corrected
      amounts. What each bill said before is in its correction history.
      {isGst &&
        " A GST return that was already filed is not changed by this. Ask your accountant in which return the difference belongs."}
    </Notice>
  );
}
