import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, type Mock } from "vitest";
import { type Call, fail, ok, page, permissionsOf } from "./support/api";
import { profile, settings } from "./support/business";
import { billItem, confirmedBill, draftBill } from "./support/documents";
import { paper, stubPrint } from "./support/printing";
import { product, supplier } from "./support/records";
import { openAs } from "./support/render-app";

const corrected = {
  ...confirmedBill,
  id: "bill-2",
  purchaseNumber: "PUR/26-27/00002",
  amends: { id: "bill-1", purchaseNumber: "PUR/26-27/00001" },
};
const routes = {
  "GET /business": () => ok(profile()),
  "GET /business/settings": () => ok(settings()),
  "GET /business/members": () => page([]),
  "GET /suppliers": () => page([supplier]),
  "GET /suppliers/:id": () => ok(supplier),
  "GET /products": () => page([product]),
  "GET /purchase-returns": () => page([]),
  "GET /payment-allocations": () => ok([]),
  "GET /purchase-bills/:id": ({ path }: Call) => ok(path.endsWith("bill-2") ? corrected : confirmedBill),
};
const field = (container: HTMLElement, label: string) => within(container).getByLabelText(new RegExp(`^${label}`));
const EDIT = "/purchase-bills/bill-1/edit";

describe("correcting a confirmed purchase bill", () => {
  const change = async (user: UserEvent, price: string) => {
    const gloves = await screen.findByRole("listitem", { name: /Latex gloves/ });
    await user.clear(field(gloves, "Price"));
    await user.type(field(gloves, "Price"), price);
    await user.click(screen.getByRole("button", { name: "Save correction" }));
    return screen.findByRole("dialog", { name: "Correct this confirmed bill?" });
  };

  it("asks for a reason, sends the whole bill once, and opens the bill that replaces it", async () => {
    const { user, api, location } = await openAs(undefined, EDIT, {
      ...routes,
      "POST /purchase-bills/:id/amend": () => ok(corrected, { message: "Purchase bill corrected" }),
    });
    expect(await screen.findByText(/Possible until 19 Jan 2027/)).toBeInTheDocument();
    const dialog = await change(user, "75");
    await user.click(within(dialog).getByRole("button", { name: "Correct bill" }));
    expect(await within(dialog).findByText("This field is required")).toBeInTheDocument();
    expect(api.to("POST /purchase-bills/bill-1/amend")).toHaveLength(0);

    await user.type(within(dialog).getByLabelText(/^Reason/), "Wrong price");
    await user.click(within(dialog).getByRole("button", { name: "Correct bill" }));
    await waitFor(() => expect(location()).toBe("/purchase-bills/bill-2"));
    const [request, ...more] = api.to("POST /purchase-bills/bill-1/amend");
    expect(more).toEqual([]);
    expect(request?.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f]{32}$/);
    expect(request?.body).toMatchObject({
      reason: "Wrong price",
      supplierId: "supplier-1",
      supplierInvoiceNumber: "AB/1207",
      purchaseDate: "2026-12-20",
      items: [{ productId: "product-1", quantity: "10", unitPrice: "75", discountAmount: "40", batchNumber: "LOT-7" }],
    });
    expect(request?.body).not.toHaveProperty("id");
    expect(await screen.findByRole("link", { name: "PUR/26-27/00001" })).toHaveAttribute(
      "href",
      "/purchase-bills/bill-1",
    );
    expect(api.calls.filter(({ method }) => method === "PATCH")).toEqual([]);
  });

  it("shows what the API refuses at its line, and keeps what was entered", async () => {
    const message = "Only 3 in stock";
    const { user, location } = await openAs(undefined, EDIT, {
      ...routes,
      "POST /purchase-bills/:id/amend": () =>
        fail(409, "INSUFFICIENT_STOCK", "There is not enough stock", [{ field: "items.0.quantity", message }]),
    });
    const dialog = await change(user, "75");
    await user.type(within(dialog).getByLabelText(/^Reason/), "Wrong price");
    await user.click(within(dialog).getByRole("button", { name: "Correct bill" }));
    const gloves = await screen.findByRole("listitem", { name: /Latex gloves/ });
    expect(await within(gloves).findByText(message)).toBeInTheDocument();
    expect(field(gloves, "Price")).toHaveValue("75");
    expect(location()).toBe(EDIT);
  });

  it("follows the API about who may edit what, and until when", async () => {
    await openAs(undefined, "/purchase-bills/bill-1", routes);
    expect(await screen.findByRole("link", { name: "Edit bill" })).toHaveAttribute("href", EDIT);
    expect(screen.getByText("This bill can be edited until 19 Jan 2027.")).toBeInTheDocument();
  });

  it.each([
    ["WINDOW_CLOSED", /entered more than 30 days ago/],
    ["RETURNS", /because it has a return/],
    ["PAYMENTS", /Release them first/],
  ])("explains a bill that is blocked by %s", async (editBlockedBy, text) => {
    const bill = { ...confirmedBill, editBlockedBy };
    await openAs(undefined, "/purchase-bills/bill-1", { ...routes, "GET /purchase-bills/:id": () => ok(bill) });
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit bill" })).not.toBeInTheDocument();
  });

  it("does not offer an old draft for editing, but still its confirmation", async () => {
    const bill = { ...draftBill, editBlockedBy: "WINDOW_CLOSED" };
    await openAs(undefined, "/purchase-bills/bill-1", { ...routes, "GET /purchase-bills/:id": () => ok(bill) });
    expect(await screen.findByText(/entered more than 30 days ago/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
  });

  it.each([
    ["draft", draftBill],
    ["confirmed bill", confirmedBill],
  ])("does not open the form of an old %s at its address either", async (_, old) => {
    const bill = { ...old, editBlockedBy: "WINDOW_CLOSED" };
    const { location } = await openAs(undefined, EDIT, { ...routes, "GET /purchase-bills/:id": () => ok(bill) });
    expect(await screen.findByText(/entered more than 30 days ago/)).toBeInTheDocument();
    expect(location()).toBe("/purchase-bills/bill-1");
  });

  it("is not for users who lack one of its permissions", async () => {
    const without = permissionsOf("BUSINESS_ADMIN").filter((code) => code !== "purchases:cancel");
    const { location } = await openAs(without, EDIT, routes);
    expect(await screen.findByRole("heading", { name: "PUR/26-27/00001" })).toBeInTheDocument();
    expect(location()).toBe("/purchase-bills/bill-1");
    expect(screen.queryByRole("link", { name: "Edit bill" })).not.toBeInTheDocument();
  });

  it("leads from the old bill to the new one", async () => {
    const old = {
      ...confirmedBill,
      status: "CANCELLED",
      editBlockedBy: "CANCELLED",
      cancelledAt: "2026-12-22T10:00:00.000Z",
      cancellationReason: "Wrong price",
      amendedBy: { id: "bill-2", purchaseNumber: "PUR/26-27/00002" },
    };
    await openAs(undefined, "/purchase-bills/bill-1", { ...routes, "GET /purchase-bills/:id": () => ok(old) });
    expect(await screen.findByRole("link", { name: "PUR/26-27/00002" })).toHaveAttribute(
      "href",
      "/purchase-bills/bill-2",
    );
    expect(screen.getByText("Wrong price")).toBeInTheDocument();
  });
});

describe("a new creditor in a purchase bill", () => {
  it("is saved, chosen and leaves the bill as it was", async () => {
    const added = { ...supplier, id: "supplier-2", name: "New Distributors" };
    let list = [supplier];
    const { user, api, location } = await openAs(undefined, "/purchase-bills/new", {
      ...routes,
      "GET /suppliers": () => page(list),
      "GET /suppliers/:id": ({ path }: Call) => ok(path.endsWith("supplier-2") ? added : supplier),
      "POST /suppliers": () => {
        list = [supplier, added];
        return ok(added, { message: "Creditor created", meta: { warnings: [] } });
      },
    });
    await user.type(await screen.findByLabelText(/^Creditor invoice number/), "AB/9");
    await user.click(screen.getByRole("combobox", { name: "Add product" }));
    await user.click(await screen.findByRole("option", { name: /Latex gloves/ }));
    const gloves = await screen.findByRole("listitem", { name: /Latex gloves/ });
    await user.type(field(gloves, "Quantity"), "4");

    await user.click(screen.getByRole("button", { name: "New creditor" }));
    const dialog = await screen.findByRole("dialog", { name: "New creditor" });
    await user.type(field(dialog, "Creditor name"), "New Distributors");
    await user.click(within(dialog).getByRole("button", { name: "Create creditor" }));

    expect(await screen.findByRole("combobox", { name: "Creditor: New Distributors" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Creditor invoice number/)).toHaveValue("AB/9");
    expect(field(gloves, "Quantity")).toHaveValue("4");
    expect(location()).toBe("/purchase-bills/new");
    expect(api.to("POST /suppliers")[0]?.body).toEqual({ name: "New Distributors" });
    expect(api.to("POST /purchase-bills")).toHaveLength(0);
  });

  it("is only offered to users who may create one", async () => {
    const without = permissionsOf("BUSINESS_ADMIN").filter((code) => code !== "suppliers:create");
    await openAs(without, "/purchase-bills/new", routes);
    expect(await screen.findByLabelText(/^Creditor invoice number/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New creditor" })).not.toBeInTheDocument();
  });
});

describe("printing a purchase bill", () => {
  let print: Mock;
  beforeEach(() => {
    print = stubPrint();
  });

  it("prints what is in the form now, once it is complete", async () => {
    const bill = { ...draftBill, items: [{ ...billItem, lineDiscountAmount: "0" }] };
    const { user, api } = await openAs(undefined, EDIT, { ...routes, "GET /purchase-bills/:id": () => ok(bill) });
    const gloves = await screen.findByRole("listitem", { name: /Latex gloves/ });
    await user.clear(field(gloves, "Quantity"));
    await user.click(screen.getByRole("button", { name: "Print" }));
    expect(await within(gloves).findByText("This field is required")).toBeInTheDocument();
    expect(print).not.toHaveBeenCalled();

    await user.type(field(gloves, "Quantity"), "5");
    await user.click(screen.getByRole("button", { name: "Print" }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const { bill: sheet, line } = await paper();
    // 5 x 80 = 400.00, with 12% 448.00, and the round-off of the draft.
    expect(line(/Latex gloves/)).toHaveTextContent("5 box₹80.00₹400.00");
    expect(line(/Latex gloves/)).toHaveTextContent("₹48.00₹448.00");
    expect(sheet).toHaveTextContent("Grand total₹447.80");
    for (const text of ["Sample Distributors", "First Shop", "AB/1207", "Batch LOT-7", "4015"]) {
      expect(sheet).toHaveTextContent(text);
    }
    expect(sheet).toHaveTextContent("Not saved or confirmed in this form yet");
    expect(api.calls.filter(({ method }) => method !== "GET").map(({ path }) => path)).toEqual(["/auth/refresh"]);

    window.dispatchEvent(new Event("afterprint"));
    await waitFor(() => expect(screen.queryByRole("article", { hidden: true })).not.toBeInTheDocument());
  });

  it("prints a saved bill with the amounts of the API", async () => {
    const { user } = await openAs(undefined, "/purchase-bills/bill-1", routes);
    await user.click(await screen.findByRole("button", { name: "Print" }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const { bill, line } = await paper();
    expect(line(/Latex gloves/)).toHaveTextContent("₹760.0012%₹91.20₹851.20");
    expect(bill).toHaveTextContent("PUR/26-27/00001");
    expect(bill).toHaveTextContent("Grand total₹851.00");
    expect(bill).not.toHaveTextContent(/Draft|Not saved/);
  });
});
