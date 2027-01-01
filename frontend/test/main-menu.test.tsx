import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NAVIGATION, QUICK_ACTIONS, isGroup, pagesOf, visibleNavigation } from "@/navigation";
import { permissionsOf } from "./support/api";
import { currentPages, group, linksIn, names, navigation, openGroups, routes } from "./support/main-menu";
import { openAs } from "./support/render-app";

const PAGES = pagesOf(NAVIGATION);
const star = (name: string) => screen.findByRole("button", { name: `${name}: favourite`, pressed: false });

describe("main menu", () => {
  it("shows groups, and only the pages of the group that is open", async () => {
    await openAs(undefined, "/categories", routes);
    expect(await openGroups()).toEqual(["Products & catalogue"]);
    expect(names(linksIn(await navigation()))).toEqual([
      "Dashboard",
      "Products",
      "Categories",
      "Brands",
      "Units",
      "Audit log",
    ]);
    expect(await currentPages()).toEqual(["Categories"]);
  });

  it("has every page once, each with its own name", () => {
    expect(new Set(PAGES.map(({ to }) => to)).size).toBe(PAGES.length);
    expect(new Set(PAGES.map(({ label }) => label)).size).toBe(PAGES.length);
  });

  it.each([
    ["/sales-bills/sale-1", "Sales", "Sales bills"],
    ["/sales-bills/new", "Sales", "New sales bill"],
    ["/counter-sale", "Sales", "Counter sale"],
    ["/purchase-bills/new", "Purchases", "Purchase bills"],
    ["/stock/product-1", "Inventory", "Available stock"],
    ["/stock-overview", "Inventory", "Stock overview"],
  ])("opens the right group for the address %s, and marks one page", async (path, name, current) => {
    await openAs(undefined, path, routes);
    expect(await openGroups()).toEqual([name]);
    expect(await currentPages()).toEqual([current]);
  });

  it("opens one other group at a time, and closes it when another page is opened", async () => {
    const { user, location } = await openAs(undefined, "/categories", routes);
    await user.click(await group("Sales"));
    await user.click(await group("Reports"));
    expect(await openGroups()).toEqual(["Products & catalogue", "Reports"]);
    await user.click(within(await navigation()).getByText("All reports"));
    await waitFor(() => expect(location()).toBe("/reports"));
    await waitFor(async () => expect(await openGroups()).toEqual(["Reports"]));
    await user.click(await group("Reports"));
    expect(await openGroups()).toEqual([]);
  });

  it("offers nothing that the user may not open", async () => {
    await openAs(["categories:view"], "/categories", routes);
    expect(names(linksIn(await navigation()))).toEqual(["Dashboard", "Categories", "Brands", "Units"]);
    const staff = pagesOf(visibleNavigation(permissionsOf("STAFF"))).map(({ to }) => to);
    for (const path of ["/supplier-outstanding", "/stock-valuation", "/audit-logs"]) expect(staff).not.toContain(path);
  });

  it("offers a counter sale only to users who may also add a debtor", () => {
    const paths = (granted: string[]) => pagesOf(visibleNavigation(granted)).map(({ to }) => to);
    const seller = ["sales:view", "sales:create", "customers:view", "products:view"];
    expect(paths(seller)).toContain("/sales-bills/new");
    expect(paths(seller)).not.toContain("/counter-sale");
    expect(paths([...seller, "customers:create"])).toContain("/counter-sale");
  });

  // The dashboard greets the user instead. The business pages have no heading before their record is there.
  const others = ["/", "/business-profile", "/business-settings"];
  it.each(PAGES.filter(({ to }) => !others.includes(to)).map(({ to, label }) => [to, label]))(
    "%s has the name of the menu, %s, as its heading",
    async (path, name) => {
      await openAs(undefined, path, routes);
      // The code of a page is loaded when it is first opened, which takes longer on a busy machine.
      expect(await screen.findByText(name, { selector: "h1" }, { timeout: 10_000 })).toBeInTheDocument();
      expect(await currentPages()).toEqual([name]);
    },
  );

  it("opens the pages of a group beside it when it is collapsed", async () => {
    const { user, location } = await openAs(undefined, "/categories", routes);
    await user.click(await screen.findByLabelText("Toggle navigation"));
    await user.click(await group("Reports"));
    await user.click(await screen.findByRole("menuitem", { name: "All reports" }));
    await waitFor(() => expect(location()).toBe("/reports"));
  });

  it("is in the drawer of a small screen, which closes when a page opens", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: false, media: query }) as MediaQueryList);
    const { user, location } = await openAs(undefined, "/categories", routes);
    await user.click(await screen.findByLabelText("Toggle navigation"));
    const drawer = await screen.findByRole("dialog", { name: "Navigation" });
    await user.click(within(drawer).getByText("Reports"));
    await user.click(within(drawer).getByText("All reports"));
    await waitFor(() => expect(drawer).not.toBeInTheDocument());
    await waitFor(() => expect(location()).toBe("/reports"));
  });
});

