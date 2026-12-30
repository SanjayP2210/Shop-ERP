import { screen, within } from "@testing-library/react";
import { ok, page } from "./api";
import { category } from "./records";

/** The approved main menu: the name of each item, its path, and the heading of its page. */
export const MENU = [
  ["Dashboard", "/", "Dashboard"],
  ["Counter Sell", "/counter-sale", "Counter sale"],
  ["Sale Bill", "/sales-bills", "Sales bills"],
  ["Purchase Bill", "/purchase-bills", "Purchase bills"],
  ["Debtor Outstanding", "/customer-outstanding", "Debtor outstanding"],
  ["Creditor Outstanding", "/supplier-outstanding", "Creditor outstanding"],
  ["Debtor Receipts", "/customer-receipts", "Debtor receipts"],
  ["Creditor Payments", "/supplier-payments", "Creditor payments"],
  ["Stock", "/stock", "Stock list"],
  ["Reports Menu", "/reports", "Reports"],
  ["Product Master", "/products", "Products"],
] as const;

export const routes = {
  "GET /product-categories": () => page([category]),
  "GET /business/settings": () => ok({ timezone: "Asia/Kolkata", salesPricesIncludeTax: true }),
};

// Finding links by role takes seconds in a menu of this size, because the styles of every element are worked out.
export const linksIn = (element: HTMLElement) => [...element.querySelectorAll<HTMLAnchorElement>("a[href]")];
export const names = (links: HTMLElement[]) => links.map((link) => link.getAttribute("aria-label") ?? link.textContent);
export const navigation = () => screen.findByLabelText("Main", { selector: "nav" });
export const mainMenu = async () => within(await navigation()).getByLabelText("Main Menu", { selector: "section" });
export const currentPages = async () =>
  names(linksIn(await navigation()).filter((link) => link.getAttribute("aria-current") === "page"));
