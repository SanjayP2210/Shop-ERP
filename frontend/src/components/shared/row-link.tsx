import type { ComponentProps } from "react";
import { Link } from "react-router";
import { cn } from "cn";

/**
 * The name in a row of a list, which opens the record. A click anywhere else in the row does the same: `DataTable`
 * looks for this link. With the keyboard and for screen readers there is only the link.
 */
export function RowLink({ className, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link
      data-row-link
      className={cn(
        "block truncate rounded-sm font-medium text-foreground outline-none hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
      {...props}
    />
  );
}
