import { ChevronDown, History, Star } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router";
import { cn } from "cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  type NavigationGroup,
  type NavigationPage,
  isGroup,
  useFavourites,
  useNavigation,
  usePagePlace,
  useRecentPages,
} from "@/navigation";

const ROW =
  "flex h-9 w-full items-center gap-3 rounded-md px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-white/70";
const IDLE = "text-sidebar-foreground hover:bg-sidebar-accent hover:text-white";
const CURRENT = "bg-primary font-medium text-white";

/** The path of the open page of the menu, for its mark. */
type Current = string | undefined;

function PageLink({
  page: { label, to, icon: Icon },
  isCurrent,
  hasIcon = true,
  onNavigate,
}: {
  page: NavigationPage;
  isCurrent: boolean;
  hasIcon?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <Link
      to={to}
      aria-current={isCurrent ? "page" : undefined}
      onClick={onNavigate}
      className={cn(ROW, isCurrent ? CURRENT : IDLE)}
    >
      {hasIcon && <Icon className="size-4 shrink-0" aria-hidden />}
      <span className="truncate">{label}</span>
    </Link>
  );
}

/** A page in an open group, with the star that makes it a favourite. */
function GroupPage({
  page,
  isCurrent,
  onNavigate,
}: {
  page: NavigationPage;
  isCurrent: boolean;
  onNavigate?: () => void;
}) {
  const { isFavourite, toggle } = useFavourites();
  const isMarked = isFavourite(page.to);
  return (
    <li className="group/page relative">
      <PageLink page={page} isCurrent={isCurrent} hasIcon={false} onNavigate={onNavigate} />
      {/* Touch screens have no hover. There, the star beside the heading of the page does the same. */}
      <button
        type="button"
        aria-pressed={isMarked}
        aria-label={`${page.label}: favourite`}
        title={isMarked ? "Remove from favourites" : "Add to favourites"}
        onClick={() => toggle(page.to)}
        className="absolute inset-y-0 right-1 my-auto flex size-7 items-center justify-center rounded text-sidebar-foreground opacity-0 outline-none group-hover/page:opacity-100 hover:text-white focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white/70"
      >
        <Star className={cn("size-3.5", isMarked && "fill-current")} aria-hidden />
      </button>
    </li>
  );
}

