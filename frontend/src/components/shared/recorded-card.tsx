import { CircleCheck } from "lucide-react";
import type { ReactNode } from "react";

/** After recording. Users who may record something but not look it up cannot open its page, so this says it all. */
export function RecordedCard({
  number,
  description,
  actions,
  children,
}: {
  number: string;
  description: string;
  actions: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section aria-label="Recorded" className="max-w-xl rounded-lg border bg-card p-6 shadow-xs">
      <CircleCheck className="size-8 text-success" aria-hidden />
      <h2 className="mt-3 text-lg font-semibold">{number} is recorded</h2>
      <p className="text-sm text-muted-foreground">{description}</p>
      {children}
      <div className="mt-5 flex flex-wrap gap-2">{actions}</div>
    </section>
  );
}
