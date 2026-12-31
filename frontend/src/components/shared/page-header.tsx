import { ChevronRight, Star } from "lucide-react";
import { Fragment, type ReactNode, useEffect } from "react";
import { Link } from "react-router";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type NavigationPage, useFavourites, usePagePlace } from "@/navigation";

export interface Crumb {
  label: string;
  to: string;
}

export function Breadcrumbs({
  group,
  parents,
  current,
}: {
  /** The group of the menu, which has no page of its own. */
  group?: string;
  parents: readonly Crumb[];
  current: string;
}) {
  const separator = <ChevronRight className="size-3.5 shrink-0" aria-hidden />;
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
        {group && (
          <>
            <li>{group}</li>
            {separator}
          </>
        )}
        {parents.map(({ label, to }) => (
          <Fragment key={to}>
            <li>
              <Link
                to={to}
                className="rounded-sm outline-none hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                {label}
              </Link>
            </li>
            {separator}
          </Fragment>
        ))}
        <li aria-current="page" className="max-w-64 truncate font-medium text-foreground">
          {current}
        </li>
      </ol>
    </nav>
  );
}

/** Marks a page of the menu, which then is at the top of the menu. */
function FavouriteButton({ page: { label, to } }: { page: NavigationPage }) {
  const { isFavourite, toggle } = useFavourites();
  const isMarked = isFavourite(to);
  const text = isMarked ? "Remove from favourites" : "Add to favourites";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-pressed={isMarked}
          aria-label={`${label}: favourite`}
          onClick={() => toggle(to)}
        >
          <Star className={cn(isMarked ? "fill-warning text-warning" : "text-muted-foreground")} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  );
}

/** The heading of a page, which is also the title of the browser tab. It says where the page is in the menu. */
export function PageHeader({
  title,
  description,
  parents = [],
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
  const own = usePagePlace();
  // The page of a payment is not below any page of the menu, but the list that it belongs to is.
  const parent = usePagePlace(parents[0]?.to ?? "");
  const place = own ?? parent;
  const Icon = place?.page.icon;

  useEffect(() => {
    document.title = `${title} · ShopLedgix`;
  }, [title]);

  return (
    <header className="mb-6 space-y-3">
      {(place?.group !== undefined || parents.length > 0) && (
        <Breadcrumbs group={place?.group} parents={parents} current={crumb} />
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 gap-3.5">
          {Icon && (
            <span
              aria-hidden
              className="hidden size-11 shrink-0 items-center justify-center rounded-lg bg-accent text-primary sm:flex"
            >
              <Icon className="size-5" />
            </span>
          )}
          <div className="min-w-0">
            <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1">
              <h1 className="text-2xl leading-8 font-semibold tracking-tight break-words">{title}</h1>
              {badge}
              {own?.isExact && <FavouriteButton page={own.page} />}
            </div>
            {description && <div className="mt-0.5 max-w-3xl text-sm text-muted-foreground">{description}</div>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
