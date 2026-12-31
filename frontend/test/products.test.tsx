import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fail, ok, page } from "./support/api";
import { openAs } from "./support/render-app";
import { category, product, productWithoutCost, unit } from "./support/records";

const lists = {
  "GET /product-categories": () => page([category]),
  "GET /brands": () => page([]),
  "GET /units": () => page([unit]),
};

describe("product list", () => {
  it("shows a skeleton, then the products", async () => {
    let answer: (response: Response) => void = () => undefined;
    const waiting = new Promise<Response>((resolve) => (answer = resolve));
    await openAs(undefined, "/products", { ...lists, "GET /products": () => waiting });
    const table = await screen.findByRole("table", { name: "Products" });
    expect(table).toHaveAttribute("aria-busy", "true");
    answer(page([product]));
    expect(await screen.findByRole("link", { name: "Latex gloves" })).toHaveAttribute("href", "/products/product-1");
    expect(screen.getByRole("table", { name: "Products" })).toHaveTextContent("₹210.50");
  });

  it("has no purchase price for users who may not see costs", async () => {
    await openAs(["products:view"], "/products", { "GET /products": () => page([productWithoutCost]) });
    expect(await screen.findByText("Latex gloves")).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Purchase price" })).not.toBeInTheDocument();
  });

  it("shows an error, never other data, and can try again", async () => {
    let works = false;
    const { user } = await openAs(undefined, "/products", {
      ...lists,
      "GET /products": () => (works ? page([product]) : fail(500, "INTERNAL_ERROR", "Something broke")),
    });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Something broke");
    expect(alert).toHaveTextContent("request-1");
    works = true;
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Latex gloves")).toBeInTheDocument();
  });

  it("tells an empty list from one without matches", async () => {
    const { user, api } = await openAs(undefined, "/products?search=xyz", {
      ...lists,
      "GET /products": () => page([]),
    });
    await user.click(await screen.findByRole("button", { name: "Clear search and filters" }));
    expect(await screen.findByText("No products yet")).toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(api.to("GET /products").at(-1)?.query).not.toHaveProperty("search");
  });

  it("searches when typing pauses, sorts and turns pages, and keeps that in the URL", async () => {
    const { user, api, location } = await openAs(undefined, "/products?page=2", {
      ...lists,
      "GET /products": () => page([product], 60),
    });
    const last = () => api.to("GET /products").at(-1)?.query;
    expect(await screen.findByText("26 to 50 of 60")).toBeInTheDocument();

    await user.type(screen.getByRole("searchbox"), "glove");
    await waitFor(() => expect(last()).toMatchObject({ search: "glove", page: "1" }));
    expect(api.to("GET /products").map(({ query }) => query.search)).toEqual([undefined, "glove"]);

    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(last()).toMatchObject({ search: "glove", page: "2", pageSize: "25" }));
    await user.click(screen.getByRole("button", { name: "Code" }));
    await waitFor(() => expect(last()).toMatchObject({ sortBy: "productCode", sortOrder: "asc", page: "1" }));
    await user.click(screen.getByRole("button", { name: "Code" }));
    await waitFor(() => expect(last()).toMatchObject({ sortBy: "productCode", sortOrder: "desc" }));
    expect(screen.getByRole("columnheader", { name: "Code" })).toHaveAttribute("aria-sort", "descending");
    expect(location()).toBe("/products?search=glove&sortBy=productCode&sortOrder=desc");
  });

  it("goes to the last page when the requested one no longer exists", async () => {
    const { api, location } = await openAs(undefined, "/products?page=9", {
      ...lists,
      "GET /products": ({ query }) => page(query.page === "2" ? [product] : [], 30),
    });
    expect(await screen.findByText("Latex gloves")).toBeInTheDocument();
    expect(location()).toBe("/products?page=2");
    expect(api.to("GET /products").map(({ query }) => query.page)).toEqual(["9", "2"]);
  });

  it("ignores values in the URL that the API would refuse", async () => {
    const { api } = await openAs(undefined, "/products?page=-1&pageSize=9999&sortBy=price&status=OLD", {
      ...lists,
      "GET /products": () => page([product]),
    });
    await screen.findByText("Latex gloves");
    expect(api.to("GET /products")[0]?.query).toEqual({ page: "1", pageSize: "25", sortBy: "name", sortOrder: "asc" });
  });
});

