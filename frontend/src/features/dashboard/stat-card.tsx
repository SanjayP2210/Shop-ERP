import type { UseQueryResult } from "@tanstack/react-query";
import { type LucideIcon, RefreshCw } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";

export interface Stat {
  value: string;
  note?: string;
}

/** One figure of the dashboard. A figure that could not be loaded says so, and is never shown as zero. */
export function StatCard<T>({
  label,
  icon: Icon,
  to,
  query,
  show,
}: {
  label: string;
  icon: LucideIcon;
  /** The page with the records behind the figure. */
  to?: string;
  query: UseQueryResult<T>;
  show: (data: T) => Stat;
}) {
  const { data, error } = query;
  const stat = data === undefined ? undefined : show(data);
  return (
    <section aria-label={label} className="relative rounded-lg border bg-card p-4 shadow-xs">
      <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        <h2>
          {to ? (
            <Link to={to} className="rounded-sm after:absolute after:inset-0 hover:text-foreground">
              {label}
            </Link>
          ) : (
            label
          )}
        </h2>
        <Icon className="size-4" aria-hidden />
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
          <p className="mt-2 text-2xl font-semibold tracking-tight break-words">{stat.value}</p>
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
