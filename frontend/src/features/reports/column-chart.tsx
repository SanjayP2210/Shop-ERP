import { cn } from "cn";
import type { Decimal } from "decimal.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useToday } from "@/lib/business";
import { type Interval, MOST_COLUMNS, type Period, slotsOf } from "./period";
import { money } from "./texts";
import { ticksOf } from "./ticks";

const compact = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  notation: "compact",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** About how many names fit under the columns. */
const NAMES = 6;

/**
 * An amount for each day or month. Only the heights are rounded numbers: the exact amounts are in the tooltips, and in
 * the table that every report has below its chart, which is also what a screen reader reads. There is no chart of a
 * single column, of nothing, or of more than fits.
 *
 * @param valueOf The amount of a day or month, by the key of its {@link Slot}.
 */
export function ColumnChart({
  title,
  interval,
  period,
  valueOf,
}: {
  title: string;
  interval: Interval;
  period: Period;
  valueOf: (key: string) => Decimal;
}) {
  const today = useToday() ?? period.to;
  // What has not happened yet is not zero.
  const slots = slotsOf(interval, { from: period.from, to: period.to < today ? period.to : today });
  const columns = slots.map((slot) => ({ ...slot, value: valueOf(slot.key) }));
  if (columns.length < 2 || columns.length > MOST_COLUMNS || columns.every(({ value }) => value.isZero())) return null;

  const values = columns.map(({ value }) => value.toNumber());
  const ticks = ticksOf(values);
  const [low = 0] = ticks;
  const span = (ticks.at(-1) ?? 0) - low || 1;
  const percent = (value: number) => (value / span) * 100;
  const zero = percent(-low);
  const every = Math.ceil(columns.length / NAMES);

  return (
    <section aria-label={title} className="mb-4 rounded-lg border bg-card p-4 shadow-xs">
      <h2 className="font-semibold">{title}</h2>
      <div
        role="img"
        aria-label={`Chart of ${title.toLowerCase()}. The table below has the amounts.`}
        className="@container mt-5 text-xs text-muted-foreground"
      >
        <div className="flex h-48 gap-2">
          <div className="relative w-12 shrink-0 text-right tabular-nums">
            {ticks.map((tick) => (
              <span
                key={tick}
                className="absolute right-0 translate-y-1/2 leading-none"
                style={{ bottom: `${zero + percent(tick)}%` }}
              >
                {compact.format(tick)}
              </span>
            ))}
          </div>
          <div className="relative min-w-0 flex-1">
            {ticks.map((tick) => (
              <div
                key={tick}
                className={cn("absolute inset-x-0 border-t", tick === 0 && "border-muted-foreground/50")}
                style={{ bottom: `${zero + percent(tick)}%` }}
              />
            ))}
            <div className="absolute inset-0 flex gap-px @md:gap-0.5">
              {columns.map(({ key, name, note, value }, index) => {
                const height = percent(Math.abs(values[index] ?? 0));
                const isBelow = value.isNegative();
                return (
                  <Tooltip key={key}>
                    <TooltipTrigger asChild>
                      <div className="relative min-w-0 flex-1 rounded-sm hover:bg-muted">
                        {!value.isZero() && (
                          <div
                            className={cn(
                              "absolute inset-x-0 mx-auto min-h-0.5 max-w-6 bg-primary",
                              isBelow ? "rounded-b-sm" : "rounded-t-sm",
                            )}
                            style={{ height: `${height}%`, bottom: `${isBelow ? zero - height : zero}%` }}
                          />
                        )}
                      </div>
                    </TooltipTrigger>
                    <TooltipContent>
                      <span className="block font-semibold tabular-nums">{money(value)}</span>
                      {name}
                      {note && <span className="block">{note}</span>}
                    </TooltipContent>
                  </Tooltip>
                );
              })}
            </div>
          </div>
        </div>
        <div className="mt-2 ml-14 flex gap-px @md:gap-0.5">
          {columns.map(({ key, shortName }, index) => (
            <span key={key} className="flex h-4 min-w-0 flex-1 justify-center whitespace-nowrap">
              {index % every === 0 && (
                <span className={cn((index / every) % 2 === 1 && "hidden @md:inline")}>{shortName}</span>
              )}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
