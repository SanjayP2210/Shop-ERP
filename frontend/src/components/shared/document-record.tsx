import type { ReactNode } from "react";
import { useUserName } from "@/lib/business";
import { formatTimestamp } from "@/lib/format";
import { Detail, DetailsCard, DetailsList } from "./details";

/** Who created, changed and confirmed a document, and when. */
export function DocumentRecord({
  document: { notes, createdAt, createdById, updatedAt, updatedById, confirmedAt, confirmedById },
  children,
}: {
  document: {
    notes: string | null;
    createdAt: string;
    createdById: string;
    updatedAt: string;
    updatedById: string | null;
    confirmedAt: string | null;
    confirmedById: string | null;
  };
  /** More details. */
  children?: ReactNode;
}) {
  const nameOf = useUserName();
  const event = (at: string, by: string | null) => {
    const name = nameOf(by);
    return formatTimestamp(at) + (name ? `, by ${name}` : "");
  };
  return (
    <DetailsCard title="Record">
      <DetailsList>
        <Detail label="Created">{event(createdAt, createdById)}</Detail>
        {confirmedAt ? (
          <Detail label="Confirmed">{event(confirmedAt, confirmedById)}</Detail>
        ) : (
          <Detail label="Last changed">{event(updatedAt, updatedById)}</Detail>
        )}
        {children}
        <Detail label="Notes" wide>
          {notes ?? undefined}
        </Detail>
      </DetailsList>
    </DetailsCard>
  );
}
