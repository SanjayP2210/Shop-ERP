import { Clock, CornerDownLeft, Loader2, type LucideIcon, Search } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { cn } from "cn";
import { Highlight } from "@/components/shared/highlight";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  type NavigationPage,
  findPages,
  isGroup,
  pagesOf,
  useFavourites,
  useNavigation,
  useQuickActions,
  useRecentPages,
  wordsOf,
} from "@/navigation";
import { useRecordSearch } from "./use-record-search";

const MAX_PAGES = 6;
const MAX_SEARCHES = 5;
const SHORTCUT = /mac|iphone|ipad/i.test(navigator.userAgent) ? "⌘ K" : "Ctrl K";

function Row({
  value,
  icon: Icon,
  title,
  detail,
  words = [],
  isSmall = false,
  onSelect,
}: {
  value: string;
  icon: LucideIcon;
  title: string;
  detail?: string;
  /** Of the search, to mark them. */
  words?: readonly string[];
  /** For what is offered besides the results. */
  isSmall?: boolean;
  onSelect: () => void;
}) {
  return (
    <CommandItem
      value={value}
      onSelect={onSelect}
      className={cn("group gap-3 rounded-md px-2.5", isSmall ? "py-1" : "py-2")}
    >
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-md bg-muted group-data-[selected=true]:bg-card",
          isSmall && "h-7 bg-transparent",
        )}
      >
        <Icon />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate", !isSmall && "font-medium")}>
          <Highlight text={title} words={words} />
        </span>
        {detail && (
          <span className="block truncate text-xs text-muted-foreground">
            <Highlight text={detail} words={words} />
          </span>
        )}
      </span>
      <CornerDownLeft className="opacity-0 group-data-[selected=true]:opacity-60" aria-hidden />
    </CommandItem>
  );
}

function Pages({
  heading,
  kind,
  pages,
  words,
  onOpen,
}: {
  heading: string;
  /** Tells apart the same page in two groups. */
  kind: string;
  pages: readonly NavigationPage[];
  words?: readonly string[];
  onOpen: (to: string) => void;
}) {
  if (pages.length === 0) return null;
  return (
    <CommandGroup heading={heading}>
      {pages.map(({ to, label, about, icon }) => (
        <Row
          key={to}
          value={`${kind} ${to}`}
          icon={icon}
          title={label}
          detail={about}
          words={words}
          onSelect={() => onOpen(to)}
        />
      ))}
    </CommandGroup>
  );
}

/** Before anything is typed: where the user was, and what they are likely to start. */
function Suggestions({
  searches,
  onSearch,
  onOpen,
}: {
  searches: readonly string[];
  onSearch: (text: string) => void;
  onOpen: (to: string) => void;
}) {
  const { favourites } = useFavourites();
  return (
    <>
      <Pages
        heading="Quick actions"
        kind="action"
        pages={useQuickActions().filter((each) => each.isDaily)}
        onOpen={onOpen}
      />
      <Pages heading="Favourites" kind="favourite" pages={favourites} onOpen={onOpen} />
      <Pages heading="Recently visited" kind="recent" pages={useRecentPages()} onOpen={onOpen} />
      {searches.length > 0 && (
        <CommandGroup heading="Recent searches">
          {searches.map((text) => (
            <Row key={text} value={`text ${text}`} icon={Clock} title={text} onSelect={() => onSearch(text)} />
          ))}
        </CommandGroup>
      )}
    </>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="flex items-center justify-center gap-2 px-3 py-5 text-sm text-muted-foreground">
      {children}
    </p>
  );
}

