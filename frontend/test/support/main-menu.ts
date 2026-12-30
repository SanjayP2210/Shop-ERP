import { screen, within } from "@testing-library/react";
import { ok, page } from "./api";
import { category } from "./records";

export const routes = {
  "GET /product-categories": () => page([category]),
  "GET /business/settings": () => ok({ timezone: "Asia/Kolkata", salesPricesIncludeTax: true }),
};

// Finding links by role takes seconds in a menu of this size, because the styles of every element are worked out.
export const linksIn = (element: HTMLElement) => [...element.querySelectorAll<HTMLAnchorElement>("a[href]")];
export const names = (links: HTMLElement[]) => links.map((link) => link.getAttribute("aria-label") ?? link.textContent);
export const navigation = () => screen.findByLabelText("Main", { selector: "nav" });
export const group = async (name: string) => within(await navigation()).getByRole("button", { name });
export const currentPages = async () =>
  names(linksIn(await navigation()).filter((link) => link.getAttribute("aria-current") === "page"));
/** The names of the groups that are open. */
export const openGroups = async () =>
  names([...(await navigation()).querySelectorAll<HTMLElement>('button[aria-expanded="true"]')]);
