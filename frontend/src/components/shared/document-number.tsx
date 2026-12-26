import { NO_NUMBER } from "@/lib/documents";
import { formatDate } from "@/lib/format";

/**
 * The number of a document under its name in a list. Narrow lists have no column for the date, and phones none
 * for the status, so both are here then: a draft is one without a number.
 */
export function DocumentNumber({ number, date }: { number: string | null; date: string }) {
  return (
    <span className="block truncate text-xs text-muted-foreground">
      {number ?? (
        <>
          <span className="@sm:hidden">Draft</span>
          <span className="hidden @sm:inline">{NO_NUMBER}</span>
        </>
      )}
      <span className="@2xl:hidden"> · {formatDate(date)}</span>
    </span>
  );
}
