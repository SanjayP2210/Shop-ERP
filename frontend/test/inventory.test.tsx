import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { formatChange, previewChange } from "@/features/inventory/quantities";
import { type Call, fail, ok, page, permissionsOf } from "./support/api";
import { batch, confirmedAdjustment, draftAdjustment, movement, stock, withoutAmounts } from "./support/documents";
import { openAs } from "./support/render-app";
import { category, product } from "./support/records";

const value = {
  productId: "product-1",
  productCode: "GLV-1",
  name: "Latex gloves",
  unit: "box",
  quantity: "12",
  averageCost: "76",
  stockValue: "912",
};
const valuation = () => ok([value], { meta: { page: 1, pageSize: 25, total: 1, totalValue: "123456.78" } });
const reorder = {
  productId: "product-1",
  productCode: "GLV-1",
  name: "Latex gloves",
  unit: "box",
  availableQuantity: "10",
  minimumStockLevel: "15",
  shortageQuantity: "5",
};
const MOVEMENTS = "GET /inventory/products/product-1/movements";
const routes = {
  "GET /business/settings": () => ok({ timezone: "Asia/Kolkata" }),
  "GET /business/members": () => page([]),
  "GET /product-categories": () => page([category]),
  "GET /products": () => page([product]),
  "GET /products/:id": () => ok(product),
  "GET /inventory/stock-status": () => page([stock]),
  "GET /inventory/reorder": () => page([reorder]),
  "GET /inventory/valuation": valuation,
  "GET /inventory/batches": () => page([batch]),
  "GET /inventory/batches/:id": () => ok(batch),
  "GET /inventory/products/:id/movements": () => page([movement]),
  "GET /stock-adjustments": () => page([draftAdjustment]),
};
const card = (name: string) => screen.findByRole("region", { name });
const pick = async (user: UserEvent, select: string, option: string | RegExp) => {
  await user.click(await screen.findByRole("combobox", { name: select }));
  await user.click(await screen.findByRole("option", { name: option }));
};

