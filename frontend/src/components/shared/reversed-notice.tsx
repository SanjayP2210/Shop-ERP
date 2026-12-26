import type { ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useUserName } from "@/lib/business";
import { formatTimestamp } from "@/lib/format";

/** Who took something back, when and why. Shows nothing for what is in effect. */
export function ReversedNotice({
  record: { status, reversedAt, reversedById, reversalReason },
  children,
}: {
  record: { status: string; reversedAt: string | null; reversedById: string | null; reversalReason: string | null };
  /** What can be done now. */
  children?: ReactNode;
}) {
  const by = useUserName()(reversedById);
  if (status !== "REVERSED") return null;
  return (
    <Alert role="note" className="mb-4">
      <AlertDescription>
        <p>
          Reversed
          {reversedAt && ` on ${formatTimestamp(reversedAt)}`}
          {by && ` by ${by}`}: {reversalReason}
        </p>
        {children}
      </AlertDescription>
    </Alert>
  );
}
