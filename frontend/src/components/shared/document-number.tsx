import type { ReactNode } from "react";
import { NO_NUMBER } from "@/lib/documents";
import { formatDate } from "@/lib/format";
import { StatusText } from "./status-badge";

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

/**
 * The same for recorded money. A phone names only the status that matters: that it was reversed.
 *
 * @param children What else has no column in a narrow list.
 */
export function RecordNumber({
  number,
  date,
  status,
  children,
}: {
  number: string;
  date: string;
  status: string;
  children?: ReactNode;
}) {
  return (
    <span className="line-clamp-2 text-xs whitespace-normal text-muted-foreground">
      {status === "REVERSED" && (
        <span className="text-destructive @sm:hidden">
          <StatusText status={status} />
          {" · "}
        </span>
      )}
      {number}
      <span className="@2xl:hidden"> · {formatDate(date)}</span>
      {children}
    </span>
  );
}
