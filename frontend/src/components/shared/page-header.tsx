import { ChevronRight } from "lucide-react";
import { Fragment, type ReactNode, useEffect } from "react";
import { Link } from "react-router";

export interface Crumb {
  label: string;
  to: string;
}

export function Breadcrumbs({ parents, current }: { parents: readonly Crumb[]; current: string }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        {parents.map(({ label, to }) => (
          <Fragment key={to}>
            <li>
              <Link to={to} className="rounded-sm hover:text-foreground hover:underline">
                {label}
              </Link>
            </li>
            <ChevronRight className="size-3.5" aria-hidden />
          </Fragment>
        ))}
        <li aria-current="page" className="max-w-64 truncate text-foreground">
          {current}
        </li>
      </ol>
    </nav>
  );
}

/** The heading of a page, which is also the title of the browser tab. */
export function PageHeader({
  title,
  description,
  parents,
  crumb = title,
  badge,
  actions,
}: {
  title: string;
  description?: ReactNode;
  parents?: readonly Crumb[];
  /** The last breadcrumb, if it is shorter than the title. */
  crumb?: string;
  badge?: ReactNode;
  actions?: ReactNode;
}) {
  useEffect(() => {
    document.title = `${title} · Shop ERP`;
  }, [title]);

  return (
    <header className="mb-6 space-y-2">
      {parents && <Breadcrumbs parents={parents} current={crumb} />}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight break-words">{title}</h1>
            {badge}
          </div>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
