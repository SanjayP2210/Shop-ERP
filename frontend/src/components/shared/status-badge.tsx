import { Badge } from "@/components/ui/badge";

const GOOD = "border-success/20 bg-success-muted text-success";
/** Done as it should be, with nothing to be glad or worried about. Green is for money and stock. */
const SETTLED = "border-info/20 bg-info-muted text-info";
const WARNING = "border-warning/20 bg-warning-muted text-warning";
const NEUTRAL = "border-border bg-muted text-muted-foreground";
const BAD = "border-destructive/20 bg-destructive-muted text-destructive";

const STATUSES: Record<string, { label: string; style: string }> = {
  ACTIVE: { label: "Active", style: GOOD },
  INACTIVE: { label: "Inactive", style: NEUTRAL },
  DRAFT: { label: "Draft", style: NEUTRAL },
  CONFIRMED: { label: "Confirmed", style: SETTLED },
  CANCELLED: { label: "Cancelled", style: BAD },
  POSTED: { label: "Recorded", style: SETTLED },
  REVERSED: { label: "Reversed", style: BAD },
  UNPAID: { label: "Unpaid", style: WARNING },
  PARTIALLY_PAID: { label: "Partly paid", style: WARNING },
  PAID: { label: "Paid", style: GOOD },
  IN_STOCK: { label: "In stock", style: GOOD },
  LOW_STOCK: { label: "Low stock", style: WARNING },
  OUT_OF_STOCK: { label: "Out of stock", style: BAD },
  NEAR_EXPIRY: { label: "Near expiry", style: WARNING },
  EXPIRED: { label: "Expired", style: BAD },
  AVAILABLE: { label: "Valid", style: GOOD },
  DEPLETED: { label: "No stock left", style: NEUTRAL },
  PENDING: { label: "Not dispatched", style: NEUTRAL },
  PARTIALLY_DISPATCHED: { label: "Partly dispatched", style: WARNING },
  FULLY_DISPATCHED: { label: "Dispatched", style: GOOD },
  SELLABLE: { label: "Sellable", style: GOOD },
  DAMAGED: { label: "Damaged", style: BAD },
};

/** A status of the API in words, with a colour that only repeats what the words say. */
export function StatusBadge({ status }: { status: string }) {
  const { label, style } = STATUSES[status] ?? { label: status, style: NEUTRAL };
  return (
    <Badge variant="outline" className={style}>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
      {label}
    </Badge>
  );
}

/** The same words without the badge, for a line of text. */
export function StatusText({ status }: { status: string }) {
  return STATUSES[status]?.label ?? status;
}
