import { screen, within } from "@testing-library/react";
import { ok, page } from "./api";
import { category } from "./records";

/** The approved main menu: the name of each item with its number, its path, and the heading of its page. */
export const MENU = [
  ["1. Dashboard", "/", "Dashboard"],
  ["2. Counter Sell", "/sales-bills/new", "New sales bill"],
  ["3. Sale Bill", "/sales-bills", "Sales bills"],
  ["4. Purchase Bill", "/purchase-bills", "Purchase bills"],
  ["5. Customer Outstanding", "/customer-outstanding", "Customer outstanding"],
  ["6. Supplier Outstanding", "/supplier-outstanding", "Supplier outstanding"],
  ["7. Customer Receipts", "/customer-receipts", "Customer receipts"],
  ["8. Supplier Payments", "/supplier-payments", "Supplier payments"],
  ["9. Stock", "/stock", "Stock list"],
  ["10. Reports Menu", "/reports", "Reports"],
  ["11. Product Master", "/products", "Products"],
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