describe("stock overview", () => {
  const counts: Record<string, number> = { IN_STOCK: 7, LOW_STOCK: 2, OUT_OF_STOCK: 3 };
  const overview = {
    ...routes,
    "GET /inventory/stock-status": ({ query }: Call) => page([], counts[query.availability ?? ""] ?? 12),
    "GET /inventory/batches": ({ query }: Call) => page([], query.status === "EXPIRED" ? 4 : 5),
  };

  it("counts on the server and never loads the products for it", async () => {
    const { api } = await openAs(undefined, "/stock-overview", overview);
    for (const [name, figure] of Object.entries({
      "Active products": "12",
      "In stock": "9",
      "Low stock": "2",
      "Out of stock": "3",
      "Expired batches": "4",
      "Expiring batches": "5",
      "Stock value": "₹1,23,456.78",
    })) {
      expect(await within(await card(name)).findByText(figure)).toBeInTheDocument();
    }
    const requests = api.calls.filter(({ path }) => path.startsWith("/inventory"));
    expect(requests.every(({ query }) => query.pageSize === "1")).toBe(true);
    expect(within(screen.getByRole("main")).getByRole("link", { name: "Low stock" })).toHaveAttribute(
      "href",
      "/stock?status=ACTIVE&availability=LOW_STOCK",
    );
    // The API has no list of exactly these products.
    expect(screen.queryByRole("link", { name: "In stock" })).not.toBeInTheDocument();
  });

  it("neither shows nor requests the stock value for staff", async () => {
    const { api } = await openAs(permissionsOf("STAFF"), "/stock-overview", overview);
    expect(await within(await card("In stock")).findByText("9")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Stock value" })).not.toBeInTheDocument();
    expect(api.to("GET /inventory/valuation")).toHaveLength(0);
    expect(screen.queryByRole("link", { name: "Stock Valuation" })).not.toBeInTheDocument();
  });

  it("shows an error instead of a figure", async () => {
    await openAs(undefined, "/stock-overview", {
      ...overview,
      "GET /inventory/valuation": () => fail(500, "X", "Broken"),
    });
    expect(await within(await card("Stock value")).findByRole("alert")).toHaveTextContent("Broken");
  });
});

describe("stock list", () => {
  it("shows quantities, batches and status as the API has them", async () => {
    const { api } = await openAs(undefined, "/stock", routes);
    const row = await screen.findByRole("row", { name: /Latex gloves/ });
    for (const text of ["GLV-1", "10 box", "15", "LOT-1 and 1 more", "Low stock"]) expect(row).toHaveTextContent(text);
    expect(screen.getByRole("link", { name: "Latex gloves" })).toHaveAttribute("href", "/stock/product-1");
    expect(api.toList("GET /inventory/stock-status")[0]?.query).toMatchObject({ withinDays: "90", sortBy: "name" });
  });

  it("filters by stock status and category on the server", async () => {
    const { user, api } = await openAs(undefined, "/stock", routes);
    await pick(user, "Stock status", "Out of stock");
    await pick(user, "Category", "Gloves");
    await waitFor(() =>
      expect(api.to("GET /inventory/stock-status").at(-1)?.query).toMatchObject({
        availability: "OUT_OF_STOCK",
        categoryId: "cat-1",
      }),
    );
  });

  it("tells an empty list from one without matches", async () => {
    await openAs(undefined, "/stock?availability=LOW_STOCK", {
      ...routes,
      "GET /inventory/stock-status": () => page([]),
    });
    expect(await screen.findByText("Nothing matches")).toBeInTheDocument();
  });
});

describe("low stock", () => {
  it("shows what is missing to the minimum", async () => {
    await openAs(undefined, "/low-stock", routes);
    const cells = within(await screen.findByRole("row", { name: /Latex gloves/ })).getAllByRole("cell");
    expect(cells.map(({ textContent }) => textContent).slice(-3)).toEqual(["10", "15", "5"]);
  });

  it("explains an empty list", async () => {
    await openAs(undefined, "/low-stock", { ...routes, "GET /inventory/reorder": () => page([]) });
    expect(await screen.findByText("No product is low")).toBeInTheDocument();
  });
});

describe("valuation", () => {
  it("shows the total of the API", async () => {
    await openAs(undefined, "/stock-valuation", routes);
    expect(await screen.findByText("₹1,23,456.78")).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /Latex gloves/ })).toHaveTextContent("₹912.00");
  });

  it("is closed to users who may not see costs", async () => {
    const { api } = await openAs(permissionsOf("STAFF"), "/stock-valuation", {});
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
    expect(api.to("GET /inventory/valuation")).toHaveLength(0);
  });
});

describe("batches", () => {
  it("filters by the expiry status of the API", async () => {
    const expired = { ...batch, status: "EXPIRED", daysToExpiry: -3, expiryDate: "2026-12-20" };
    const { user, api } = await openAs(undefined, "/batches", {
      ...routes,
      "GET /inventory/batches": ({ query }) => page([query.status === "EXPIRED" ? expired : batch]),
    });
    expect(await screen.findByRole("row", { name: /LOT-7/ })).toHaveTextContent("Valid");
    expect(api.to("GET /inventory/batches")[0]?.query).toEqual({ page: "1", pageSize: "25", withinDays: "90" });
    await pick(user, "Status", "Expired");
    expect(await screen.findByText("3 days ago")).toBeInTheDocument();
    await pick(user, "Near expiry period", "Near expiry: 30 days");
    await waitFor(() =>
      expect(api.to("GET /inventory/batches").at(-1)?.query).toMatchObject({ status: "EXPIRED", withinDays: "30" }),
    );
  });
});

describe("writing off a batch", () => {
  it("starts from the list with the product and batch filled in", async () => {
    const { user, location } = await openAs(undefined, "/batches", routes);
    await user.click(await screen.findByRole("button", { name: "Actions for batch LOT-7" }));
    await user.click(await screen.findByRole("menuitem", { name: "Adjust stock" }));
    expect(location()).toBe("/stock-adjustments/new?productId=product-1&batchId=batch-1");
    expect(await screen.findByRole("combobox", { name: "Batch: LOT-7" })).toBeInTheDocument();
    expect(await screen.findByText(/In stock now/)).toHaveTextContent("10 box");
  });

  it("is not offered to staff", async () => {
    await openAs(permissionsOf("STAFF"), "/batches", routes);
    await screen.findByRole("row", { name: /LOT-7/ });
    expect(screen.queryByRole("button", { name: /Actions/ })).not.toBeInTheDocument();
  });
});

