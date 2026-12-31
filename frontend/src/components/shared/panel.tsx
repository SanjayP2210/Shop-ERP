import type { ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "cn";
import { Button } from "@/components/ui/button";

/** The surface that everything on a page is on. */
export const SURFACE = "rounded-lg border bg-card shadow-xs";

/** A titled part of a page, whose content reaches its edges, such as a table. */
export function Panel({
  title,
  note,
  link,
  className,
  children,
}: {
  title: string;
  /** Beside the title, for example how many records there are. */
  note?: ReactNode;
  /** To the page that has all of it. */
  link?: { to: string; label: string };
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className={cn(SURFACE, "overflow-hidden", className)}>
      <div className="flex min-h-13 items-center justify-between gap-3 border-b px-4 py-2">
        <h2 className="flex min-w-0 items-baseline gap-2 font-semibold">
          <span className="truncate">{title}</span>
          {note && <span className="shrink-0 text-xs font-normal text-muted-foreground">{note}</span>}
        </h2>
        {link && (
          <Button asChild variant="link" size="sm" className="px-0">
            <Link to={link.to} aria-label={link.label}>
              View all
            </Link>
          </Button>
        )}
      </div>
      {children}
    </section>
  );
}
