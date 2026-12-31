import { ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { PageHeader } from "@/components/shared/page-header";
import { isAllowed, useMembership } from "@/lib/permissions";
import { REPORT_AREAS } from "./catalogue";

/** Every page that answers a question about the business and that the user may open. */
export function ReportsPage() {
  const granted = useMembership()?.permissions ?? [];
  const areas = REPORT_AREAS.map(({ label, links }) => ({
    label,
    links: links.filter(({ require }) => isAllowed(granted, require)),
  })).filter(({ links }) => links.length > 0);
  return (
    <>
      <PageHeader
        title="All reports"
        description="What was sold, bought, paid and spent, and what is in stock and owed."
      />
      <div className="space-y-8">
        {areas.map(({ label, links }) => (
          <section key={label} aria-label={label}>
            <h2 className="mb-3 text-sm font-semibold text-muted-foreground">{label}</h2>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {links.map(({ label: name, to, about }) => (
                <li
                  key={to}
                  className="relative flex items-center gap-3 rounded-lg border bg-card p-4 shadow-xs hover:border-primary/40"
                >
                  <div className="min-w-0 flex-1">
                    <Link to={to} className="rounded-sm font-medium after:absolute after:inset-0">
                      {name}
                    </Link>
                    <p className="mt-0.5 text-sm text-muted-foreground">{about}</p>
                  </div>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
