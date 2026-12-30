import { cn } from "cn";
import type { ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { NO_VALUE } from "@/lib/format";

/** @param isFlush Lets a table reach the edges of the card. */
export function DetailsCard({ title, isFlush, children }: { title: string; isFlush?: boolean; children: ReactNode }) {
  return (
    <Card className={cn("gap-4 py-5", isFlush && "overflow-hidden pb-0")}>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className={cn(isFlush && "border-t px-0")}>{children}</CardContent>
    </Card>
  );
}

export function DetailsList({ children }: { children: ReactNode }) {
  return <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">{children}</dl>;
}

export function Detail({ label, children, wide }: { label: string; children?: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm break-words whitespace-pre-line">{children ?? NO_VALUE}</dd>
    </div>
  );
}
