import { useEffect } from "react";
import * as z from "zod";
import { usePreference } from "@/lib/preferences";
import { type NavigationPage, pagesOf } from "./pages";
import { useNavigation, usePagePlace } from "./use-navigation";

// Only paths of the menu are kept. The page of a record counts as the list that it is in, so neither IDs nor searches
// of customers get into the storage of the browser.
const paths = z.array(z.string()).max(100);
const NONE: string[] = [];
const MAX_RECENT = 6;

/** The pages behind saved paths. Those that the user may not open, or that do not exist any more, are left out. */
function usePages(saved: readonly string[]): NavigationPage[] {
  const pages = pagesOf(useNavigation());
  return saved.flatMap((path) => pages.find(({ to }) => to === path) ?? []);
}

/** The pages that the user marked with a star, in the order in which they did. */
export function useFavourites() {
  const [saved, change] = usePreference("favourites", paths, NONE);
  return {
    favourites: usePages(saved),
    isFavourite: (path: string) => saved.includes(path),
    toggle: (path: string) =>
      change((current) => (current.includes(path) ? current.filter((each) => each !== path) : [...current, path])),
  };
}

/**
 * The last pages of the menu that the user opened, the latest first, without the one that is open. The dashboard is
 * always one click away.
 */
export function useRecentPages(): NavigationPage[] {
  const current = usePagePlace()?.page.to;
  return usePages(usePreference("recent-pages", paths, NONE)[0]).filter(({ to }) => to !== current);
}

/** Remembers each page that is opened. For the frame of the application, once. */
export function useRememberPages(): void {
  const [, change] = usePreference("recent-pages", paths, NONE);
  const path = usePagePlace()?.page.to;
  useEffect(() => {
    if (!path || path === "/") return;
    change((current) => [path, ...current.filter((each) => each !== path)].slice(0, MAX_RECENT));
  }, [path, change]);
}