describe("favourites and recent pages", () => {
  it("keeps a favourite at the top of the menu until it is taken away", async () => {
    const { user } = await openAs(undefined, "/categories", routes);
    const [button] = await screen.findAllByRole("button", { name: "Categories: favourite" });
    if (button) await user.click(button);
    const favourites = within(await navigation()).getByLabelText("Favourites", { selector: "section" });
    expect(names(linksIn(favourites))).toEqual(["Categories"]);
    // The open page is still marked only once.
    expect(await currentPages()).toEqual(["Categories"]);
    if (button) await user.click(button);
    expect(favourites).not.toBeInTheDocument();
  });

  it("never shows a favourite or recent page without its permission, or one that does not exist", async () => {
    const saved = JSON.stringify(["/audit-logs", "/gone", "/brands"]);
    localStorage.setItem("shop-erp.favourites.user-1.business-0", saved);
    localStorage.setItem("shop-erp.recent-pages.user-1.business-0", saved);
    const { user } = await openAs(["categories:view"], "/categories", routes);
    const favourites = within(await navigation()).getByLabelText("Favourites", { selector: "section" });
    expect(names(linksIn(favourites))).toEqual(["Brands"]);
    await user.click(await group("Recently visited"));
    expect(names(linksIn(await navigation()))).not.toContain("Audit log");
  });

  it("ignores what another user of the browser saved, and what cannot be read", async () => {
    localStorage.setItem("shop-erp.favourites.user-2.business-0", '["/brands"]');
    localStorage.setItem("shop-erp.favourites.user-1.business-0", "{broken");
    await openAs(undefined, "/categories", routes);
    expect(within(await navigation()).queryByText("Favourites")).not.toBeInTheDocument();
    expect((await star("Brands")).closest("li")).toBeInTheDocument();
  });

  it("remembers pages without the IDs and searches in their address", async () => {
    const { router } = await openAs(undefined, "/customers/customer-1?search=Secret", routes);
    await waitFor(() => expect(localStorage.getItem("shop-erp.recent-pages.user-1.business-0")).toBe('["/customers"]'));
    await router.navigate("/categories");
    await waitFor(() =>
      expect(localStorage.getItem("shop-erp.recent-pages.user-1.business-0")).toMatch(/^."\/categories/),
    );
    await router.navigate("/customers");
    await waitFor(() =>
      expect(localStorage.getItem("shop-erp.recent-pages.user-1.business-0")).toBe('["/customers","/categories"]'),
    );
    expect(JSON.stringify({ ...localStorage })).not.toMatch(/customer-1|Secret/);
  });
});

it("has quick actions with names and paths of their own", () => {
  expect(new Set(QUICK_ACTIONS.map(({ to }) => to)).size).toBe(QUICK_ACTIONS.length);
  expect(NAVIGATION.flatMap(({ entries }) => entries).filter(isGroup).length).toBeGreaterThan(5);
});

describe("logo", () => {
  it("leads to the dashboard", async () => {
    const { user, location } = await openAs(undefined, "/categories", routes);
    await user.click(await screen.findByRole("link", { name: "ShopLedgix" }));
    await waitFor(() => expect(location()).toBe("/"));
  });
});
