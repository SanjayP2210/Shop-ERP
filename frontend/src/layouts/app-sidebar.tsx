import { ShoppingBag } from "lucide-react";
import { NavLink } from "react-router";
import { cn } from "cn";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMembership } from "@/lib/permissions";
import { type NavigationItem, visibleNavigation } from "./navigation";

const ITEM = "flex h-9 items-center gap-3 rounded-md px-3 text-sm";

function Item({
  item,
  isCollapsed,
  onNavigate,
}: {
  item: NavigationItem;
  isCollapsed: boolean;
  onNavigate?: () => void;
}) {
  const { label, icon: Icon, to } = item;
  if (!to) {
    return (
      <span aria-disabled="true" className={cn(ITEM, "text-muted-foreground/80")}>
        <Icon className="size-4 shrink-0" aria-hidden />
        <span className="flex-1 truncate">{label}</span>
        <span
          title="Coming soon"
          className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap"
        >
          <span className="sr-only">Coming </span>
          <span className="inline-block first-letter:uppercase">soon</span>
        </span>
      </span>
    );
  }
  const link = (
    <NavLink
      to={to}
      end={to === "/"}
      aria-label={isCollapsed ? label : undefined}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          ITEM,
          "outline-none focus-visible:ring-2 focus-visible:ring-ring",
          isActive ? "bg-primary/10 font-medium text-primary" : "text-foreground/80 hover:bg-accent",
          isCollapsed && "justify-center px-0",
        )
      }
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      {!isCollapsed && <span className="truncate">{label}</span>}
    </NavLink>
  );
  if (!isCollapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

/** The navigation, with what the permissions of the user allow. Collapsed, it has only the working pages. */
export function AppSidebar({ isCollapsed = false, onNavigate }: { isCollapsed?: boolean; onNavigate?: () => void }) {
  const sections = visibleNavigation(useMembership()?.permissions ?? [])
    .map((section) => ({ ...section, items: section.items.filter(({ to }) => to !== undefined || !isCollapsed) }))
    .filter(({ items }) => items.length > 0);
  return (
    <div className="flex h-full flex-col bg-card">
      <div className={cn("flex h-14 shrink-0 items-center gap-2 border-b px-4", isCollapsed && "justify-center px-0")}>
        <span className="rounded-md bg-primary p-1.5 text-primary-foreground">
          <ShoppingBag className="size-4" aria-hidden />
        </span>
        {!isCollapsed && <span className="font-semibold">Shop ERP</span>}
      </div>
      {/* Relative, or its texts for screen readers make every page as tall as the whole menu. */}
      <nav aria-label="Main" className="relative flex-1 space-y-4 overflow-y-auto p-2 py-3">
        {sections.map(({ label, items }) => (
          <section key={label} aria-label={label}>
            {!isCollapsed && (
              <h2 className="px-3 pb-1 text-xs font-medium tracking-wide text-muted-foreground">{label}</h2>
            )}
            <ul>
              {items.map((item) => (
                <li key={item.label}>
                  <Item item={item} isCollapsed={isCollapsed} onNavigate={onNavigate} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </nav>
    </div>
  );
}
