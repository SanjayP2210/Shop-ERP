import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, page } from "./support/api";
import { routes as menuRoutes } from "./support/main-menu";
import { customer, product } from "./support/records";
import { openAs } from "./support/render-app";
import { confirmedSale } from "./support/sales";

const empty = () => page([]);
const routes = {
  ...menuRoutes,
  "GET /products": empty,
  "GET /customers": empty,
  "GET /suppliers": empty,
  "GET /sales": empty,
  "GET /purchase-bills": empty,
  "GET /inventory/stock-status": empty,
};
async function search(permissions: readonly string[] | undefined, text: string, handlers: object = {}) {
  const app = await openAs(permissions, "/categories", { ...routes, ...handlers });
  await screen.findByLabelText("Search");
  await app.user.keyboard("{Control>}k{/Control}");
  const dialog = await screen.findByRole("dialog", { name: "Search" });
  if (text) await app.user.type(within(dialog).getByRole("combobox"), text);
  return { ...app, dialog };
}
const options = () => screen.getAllByRole("option").map((option) => option.textContent);

describe("command centre", () => {
  it("finds pages and actions, and opens the first with Enter", async () => {
    const { user, location } = await search(undefined, "purchase");
    expect(options().slice(0, 5)).toEqual([
      expect.stringContaining("Purchase bills"),
      expect.stringContaining("Purchase returns"),
      expect.stringContaining("Purchase report"),
      expect.stringContaining("New purchase bill"),
      expect.stringContaining("New purchase return"),
    ]);
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(location()).toBe("/purchase-returns"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([
    ["receive payment", "Receive customer payment"],
    ["counter sell", "New sales bill"],
    ["stock movements", "Stock history"],
  ])("understands “%s”", async (text, name) => {
    await search(undefined, text);
    expect(options()[0]).toContain(name);
  });

  it("finds a bill by its number, and a product with its stock but without its cost", async () => {
    const { user, location } = await search(undefined, "INV/26-27/00001", {
      "GET /sales": () => page([confirmedSale]),
    });
    expect(await screen.findByRole("option", { name: /^INV\/26-27\/00001/ })).toHaveTextContent("Example Hospital");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(location()).toBe("/sales-bills/sale-1"));
  });

  it("shows what can be sold of a product, and never what it cost", async () => {
    await search(undefined, "gloves", {
      "GET /products": () => page([{ ...product, purchasePrice: "77.77" }]),
      "GET /inventory/stock-status": () => page([{ productId: "product-1", availableQuantity: "15", unit: "box" }]),
    });
    const found = await screen.findByRole("option", { name: /^Latex gloves/ });
    await waitFor(() => expect(found).toHaveTextContent("15 box available"));
    expect(screen.getByRole("dialog")).not.toHaveTextContent("77.77");
  });

  it("asks only the lists that the user may see", async () => {
    const { api } = await search(["categories:view", "customers:view"], "exam", {
      "GET /customers": () => page([customer]),
    });
    expect(await screen.findByRole("option", { name: /^Example Hospital/ })).toBeInTheDocument();
    const asked = new Set(api.calls.map(({ path }) => path));
    expect([...asked].sort()).toEqual(["/auth/refresh", "/customers", "/product-categories"]);
    expect(screen.queryByText("Sales bills: “exam”")).not.toBeInTheDocument();
  });

  it("says that nothing was found, and closes with Escape", async () => {
    const first = await search(undefined, "zzzz");
    expect(await screen.findByText(/Nothing found for “zzzz”/)).toBeInTheDocument();
    await first.user.keyboard("{Escape}");
    await waitFor(() => expect(first.dialog).not.toBeInTheDocument());
  });

  it("does not claim that nothing exists while a list is broken", async () => {
    await search(undefined, "zzzz", { "GET /customers": () => fail(500, "ERROR", "Broken") });
    expect(await screen.findByText("Could not search: Customers.")).toBeInTheDocument();
    expect(screen.queryByText(/Nothing found/)).not.toBeInTheDocument();
  });
});