describe("stock details and movements", () => {
  it("shows the stock, value, batches and history of a product", async () => {
    await openAs(undefined, "/stock/product-1", routes);
    const now = await screen.findByText("Available for sale");
    expect(now.parentElement).toHaveTextContent("10 box");
    expect(await screen.findByText("₹912.00")).toBeInTheDocument();
    expect(await screen.findByRole("table", { name: "Batches in stock" })).toHaveTextContent("LOT-7");
    const row = within(screen.getByRole("table", { name: "Stock history" })).getByRole("row", { name: /Purchase/ });
    expect(row).toHaveTextContent("₹76.00");
    expect(within(row).getAllByRole("link", { name: "PUR/26-27/00001" })[0]).toHaveAttribute(
      "href",
      "/purchase-bills/bill-1",
    );
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
  });

  it("finds the product among others with a similar name", async () => {
    const others = Array.from({ length: 100 }, (_, index) => ({ ...stock, productId: `other-${index}` }));
    const { api } = await openAs(undefined, "/stock/product-1", {
      ...routes,
      "GET /inventory/stock-status": ({ query }) => page(query.page === "1" ? others : [stock], 101),
    });
    expect(await screen.findByText("Available for sale")).toBeInTheDocument();
    expect(api.to("GET /inventory/stock-status").map(({ query }) => query.search)).toEqual([
      "Latex gloves",
      "Latex gloves",
    ]);
  });

  it("asks for a product first, then filters its history on the server", async () => {
    const out = { ...movement, id: "movement-2", movementType: "SALE", quantity: "-4", newQuantity: "6" };
    const sold = {
      ...out,
      source: { type: "sale", id: "sale-1", number: "INV/1", itemId: "line-1" },
      party: { kind: "customer", name: "Example Hospital" },
    };
    const { user, api, location } = await openAs(undefined, "/stock-movements", {
      ...routes,
      "GET /inventory/products/:id/movements": () => page([sold, movement]),
    });
    expect(await screen.findByText("Choose a product")).toBeInTheDocument();
    await pick(user, "Product", /Latex gloves/);
    const row = await screen.findByRole("row", { name: /Sale/ });
    const cells = within(row).getAllByRole("cell");
    expect(cells.map(({ textContent }) => textContent).slice(2, 8)).toEqual([
      ...["INV/1", "Example Hospital", "LOT-7", "", "4", "6 box"],
    ]);
    expect(within(row).getAllByRole("link", { name: "INV/1" })[0]).toHaveAttribute("href", "/sales-bills/sale-1");
    expect(screen.getByRole("columnheader", { name: "Party name" })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /Purchase/ })).toHaveTextContent("Sample Distributors");
    await pick(user, "Movement type", "Purchase return");
    await user.type(screen.getByLabelText("To"), "2026-12-31");
    await waitFor(() =>
      expect(api.to(MOVEMENTS).at(-1)?.query).toEqual({
        movementType: "PURCHASE_RETURN",
        dateTo: "2026-12-31",
        page: "1",
        pageSize: "25",
      }),
    );
    expect(location()).toContain("productId=product-1");
  });

  it("shows staff no costs, and no links to documents that they may not open", async () => {
    const back = {
      ...movement,
      movementType: "PURCHASE_RETURN",
      source: { type: "purchase_return", id: "r", number: "PRT/1" },
    };
    await openAs(permissionsOf("STAFF"), "/stock/product-1", {
      ...routes,
      "GET /inventory/products/:id/movements": () => page([withoutAmounts(back)]),
    });
    expect((await screen.findAllByText("PRT/1"))[0]).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "PRT/1" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Unit cost" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Value" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Adjust stock" })).not.toBeInTheDocument();
  });
});

