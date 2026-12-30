import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { creditOf, lineAmount, previewBill } from "@/features/purchases/calculation";
import { type Call, fail, ok, page, permissionsOf } from "./support/api";
import {
  billItem,
  confirmedBill,
  confirmedReturn,
  draftBill,
  draftReturn,
  stock,
  withoutAmounts,
} from "./support/documents";
import { openAs } from "./support/render-app";
import { product, supplier } from "./support/records";

const mask = {
  ...product,
  id: "product-2",
  productCode: "MSK-1",
  name: "Face mask",
  purchasePrice: "0.335",
  gstRate: "5",
  trackBatches: false,
};
const registered = { ...supplier, gstin: "24AAAAA0000A1Z5" };
const routes = {
  "GET /business": () => ok({ stateCode: "24" }),
  "GET /business/settings": () => ok({ timezone: "Asia/Kolkata" }),
  "GET /business/members": () => page([{ user: { id: "user-2", name: "Second User" } }]),
  "GET /suppliers": () => page([registered]),
  "GET /suppliers/:id": () => ok(registered),
  "GET /products": ({ query }: Call) =>
    page([product, mask].filter(({ name }) => name.toLowerCase().includes((query.search ?? "").toLowerCase()))),
  "GET /purchase-bills": () => page([confirmedBill]),
  "GET /purchase-returns": () => page([]),
  "GET /inventory/stock-status": () => page([stock]),
};

const line = (values: Partial<Parameters<typeof lineAmount>[0]>) => ({
  quantity: "1",
  unitPrice: "1",
  discountAmount: "",
  gstRate: "0",
  ...values,
});

describe("preview of a bill", () => {
  it("is exact, and rounds each tax of each line as the API does", () => {
    // 3 x 0.335 = 1.005 becomes 1.01. Half of 5% of it is 0.02525.
    const lines = [line({ quantity: "3", unitPrice: "0.335", gstRate: "5" })];
    expect(previewBill(lines, "", "", "INTRA_STATE")).toMatchObject({
      taxableAmount: "1.01",
      cgstAmount: "0.03",
      sgstAmount: "0.03",
      igstAmount: "0.00",
      grandTotal: "1.07",
    });
    expect(previewBill(lines, "", "", "INTER_STATE")).toMatchObject({ igstAmount: "0.05", grandTotal: "1.06" });
  });

  it("divides the discount of the bill over the lines without losing a paisa", () => {
    const lines = Array.from({ length: 3 }, () => line({ unitPrice: "10", gstRate: "18" }));
    expect(previewBill(lines, "10", "-0.60", "INTER_STATE")).toEqual({
      subtotal: "30.00",
      discountAmount: "10.00",
      taxableAmount: "20.00",
      cgstAmount: "0.00",
      sgstAmount: "0.00",
      igstAmount: "3.60",
      totalTax: "3.60",
      roundOff: "-0.60",
      grandTotal: "23.00",
      lines: [
        { taxableAmount: "6.66", taxAmount: "1.20", total: "7.86" },
        { taxableAmount: "6.67", taxAmount: "1.20", total: "7.87" },
        { taxableAmount: "6.67", taxAmount: "1.20", total: "7.87" },
      ],
    });
  });

  it("keeps every digit of large amounts", () => {
    expect(lineAmount(line({ quantity: "99999999.999", unitPrice: "12345678.1234" }))).toBe("1234567812327654.32");
    expect(lineAmount(line({ quantity: "0.1", unitPrice: "0.2", discountAmount: "0.02" }))).toBe("0.00");
  });

  it("shows no total while something is missing or wrong", () => {
    for (const wrong of [
      { quantity: "" },
      { unitPrice: "1,5" },
      { gstRate: "x" },
      { gstRate: "101" },
      { discountAmount: "2" },
      { discountAmount: "-1" },
    ]) {
      expect(previewBill([line({}), line(wrong)], "", "", undefined)).toBeUndefined();
    }
    expect(previewBill([line({})], "1.01", "", undefined)).toBeUndefined();
    expect(previewBill([line({})], "", "1.01", undefined)).toBeUndefined();
    expect(previewBill([], "", "", undefined)).toBeUndefined();
  });

  it("credits exactly the whole line over several returns", () => {
    const original = { ...billItem, quantity: "3", taxableAmount: "10", cgstAmount: "0.25", sgstAmount: "0.25" };
    const parts = ["0", "1", "2"].map((returnedQuantity) => creditOf({ ...original, returnedQuantity }, "1"));
    expect(parts).toEqual(["3.49", "3.52", "3.49"]);
    expect(creditOf({ ...original, returnedQuantity: "2" }, "2")).toBeUndefined();
  });
});

