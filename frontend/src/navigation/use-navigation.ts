import { useMemo } from "react";
import { matchPath, useLocation } from "react-router";
import { isAllowed, useMembership } from "@/lib/permissions";
import { QUICK_ACTIONS, type QuickAction } from "./actions";
import { type NavigationPage, type NavigationSection, isGroup, pagesOf, visibleNavigation } from "./pages";

const NONE: readonly string[] = [];
const useGranted = () => useMembership()?.permissions ?? NONE;

/** The menu of the user. */
export function useNavigation(): NavigationSection[] {
  const granted = useGranted();
  return useMemo(() => visibleNavigation(granted), [granted]);
}

/** What the user may start. */
export function useQuickActions(): readonly QuickAction[] {
  const granted = useGranted();
  return useMemo(() => QUICK_ACTIONS.filter(({ require }) => !require || isAllowed(granted, require)), [granted]);
}

/**
 * The page of the menu that a path belongs to, if there is one. The longest match counts: a new sales bill is under
 * "New sales bill", and not also under "Sales bills".
 */
export const pageAt = (pages: readonly NavigationPage[], pathname: string): NavigationPage | undefined =>
  pages
    .filter(({ to }) => matchPath({ path: to, end: to === "/" }, pathname) !== null)
    .reduce<NavigationPage | undefined>(
      (best, page) => (best && best.to.length >= page.to.length ? best : page),
      undefined,
    );

export interface PagePlace {
  page: NavigationPage;
  /** The name of the group around it, if it has one. */
  group?: string;
  /** The page itself is open, and not one below it. */
  isExact: boolean;
}

/**
 * Where a page is in the menu. Undefined for one that the menu does not lead to.
 *
 * @param path The page that is open, if it is not given.
 */
export function usePagePlace(path?: string): PagePlace | undefined {
  const sections = useNavigation();
  const location = useLocation();
  const pathname = path ?? location.pathname;
  return useMemo(() => {
    const page = pageAt(pagesOf(sections), pathname);
    if (!page) return undefined;
    const group = sections
      .flatMap(({ entries }) => entries)
      .find((entry) => isGroup(entry) && entry.pages.some(({ to }) => to === page.to));
    return { page, group: group?.label, isExact: page.to === pathname };
  }, [sections, pathname]);
}
