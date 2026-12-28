import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, ok, page, permissionsOf } from "./support/api";
import { brand, category, product, unit } from "./support/records";
import { openAs } from "./support/render-app";

const KINDS = [
  { label: "Category", path: "/product-categories", existing: category, name: "Masks", id: "categoryId" },
  { label: "Brand", path: "/brands", existing: brand, name: "Acme", id: "brandId" },
  { label: "Unit", path: "/units", existing: unit, name: "Pair", id: "unitId" },
];
const lists = {
  "GET /product-categories": () => page([category]),
  "GET /brands": () => page([brand]),
  "GET /units": () => page([unit]),
};

describe("adding a category, brand or unit from the product form", () => {
  it.each(KINDS)("saves the $label, chooses it and keeps the product", async ({ label, path, existing, name }) => {
    const added = { ...existing, id: "added-1", name };
    let rows = [existing];
    const { user, api, location } = await openAs(undefined, "/products/new", {
      ...lists,
      [`GET ${path}`]: () => page(rows),
      [`GET ${path}/:id`]: () => ok(added),
      [`POST ${path}`]: () => {
        rows = [existing, added];
        return ok(added, { message: `${label} created` });
      },
    });
    await user.type(await screen.findByLabelText(/^Product name/), "Surgical mask");
    await user.type(screen.getByLabelText(/^Selling price/), "12.50");
    await user.click(screen.getByRole("combobox", { name: label }));
    await user.type(await screen.findByPlaceholderText("Search…"), name);
    await user.click(screen.getByRole("button", { name: `Add new ${label.toLowerCase()}` }));

    const dialog = await screen.findByRole("dialog", { name: `Add ${label.toLowerCase()}` });
    // What was searched for is most likely what is missing.
    expect(within(dialog).getByLabelText(/^Name/)).toHaveValue(name);
    if (label === "Unit") await user.type(within(dialog).getByLabelText(/^Symbol/), "pr");
    await user.click(within(dialog).getByRole("button", { name: `Add ${label.toLowerCase()}` }));

    expect(await screen.findByRole("combobox", { name: `${label}: ${name}` })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByLabelText(/^Product name/)).toHaveValue("Surgical mask");
    expect(screen.getByLabelText(/^Selling price/)).toHaveValue("12.50");
    expect(location()).toBe("/products/new");
    expect(api.to(`POST ${path}`)[0]?.body).toMatchObject({ name });
    expect(api.to("POST /products")).toHaveLength(0);
    expect(screen.queryByText("This field is required")).not.toBeInTheDocument();
  });

  it("shows an empty and a duplicate name in the dialog, and chooses nothing", async () => {
    const message = "Another category, possibly an inactive one, has this name";
    const { user, api } = await openAs(undefined, "/products/new", {
      ...lists,
      "POST /product-categories": () => fail(409, "CATEGORY_NAME_EXISTS", message, [{ field: "name", message }]),
    });
    await user.click(await screen.findByRole("combobox", { name: "Category" }));
    await user.click(await screen.findByRole("button", { name: "Add new category" }));
    const dialog = await screen.findByRole("dialog", { name: "Add category" });
    await user.click(within(dialog).getByRole("button", { name: "Add category" }));
    expect(await within(dialog).findByText("This field is required")).toBeInTheDocument();
    expect(api.to("POST /product-categories")).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/^Name/), "gloves");
    await user.click(within(dialog).getByRole("button", { name: "Add category" }));
    expect(await within(dialog).findByText(message)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("combobox", { name: "Category" })).toBeInTheDocument();
  });

  it("is only offered with the permission, and existing records can still be chosen", async () => {
    const without = permissionsOf("BUSINESS_ADMIN").filter((code) => code !== "categories:create");
    const { user } = await openAs(without, "/products/new", lists);
    await user.click(await screen.findByRole("combobox", { name: "Category" }));
    await user.click(await screen.findByRole("option", { name: "Gloves" }));
    await user.click(screen.getByRole("combobox", { name: "Unit" }));
    expect(await screen.findByRole("option", { name: "Box" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add new/ })).not.toBeInTheDocument();
  });

  it("has no barcode and no stock rules, and sends neither when a product is changed", async () => {
    const saved = { ...product, barcode: "890123", minimumStockLevel: "15" };
    const { user, api } = await openAs(undefined, "/products/product-1/edit", {
      ...lists,
      "GET /products/:id": () => ok(saved),
      "PATCH /products/:id": () => ok(saved, { message: "Product updated" }),
    });
    await user.type(await screen.findByLabelText(/^Product name/), " XL");
    expect(screen.queryByLabelText(/Barcode|Minimum stock/)).not.toBeInTheDocument();
    expect(screen.queryByText("Stock rules")).not.toBeInTheDocument();
    // Expiry dates need batches, so this choice stays.
    expect(screen.getByRole("checkbox", { name: "Track batches and expiry dates" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Product updated");
    expect(api.to("PATCH /products/product-1")[0]?.body).toEqual({ name: "Latex gloves XL" });
    expect(screen.queryByText(/890123|Minimum stock/)).not.toBeInTheDocument();
  });

  it("leads from a product to its stock and history", async () => {
    await openAs(permissionsOf("STAFF"), "/products/product-1", { "GET /products/:id": () => ok(product) });
    expect(await screen.findByRole("link", { name: "Stock and history" })).toHaveAttribute("href", "/stock/product-1");
  });

  it("does not lead to the stock without the permission to see it", async () => {
    await openAs(["products:view"], "/products/product-1", { "GET /products/:id": () => ok(product) });
    expect(await screen.findByText("Prices and tax")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Stock and history" })).not.toBeInTheDocument();
  });
});
