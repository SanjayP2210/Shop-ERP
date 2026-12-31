import type { ReactNode } from "react";
import { cn } from "cn";
import { Skeleton } from "@/components/ui/skeleton";
import type { QueryValues } from "@/lib/api-client";
import { NO_VALUE, formatCount } from "@/lib/format";
import { useCount } from "@/lib/resource";
import { SURFACE } from "./panel";

/** How a list divides, above it. Each figure is a button that shows its records. */
export function SummaryFilters({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {children}
    </div>
  );
}

const TONES = {
  neutral: "bg-muted-foreground/50",
  bad: "bg-destructive",
  warning: "bg-warning",
  info: "bg-info",
  success: "bg-success",
};

type Values<Filter extends string> = Partial<Record<Filter, string>>;

/** The number of records with some filters, as the API counts them. A click shows exactly these, a second one all. */
export function SummaryFilter<Filter extends string>({
  label,
  tone = "neutral",
  path,
  filters,
  query,
  params,
}: {
  label: string;
  tone?: keyof typeof TONES;
  /** Of the list in the API. */
  path: string;
  /** Empty for all records. */
  filters: Values<Filter>;
  /** What the page adds to every request of its list. */
  query?: QueryValues;
  params: {
    isShowingOnly: (filters: Values<Filter>) => boolean;
    showOnly: (filters: Values<Filter>) => void;
    clearFilters: () => void;
  };
}) {
  const { data, error } = useCount(path, { ...query, ...filters });
  const isActive = params.isShowingOnly(filters);
  return (
    <button
      type="button"
      aria-pressed={isActive}
      onClick={() => (isActive ? params.clearFilters() : params.showOnly(filters))}
      className={cn(
        SURFACE,
        "px-4 py-3 text-left transition-colors outline-none hover:border-primary/40 focus-visible:ring-[3px] focus-visible:ring-ring/50",
        isActive && "border-primary bg-accent hover:border-primary",
      )}
    >
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", TONES[tone])} />
        {label}
      </span>{" "}
      {/* A figure that could not be loaded is never shown as zero. */}
      {data !== undefined || error ? (
        <span className="mt-1 block text-xl font-semibold tabular-nums">
          {data === undefined ? NO_VALUE : formatCount(data)}
        </span>
      ) : (
        <Skeleton className="mt-2 mb-1 h-5 w-10" />
      )}
    </button>
  );
}
