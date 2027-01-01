import { X } from "lucide-react";
import { cn } from "cn";
import { SURFACE } from "@/components/shared/panel";
import { Button } from "@/components/ui/button";
import { describeError } from "@/lib/form-errors";
import { useDebounced } from "@/lib/use-debounced";
import { useStockDetails } from "./api";
import { StockFacts } from "./stock-details-popover";

/** Long enough that moving the mouse across the list, for example down to this section, changes nothing. */
const DELAY = 300;

/**
 * Details of the product whose row the user is on. It has a fixed height and stays in sight at the bottom of the window,
 * so that the list does not move while the user goes through it. A touch screen has no pointer to rest on a row: there
 * it appears only for a product that was asked for, and can be closed, so that it does not cover the list.
 */
export function StockDetailsPanel({
  product,
  onClose,
}: {
  product: { id: string; name: string } | undefined;
  onClose: () => void;
}) {
  const shown = useDebounced(product, DELAY);
  const { data: details, error } = useStockDetails(shown?.id ?? "", undefined, shown !== undefined);
  return (
    <section
      aria-label="Stock details"
      className={cn(
        SURFACE,
        "sticky bottom-0 z-10 mt-4 h-44 overflow-y-auto p-4 text-sm",
        !shown && "pointer-coarse:hidden",
      )}
    >
      {!shown ? (
        <p className="text-muted-foreground">Point at a product in the list to see its details here.</p>
      ) : (
        <>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="font-semibold">{shown.name}</h2>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="-my-1 hidden shrink-0 pointer-coarse:inline-flex"
              aria-label="Close the stock details"
              onClick={onClose}
            >
              <X />
            </Button>
          </div>
          {error ? (
            <p role="alert" className="text-destructive">
              {describeError(error)}
            </p>
          ) : details ? (
            <StockFacts details={details} isWide />
          ) : (
            <p role="status">Loading…</p>
          )}
        </>
      )}
    </section>
  );
}