function Group({
  group: { label, icon: Icon, pages },
  current,
  isOpen,
  onToggle,
  onNavigate,
}: {
  group: NavigationGroup;
  current: Current;
  isOpen: boolean;
  onToggle: () => void;
  onNavigate?: () => void;
}) {
  const id = useId();
  const isInside = pages.some(({ to }) => to === current);
  return (
    <>
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={isOpen ? id : undefined}
        onClick={onToggle}
        // While it is closed, the group itself shows where the open page is.
        className={cn(ROW, IDLE, isInside && "font-medium text-white", isInside && !isOpen && "bg-sidebar-accent")}
      >
        <Icon className="size-4 shrink-0" aria-hidden />
        <span className="flex-1 truncate text-left">{label}</span>
        <ChevronDown
          className={cn("size-4 shrink-0 text-sidebar-muted transition-transform", !isOpen && "-rotate-90")}
          aria-hidden
        />
      </button>
      {isOpen && (
        <ul
          id={id}
          className="my-1 ml-[1.1875rem] animate-in space-y-0.5 border-l border-sidebar-border pl-2 duration-150 fade-in-0 slide-in-from-top-1"
        >
          {pages.map((page) => (
            <GroupPage key={page.to} page={page} isCurrent={page.to === current} onNavigate={onNavigate} />
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * Which groups are open: the one with the open page, and the one that the user looked into last. Others close, so
 * that the menu never becomes the long list that it replaces.
 */
function useOpenGroups(currentGroup: string | undefined) {
  const [browsed, setBrowsed] = useState<string>();
  const [isCurrentClosed, setIsCurrentClosed] = useState(false);
  const [shown, setShown] = useState(currentGroup);
  if (shown !== currentGroup) {
    // Another page was opened. Its group is what counts now.
    setShown(currentGroup);
    setBrowsed(undefined);
    setIsCurrentClosed(false);
  }
  return {
    isOpen: (label: string) => (label === currentGroup ? !isCurrentClosed : label === browsed),
    toggle: (label: string) => {
      if (label === currentGroup) setIsCurrentClosed(!isCurrentClosed);
      else setBrowsed(label === browsed ? undefined : label);
    },
  };
}

function Heading({ children }: { children: string }) {
  return <h2 className="px-3 pt-1 pb-1.5 text-xs font-medium text-sidebar-muted">{children}</h2>;
}

const RECENT = "Recently visited";

function FullMenu({ current, onNavigate }: { current: Current; onNavigate?: () => void }) {
  const sections = useNavigation();
  const { favourites } = useFavourites();
  const recent = useRecentPages();
  const groups = useOpenGroups(usePagePlace()?.group);
  const [isRecentOpen, setIsRecentOpen] = useState(false);
  return (
    <>
      {favourites.length > 0 && (
        <section aria-label="Favourites">
          <Heading>Favourites</Heading>
          <ul className="space-y-0.5">
            {favourites.map((page) => (
              <li key={page.to}>
                {/* Marked only at its place in the menu, or two rows would claim to be the open page. */}
                <PageLink page={page} isCurrent={false} onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {sections.map(({ label, entries }, index) => (
        <section key={label} aria-label={label}>
          <Heading>{label}</Heading>
          <ul className="space-y-0.5">
            {entries.map((entry) => (
              <li key={entry.label}>
                {isGroup(entry) ? (
                  <Group
                    group={entry}
                    current={current}
                    isOpen={groups.isOpen(entry.label)}
                    onToggle={() => groups.toggle(entry.label)}
                    onNavigate={onNavigate}
                  />
                ) : (
                  <PageLink page={entry} isCurrent={entry.to === current} onNavigate={onNavigate} />
                )}
              </li>
            ))}
            {index === 0 && recent.length > 0 && (
              <li>
                <Group
                  group={{ label: RECENT, icon: History, pages: recent }}
                  current={undefined}
                  isOpen={isRecentOpen}
                  onToggle={() => setIsRecentOpen(!isRecentOpen)}
                  onNavigate={onNavigate}
                />
              </li>
            )}
          </ul>
        </section>
      ))}
    </>
  );
}

const RAIL =
  "flex size-10 items-center justify-center rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-white/70";

/** A group in the narrow menu: its pages open beside it. */
function RailGroup({ group: { label, icon: Icon, pages }, current }: { group: NavigationGroup; current: Current }) {
  const isInside = pages.some(({ to }) => to === current);
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger
            aria-label={label}
            className={cn(RAIL, isInside ? CURRENT : cn(IDLE, "data-[state=open]:bg-sidebar-accent"))}
          >
            <Icon className="size-4.5" aria-hidden />
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="right">{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="right" align="start" sideOffset={10} className="min-w-56">
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        {pages.map(({ to, label: name, icon: PageIcon }) => (
          <DropdownMenuItem key={to} asChild className={cn(to === current && "bg-accent font-medium text-primary")}>
            <Link to={to} aria-current={to === current ? "page" : undefined}>
              <PageIcon /> {name}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Rail({ current }: { current: Current }) {
  const sections = useNavigation();
  const { favourites } = useFavourites();
  return (
    <>
      {favourites.length > 0 && (
        <RailGroup group={{ label: "Favourites", icon: Star, pages: favourites }} current={undefined} />
      )}
      {sections.map(({ label, entries }) => (
        <section
          key={label}
          aria-label={label}
          className="flex flex-col items-center gap-1 border-t border-sidebar-border pt-2 first:border-t-0 first:pt-0"
        >
          {entries.map((entry) => {
            if (isGroup(entry)) return <RailGroup key={entry.label} group={entry} current={current} />;
            const { to, icon: Icon } = entry;
            return (
              <Tooltip key={to}>
                <TooltipTrigger asChild>
                  <Link
                    to={to}
                    aria-label={entry.label}
                    aria-current={to === current ? "page" : undefined}
                    className={cn(RAIL, to === current ? CURRENT : IDLE)}
                  >
                    <Icon className="size-4.5" aria-hidden />
                  </Link>
                </TooltipTrigger>
                <TooltipContent side="right">{entry.label}</TooltipContent>
              </Tooltip>
            );
          })}
        </section>
      ))}
    </>
  );
}

/** The menu, with what the permissions of the user allow. */
export function AppSidebar({ isCollapsed = false, onNavigate }: { isCollapsed?: boolean; onNavigate?: () => void }) {
  const current = usePagePlace()?.page.to;
  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <Link
        to="/"
        title="Go to the dashboard"
        onClick={onNavigate}
        className={cn(
          "flex h-14 shrink-0 items-center gap-2.5 border-b border-sidebar-border px-4 outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-inset",
          isCollapsed && "justify-center px-0",
        )}
      >
        {/* The name beside it says what the picture is, except when the menu is collapsed. */}
        <img src="/favicon.svg" alt={isCollapsed ? "ShopLedgix" : ""} className="size-9 shrink-0" />
        {!isCollapsed && (
          <span className="text-lg font-bold text-[#6fcf4f]">
            Shop<span className="text-[#4db1f7]">Ledgix</span>
          </span>
        )}
      </Link>
      {/* Relative, or its texts for screen readers make every page as tall as the whole menu. */}
      <nav
        aria-label="Main"
        className={cn(
          "relative flex-1 [scrollbar-width:thin] [scrollbar-color:var(--sidebar-border)_transparent] overflow-y-auto py-3",
          isCollapsed ? "flex flex-col items-center gap-2" : "space-y-3 px-2",
        )}
      >
        {isCollapsed ? <Rail current={current} /> : <FullMenu current={current} onNavigate={onNavigate} />}
      </nav>
    </div>
  );
}
