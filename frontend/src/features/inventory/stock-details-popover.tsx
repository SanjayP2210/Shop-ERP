import { Info } from "lucide-react";
import { type PointerEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { describeError } from "@/lib/form-errors";
import { NO_VALUE, formatDate, formatPercent, formatQuantity, formatUnitPrice } from "@/lib/format";
import { type StockDetails, useStockDetails } from "./api";

/** Long enough that moving the mouse over the list opens nothing. */
const OPEN_DELAY = 300;
/** Long enough to move the mouse into what has opened. */
const CLOSE_DELAY = 200;

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium tabular-nums">{children}</dd>
    </div>
  );
}

/** @param isWide Puts the batches beside each other. */
export function StockFacts({ details, isWide = false }: { details: StockDetails; isWide?: boolean }) {
  const { lots, totalLots, trackBatches, unit, manufacturer, gstRate, hsnCode } = details;
  return (
    <div className={isWide ? "grid items-start gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3" : "space-y-3"}>
      <dl className="space-y-1">
        <Fact label="Company name">{manufacturer ?? NO_VALUE}</Fact>
        <Fact label="GST rate">{formatPercent(gstRate)}</Fact>
        <Fact label="HSN code">{hsnCode ?? NO_VALUE}</Fact>
      </dl>
      {/* Each batch has its own dates and prices, so none of them stands for the product. */}
      {lots.map(({ batchId, batchNumber, expiryDate, quantity, mrp, purchaseRate }) => (
        <dl key={batchId ?? "all"} className={cn("space-y-1", isWide ? "sm:border-l sm:pl-4" : "border-t pt-2")}>
          {trackBatches && (
            <Fact label={`Batch ${batchNumber}`}>
              {formatQuantity(quantity)} {unit}
            </Fact>
          )}
          {purchaseRate !== undefined && (
            <Fact label="Pur. rate">{purchaseRate === null ? NO_VALUE : formatUnitPrice(purchaseRate)}</Fact>
          )}
          <Fact label="MRP">{mrp === null ? NO_VALUE : formatUnitPrice(mrp)}</Fact>
          <Fact label="Expiry date">
            {expiryDate ? formatDate(expiryDate) : trackBatches ? NO_VALUE : "Not tracked"}
          </Fact>
        </dl>
      ))}
      {trackBatches && lots.length === 0 && (
        <p className={cn("text-muted-foreground", !isWide && "border-t pt-2")}>No batch has stock.</p>
      )}
      {totalLots > lots.length && (
        <p className="col-span-full text-xs text-muted-foreground">
          The first {lots.length} of {totalLots} batches. Open the product to see all.
        </p>
      )}
    </div>
  );
}

/**
 * Details of a stock item. They open when the mouse rests on it, and with the button beside it, which touch screens
 * and keyboards need.
 *
 * @param batchId Only this batch.
 */
export function StockDetailsPopover({
  productId,
  batchId,
  name,
  children,
}: {
  productId: string;
  batchId?: string;
  name: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  /** Opened with the button, so it stays when the mouse leaves. */
  const isPinned = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { data: details, error } = useStockDetails(productId, batchId, open);
  useEffect(() => () => clearTimeout(timer.current), []);

  const later =
    (next: boolean) =>
    ({ pointerType }: PointerEvent) => {
      if (pointerType !== "mouse" || isPinned.current) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setOpen(next), next ? OPEN_DELAY : CLOSE_DELAY);
    };
  const hover = { onPointerEnter: later(true), onPointerLeave: later(false) };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        clearTimeout(timer.current);
        isPinned.current = next;
        setOpen(next);
      }}
    >
      <PopoverAnchor asChild>
        <div className="flex min-w-0 items-start gap-1" {...hover}>
          <div className="min-w-0">{children}</div>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="-my-1 shrink-0 text-muted-foreground"
              aria-label={`Stock details of ${name}`}
              onClick={(event) => {
                // Already open because of the mouse: keep it open instead of closing it.
                if (!open || isPinned.current) return;
                event.preventDefault();
                isPinned.current = true;
              }}
            >
              <Info />
            </Button>
          </PopoverTrigger>
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        aria-label={`Stock details of ${name}`}
        className="max-h-96 w-72 overflow-y-auto text-sm"
        // Resting the mouse on a row must not take the focus from a field.
        onOpenAutoFocus={(event) => !isPinned.current && event.preventDefault()}
        onCloseAutoFocus={(event) => !isPinned.current && event.preventDefault()}
        {...hover}
      >
        <p className="mb-2 font-semibold">{name}</p>
        {error ? (
          <p role="alert" className="text-destructive">
            {describeError(error)}
          </p>
        ) : details ? (
          <StockFacts details={details} />
        ) : (
          <p role="status">Loading…</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