describe("stock adjustments", () => {
  const created = {
    ...routes,
    "POST /stock-adjustments": () => ok(draftAdjustment, { message: "Stock adjustment created" }),
    "GET /stock-adjustments/:id": () => ok(draftAdjustment),
  };
  const save = (user: UserEvent) => user.click(screen.getByRole("button", { name: "Save as draft" }));

  it("works out changes exactly", () => {
    expect(previewChange("COUNTED", "0.3", "0.1")).toEqual({ change: "0.2", after: "0.3" });
    expect(previewChange("OUT", "3", "2")).toEqual({ change: "-3", after: "-1" });
    expect(previewChange("IN", "1.", "2")).toBeUndefined();
    expect(formatChange("-3")).toBe("−3");
  });

  it("lists them with the change of stock", async () => {
    await openAs(undefined, "/stock-adjustments", routes);
    const row = await screen.findByRole("row", { name: /Latex gloves/ });
    for (const text of ["No number yet", "−3 box", "Count difference", "Draft"]) expect(row).toHaveTextContent(text);
  });

  it("sends a count, and lets the API work out the change", async () => {
    const { user, api, location } = await openAs(undefined, "/stock-adjustments/new?productId=product-1", created);
    await pick(user, "Batch", /LOT-7/);
    expect(await screen.findByText(/In stock now/)).toHaveTextContent("10 box");
    await user.type(screen.getByLabelText(/^Counted quantity/), "7");
    expect(screen.getByText(/In stock now/)).toHaveTextContent("After this adjustment: 7 box (−3)");
    await pick(user, "Reason", "Count difference");
    await save(user);
    expect(await screen.findByRole("heading", { name: "Draft stock adjustment" })).toBeInTheDocument();
    expect(location()).toBe("/stock-adjustments/adjustment-1");
    const [request] = api.to("POST /stock-adjustments");
    expect(request?.body).toMatchObject({
      adjustmentType: "ADJUSTMENT",
      productId: "product-1",
      batchId: "batch-1",
      countedQuantity: "7",
      reason: "COUNT_DIFFERENCE",
    });
    expect(request?.body).not.toHaveProperty("quantity");
    expect(request?.headers.get("Idempotency-Key")).toBeTruthy();
  });

  it("sends goods that leave as a negative change", async () => {
    const { user, api } = await openAs(
      undefined,
      "/stock-adjustments/new?productId=product-1&batchId=batch-1",
      created,
    );
    await pick(user, "What to do", "Take out of stock");
    await user.type(screen.getByLabelText(/^Quantity/), "2");
    expect(screen.queryByLabelText(/^Unit cost/)).not.toBeInTheDocument();
    await pick(user, "Reason", "Other");
    await save(user);
    expect(await screen.findByText("Explain the reason in the notes")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Notes/), "Used as a sample");
    await save(user);
    await screen.findByRole("heading", { name: "Draft stock adjustment" });
    expect(api.to("POST /stock-adjustments")[0]?.body).toMatchObject({ quantity: "-2", notes: "Used as a sample" });
  });

  it("needs the batch, the reason and whole units", async () => {
    const { user, api } = await openAs(undefined, "/stock-adjustments/new?productId=product-1", created);
    await screen.findByRole("combobox", { name: "Batch" });
    await save(user);
    expect(await screen.findByText("This field is required")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Counted quantity/), "1.5");
    await save(user);
    expect(await screen.findByText("Choose the batch")).toBeInTheDocument();
    expect(screen.getByText("Whole box only")).toBeInTheDocument();
    expect(screen.getByText("Choose a reason")).toBeInTheDocument();
    expect(api.to("POST /stock-adjustments")).toHaveLength(0);
  });

  it("enters opening stock in a new batch, with its cost and without a reason", async () => {
    const { user, api } = await openAs(undefined, "/stock-adjustments/new?productId=product-1", {
      ...created,
      "POST /inventory/batches": () => ok(batch, { message: "Batch created" }),
    });
    await pick(user, "Type", "Opening stock");
    await user.click(await screen.findByRole("button", { name: "New" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Batch number/), "LOT-7");
    await user.click(within(dialog).getByRole("button", { name: "Add batch" }));
    expect(await screen.findByRole("combobox", { name: "Batch: LOT-7" })).toBeInTheDocument();
    expect(api.to("POST /inventory/batches")[0]?.body).toEqual({ productId: "product-1", batchNumber: "LOT-7" });

    await user.type(screen.getByLabelText(/^Quantity/), "5");
    await save(user);
    expect(await screen.findByText("Opening stock needs a unit cost")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Unit cost/), "70.25");
    await save(user);
    await screen.findByRole("heading", { name: "Draft stock adjustment" });
    const body = api.to("POST /stock-adjustments")[0]?.body;
    expect(body).toMatchObject({ adjustmentType: "OPENING_STOCK", quantity: "5", unitCost: "70.25" });
    expect(body).not.toHaveProperty("reason");
  });

  it("shows a refused quantity on its field", async () => {
    const { user } = await openAs(undefined, "/stock-adjustments/new?productId=product-1&batchId=batch-1", {
      ...created,
      "POST /stock-adjustments": () =>
        fail(400, "NO_STOCK_CHANGE", "No change", [
          { field: "quantity", message: "The adjustment would not change the stock" },
        ]),
    });
    await user.type(await screen.findByLabelText(/^Counted quantity/), "10");
    await pick(user, "Reason", "Lost");
    await save(user);
    await waitFor(() =>
      expect(screen.getByLabelText(/^Counted quantity/)).toHaveAccessibleDescription(
        "The adjustment would not change the stock",
      ),
    );
  });

  it("compares the count again when an unchanged draft is saved", async () => {
    const { user, api } = await openAs(undefined, "/stock-adjustments/adjustment-1/edit", {
      ...created,
      "PATCH /stock-adjustments/:id": () => ok(draftAdjustment, { message: "Stock adjustment updated" }),
    });
    expect(await screen.findByLabelText(/^Counted quantity/)).toHaveValue("7");
    await screen.findByText(/In stock now/);
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByText("Stock adjustment updated");
    expect(api.to("PATCH /stock-adjustments/adjustment-1")[0]?.body).toMatchObject({ countedQuantity: "7" });
  });

  it("does not overwrite a unit cost that the user may not see", async () => {
    const granted = ["inventory:view", "inventory:adjust", "products:view"];
    const hidden = withoutAmounts({ ...draftAdjustment, quantity: "3", countedQuantity: null, unitCost: "5" });
    const { user, api } = await openAs(granted, "/stock-adjustments/adjustment-1/edit", {
      ...created,
      "GET /stock-adjustments/:id": () => ok(hidden),
      "PATCH /stock-adjustments/:id": () => ok(hidden, { message: "Stock adjustment updated" }),
    });
    await screen.findByText(/In stock now/);
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByText("Stock adjustment updated");
    expect(api.to("PATCH /stock-adjustments/adjustment-1")[0]?.body).not.toHaveProperty("unitCost");
  });

  it("confirms through the API and then offers no changes", async () => {
    let current: object = draftAdjustment;
    const { user, api } = await openAs(undefined, "/stock-adjustments/adjustment-1", {
      ...routes,
      "GET /stock-adjustments/:id": () => ok(current),
      "POST /stock-adjustments/:id/confirm": () => {
        current = confirmedAdjustment;
        return ok(confirmedAdjustment, { message: "Stock adjustment confirmed" });
      },
    });
    expect((await screen.findByText("Stock when counted")).parentElement).toHaveTextContent("10 box");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Latex gloves, batch LOT-7: −3 box");
    await user.click(within(dialog).getByRole("button", { name: "Confirm stock adjustment" }));
    expect(await screen.findByRole("heading", { name: "ADJ/26-27/00001" })).toBeInTheDocument();
    expect(api.to("POST /stock-adjustments/adjustment-1/confirm")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Confirm|Delete/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("says why the stock could not be changed", async () => {
    const { user } = await openAs(undefined, "/stock-adjustments/adjustment-1", {
      ...routes,
      "GET /stock-adjustments/:id": () => ok(draftAdjustment),
      "POST /stock-adjustments/:id/confirm": () =>
        fail(409, "STOCK_CHANGED_SINCE_COUNT", "The stock was 10 when it was counted and now is 9"),
    });
    await user.click(await screen.findByRole("button", { name: "Confirm" }));
    await user.click(await screen.findByRole("button", { name: "Confirm stock adjustment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The stock was 10 when it was counted and now is 9");
  });

  it("offers staff no adjustments", async () => {
    await openAs(permissionsOf("STAFF"), "/stock-adjustments", {
      ...routes,
      "GET /stock-adjustments": () => page([withoutAmounts(draftAdjustment)]),
    });
    await screen.findByText("Latex gloves");
    expect(screen.queryByRole("link", { name: /New adjustment/ })).not.toBeInTheDocument();
  });
});
