import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  exceedsMrp,
  isExceptionalDiscount,
  onPriceBasis,
  pendingDispatch,
  previewSale,
} from "@/features/sales/calculation";
import { type Call, fail, ok, page, permissionsOf } from "./support/api";
import { customer, product } from "./support/records";
import { confirmedSale, creditNote, dispatch, draftSale, partlyDispatchedSale, saleItem, TODAY } from "./support/sales";
import { openAs } from "./support/render-app";
import { stock } from "./support/documents";

const mask = {
  ...product,
  id: "product-2",
  productCode: "MSK-1",
  name: "Face mask",
  sellingPrice: "0.335",
  mrp: null,
  gstRate: "5",
  trackBatches: false,
};
const outstanding = { balance: "2890", dueAmount: "2890", creditAmount: "0" };
const routes = {
  "GET /business": () => ok({ stateCode: "24" }),
  "GET /business/settings": () => ok({ timezone: "Asia/Kolkata", salesPricesIncludeTax: true }),
  "GET /business/members": () => page([{ user: { id: "user-2", name: "Second User" } }]),
  "GET /customers": () => page([customer]),
  "GET /customers/:id": () => ok(customer),
  "GET /outstanding/customers/:id": () => ok(outstanding),
  "GET /products": ({ query }: Call) =>
    page([product, mask].filter(({ name }) => name.toLowerCase().includes((query.search ?? "").toLowerCase()))),
  "GET /inventory/stock-status": () => page([stock]),
  "GET /inventory/batches": () => page([]),
  "GET /sales": () => page([confirmedSale]),
  "GET /dispatches": () => page([]),
  "GET /sales-returns": () => page([]),
};

const line = (values: Partial<Parameters<typeof previewSale>[0][number]>) => ({
  quantity: "1",
  unitPrice: "1",
  discountAmount: "",
  gstRate: "0",
  listPrice: "1",
  ...values,
});

describe("preview of a sale", () => {
  it("takes the GST out of prices that include it, and rounds to rupees", () => {
    const lines = [line({ quantity: "10", unitPrice: "289", listPrice: "289", gstRate: "12" })];
    expect(previewSale(lines, "", true, "INTRA_STATE")).toMatchObject({
      subtotal: "2890.00",
      taxableAmount: "2580.36",
      cgstAmount: "154.82",
      sgstAmount: "154.82",
      igstAmount: "0.00",
      roundOff: "0.00",
      grandTotal: "2890.00",
    });
    expect(previewSale(lines, "", false, "INTER_STATE")).toMatchObject({
      taxableAmount: "2890.00",
      igstAmount: "346.80",
      roundOff: "0.20",
      grandTotal: "3237.00",
    });
  });

  it("is exact where floating point is not, and divides the discount of the bill without losing a paisa", () => {
    // 3 x 0.335 = 1.005, which floating point would round down.
    const exact = previewSale([line({ quantity: "3", unitPrice: "0.335" })], "", true, "INTRA_STATE");
    expect(exact).toMatchObject({ subtotal: "1.01" });
    const lines = Array.from({ length: 3 }, () => line({ unitPrice: "10", listPrice: "10", gstRate: "18" }));
    expect(previewSale(lines, "10", false, "INTER_STATE")).toMatchObject({
      discountAmount: "10.00",
      taxableAmount: "20.00",
      igstAmount: "3.60",
      grandTotal: "24.00",
      roundOff: "0.40",
    });
  });

  it("finds a discount above 5% of the list prices", () => {
    const at = (unitPrice: string) =>
      previewSale([line({ unitPrice, listPrice: "100" })], "", true, undefined)?.effectiveDiscountPercent ?? "";
    expect(isExceptionalDiscount(at("95"))).toBe(false);
    expect(isExceptionalDiscount(at("94.99"))).toBe(true);
  });

  it("shows no tax or total while the price basis is unknown, and nothing while a number is wrong", () => {
    const basic = previewSale([line({})], "", undefined, undefined);
    expect(basic).toMatchObject({ net: "1.00" });
    expect(basic).not.toHaveProperty("grandTotal");
    for (const wrong of [{ quantity: "" }, { unitPrice: "", listPrice: "" }, { discountAmount: "2" }]) {
      expect(previewSale([line(wrong)], "", true, undefined)).toBeUndefined();
    }
    expect(previewSale([line({})], "1.01", true, undefined)).toBeUndefined();
  });

  it("measures a discount without GST, at the rate of the product for its list price", () => {
    const percent = (values: object, inclusive = true) =>
      previewSale([line(values)], "", inclusive, "INTRA_STATE")?.effectiveDiscountPercent;
    // The figures of backend/src/modules/sales/sales-calculation.spec.ts.
    expect(percent({ unitPrice: "105", gstRate: "5", listPrice: "118", product: { gstRate: "18" } })).toBe("0");
    expect(percent({ unitPrice: "118", gstRate: "5", listPrice: "118", product: { gstRate: "18" } })).toBe("0");
    expect(percent({ unitPrice: "99.75", gstRate: "18", listPrice: "105", product: { gstRate: "5" } })).toBe("15.4662");
    expect(percent({ unitPrice: "95", gstRate: "18", listPrice: "100", product: { gstRate: "5" } }, false)).toBe("5");
  });

  it("compares prices with the MRP, which includes GST", () => {
    expect(exceedsMrp("300", "12", true, "320")).toBe(false);
    expect(exceedsMrp("300", "12", false, "320")).toBe(true);
    expect(onPriceBasis("112", "12", true, false)).toBe("100");
    expect(pendingDispatch({ dispatchableQuantity: "0.3", dispatchedQuantity: "0.1" })).toBe("0.2");
  });
});