async function choose(user: UserEvent, field: string, option: string) {
  await user.click(screen.getByRole("combobox", { name: new RegExp(`^${field}`) }));
  await user.click(await screen.findByRole("option", { name: option }));
}

async function fillIn(user: UserEvent, values: Record<string, string>) {
  for (const [label, value] of Object.entries(values)) {
    const field = screen.getByLabelText(new RegExp(`^${label}`));
    await user.clear(field);
    if (value) await user.type(field, value);
  }
}

describe("new product", () => {
  const save = (user: UserEvent) => user.click(screen.getByRole("button", { name: "Add product" }));

  it("checks the fields before it sends anything", async () => {
    const { user, api } = await openAs(undefined, "/products/new", lists);
    await screen.findByLabelText(/^Product name/);
    await fillIn(user, { "Selling price": "100", MRP: "99.99", "GST rate": "101", "HSN code": "123" });
    await save(user);
    expect(await screen.findByText("Choose a category")).toBeInTheDocument();
    expect(screen.getByText("Enter a rate from 0 to 100, with at most 4 decimals")).toBeInTheDocument();
    expect(screen.getByText("Enter 2, 4, 6 or 8 digits")).toBeInTheDocument();
    expect(api.to("POST /products")).toHaveLength(0);
  });

  it("still explains what is missing when the MRP has no selling price to be compared with", async () => {
    const { user, api } = await openAs(undefined, "/products/new", lists);
    await screen.findByLabelText(/^Product name/);
    await fillIn(user, { "Product name": "Mask", MRP: "99.99" });
    await save(user);
    expect(await screen.findByText("Choose a category")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Selling price/)).toBeInvalid();
    expect(api.to("POST /products")).toHaveLength(0);
  });

  it("does not accept an MRP below the selling price", async () => {
    const { user, api } = await openAs(undefined, "/products/new", lists);
    await screen.findByLabelText(/^Product name/);
    await fillIn(user, { "Product name": "Mask", "Product code": "M-1", "Purchase price": "1", "GST rate": "5" });
    await fillIn(user, { "Selling price": "100", MRP: "99.99" });
    await choose(user, "Category", "Gloves");
    await choose(user, "Unit", "Box");
    await save(user);
    expect(await screen.findByText("The MRP must not be lower than the selling price")).toBeInTheDocument();
    expect(api.to("POST /products")).toHaveLength(0);
  });

  it("sends decimals as text, leaves out empty fields, and shows what the API refuses", async () => {
    let isTaken = true;
    const { user, api, location } = await openAs(undefined, "/products/new", {
      ...lists,
      "POST /products": () =>
        isTaken
          ? fail(409, "PRODUCT_CODE_EXISTS", "Another product has this code", [
              { field: "productCode", message: "Another product has this code" },
            ])
          : ok({ ...product, id: "product-2", name: "Mask" }, { message: "Product created" }),
      "GET /products/:id": () => ok({ ...product, id: "product-2", name: "Mask" }),
    });
    await screen.findByLabelText(/^Product name/);
    await fillIn(user, { "Product name": " Mask ", "Product code": "M-1", "Purchase price": "10.10" });
    await fillIn(user, { "Selling price": "12.0050", "GST rate": "5" });
    await choose(user, "Category", "Gloves");
    await choose(user, "Unit", "Box");
    await save(user);
    expect(await screen.findByText("Another product has this code")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Product name/)).toHaveValue(" Mask ");
    expect(api.to("POST /products")[0]?.body).toEqual({
      productCode: "M-1",
      name: "Mask",
      categoryId: "cat-1",
      unitId: "unit-1",
      gstRate: "5",
      purchasePrice: "10.10",
      sellingPrice: "12.0050",
      trackBatches: false,
    });

    isTaken = false;
    await fillIn(user, { "Product code": "M-2" });
    await save(user);
    expect(await screen.findByRole("heading", { name: "Mask" })).toBeInTheDocument();
    expect(screen.getByText("Product created")).toBeInTheDocument();
    expect(location()).toBe("/products/product-2");
  });

  it("asks why there is no GST only for a rate of 0, and does not guess it", async () => {
    const free = { ...product, gstRate: "0", gstTreatment: null };
    const { user, api } = await openAs(undefined, "/products/new", {
      ...lists,
      "POST /products": () => ok(free, { message: "Product created" }),
      "GET /products/:id": () => ok(free),
    });
    await screen.findByLabelText(/^Product name/);
    await fillIn(user, { "Product name": "Mask", "Product code": "M-1", "Purchase price": "1", "Selling price": "2" });
    await choose(user, "Category", "Gloves");
    await choose(user, "Unit", "Box");
    await fillIn(user, { "GST rate": "5" });
    expect(screen.queryByRole("combobox", { name: "Reason for no GST" })).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText(/^GST rate/));
    await fillIn(user, { "GST rate": "0" });
    const reason = await screen.findByRole("combobox", { name: "Reason for no GST" });
    expect(reason).toHaveTextContent("Not known yet");
    await user.click(reason);
    await user.click(await screen.findByRole("option", { name: "Exempt" }));
    await save(user);
    await waitFor(() => expect(api.to("POST /products")).toHaveLength(1));
    expect(api.to("POST /products")[0]?.body).toMatchObject({ gstRate: "0", gstTreatment: "EXEMPT" });
    // A product from before, for which nobody has said it.
    expect(await screen.findByRole("heading", { name: free.name })).toBeInTheDocument();
    expect((await screen.findByText("Reason for no GST")).nextSibling).toHaveTextContent("Not known yet");
  });

  it("asks before it discards what was typed", async () => {
    const { user, location } = await openAs(undefined, "/products/new", {
      ...lists,
      "GET /products": () => page([product]),
    });
    await user.type(await screen.findByLabelText(/^Product name/), "Mask");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "Keep editing" }));
    expect(location()).toBe("/products/new");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "Discard changes" }));
    expect(await screen.findByRole("heading", { name: "Products" })).toBeInTheDocument();
  });
});

