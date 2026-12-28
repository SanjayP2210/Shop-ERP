import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { visibleNavigation } from "@/layouts/navigation";
import { permissionsOf } from "./support/api";
import { MENU, currentPages, linksIn, mainMenu, names, navigation, routes } from "./support/main-menu";
import { openAs } from "./support/render-app";

describe("main menu", () => {
  it("is first, with the approved items in their order, numbered from 1 to 11", async () => {
    await openAs(undefined, "/categories", routes);
    const links = linksIn(await mainMenu());
    expect(links.map((link) => [link.getAttribute("aria-label"), link.getAttribute("href")])).toEqual(
      MENU.map(([name, path]) => [name, path]),
    );
    expect(links.map((link) => link.textContent)).toEqual(MENU.map(([name]) => name.replace(". ", ".")));
    expect((await navigation()).querySelector("section")).toBe(await mainMenu());
    // The names are those that assistive technology gets.
    expect(within(await mainMenu()).getByRole("link", { name: "1. Dashboard" })).toBe(links[0]);
  });

  it("has every page once in the whole navigation", () => {
    const paths = visibleNavigation(permissionsOf("BUSINESS_OWNER")).flatMap(({ items }) => items.map(({ to }) => to));
    expect(new Set(paths).size).toBe(paths.length);
  });

  it.each([
    ["/sales-bills/sale-1", "3. Sale Bill"],
    ["/purchase-bills/new", "4. Purchase Bill"],
    ["/stock/product-1", "9. Stock"],
    ["/stock-overview", "Stock Overview"],
    ["/products/product-1", "11. Product Master"],
  ])("marks for %s only %s", async (path, name) => {
    await openAs(undefined, path, routes);
    expect(await currentPages()).toEqual([name]);
  });

  it("keeps the numbers for users who do not see every item", async () => {
    await openAs(permissionsOf("STAFF"), "/categories", routes);
    expect(names(linksIn(await mainMenu()))).toEqual(
      MENU.map(([name]) => name).filter((name) => !/Creditor (Outstanding|Payments)/.test(name)),
    );
  });

  it("offers only the dashboard to a user without the permissions of the others", async () => {
    await openAs(["categories:view"], "/categories", routes);
    expect(names(linksIn(await mainMenu()))).toEqual(["1. Dashboard"]);
  });

  it("offers a counter sale only to users who may enter one", async () => {
    await openAs(["sales:view", "sales:create"], "/categories", routes);
    expect(names(linksIn(await mainMenu()))).toEqual(["1. Dashboard", "3. Sale Bill"]);
  });

  it("shows the numbers and the open page when it is collapsed", async () => {
    const { user } = await openAs(undefined, "/sales-bills", routes);
    await user.click(await screen.findByLabelText("Toggle navigation"));
    const links = linksIn(await mainMenu());
    expect(names(links)).toEqual(MENU.map(([name]) => name));
    expect(links.map((link) => link.textContent)).toEqual(MENU.map((_, index) => String(index + 1)));
    expect(links[2]).toHaveAttribute("aria-current", "page");
    expect(links[2]).toHaveClass("h-9", "text-primary");
    expect(links[3]).not.toHaveClass("text-primary");
  });

  it("is in the drawer of a small screen, which closes when a page opens", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: false, media: query }) as MediaQueryList);
    const { user, location } = await openAs(undefined, "/categories", routes);
    await user.click(await screen.findByLabelText("Toggle navigation"));
    const drawer = await screen.findByRole("dialog", { name: "Navigation" });
    const links = linksIn(within(drawer).getByLabelText("Main Menu", { selector: "section" }));
    expect(names(links)).toEqual(MENU.map(([name]) => name));
    await user.click(within(drawer).getByLabelText("10. Reports Menu"));
    await waitFor(() => expect(drawer).not.toBeInTheDocument());
    await waitFor(() => expect(location()).toBe("/reports"));
  });

  it("is found by the search under the name of the page too", async () => {
    const { user, location } = await openAs(undefined, "/categories", routes);
    await user.click(await screen.findByLabelText("Search"));
    await user.type(screen.getByPlaceholderText(/Find a page/), "sales bills");
    await user.click(screen.getByRole("option", { name: "Sale Bill" }));
    await waitFor(() => expect(location()).toBe("/sales-bills"));
  });
});