describe("purchase bill list", () => {
  it("shows the bills with their amounts, the newest first", async () => {
    const { api } = await openAs(undefined, "/purchase-bills", routes);
    const row = await screen.findByRole("row", { name: /Sample Distributors/ });
    for (const text of ["PUR/26-27/00001", "AB/1207", "₹760.00", "₹91.20", "₹851.00", "Unpaid", "Confirmed"]) {
      expect(row).toHaveTextContent(text);
    }
    expect(api.toList("GET /purchase-bills")[0]?.query).toEqual({
      page: "1",
      pageSize: "25",
      sortBy: "createdAt",
      sortOrder: "desc",
    });
  });

  it("searches, filters and sorts on the server, and keeps that in the URL", async () => {
    const { user, api, location } = await openAs(undefined, "/purchase-bills?page=2", routes);
    const last = () => api.to("GET /purchase-bills").at(-1)?.query;
    await user.type(await screen.findByRole("searchbox"), "AB");
    await waitFor(() => expect(last()).toMatchObject({ search: "AB", page: "1" }));
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Draft" }));
    await user.click(screen.getByRole("button", { name: "More filters" }));
    await user.click(screen.getByRole("combobox", { name: "Creditor" }));
    await user.click(await screen.findByRole("option", { name: /Sample Distributors/ }));
    await user.type(screen.getByLabelText("From"), "2026-12-01");
    await user.click(await screen.findByRole("button", { name: "Purchase date" }));
    await waitFor(() =>
      expect(last()).toEqual({
        search: "AB",
        status: "DRAFT",
        supplierId: "supplier-1",
        dateFrom: "2026-12-01",
        sortBy: "purchaseDate",
        sortOrder: "desc",
        page: "1",
        pageSize: "25",
      }),
    );
    expect(location()).toContain("dateFrom=2026-12-01");
  });

  it("leaves drafts out of the unpaid bills, although the API calls them unpaid", async () => {
    const { user, api } = await openAs(undefined, "/purchase-bills", routes);
    const last = () => api.to("GET /purchase-bills").at(-1)?.query;
    await user.click(await screen.findByRole("combobox", { name: "Payment" }));
    await user.click(await screen.findByRole("option", { name: "Unpaid" }));
    await waitFor(() => expect(last()).toMatchObject({ paymentStatus: "UNPAID", status: "CONFIRMED" }));
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Draft" }));
    await waitFor(() => expect(last()).toMatchObject({ paymentStatus: "UNPAID", status: "DRAFT" }));
  });

  it("ignores dates in the URL that the API would refuse", async () => {
    const { api } = await openAs(undefined, "/purchase-bills?dateFrom=2026-02-30&dateTo=x&status=OLD", routes);
    await screen.findByText("Sample Distributors");
    const { query } = api.toList("GET /purchase-bills")[0] ?? {};
    expect(Object.keys(query ?? {})).not.toEqual(expect.arrayContaining(["dateFrom"]));
    expect(query).not.toHaveProperty("status");
  });

  it("shows staff no amounts and no way to enter a bill", async () => {
    await openAs(permissionsOf("STAFF"), "/purchase-bills", {
      ...routes,
      "GET /purchase-bills": () => page([withoutAmounts(confirmedBill)]),
    });
    await screen.findByText("Sample Distributors");
    expect(screen.queryByRole("columnheader", { name: "Total" })).not.toBeInTheDocument();
    expect(screen.getByRole("main")).not.toHaveTextContent("₹");
    expect(screen.queryByRole("link", { name: /New purchase bill/ })).not.toBeInTheDocument();
  });

  it("explains an empty list, and shows an error instead of an empty list", async () => {
    let works = false;
    const { user } = await openAs(undefined, "/purchase-bills", {
      ...routes,
      "GET /purchase-bills": () => (works ? page([]) : fail(500, "INTERNAL_ERROR", "Something broke")),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Something broke");
    works = true;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No purchase bills yet")).toBeInTheDocument();
  });
});

async function chooseSupplier(user: UserEvent) {
  await user.click(await screen.findByRole("combobox", { name: "Creditor" }));
  await user.click(await screen.findByRole("option", { name: /Sample Distributors/ }));
}
async function addProduct(user: UserEvent, name: string) {
  await user.click(screen.getByRole("combobox", { name: "Add product" }));
  await user.click(await screen.findByRole("option", { name: new RegExp(name) }));
  return screen.findByRole("listitem", { name: new RegExp(name) });
}
const field = (container: HTMLElement, label: string) => within(container).getByLabelText(new RegExp(`^${label}`));

describe("new purchase bill", () => {
  const saveDraft = (user: UserEvent) => user.click(screen.getByRole("button", { name: "Save as draft" }));
  const header = async (user: UserEvent) => {
    await chooseSupplier(user);
    await user.type(screen.getByLabelText(/^Creditor invoice number/), "AB/1207");
    await user.type(screen.getByLabelText(/^Bill date/), "2026-12-19");
  };

  it("takes several products, shows the exact total, and sends decimals as text", async () => {
    const { user, api, location } = await openAs(undefined, "/purchase-bills/new", {
      ...routes,
      "POST /purchase-bills": () =>
        ok(draftBill, {
          message: "Purchase bill created",
          meta: { warnings: [{ field: "supplierInvoiceNumber", message: "Another bill has this invoice number" }] },
        }),
      "GET /purchase-bills/:id": () => ok(draftBill),
    });
    await header(user);
    expect(await screen.findByText(/GSTIN 24AAAAA0000A1Z5/)).toBeInTheDocument();

    const gloves = await addProduct(user, "Latex gloves");
    await waitFor(() => expect(field(gloves, "Quantity")).toHaveFocus());
    expect(field(gloves, "Price")).toHaveValue("210.5");
    // Exactly "Price", as on sales bills. That GST comes on top is a hint.
    expect(within(gloves).getByRole("textbox", { name: "Price" })).toHaveAccessibleDescription("GST is added");
    await user.keyboard("10");
    // Line discounts are not entered any more.
    expect(within(gloves).queryByLabelText(/discount/i)).not.toBeInTheDocument();
    await user.type(field(gloves, "Batch number"), "LOT-7");
    // Enter goes on to the next product and does not save.
    await user.type(field(gloves, "Expiry date"), "2028-06-30");
    await user.type(field(gloves, "Batch number"), "{Enter}");
    await user.click(await screen.findByRole("option", { name: /Face mask/ }));
    const masks = await screen.findByRole("listitem", { name: /Face mask/ });
    expect(within(masks).queryByLabelText(/^Batch number/)).not.toBeInTheDocument();
    await user.type(field(masks, "Quantity"), "3");
    await user.type(screen.getByLabelText(/^Round-off/), "-0.07");

    // 2105.00 at 12%, and 1.005, rounded to 1.01, at 5%: 252.60 + 0.06 GST.
    const total = screen.getByRole("region", { name: "Total" });
    await waitFor(() => expect(total).toHaveTextContent("₹2,358.60"));
    expect(total).toHaveTextContent("₹2,106.01");
    expect(total).toHaveTextContent("₹126.33");
    expect(api.to("POST /purchase-bills")).toHaveLength(0);

    await saveDraft(user);
    expect(await screen.findByRole("heading", { name: "Draft purchase bill" })).toBeInTheDocument();
    expect(location()).toBe("/purchase-bills/bill-1");
    expect(screen.getByText("Another bill has this invoice number.")).toBeInTheDocument();
    const [request] = api.to("POST /purchase-bills");
    expect(request?.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f]{32}$/);
    expect(request?.body).toMatchObject({
      supplierId: "supplier-1",
      supplierInvoiceNumber: "AB/1207",
      invoiceDate: "2026-12-19",
      invoiceDiscountAmount: "0",
      roundOff: "-0.07",
      items: [
        {
          productId: "product-1",
          quantity: "10",
          unitPrice: "210.5",
          discountAmount: "0",
          gstRate: "12",
          batchNumber: "LOT-7",
          expiryDate: "2028-06-30",
          mrp: "320",
        },
        {
          productId: "product-2",
          quantity: "3",
          unitPrice: "0.335",
          discountAmount: "0",
          gstRate: "5",
          batchNumber: null,
          expiryDate: null,
          mrp: null,
        },
      ],
    });
    // The API refuses fields that it does not know, and totals.
    expect(Object.keys((request?.body as { items: object[] }).items[0] ?? {})).not.toContain("product");
    expect(request?.body).not.toHaveProperty("grandTotal");
  });

  it("checks the lines before it sends anything", async () => {
    const { user, api } = await openAs(undefined, "/purchase-bills/new", routes);
    await screen.findByLabelText(/^Creditor invoice number/);
    await saveDraft(user);
    expect(await screen.findByText("Choose a creditor")).toBeInTheDocument();
    expect(screen.getByText("Add at least one product")).toBeInTheDocument();

    await header(user);
    const gloves = await addProduct(user, "Latex gloves");
    await saveDraft(user);
    expect(await within(gloves).findByText("This field is required")).toBeInTheDocument();
    await user.type(field(gloves, "Quantity"), "1.5");
    await saveDraft(user);
    expect(await within(gloves).findByText("Whole box only")).toBeInTheDocument();
    expect(within(gloves).getByText("Enter the batch number")).toBeInTheDocument();
    expect(api.to("POST /purchase-bills")).toHaveLength(0);
  });

  it("asks for the GST rate of a creditor without a GSTIN", async () => {
    const { user } = await openAs(undefined, "/purchase-bills/new", {
      ...routes,
      "GET /suppliers/:id": () => ok(supplier),
    });
    await chooseSupplier(user);
    expect(await screen.findByText(/This creditor has no GSTIN/)).toBeInTheDocument();
    expect(field(await addProduct(user, "Face mask"), "GST rate")).toHaveValue("");
  });

  it("adds the product of a barcode, although a scanner presses Enter before the answer", async () => {
    const { user, api } = await openAs(undefined, "/purchase-bills/new", {
      ...routes,
      "GET /products": ({ query }: Call) => page(query.search === "8901" ? [mask] : [product, mask]),
    });
    await screen.findByLabelText(/^Creditor invoice number/);
    await user.click(screen.getByRole("combobox", { name: "Add product" }));
    await screen.findByRole("option", { name: /Latex gloves/ });
    await user.keyboard("8901{Enter}");
    const masks = await screen.findByRole("listitem", { name: /Face mask/ });
    await waitFor(() => expect(field(masks, "Quantity")).toHaveFocus());
    expect(screen.queryByRole("listitem", { name: /Latex gloves/ })).not.toBeInTheDocument();

    // Several products match, so the user chooses.
    await user.keyboard("2{Enter}");
    await screen.findByRole("option", { name: /Face mask/ });
    await user.keyboard("a{Enter}");
    await waitFor(() => expect(api.to("GET /products").at(-1)?.query).toMatchObject({ search: "a" }));
    expect(await screen.findByRole("option", { name: /Latex gloves/ })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem", { name: /^Line/, hidden: true })).toHaveLength(1);
  });

  it("removes a line", async () => {
    const { user } = await openAs(undefined, "/purchase-bills/new", routes);
    await screen.findByLabelText(/^Creditor invoice number/);
    await addProduct(user, "Face mask");
    await user.click(screen.getByRole("button", { name: /Remove Face mask/ }));
    expect(screen.queryByRole("listitem", { name: /Face mask/ })).not.toBeInTheDocument();
  });

  it("shows what the API refuses on the line, and repeats an unclear request with the same key", async () => {
    const answers = [
      () => fail(400, "BATCH_EXPIRED", "It had expired", [{ field: "items.0.quantity", message: "Too precise" }]),
      () => Promise.reject(new TypeError("Failed to fetch")),
      () => ok(draftBill),
    ];
    const { user, api } = await openAs(undefined, "/purchase-bills/new", {
      ...routes,
      "POST /purchase-bills": () => answers.shift()?.() ?? fail(500, "ERROR", "Too many requests"),
      "GET /purchase-bills/:id": () => ok(draftBill),
    });
    await header(user);
    const masks = await addProduct(user, "Face mask");
    await user.type(field(masks, "Quantity"), "3");
    await saveDraft(user);
    expect(await within(masks).findByText("Too precise")).toBeInTheDocument();

    await user.clear(field(masks, "Quantity"));
    await user.type(field(masks, "Quantity"), "4");
    await saveDraft(user);
    expect(await screen.findByText(/The server cannot be reached/)).toBeInTheDocument();
    expect(field(masks, "Quantity")).toHaveValue("4");
    await saveDraft(user);
    await screen.findByRole("heading", { name: "Draft purchase bill" });
    const [first, second, third] = api.to("POST /purchase-bills").map(({ headers }) => headers.get("Idempotency-Key"));
    expect(second).not.toBe(first);
    expect(third).toBe(second);
  });

  it("cannot be opened by staff", async () => {
    await openAs(permissionsOf("STAFF"), "/purchase-bills/new", {});
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
  });
});

describe("purchase bill details", () => {
  const confirm = async (user: UserEvent) => {
    await user.click(await screen.findByRole("button", { name: "Confirm" }));
    return screen.findByRole("alertdialog");
  };

  it("confirms a draft through the API after showing the latest amounts", async () => {
    let bill: object = draftBill;
    const { user, api } = await openAs(undefined, "/purchase-bills/bill-1", {
      ...routes,
      "GET /purchase-bills/:id": () => ok(bill),
      "POST /purchase-bills/:id/confirm": () => {
        bill = confirmedBill;
        return ok(confirmedBill, { message: "Purchase bill confirmed" });
      },
    });
    await screen.findByRole("heading", { name: "Draft purchase bill" });
    // Somebody else changes the draft meanwhile.
    bill = { ...draftBill, grandTotal: "900" };
    const dialog = await confirm(user);
    expect(dialog).toHaveTextContent("Sample Distributors, invoice AB/1207, 1 product line, ₹900.00");
    expect(api.to("POST /purchase-bills/bill-1/confirm")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Confirm purchase bill" }));

    expect(await screen.findByRole("heading", { name: "PUR/26-27/00001" })).toBeInTheDocument();
    expect(screen.getByText("Purchase bill confirmed")).toBeInTheDocument();
    expect(api.to("POST /purchase-bills/bill-1/confirm")[0]?.headers.get("Idempotency-Key")).toBeTruthy();
    // It can still be corrected, but that is another action.
    expect(screen.getByRole("link", { name: "Edit bill" })).toBeInTheDocument();
    for (const name of ["Edit", "Confirm", "Delete draft"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name })).not.toBeInTheDocument();
    }
    expect(await screen.findByText(/by Second User/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Return goods" })).toHaveAttribute(
      "href",
      "/purchase-returns/new?purchaseId=bill-1",
    );
  });

  it.each([
    [
      "A batch differs",
      "LOT-7 is recorded with another date",
      "A batch differs. Line 1: LOT-7 is recorded with another date",
    ],
    ["A batch is missing", "A batch is missing", "Line 1: A batch is missing"],
  ])("explains why the API refuses to confirm, with the line: %s", async (message, problem, shown) => {
    const { user } = await openAs(undefined, "/purchase-bills/bill-1", {
      ...routes,
      "GET /purchase-bills/:id": () => ok(draftBill),
      "POST /purchase-bills/:id/confirm": () =>
        fail(409, "BATCH_MISMATCH", message, [{ field: "items.0.batchNumber", message: problem }]),
    });
    const dialog = await confirm(user);
    await user.click(within(dialog).getByRole("button", { name: "Confirm purchase bill" }));
    expect((await screen.findByRole("alert")).textContent).toBe(shown);
    expect(screen.getByRole("heading", { name: "Draft purchase bill" })).toBeInTheDocument();
  });

  it("does not let anyone but the owner confirm an old bill", async () => {
    const old = { ...draftBill, purchaseDate: "2020-01-01" };
    await openAs(permissionsOf("BUSINESS_ADMIN"), "/purchase-bills/bill-1", {
      ...routes,
      "GET /purchase-bills/:id": () => ok(old),
    });
    expect(await screen.findByText(/dated more than 7 days ago/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
  });

  it("deletes a draft after asking", async () => {
    const { user, api, location } = await openAs(undefined, "/purchase-bills/bill-1", {
      ...routes,
      "GET /purchase-bills/:id": () => ok(draftBill),
      "DELETE /purchase-bills/:id": () => ok(null, { message: "Draft deleted" }),
    });
    await user.click(await screen.findByRole("button", { name: "Delete draft" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete draft" }));
    await waitFor(() => expect(location()).toBe("/purchase-bills"));
    expect(api.to("DELETE /purchase-bills/bill-1")).toHaveLength(1);
  });

  it("shows staff the goods without prices and without actions", async () => {
    await openAs(permissionsOf("STAFF"), "/purchase-bills/bill-1", {
      ...routes,
      "GET /purchase-bills/:id": () => ok(withoutAmounts(draftBill)),
    });
    expect(await screen.findByText("Latex gloves")).toBeInTheDocument();
    expect(screen.getByText(/does not show purchase prices/)).toBeInTheDocument();
    expect(screen.getByRole("main")).not.toHaveTextContent(/₹(?!320)/);
    expect(screen.queryByRole("button", { name: /Confirm|Delete/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/then confirm it/)).not.toBeInTheDocument();
  });
});

describe("changing a draft purchase bill", () => {
  const open = (permissions: readonly string[] | undefined, bill: object, refusals: Response[] = []) =>
    openAs(permissions, "/purchase-bills/bill-1/edit", {
      ...routes,
      "GET /purchase-bills/:id": () => ok(bill),
      "PATCH /purchase-bills/:id": () =>
        refusals.shift() ?? ok(bill, { message: "Purchase bill updated", meta: { warnings: [] } }),
    });
  const save = (user: UserEvent) => user.click(screen.getByRole("button", { name: "Save draft" }));
  const mayNotSeeCosts = ["purchases:view", "purchases:update", "suppliers:view", "products:view"];

  it("sends only what was changed, and all lines if one was", async () => {
    const { user, api } = await open(undefined, draftBill);
    const gloves = await screen.findByRole("listitem", { name: /Latex gloves/ });
    await user.clear(field(gloves, "Quantity"));
    await user.type(field(gloves, "Quantity"), "12");
    await save(user);
    await screen.findByText("Purchase bill updated");
    const body = api.to("PATCH /purchase-bills/bill-1")[0]?.body as { items: object[] };
    expect(Object.keys(body)).toEqual(["items"]);
    expect(body.items).toEqual([expect.objectContaining({ quantity: "12", unitPrice: "80", discountAmount: "40" })]);
  });

  it("saves an unchanged draft too, because the API then calculates it again", async () => {
    const { user, api } = await open(undefined, draftBill);
    await screen.findByRole("listitem", { name: /Latex gloves/ });
    await save(user);
    await screen.findByText("Purchase bill updated");
    expect(api.to("PATCH /purchase-bills/bill-1")[0]?.body).toEqual({});
  });

  it("locks the lines for users who may not see their prices", async () => {
    const { user, api } = await open(mayNotSeeCosts, withoutAmounts(draftBill));
    expect(await screen.findByText(/cannot change the products/)).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Add product" })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Notes"), "Checked");
    await save(user);
    await screen.findByText("Purchase bill updated");
    expect(api.to("PATCH /purchase-bills/bill-1")[0]?.body).toEqual({ notes: "Checked" });
  });

  it("names a line that the API refuses, although a locked line has no fields", async () => {
    const message = "The business has no such active product";
    const refusal = fail(400, "PRODUCT_NOT_AVAILABLE", message, [{ field: "items.0.productId", message }]);
    const { user } = await open(mayNotSeeCosts, withoutAmounts(draftBill), [refusal]);
    await screen.findByText(/cannot change the products/);
    await save(user);
    expect((await screen.findByRole("alert")).textContent).toBe(`Line 1: ${message}`);
  });

  it("asks for a batch if the product got batch tracking after the draft was saved", async () => {
    const message = "The product has batch tracking, so a batch number is required";
    const refusal = fail(400, "BATCH_REQUIRED", message, [{ field: "items.0.batchNumber", message }]);
    const bill = { ...draftBill, items: [{ ...billItem, batchNumber: null, expiryDate: null, mrp: null }] };
    const { user, api } = await open(undefined, bill, [refusal]);
    const gloves = await screen.findByRole("listitem", { name: /Latex gloves/ });
    expect(within(gloves).queryByLabelText(/^Batch number/)).not.toBeInTheDocument();
    await save(user);
    expect((await screen.findByRole("alert")).textContent).toBe(`Line 1: ${message}`);
    expect(within(gloves).getByText(message)).toBeInTheDocument();

    await user.type(field(gloves, "Batch number"), "LOT-9");
    await save(user);
    await screen.findByText("Purchase bill updated");
    expect(api.to("PATCH /purchase-bills/bill-1")[1]?.body).toEqual({
      items: [expect.objectContaining({ batchNumber: "LOT-9", expiryDate: null, mrp: null })],
    });
  });

  it("lets a saved line drop its batch, because the product may have lost its batch tracking", async () => {
    const { user, api } = await open(undefined, draftBill);
    const gloves = await screen.findByRole("listitem", { name: /Latex gloves/ });
    for (const label of ["Batch number", "Expiry date", "MRP"]) await user.clear(field(gloves, label));
    await save(user);
    await screen.findByText("Purchase bill updated");
    expect(api.to("PATCH /purchase-bills/bill-1")[0]?.body).toEqual({
      items: [expect.objectContaining({ batchNumber: null, expiryDate: null, mrp: null })],
    });
  });

  it("keeps a line discount that was entered earlier, and says so", async () => {
    const { user, api } = await open(undefined, draftBill);
    const gloves = await screen.findByRole("listitem", { name: /Latex gloves/ });
    expect(gloves).toHaveTextContent("Less an earlier line discount of ₹40.00");
    await user.clear(field(gloves, "Quantity"));
    await user.type(field(gloves, "Quantity"), "11");
    await save(user);
    await screen.findByText("Purchase bill updated");
    expect(api.to("PATCH /purchase-bills/bill-1")[0]?.body).toEqual({
      items: [expect.objectContaining({ quantity: "11", discountAmount: "40" })],
    });
  });

  it("does not open a bill that the API no longer lets anyone edit", async () => {
    const { location } = await open(undefined, { ...confirmedBill, editBlockedBy: "WINDOW_CLOSED" });
    expect(await screen.findByRole("heading", { name: "PUR/26-27/00001" })).toBeInTheDocument();
    expect(location()).toBe("/purchase-bills/bill-1");
  });
});

describe("purchase returns", () => {
  const second = { ...billItem, id: "line-2", lineNumber: 2, productId: "product-2", productName: "Face mask" };
  const bill = {
    ...confirmedBill,
    items: [
      { ...second, id: "line-0", productName: "Bandage", quantity: "5", returnedQuantity: "5" },
      { ...billItem, batchId: "batch-1", returnedQuantity: "4" },
    ],
  };
  const returnRoutes = {
    ...routes,
    "GET /purchase-returns": () => page([confirmedReturn]),
    "GET /purchase-returns/:id": () => ok(draftReturn),
    "GET /purchase-bills/:id": () => ok(bill),
    "POST /purchase-returns": () => ok(draftReturn, { message: "Purchase return created" }),
  };

  it("lists the returns", async () => {
    await openAs(undefined, "/purchase-returns", returnRoutes);
    const row = await screen.findByRole("row", { name: /PRT\/26-27\/00001/ });
    expect(row).toHaveTextContent("₹255.36");
    expect(row).toHaveTextContent("PUR/26-27/00001");
  });

  it("starts from a confirmed bill and sends only what goes back", async () => {
    const { user, api, location } = await openAs(undefined, "/purchase-returns/new", returnRoutes);
    await user.click(await screen.findByRole("combobox", { name: "Purchase bill" }));
    await user.click(await screen.findByRole("option", { name: /PUR\/26-27\/00001/ }));
    expect(api.toList("GET /purchase-bills")[0]?.query).toMatchObject({ status: "CONFIRMED" });

    const gloves = await screen.findByRole("listitem", { name: "Latex gloves" });
    expect(gloves).toHaveTextContent("10 box purchased, 4 returned");
    expect(field(screen.getByRole("listitem", { name: "Bandage" }), "Return")).toHaveAttribute("readonly");
    await user.type(field(gloves, "Return"), "3");
    expect(await within(gloves).findByText("10 box in stock now")).toBeInTheDocument();
    expect(gloves).toHaveTextContent("Credit ₹255.36 with GST");
    await user.type(screen.getByLabelText(/^Reason/), "Damaged in transit");
    await user.click(screen.getByRole("button", { name: "Save as draft" }));

    expect(await screen.findByRole("heading", { name: "Draft purchase return" })).toBeInTheDocument();
    expect(location()).toBe("/purchase-returns/return-1");
    expect(api.to("POST /purchase-returns")[0]?.body).toMatchObject({
      purchaseId: "bill-1",
      reason: "Damaged in transit",
      roundOff: "0",
      items: [{ purchaseItemId: "line-1", quantity: "3" }],
    });
  });

  it("refuses more than can go back, and an empty return", async () => {
    const { user, api } = await openAs(undefined, "/purchase-returns/new?purchaseId=bill-1", returnRoutes);
    const gloves = await screen.findByRole("listitem", { name: "Latex gloves" });
    await user.type(screen.getByLabelText(/^Reason/), "Damaged");
    await user.click(screen.getByRole("button", { name: "Save as draft" }));
    expect(await screen.findByText("Enter the quantity of at least one product")).toBeInTheDocument();
    await user.type(field(gloves, "Return"), "6.001");
    await user.click(screen.getByRole("button", { name: "Save as draft" }));
    expect(await within(gloves).findByText("At most 6 can go back")).toBeInTheDocument();
    expect(api.to("POST /purchase-returns")).toHaveLength(0);
  });

  it("fills in everything that is left, and takes the error away", async () => {
    const { user } = await openAs(undefined, "/purchase-returns/new?purchaseId=bill-1", returnRoutes);
    const gloves = await screen.findByRole("listitem", { name: "Latex gloves" });
    await user.type(field(gloves, "Return"), "99");
    await user.click(screen.getByRole("button", { name: "Save as draft" }));
    expect(await within(gloves).findByText("At most 6 can go back")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Return everything that is left" }));
    expect(field(gloves, "Return")).toHaveValue("6");
    expect(field(screen.getByRole("listitem", { name: "Bandage" }), "Return")).toHaveValue("");
    await waitFor(() => expect(within(gloves).queryByText("At most 6 can go back")).not.toBeInTheDocument());
  });

  it("lets a draft drop a line that went back with another return meanwhile", async () => {
    const { user, api } = await openAs(undefined, "/purchase-returns/return-1/edit", {
      ...returnRoutes,
      "GET /purchase-bills/:id": () =>
        ok({
          ...bill,
          items: [
            { ...billItem, returnedQuantity: "10" },
            { ...second, returnedQuantity: "0" },
          ],
        }),
      "PATCH /purchase-returns/:id": () => ok(draftReturn, { message: "Purchase return updated" }),
    });
    const gloves = await screen.findByRole("listitem", { name: "Latex gloves" });
    expect(field(gloves, "Return")).toHaveValue("3");
    await user.type(field(screen.getByRole("listitem", { name: "Face mask" }), "Return"), "2");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await within(gloves).findByText("At most 0 can go back")).toBeInTheDocument();
    await user.clear(field(gloves, "Return"));
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByText("Purchase return updated");
    expect(api.to("PATCH /purchase-returns/return-1")[0]?.body).toEqual({
      items: [{ purchaseItemId: "line-2", quantity: "2" }],
    });
  });

  it("warns when the goods are no longer in stock", async () => {
    const { user } = await openAs(undefined, "/purchase-returns/new?purchaseId=bill-1", {
      ...returnRoutes,
      "GET /inventory/stock-status": () =>
        page([{ ...stock, batches: [{ id: "batch-1", batchNumber: "LOT-7", expiryDate: null, quantity: "2" }] }]),
    });
    const gloves = await screen.findByRole("listitem", { name: "Latex gloves" });
    await user.type(field(gloves, "Return"), "3");
    expect(await within(gloves).findByText(/Only 2 box in stock now/)).toBeInTheDocument();
  });

  it("shows an error of the API on the line of the form that it is about", async () => {
    const { user } = await openAs(undefined, "/purchase-returns/new?purchaseId=bill-1", {
      ...returnRoutes,
      "POST /purchase-returns": () =>
        fail(409, "RETURN_QUANTITY_EXCEEDED", "Too many", [
          { field: "items.0.quantity", message: "Only 1 of this line can still be returned" },
        ]),
    });
    // The only line that is sent is the second one of the bill.
    const gloves = await screen.findByRole("listitem", { name: "Latex gloves" });
    await user.type(field(gloves, "Return"), "3");
    await user.type(screen.getByLabelText(/^Reason/), "Damaged");
    await user.click(screen.getByRole("button", { name: "Save as draft" }));
    expect(await within(gloves).findByText("Only 1 of this line can still be returned")).toBeInTheDocument();
  });

  it("confirms a return through the API", async () => {
    let current: object = draftReturn;
    const { user, api } = await openAs(undefined, "/purchase-returns/return-1", {
      ...returnRoutes,
      "GET /purchase-returns/:id": () => ok(current),
      "POST /purchase-returns/:id/confirm": () => {
        current = confirmedReturn;
        return ok(confirmedReturn, { message: "Purchase return confirmed" });
      },
    });
    await user.click(await screen.findByRole("button", { name: "Confirm" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("credit of ₹255.36");
    await user.click(within(dialog).getByRole("button", { name: "Confirm purchase return" }));
    expect(await screen.findByRole("heading", { name: "PRT/26-27/00001" })).toBeInTheDocument();
    expect(api.to("POST /purchase-returns/return-1/confirm")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Confirm" })).not.toBeInTheDocument();
  });

  it("is hidden from staff", async () => {
    await openAs(permissionsOf("STAFF"), "/purchase-returns", {});
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
  });
});