function Results({ text, onOpen }: { text: string; onOpen: (to: string) => void }) {
  const sections = useNavigation();
  const actions = useQuickActions();
  const { kinds, groups, failed, isSearching } = useRecordSearch(text);
  const words = wordsOf(text);

  const groupOf = (page: NavigationPage) =>
    sections.flatMap(({ entries }) => entries).find((entry) => isGroup(entry) && entry.pages.includes(page))?.label;
  // What can be started is listed as an action, and not a second time as a page.
  const pages = findPages(
    pagesOf(sections).filter(({ to }) => !actions.some((action) => action.to === to)),
    text,
    groupOf,
  );
  const found = findPages(actions, text);
  const pageGroup = (
    <Pages
      key="pages"
      heading="Pages"
      kind="page"
      pages={pages.slice(0, MAX_PAGES).map(({ page }) => page)}
      words={words}
      onOpen={onOpen}
    />
  );
  const actionGroup = (
    <Pages
      key="actions"
      heading="Actions"
      kind="action"
      pages={found.map(({ page }) => page)}
      words={words}
      onOpen={onOpen}
    />
  );
  const isActionBetter = (found[0]?.score ?? 0) > (pages[0]?.score ?? 0);
  const hasPages = pages.length > 0 || found.length > 0;

  return (
    <>
      {isActionBetter ? [actionGroup, pageGroup] : [pageGroup, actionGroup]}
      {groups.map(({ heading, icon, records }) => (
        <CommandGroup key={heading} heading={heading}>
          {records.map(({ id, title, detail, to }) => (
            <Row key={id} value={`record ${to}`} {...{ icon, title, detail, words }} onSelect={() => onOpen(to)} />
          ))}
        </CommandGroup>
      ))}
      {isSearching && (
        <Notice>
          <Loader2 className="size-4 animate-spin" aria-hidden /> Searching records…
        </Notice>
      )}
      {!isSearching && failed.length > 0 && <Notice>Could not search: {failed.join(", ")}.</Notice>}
      {!isSearching && failed.length === 0 && !hasPages && groups.length === 0 && (
        <Notice>Nothing found for “{text.trim()}”. Check the spelling, or search one list.</Notice>
      )}
      {/* Not before the records are there: the first row is the one that Enter opens. */}
      {(hasPages || !isSearching) && kinds.length > 0 && (
        <CommandGroup heading="Search in one list">
          {kinds.map(({ list, heading, icon }) => (
            <Row
              key={list}
              value={`list ${list}`}
              icon={icon}
              title={`${heading}: “${text.trim()}”`}
              isSmall
              onSelect={() => onOpen(`${list}?${new URLSearchParams({ search: text.trim() }).toString()}`)}
            />
          ))}
        </CommandGroup>
      )}
    </>
  );
}

function Key({ children }: { children: string }) {
  return <kbd className="rounded border bg-muted px-1.5 py-0.5 font-sans text-xs">{children}</kbd>;
}

/** Finds pages, actions and records, and opens them with the keyboard. */
export function CommandCentre() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  // Only while the page is open. A search can be the name of a customer, which does not belong in the storage.
  const [searches, setSearches] = useState<readonly string[]>([]);
  const navigate = useNavigate();
  const search = text.trim();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const change = (next: boolean) => {
    setOpen(next);
    if (!next) setText("");
  };
  const go = (to: string) => {
    if (search.length > 1) {
      setSearches([search, ...searches.filter((each) => each !== search)].slice(0, MAX_SEARCHES));
    }
    change(false);
    void navigate(to);
  };

  return (
    <>
      <Button
        variant="outline"
        aria-label="Search"
        aria-keyshortcuts="Control+K Meta+K"
        className="justify-start border-border bg-muted/60 text-muted-foreground max-md:size-(--control-height) max-md:px-0 md:w-72 xl:w-96 max-md:[&_svg]:mx-auto"
        onClick={() => setOpen(true)}
      >
        <Search />
        <span className="hidden flex-1 truncate text-left font-normal md:inline">Search or jump to…</span>
        <kbd className="hidden rounded border bg-card px-1.5 font-sans text-xs md:inline">{SHORTCUT}</kbd>
      </Button>
      <Dialog open={open} onOpenChange={change}>
        <DialogContent
          showCloseButton={false}
          className="top-[12vh] flex max-h-[76vh] translate-y-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
        >
          <DialogTitle className="sr-only">Search</DialogTitle>
          <DialogDescription className="sr-only">
            Find a page, an action, a product, a customer, a supplier or a bill
          </DialogDescription>
          <Command shouldFilter={false} label="Search" className="min-h-0">
            <CommandInput
              placeholder="Search pages, products, customers, suppliers and bills…"
              maxLength={200}
              value={text}
              onValueChange={setText}
            />
            <CommandList className="max-h-none flex-1 scroll-pt-9 px-1 pb-1">
              {search ? (
                <Results text={text} onOpen={go} />
              ) : (
                <Suggestions searches={searches} onSearch={setText} onOpen={go} />
              )}
            </CommandList>
          </Command>
          <p className="hidden gap-4 border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground sm:flex">
            <span>
              <Key>↑</Key> <Key>↓</Key> to move
            </span>
            <span>
              <Key>Enter</Key> to open
            </span>
            <span>
              <Key>Esc</Key> to close
            </span>
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
}
