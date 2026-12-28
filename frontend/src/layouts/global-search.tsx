import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useMembership } from "@/lib/permissions";
import { visibleNavigation } from "./navigation";

const SEARCHABLE = ["/products", "/customers", "/suppliers"];

/**
 * Opens pages, and takes a search to the list of products, customers or suppliers. The API has no search
 * across modules.
 */
export function GlobalSearch() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const navigate = useNavigate();
  const pages = visibleNavigation(useMembership()?.permissions ?? [])
    .flatMap(({ items }) => items)
    .flatMap(({ to, ...item }) => (to ? [{ ...item, to }] : []));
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
    change(false);
    void navigate(to);
  };
  const matching = pages.filter(({ label, pageName = "" }) =>
    [label, pageName].some((name) => name.toLowerCase().includes(search.toLowerCase())),
  );

  return (
    <>
      <Button
        variant="outline"
        aria-label="Search"
        className="justify-start text-muted-foreground max-md:size-9 max-md:px-0 md:w-64 max-md:[&_svg]:mx-auto"
        onClick={() => setOpen(true)}
      >
        <Search />
        <span className="hidden flex-1 text-left font-normal md:inline">Search…</span>
        <kbd className="hidden rounded border bg-muted px-1.5 text-[10px] md:inline">Ctrl K</kbd>
      </Button>
      <Dialog open={open} onOpenChange={change}>
        <DialogContent showCloseButton={false} className="top-24 translate-y-0 overflow-hidden p-0">
          <DialogTitle className="sr-only">Search</DialogTitle>
          <DialogDescription className="sr-only">Find a page, product, customer or supplier</DialogDescription>
          <Command shouldFilter={false} label="Search">
            <CommandInput
              placeholder="Find a page, product, customer or supplier"
              maxLength={200}
              value={text}
              onValueChange={setText}
            />
            <CommandList>
              {search && (
                <CommandGroup heading="Search in">
                  {pages
                    .filter(({ to }) => SEARCHABLE.includes(to))
                    .map(({ to, label, pageName, icon: Icon }) => (
                      <CommandItem
                        key={to}
                        value={`search ${to}`}
                        onSelect={() => go(`${to}?${new URLSearchParams({ search }).toString()}`)}
                      >
                        <Icon />
                        <span className="truncate">
                          {pageName ?? label}: “{search}”
                        </span>
                      </CommandItem>
                    ))}
                </CommandGroup>
              )}
              {matching.length > 0 && (
                <CommandGroup heading="Pages">
                  {matching.map(({ to, label, icon: Icon }) => (
                    <CommandItem key={to} value={to} onSelect={() => go(to)}>
                      <Icon /> {label}
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>
    </>
  );
}
