import { useQueries } from "@tanstack/react-query";
import { ChevronRight, CircleCheck } from "lucide-react";
import { Link } from "react-router";
import { cn } from "cn";
import { LoadingSkeleton } from "@/components/shared/states";
import { formatCount } from "@/lib/format";
import { useMembership } from "@/lib/permissions";
import { countQuery } from "@/lib/resource";
import { tasksOf } from "./tasks";

const TONES = {
  bad: "bg-destructive-muted text-destructive",
  warning: "bg-warning-muted text-warning",
  info: "bg-info-muted text-info",
};

/**
 * What waits for somebody, with the page where it is done. A count that could not be loaded is named, because
 * otherwise it would look as if there were nothing.
 */
export function Attention({ onOpen }: { onOpen?: () => void }) {
  const tasks = tasksOf(useMembership()?.permissions ?? []);
  const counts = useQueries({ queries: tasks.map(({ path, query }) => countQuery(path, query)) });
  if (counts.some(({ isPending }) => isPending))
    return <LoadingSkeleton lines={4} label="Loading what needs attention" />;

  const rows = tasks.map((task, index) => ({ ...task, count: counts[index]?.data }));
  const waiting = rows.filter(({ count }) => count !== 0);
  if (waiting.length === 0) {
    return (
      <div className="flex flex-col items-center px-4 py-8 text-center">
        <CircleCheck className="mb-2 size-6 text-success" aria-hidden />
        <p className="text-sm font-medium">All clear</p>
        <p className="text-sm text-muted-foreground">Nothing needs attention now.</p>
      </div>
    );
  }
  return (
    <ul className="divide-y">
      {waiting.map(({ names: [one, many], about, icon: Icon, tone, to, count }) => (
        <li key={to}>
          <Link
            to={to}
            onClick={onOpen}
            className="flex items-center gap-3 px-4 py-2.5 text-sm outline-none hover:bg-accent/60 focus-visible:bg-accent"
          >
            <span
              aria-hidden
              className={cn("flex size-8 shrink-0 items-center justify-center rounded-md", TONES[tone])}
            >
              <Icon className="size-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">
                {count === undefined ? `Could not count ${many}` : `${formatCount(count)} ${count === 1 ? one : many}`}
              </span>
              <span className="block truncate text-xs text-muted-foreground">{about}</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}