describe("sales bill list", () => {
  it("shows the bills with what the API says is outstanding, and asks for one page", async () => {
    const { api } = await openAs(undefined, "/sales-bills", routes);
    const row = await screen.findByRole("row", { name: /Example Hospital/ });
    for (const text of ["INV/26-27/00001", "₹2,580.36", "₹309.64", "₹2,890.00", "Unpaid", "Not dispatched"]) {
      expect(row).toHaveTextContent(text);
    }
    expect(api.toList("GET /sales")[0]?.query).toEqual({
      page: "1",
      pageSize: "25",
      sortBy: "createdAt",
      sortOrder: "desc",
    });
  });

  it("searches and filters on the server", async () => {
    const { user, api } = await openAs(undefined, "/sales-bills", routes);
    const last = () => api.to("GET /sales").at(-1)?.query;
    await user.type(await screen.findByRole("searchbox"), "INV");
    await waitFor(() => expect(last()).toMatchObject({ search: "INV" }));
    await user.click(screen.getByRole("combobox", { name: "Dispatch" }));
    await user.click(await screen.findByRole("option", { name: "Partly dispatched" }));
    await user.click(screen.getByRole("button", { name: "More filters" }));
    await user.click(screen.getByRole("combobox", { name: "Debtor" }));
    await user.click(await screen.findByRole("option", { name: /Example Hospital/ }));
    await user.type(screen.getByLabelText("To"), "2026-12-31");
    await waitFor(() =>
      expect(last()).toMatchObject({
        search: "INV",
        dispatchStatus: "PARTIALLY_DISPATCHED",
        customerId: "customer-1",
        dateTo: "2026-12-31",
        page: "1",
      }),
    );
  });

  it("shows an error instead of an empty list", async () => {
    await openAs(undefined, "/sales-bills", {
      ...routes,
      "GET /sales": () => fail(500, "INTERNAL_ERROR", "Something broke"),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Something broke");
    expect(screen.queryByText("No sales bills yet")).not.toBeInTheDocument();
  });

  it("is refused without the permission to see sales", async () => {
    const { api } = await openAs(["customers:view"], "/sales-bills", routes);
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
    expect(api.to("GET /sales")).toHaveLength(0);
  });
});

async function chooseCustomer(user: UserEvent) {
  await user.click(await screen.findByRole("combobox", { name: /^Debtor/ }));
  await user.click(await screen.findByRole("option", { name: /Example Hospital/ }));
}
async function addProduct(user: UserEvent, name: string) {
  await user.click(await screen.findByRole("combobox", { name: "Add product" }));
  await user.click(await screen.findByRole("option", { name: new RegExp(name) }));
  return screen.findByRole("listitem", { name: new RegExp(name) });
}
const field = (container: HTMLElement, label: string) => within(container).getByLabelText(new RegExp(`^${label}`));
const saveDraft = (user: UserEvent) => user.click(screen.getByRole("button", { name: "Save as draft" }));

describe("new sales bill", () => {
  it("is entered with the keyboard, previews the total and sends only what the API takes", async () => {
    const { user, api, location } = await openAs(undefined, "/sales-bills/new", {
      ...routes,
      "POST /sales": () => ok(draftSale, { message: "Sale created" }),
      "GET /sales/:id": () => ok(draftSale),
    });
    await chooseCustomer(user);
    expect(await screen.findByText(/Unpaid:/)).toHaveTextContent("₹2,890.00");
    expect(screen.getByText(/CGST and SGST/)).toBeInTheDocument();

    const masks = await addProduct(user, "Face mask");
    await waitFor(() => expect(field(masks, "Quantity")).toHaveFocus());
    expect(field(masks, "Price")).toHaveValue("0.335");
    expect(within(masks).getByRole("textbox", { name: "Price" })).toHaveAccessibleDescription("Includes GST");
    await user.keyboard("3{Enter}");
    // Enter opens the next product and does not save.
    expect(await screen.findByRole("option", { name: /Latex gloves/ })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.type(screen.getByLabelText(/^Discount on the whole bill/), "0.01");

    const total = screen.getByRole("region", { name: "Total" });
    await waitFor(() => expect(total).toHaveTextContent("Grand total₹1.00"));
    expect(total).toHaveTextContent("₹1.01");
    expect(api.to("POST /sales")).toHaveLength(0);

    await saveDraft(user);
    expect(await screen.findByRole("heading", { name: "Draft sales bill" })).toBeInTheDocument();
    expect(location()).toBe("/sales-bills/sale-1");
    const [request] = api.to("POST /sales");
    expect(request?.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f]{32}$/);
    expect(request?.body).toEqual({
      customerId: "customer-1",
      invoiceDate: TODAY,
      invoiceDiscountAmount: "0.01",
      items: [{ productId: "product-2", batchId: null, quantity: "3", unitPrice: "0.335", discountAmount: "0" }],
    });
  });

  it("adds a debtor in a dialog and chooses it, without losing the bill", async () => {
    const added = { ...customer, id: "customer-2", customerCode: "CUS-0002", name: "Example Clinic" };
    let list = [customer];
    const { user, api, location } = await openAs(undefined, "/sales-bills/new", {
      ...routes,
      "GET /customers": () => page(list),
      "GET /customers/:id": ({ path }: Call) => ok(path.endsWith("customer-2") ? added : customer),
      "POST /customers": () => {
        list = [customer, added];
        return ok(added, { message: "Debtor created", meta: { warnings: [] } });
      },
    });
    await user.type(await screen.findByLabelText("Notes"), "Deliver on Monday");
    await user.click(screen.getByRole("combobox", { name: "Debtor" }));
    await user.click(await screen.findByRole("button", { name: "New debtor" }));
    const dialog = await screen.findByRole("dialog", { name: "New debtor" });
    await user.type(field(dialog, "Debtor name"), "Example Clinic");
    await user.click(within(dialog).getByRole("combobox", { name: /^State/ }));
    await user.click(await screen.findByRole("option", { name: "Gujarat (24)" }));
    await user.click(within(dialog).getByRole("button", { name: "Create debtor" }));

    expect(await screen.findByRole("combobox", { name: "Debtor: Example Clinic" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Notes")).toHaveValue("Deliver on Monday");
    expect(location()).toBe("/sales-bills/new");
    expect(api.to("POST /customers")[0]?.body).toMatchObject({ name: "Example Clinic", stateCode: "24" });
    // Saving the customer must not submit the bill behind it.
    expect(api.to("POST /sales")).toHaveLength(0);
    expect(screen.queryByText("Add at least one product")).not.toBeInTheDocument();
  });

  it("asks before it discards a debtor that was started", async () => {
    const { user } = await openAs(undefined, "/sales-bills/new", routes);
    await user.click(await screen.findByRole("combobox", { name: "Debtor" }));
    await user.click(await screen.findByRole("button", { name: "New debtor" }));
    await user.type(field(await screen.findByRole("dialog", { name: "New debtor" }), "Debtor name"), "Example");
    await user.keyboard("{Escape}");
    const question = await screen.findByRole("alertdialog", { name: "Discard the new debtor?" });
    await user.click(within(question).getByRole("button", { name: "Keep editing" }));
    expect(field(await screen.findByRole("dialog"), "Debtor name")).toHaveValue("Example");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("checks the lines before it sends anything", async () => {
    const { user, api } = await openAs(undefined, "/sales-bills/new", routes);
    await screen.findByRole("combobox", { name: /^Debtor/ });
    await saveDraft(user);
    expect(await screen.findByText("Choose a debtor")).toBeInTheDocument();
    expect(screen.getByText("Add at least one product")).toBeInTheDocument();

    const gloves = await addProduct(user, "Latex gloves");
    await user.type(field(gloves, "Quantity"), "1.5");
    await user.type(field(gloves, "Line discount"), "9999");
    await saveDraft(user);
    expect(await within(gloves).findByText("Whole box only")).toBeInTheDocument();
    expect(within(gloves).getByText("Higher than the line amount")).toBeInTheDocument();
    expect(within(gloves).getByText("Choose the batch that is sold")).toBeInTheDocument();
    expect(api.to("POST /sales")).toHaveLength(0);
  });

  it("warns of a price above the MRP and of an exceptional discount", async () => {
    const { user } = await openAs(undefined, "/sales-bills/new", routes);
    const gloves = await addProduct(user, "Latex gloves");
    await user.type(field(gloves, "Quantity"), "1");
    await user.clear(field(gloves, "Price"));
    await user.type(field(gloves, "Price"), "400");
    expect(within(gloves).getByText(/Above the MRP of/)).toBeInTheDocument();
    await user.clear(field(gloves, "Price"));
    await user.type(field(gloves, "Price"), "200");
    const total = screen.getByRole("region", { name: "Total" });
    expect(await within(total).findByRole("status")).toHaveTextContent("below the list prices");
  });

  it("shows staff no tax before the draft is saved, because the price setting is hidden from them", async () => {
    const { user, api } = await openAs(permissionsOf("STAFF"), "/sales-bills/new", routes);
    const gloves = await addProduct(user, "Latex gloves");
    await user.type(field(gloves, "Quantity"), "2");
    const total = screen.getByRole("region", { name: "Total" });
    expect(total).toHaveTextContent("₹578.00");
    expect(total).toHaveTextContent("GST and the grand total appear when the draft is saved");
    expect(total).not.toHaveTextContent("Grand total");
    expect(api.to("GET /business/settings")).toHaveLength(0);
    expect(api.to("GET /business")).toHaveLength(0);
  });

  it("shows what the API refuses at the field, and keeps what was entered", async () => {
    const { user, location } = await openAs(undefined, "/sales-bills/new", {
      ...routes,
      "POST /sales": () =>
        fail(400, "PRICE_ABOVE_MRP", "The price is above the MRP", [
          { field: "items.0.unitPrice", message: "Above the MRP of 320.00" },
        ]),
    });
    await chooseCustomer(user);
    const masks = await addProduct(user, "Face mask");
    await user.type(field(masks, "Quantity"), "2");
    await saveDraft(user);
    expect(await within(masks).findByText(/Above the MRP of 320.00/)).toBeInTheDocument();
    expect(field(masks, "Quantity")).toHaveValue("2");
    expect(location()).toBe("/sales-bills/new");
  });

  it("saves a changed draft with all its lines", async () => {
    const { user, api } = await openAs(undefined, "/sales-bills/sale-1/edit", {
      ...routes,
      "GET /sales/:id": () => ok(draftSale),
      "PATCH /sales/:id": () => ok(draftSale, { message: "Sale updated" }),
    });
    const gloves = await screen.findByRole("listitem", { name: /Latex gloves/ });
    await user.clear(field(gloves, "Quantity"));
    await user.type(field(gloves, "Quantity"), "8");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(api.to("PATCH /sales/sale-1")).toHaveLength(1));
    expect(api.to("PATCH /sales/sale-1")[0]?.body).toMatchObject({
      items: [{ productId: "product-1", batchId: "batch-1", quantity: "8", unitPrice: "289" }],
    });
  });

  it("does not preview an old price for the emptied price of a saved line", async () => {
    const { user } = await openAs(undefined, "/sales-bills/sale-1/edit", {
      ...routes,
      "GET /sales/:id": () => ok(draftSale),
    });
    const gloves = await screen.findByRole("listitem", { name: /Latex gloves/ });
    await user.clear(field(gloves, "Price"));
    expect(gloves).toHaveTextContent("Empty takes the selling price of the product");
    expect(screen.getByRole("region", { name: "Total" })).not.toHaveTextContent("Grand total");
  });

  it("asks for no batches for a user who may not see stock", async () => {
    const permissions = ["sales:view", "sales:create", "customers:view", "products:view"];
    const { user, api } = await openAs(permissions, "/sales-bills/new", routes);
    const gloves = await addProduct(user, "Latex gloves");
    expect(gloves).toHaveTextContent("Your role does not show batches");
    expect(api.to("GET /inventory/batches")).toHaveLength(0);
  });

  it("does not edit a confirmed bill", async () => {
    const { location } = await openAs(undefined, "/sales-bills/sale-1/edit", {
      ...routes,
      "GET /sales/:id": () => ok(confirmedSale),
    });
    await waitFor(() => expect(location()).toBe("/sales-bills/sale-1"));
  });
});

const openSale = (sale: object, permissions?: readonly string[], more: Parameters<typeof openAs>[2] = {}) =>
  openAs(permissions, "/sales-bills/sale-1", { ...routes, "GET /sales/:id": () => ok(sale), ...more });

async function confirm(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: "Confirm" }));
  await user.click(await screen.findByRole("button", { name: "Confirm sales bill" }));
}

describe("confirming a sales bill", () => {
  it("sends the version that was seen, once, and then shows the confirmed bill", async () => {
    let sale: object = draftSale;
    const { user, api } = await openAs(permissionsOf("STAFF"), "/sales-bills/sale-1", {
      ...routes,
      "GET /sales/:id": () => ok(sale),
      "POST /sales/:id/confirm": () => ok((sale = confirmedSale), { message: "Sale confirmed" }),
    });
    await confirm(user);
    expect(await screen.findByRole("heading", { name: "INV/26-27/00001" })).toBeInTheDocument();
    const requests = api.to("POST /sales/sale-1/confirm");
    expect(requests).toHaveLength(1);
    expect(requests[0]?.body).toEqual({ updatedAt: draftSale.updatedAt });
    expect(requests[0]?.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f]{32}$/);
    expect(screen.queryByRole("button", { name: /Confirm|Delete draft/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("asks to check a draft that was changed meanwhile before anything is sent", async () => {
    let sale = draftSale;
    const { user, api } = await openAs(undefined, "/sales-bills/sale-1", {
      ...routes,
      "GET /sales/:id": () => ok(sale),
    });
    await screen.findByRole("button", { name: "Confirm" });
    sale = { ...draftSale, updatedAt: "2026-12-20T12:00:00.000Z", grandTotal: "3000" };
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText(/was changed after you opened it/)).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(api.to("POST /sales/sale-1/confirm")).toHaveLength(0);
  });

  it("does not retry a confirmation that the API finds outdated", async () => {
    const { user, api } = await openSale(draftSale, undefined, {
      "POST /sales/:id/confirm": () => fail(409, "SALE_OUTDATED", "The sale was changed. Check it again"),
    });
    await confirm(user);
    expect(await screen.findByRole("alert")).toHaveTextContent("Check it again");
    expect(api.to("POST /sales/sale-1/confirm")).toHaveLength(1);
  });

  it("says that it may have worked when no answer arrives", async () => {
    const { user } = await openSale(draftSale, undefined, {
      "POST /sales/:id/confirm": () => Promise.reject(new TypeError("Failed to fetch")),
    });
    await confirm(user);
    expect(await screen.findByRole("alert")).toHaveTextContent("It may have been confirmed all the same");
  });

  it("leaves an exceptional discount to those who may authorize it", async () => {
    await openSale({ ...draftSale, effectiveDiscountPercent: "8.5" }, permissionsOf("STAFF"));
    expect(await screen.findByText(/an owner or admin has to confirm the bill/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
  });

  it("says before the confirmation what is missing for GST, as it is by then", async () => {
    const first = "The GST rules also ask for the HSN code of Latex gloves on this invoice";
    const second = "The GST rules also ask for the billing address of the debtor on this invoice";
    let gstWarnings = [first];
    const { user } = await openAs(undefined, "/sales-bills/sale-1", {
      ...routes,
      "GET /sales/:id": () => ok({ ...draftSale, gstWarnings }),
    });
    await screen.findByRole("button", { name: "Confirm" });
    gstWarnings = [second];
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(`${second}.`);
    expect(dialog).not.toHaveTextContent(first);
    // It is a warning only.
    expect(within(dialog).getByRole("button", { name: "Confirm sales bill" })).toBeEnabled();
  });

  it("tells an owner what confirming an exceptional discount records", async () => {
    const { user } = await openSale({ ...draftSale, effectiveDiscountPercent: "8.5" });
    await user.click(await screen.findByRole("button", { name: "Confirm" }));
    expect(await screen.findByText(/recorded as having authorized a discount of 8.5%/)).toBeInTheDocument();
  });
});

describe("sales bill details", () => {
  it("shows dispatch progress, payment and the returns and dispatches of the bill", async () => {
    await openSale(
      { ...partlyDispatchedSale, paidAmount: "1000", outstandingAmount: "1890", paymentStatus: "PARTIALLY_PAID" },
      undefined,
      { "GET /dispatches": () => page([dispatch]), "GET /sales-returns": () => page([creditNote]) },
    );
    expect(await screen.findByText(/4 dispatched, 6 to go/)).toBeInTheDocument();
    expect(screen.getByText("Outstanding").parentElement).toHaveTextContent("₹1,890.00");
    expect(await screen.findByRole("link", { name: "DSP/26-27/00001" })).toHaveAttribute(
      "href",
      "/dispatches/dispatch-1",
    );
    expect(await screen.findByRole("link", { name: "CRN/26-27/00001" })).toHaveAttribute(
      "href",
      "/sales-returns/sales-return-1",
    );
    expect(screen.getByRole("link", { name: "Debtor ledger" })).toHaveAttribute(
      "href",
      "/customer-ledger?customerId=customer-1",
    );
    expect(screen.getByRole("link", { name: /Dispatch goods/ })).toHaveAttribute(
      "href",
      "/dispatches/new?saleId=sale-1",
    );
    expect(screen.getByRole("link", { name: /Return goods/ })).toBeInTheDocument();
    // It has dispatches and payments.
    expect(screen.queryByRole("button", { name: /Cancel bill/ })).not.toBeInTheDocument();
    expect(screen.getByText(/This bill cannot be cancelled/)).toBeInTheDocument();
  });

  it("offers staff no cancellation and no return", async () => {
    await openSale(confirmedSale, permissionsOf("STAFF"));
    await screen.findByRole("link", { name: /Dispatch goods/ });
    expect(screen.queryByRole("button", { name: /Cancel bill/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Return goods/ })).not.toBeInTheDocument();
  });

  it("cancels an untouched bill with a reason", async () => {
    let sale: object = confirmedSale;
    const cancelled = {
      ...confirmedSale,
      status: "CANCELLED",
      dispatchStatus: null,
      cancellationReason: "Entered twice",
    };
    const { user, api } = await openAs(undefined, "/sales-bills/sale-1", {
      ...routes,
      "GET /sales/:id": () => ok(sale),
      "POST /sales/:id/cancel": () => ok((sale = cancelled), { message: "Sale cancelled" }),
    });
    await user.click(await screen.findByRole("button", { name: /Cancel bill/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel bill" }));
    expect(api.to("POST /sales/sale-1/cancel")).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/^Reason/), "Entered twice");
    await user.click(within(dialog).getByRole("button", { name: "Cancel bill" }));
    expect(await screen.findByText(/This bill was cancelled/)).toBeInTheDocument();
    expect(api.to("POST /sales/sale-1/cancel")[0]?.body).toEqual({ reason: "Entered twice" });
  });

  it("offers no return once everything came back", async () => {
    await openSale({ ...confirmedSale, items: [{ ...saleItem, returnedQuantity: "10", dispatchableQuantity: "0" }] });
    await screen.findByRole("heading", { name: "INV/26-27/00001" });
    expect(screen.queryByRole("link", { name: /Return goods|Dispatch goods/ })).not.toBeInTheDocument();
  });
});
