import type { UseQueryResult } from "@tanstack/react-query";
import { type LucideIcon, RefreshCw } from "lucide-react";
import { Link } from "react-router";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";
import { SURFACE } from "./panel";

export interface Stat {
  value: string;
  note?: string;
}

/** One figure. A figure that could not be loaded says so, and is never shown as zero. */
export function StatCard<T>({
  label,
  icon: Icon,
  to,
  query,
  show,
}: {
  label: string;
  icon: LucideIcon;
  /** The page with the records behind the figure. Without one, the card does not look as if it opened anything. */
  to?: string;
  query: UseQueryResult<T>;
  show: (data: T) => Stat;
}) {
  const { data, error } = query;
  const stat = data === undefined ? undefined : show(data);
  return (
    <section
      aria-label={label}
      className={cn(SURFACE, "relative p-4", to && "transition-colors hover:border-primary/40")}
    >
      <div className="flex items-start justify-between gap-2 text-sm text-muted-foreground">
        <h2 className="pt-1">
          {to ? (
            <Link
              to={to}
              className="outline-none after:absolute after:inset-0 after:rounded-lg hover:text-foreground focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50"
            >
              {label}
            </Link>
          ) : (
            label
          )}
        </h2>
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent text-primary"
        >
          <Icon className="size-4" />
        </span>
      </div>
      {error ? (
        <div role="alert" className="mt-2 text-sm">
          <p className="text-destructive">{error instanceof ApiError ? error.message : "This could not be loaded."}</p>
          <Button variant="link" size="sm" className="relative h-auto px-0" onClick={() => void query.refetch()}>
            <RefreshCw /> Try again
          </Button>
        </div>
      ) : stat ? (
        <>
          <p className="mt-1.5 text-2xl font-semibold tracking-tight break-words tabular-nums">{stat.value}</p>
          {stat.note && <p className="mt-0.5 text-xs text-muted-foreground">{stat.note}</p>}
        </>
      ) : (
        <div role="status" aria-label={`Loading ${label}`} className="mt-3 space-y-2">
          <Skeleton className="h-7 w-24" />
          <Skeleton className="h-3 w-32" />
        </div>
      )}
    </section>
  );
}