describe("product changes", () => {
  const open = (permissions: string[] | undefined, record: object = product) =>
    openAs(permissions, "/products/product-1/edit", {
      ...lists,
      "GET /products/:id": () => ok(record),
      "PATCH /products/:id": () => ok(record, { message: "Product updated" }),
    });
  const save = (user: UserEvent) => user.click(screen.getByRole("button", { name: "Save changes" }));

  it("sends only what was changed", async () => {
    const { user, api } = await open(undefined);
    await screen.findByLabelText(/^Product name/);
    await fillIn(user, { "Product name": "Nitrile gloves", MRP: "" });
    await save(user);
    expect(await screen.findByText("Product updated")).toBeInTheDocument();
    expect(api.to("PATCH /products/product-1")[0]?.body).toEqual({ name: "Nitrile gloves", mrp: null });
  });

  it("sends nothing if nothing was changed", async () => {
    const { user, api } = await open(undefined);
    await screen.findByLabelText(/^Product name/);
    await save(user);
    expect(await screen.findByText("Nothing was changed")).toBeInTheDocument();
    expect(api.to("PATCH /products/product-1")).toHaveLength(0);
  });

  it("locks prices without the permission for them", async () => {
    await open(["products:view", "products:update", "inventory:view-cost"]);
    expect(await screen.findByLabelText(/^Selling price/)).toHaveAttribute("readonly");
    expect(screen.getByLabelText(/^GST rate/)).toHaveAttribute("readonly");
    expect(screen.getByLabelText(/^Product name/)).not.toHaveAttribute("readonly");
  });

  it("locks everything but prices without the permission for the rest, and keeps a hidden cost", async () => {
    const { user, api } = await open(["products:view", "products:update-prices"], productWithoutCost);
    expect(await screen.findByLabelText(/^Product name/)).toHaveAttribute("readonly");
    expect(screen.getByRole("combobox", { name: /^Category/ })).toBeDisabled();
    expect(screen.getByText(/Hidden from your role/)).toBeInTheDocument();
    await fillIn(user, { "Selling price": "300" });
    await save(user);
    await screen.findByText("Product updated");
    expect(api.to("PATCH /products/product-1")[0]?.body).toEqual({ sellingPrice: "300" });
  });
});
