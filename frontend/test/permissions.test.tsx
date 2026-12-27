import { screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { matchRoutes } from "react-router";
import { describe, expect, it } from "vitest";
import { routes } from "@/app/routes";
import { REPORT_AREAS } from "@/features/reports";
import { visibleNavigation } from "@/layouts/navigation";
import { PERMISSION_CODES, type Requirement, isAllowed } from "@/lib/permissions";
import { PERMISSIONS } from "../../backend/src/modules/access/permission-catalogue.ts";
import { page, permissionsOf } from "./support/api";
import { openAs } from "./support/render-app";
import { category } from "./support/records";

const labels = (granted: readonly string[]) =>
  visibleNavigation(granted).flatMap(({ items }) => items.map(({ label }) => label));

describe("permissions", () => {
  it("uses only codes that the API has", () => {
    expect(PERMISSION_CODES.filter((code) => !(code in PERMISSIONS))).toEqual([]);
  });

  it("needs all of a list, or one of `any`", () => {
    expect(isAllowed(["sales:view"], ["sales:view", "products:view"])).toBe(false);
    expect(isAllowed(["sales:view"], { any: ["sales:view", "products:view"] })).toBe(true);
    expect(isAllowed([], [])).toBe(true);
    // A list inside `any` counts only as a whole.
    const either = { any: [["financial-accounts:view", "inventory:view-cost"], "expenses:view"] } as const;
    expect(isAllowed(["financial-accounts:view"], either)).toBe(false);
    expect(isAllowed(["financial-accounts:view", "inventory:view-cost"], either)).toBe(true);
    expect(isAllowed(["expenses:view"], either)).toBe(true);
  });
});

/** What the guards around a page ask for. */
const guardsOf = (path: string) =>
  (matchRoutes(routes, path) ?? []).flatMap(({ route }) => {
    const element = route.element as ReactElement<{ require?: Requirement }> | undefined;
    return element?.props.require ? [element.props.require] : [];
  });
/** The fewest permissions that meet a requirement, for each way to meet it. */
const enoughFor = (requirement: Requirement = []): (readonly string[])[] =>
  "any" in requirement
    ? requirement.any.map((option) => (typeof option === "string" ? [option] : option))
    : [requirement];

describe("navigation", () => {
  it("offers a page only to users for whom it opens, also in the list of reports", () => {
    const offered = [
      ...visibleNavigation(PERMISSION_CODES).flatMap(({ items }) => items),
      ...REPORT_AREAS.flatMap(({ links }) => links),
    ].flatMap(({ to, require }) => (to ? [{ to, require }] : []));
    expect(offered.length).toBeGreaterThan(60);
    const deadEnds = offered.filter(({ to, require }) =>
      enoughFor(require).some((granted) => !guardsOf(to).every((guard) => isAllowed(granted, guard))),
    );
    expect(deadEnds).toEqual([]);
    expect(offered.filter(({ to }) => to !== "/" && guardsOf(to).length === 0)).toEqual([]);
  });

  it("shows an owner everything", () => {
    expect(labels(permissionsOf("BUSINESS_OWNER"))).toEqual(
      expect.arrayContaining(["Suppliers", "Purchase Bills", "Transfers", "Expenses", "Users & Members", "Audit Logs"]),
    );
  });

  it("follows the permissions of staff", () => {
    const staff = labels(permissionsOf("STAFF"));
    expect(staff).toEqual(
      expect.arrayContaining([
        "Products",
        "Suppliers",
        "Customers",
        "Customer Receipts",
        "All Reports",
        "Sales Report",
      ]),
    );
    for (const hidden of [
      "Purchase Returns",
      "Sales Returns",
      "Supplier Payments",
      "Financial Accounts",
      "Account Statements",
      "Default Accounts",
      "Transfers",
      "Adjustments",
      "Expenses",
      "Expense Categories",
      "Purchase Report",
      "GST Summary",
      "Payment Report",
      "Expense Report",
      "Stock Value Report",
      "Admin Overview",
      "Business Profile",
      "Business Settings",
      "Payment Methods",
      "Users & Members",
      "Roles & Permissions",
      "Audit Logs",
    ]) {
      expect(staff).not.toContain(hidden);
    }
  });

  it("marks modules without screens as coming soon, and does not link them", async () => {
    await openAs(undefined, "/categories", { "GET /product-categories": () => page([category]) });
    const main = await screen.findByRole("navigation", { name: "Main" });
    expect(within(main).getByRole("link", { name: "Categories" })).toHaveAttribute("aria-current", "page");
    expect(within(main).queryByRole("link", { name: /Audit Logs/ })).not.toBeInTheDocument();
    expect(within(main).getByText("Audit Logs").closest("[aria-disabled=true]")).toHaveTextContent(/soon/i);
    expect(within(main).getByRole("link", { name: "Sales Bills" })).toHaveAttribute("href", "/sales-bills");
  });

  it("collapses the sidebar and remembers it", async () => {
    const { user } = await openAs(undefined, "/categories", { "GET /product-categories": () => page([category]) });
    await user.click(await screen.findByRole("button", { name: "Toggle navigation" }));
    expect(screen.queryByText("Sales Bills")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Products" })).toBeInTheDocument();
    expect(localStorage.getItem("shop-erp.sidebar-collapsed")).toBe("true");
  });

  it("takes a global search to the lists that the user may see", async () => {
    const { user, location } = await openAs(["categories:view", "customers:view"], "/categories", {
      "GET /product-categories": () => page([category]),
      "GET /customers": () => page([]),
    });
    await user.click(await screen.findByRole("button", { name: "Search" }));
    await user.type(screen.getByPlaceholderText(/Find a page/), "city & co");
    expect(screen.queryByText(/^Products:/)).not.toBeInTheDocument();
    await user.click(screen.getByText(/^Customers:/));
    expect(await screen.findByRole("heading", { name: "Customers" })).toBeInTheDocument();
    expect(location()).toBe("/customers?search=city+%26+co");
  });
});

describe("protected pages", () => {
  it.each([
    "/suppliers/new",
    "/products/new",
    "/products/product-1/edit",
    "/administration",
    "/business-profile",
    "/business-profile/edit",
    "/business-settings",
    "/business-settings/edit",
    "/payment-methods",
    "/members",
    "/members/new",
    "/members/member-1",
    "/roles",
    "/roles/STAFF",
    "/purchase-report",
    "/gst-summary",
    "/payment-report",
    "/expense-report",
    "/stock-value-report",
  ])("refuses staff %s", async (path) => {
    const { api } = await openAs(permissionsOf("STAFF"), path, {});
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
    expect(api.calls.map((call) => call.path)).toEqual(["/auth/refresh"]);
  });

  it("offers no actions that the user may not take", async () => {
    await openAs(["categories:view"], "/categories", { "GET /product-categories": () => page([category]) });
    expect(await screen.findByText("Gloves")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add category|Actions for/ })).not.toBeInTheDocument();
  });

  it("says that an unknown page does not exist", async () => {
    await openAs(undefined, "/unknown", {});
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
  });
});
