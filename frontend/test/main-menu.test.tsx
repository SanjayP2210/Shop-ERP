import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { visibleNavigation } from "@/layouts/navigation";
import { permissionsOf } from "./support/api";
import { MENU, currentPages, linksIn, mainMenu, names, navigation, routes } from "./support/main-menu";
import { openAs } from "./support/render-app";

describe("main menu", () => {
  it("is first, with the approved items in their order, without numbers", async () => {
    await openAs(undefined, "/categories", routes);
    const links = linksIn(await mainMenu());
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual(
      MENU.map(([name, path]) => [name, path]),
    );
    expect((await navigation()).querySelector("section")).toBe(await mainMenu());
    // The names are those that assistive technology gets.
    expect(within(await mainMenu()).getByRole("link", { name: "Dashboard" })).toBe(links[0]);
  });

  it("has every page once in the whole navigation", () => {
    const paths = visibleNavigation(permissionsOf("BUSINESS_OWNER")).flatMap(({ items }) => items.map(({ to }) => to));
    expect(new Set(paths).size).toBe(paths.length);
  });

  it.each([
    ["/sales-bills/sale-1", "Sale Bill"],
    ["/purchase-bills/new", "Purchase Bill"],
    ["/stock/product-1", "Stock"],
    ["/stock-overview", "Stock Overview"],
    ["/products/product-1", "Product Master"],
  ])("marks for %s only %s", async (path, name) => {
    await openAs(undefined, path, routes);
    expect(await currentPages()).toEqual([name]);
  });

  it("leaves out what a user may not see, and keeps the order", async () => {
    await openAs(permissionsOf("STAFF"), "/categories", routes);
    expect(names(linksIn(await mainMenu()))).toEqual(
      MENU.map(([name]) => name).filter((name) => !/Creditor (Outstanding|Payments)/.test(name)),
    );
  });

  it("offers only the dashboard to a user without the permissions of the others", async () => {
    await openAs(["categories:view"], "/categories", routes);
    expect(names(linksIn(await mainMenu()))).toEqual(["Dashboard"]);
  });

  it("offers a counter sale only to users who may enter one", async () => {
    await openAs(["sales:view", "sales:create"], "/categories", routes);
    expect(names(linksIn(await mainMenu()))).toEqual(["Dashboard", "Sale Bill"]);
  });

  it("shows icons with names and the open page when it is collapsed", async () => {
    const { user } = await openAs(undefined, "/sales-bills", routes);
    await user.click(await screen.findByLabelText("Toggle navigation"));
    const links = linksIn(await mainMenu());
    expect(names(links)).toEqual(MENU.map(([name]) => name));
    expect(links.map((link) => link.textContent)).toEqual(MENU.map(() => ""));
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
    await user.click(within(drawer).getByText("Reports Menu"));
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
