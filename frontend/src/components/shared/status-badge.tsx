import { Badge } from "@/components/ui/badge";

const GOOD = "border-success/20 bg-success-muted text-success";
const WARNING = "border-warning/20 bg-warning-muted text-warning";
const NEUTRAL = "border-border bg-muted text-muted-foreground";
const BAD = "border-destructive/20 bg-destructive/5 text-destructive";

const STATUSES: Record<string, { label: string; style: string }> = {
  ACTIVE: { label: "Active", style: GOOD },
  INACTIVE: { label: "Inactive", style: NEUTRAL },
  DRAFT: { label: "Draft", style: NEUTRAL },
  CONFIRMED: { label: "Confirmed", style: GOOD },
  CANCELLED: { label: "Cancelled", style: BAD },
  POSTED: { label: "Recorded", style: GOOD },
  REVERSED: { label: "Reversed", style: BAD },
  LOW_STOCK: { label: "Low stock", style: WARNING },
  OUT_OF_STOCK: { label: "Out of stock", style: BAD },
  NEAR_EXPIRY: { label: "Near expiry", style: WARNING },
  EXPIRED: { label: "Expired", style: BAD },
};

/** A status of the API in words, with a colour that only repeats what the words say. */
export function StatusBadge({ status }: { status: string }) {
  const { label, style } = STATUSES[status] ?? { label: status, style: NEUTRAL };
  return (
    <Badge variant="outline" className={style}>
      {label}
    </Badge>
  );
}

/** The same words without the badge, for a line of text. */
export function StatusText({ status }: { status: string }) {
  return STATUSES[status]?.label ?? status;
}
