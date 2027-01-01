import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, type Mock } from "vitest";
import { type Call, fail, ok, page, permissionsOf } from "./support/api";
import { profile, settings } from "./support/business";
import { billItem, confirmedBill, draftBill, withoutAmounts } from "./support/documents";
import { paper, stubPrint } from "./support/printing";
import { product, supplier } from "./support/records";
import { openAs } from "./support/render-app";

const corrected = { ...confirmedBill, revision: 1, modifiedBillDate: "2026-12-28", grandTotal: "798" };
const version = {
  supplierInvoiceNumber: "AB/1207",
  supplierName: "Sample Distributors",
  supplierGstin: "24AAAAA0000A1Z5",
  supplierAddress: null,
  supplierStateCode: "24",
  notes: null,
  discountAmount: "0",
  taxableAmount: "10000",
  cgstAmount: "600",
  sgstAmount: "600",
  igstAmount: "0",
  roundOff: "0",
  grandTotal: "11200",
  items: [{ ...billItem, quantity: "100", unitPrice: "100", lineDiscountAmount: "0" }],
};
/** The example of the business owner: 100 at 100 become 100 at 110, and 60 are sold. */
const correction = {
  id: "correction-1",
  revision: 1,
  purchaseNumber: "PUR/26-27/00001",
  billDate: "2026-12-19",
  modifiedBillDate: "2026-12-28",
  reason: "Wrong price",
  createdAt: "2026-12-28T10:00:00.000Z",
  createdById: "user-1",
  before: version,
  after: {
    ...version,
    ...{ taxableAmount: "11000", cgstAmount: "660", sgstAmount: "660", grandTotal: "12320" },
    items: [{ ...version.items[0], unitPrice: "110" }],
  },
  totalDifference: "1120" as string | undefined,
  costDifference: "1000" as string | undefined,
  stockAdjustment: "400" as string | undefined,
  ledgerEntryId: "entry-1",
  lines: [
    {
      purchaseItemId: "line-1",
      productId: "product-1",
      productName: "Latex gloves",
      unitSymbol: "box",
      batchNumber: "LOT-7",
      previousQuantity: "100",
      newQuantity: "100",
      remainingQuantity: "40",
      costDifference: "1000" as string | undefined,
      stockAdjustment: "400" as string | undefined,
      stockMovementId: "movement-1" as string | null,
    },
  ],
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
  "GET /purchase-bills/:id": () => ok(confirmedBill),
  "GET /purchase-bills/:id/corrections": () => ok([correction]),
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

  it("asks for a reason, sends what can change once, and stays with the same bill", async () => {
    let bill: object = confirmedBill;
    const { user, api, location } = await openAs(undefined, EDIT, {
      ...routes,
      "GET /purchase-bills/:id": () => ok(bill),
      "POST /purchase-bills/:id/amend": () => {
        bill = corrected;
        return ok(corrected, { message: "Purchase bill corrected" });
      },
    });
    expect(await screen.findByText(/Possible until 19 Jan 2027/)).toBeInTheDocument();
    // The identity of the bill is shown and cannot be changed.
    expect(screen.queryByRole("combobox", { name: /^Creditor/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New creditor" })).not.toBeInTheDocument();
    for (const [label, value] of [
      ["Creditor", "Sample Distributors"],
      ["Bill date", "2026-12-19"],
      ["Purchase date", "2026-12-20"],
    ] as const) {
      const locked = screen.getByLabelText(new RegExp(`^${label} ?\\*?$`));
      expect(locked).toHaveValue(value);
      expect(locked).toHaveAttribute("readonly");
    }
    const dialog = await change(user, "75");
    expect(dialog).toHaveTextContent("PUR/26-27/00001 keeps its number and dates");
    await user.click(within(dialog).getByRole("button", { name: "Correct bill" }));
    expect(await within(dialog).findByText("This field is required")).toBeInTheDocument();
    expect(api.to("POST /purchase-bills/bill-1/amend")).toHaveLength(0);

    await user.type(within(dialog).getByLabelText(/^Reason/), "Wrong price");
    await user.click(within(dialog).getByRole("button", { name: "Correct bill" }));
    await waitFor(() => expect(location()).toBe("/purchase-bills/bill-1"));
    const [request, ...more] = api.to("POST /purchase-bills/bill-1/amend");
    expect(more).toEqual([]);
    expect(request?.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f]{32}$/);
    const { items, ...sent } = request?.body as { items: object[] };
    expect(sent).toEqual({
      reason: "Wrong price",
      revision: 0,
      supplierInvoiceNumber: "AB/1207",
      invoiceDiscountAmount: "0",
      roundOff: "-0.2",
      notes: null,
    });
    expect(items).toEqual([
      expect.objectContaining({ productId: "product-1", quantity: "10", unitPrice: "75", discountAmount: "40" }),
    ]);
    expect(await screen.findByRole("heading", { name: "Correction history" })).toBeInTheDocument();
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

  it("says that somebody else corrected the bill meanwhile", async () => {
    const message = "The bill was corrected after you opened it. Load it again, and check it before you change it";
    const { user, location } = await openAs(undefined, EDIT, {
      ...routes,
      "POST /purchase-bills/:id/amend": () => fail(409, "PURCHASE_BILL_OUTDATED", message),
    });
    const dialog = await change(user, "75");
    await user.type(within(dialog).getByLabelText(/^Reason/), "Wrong price");
    await user.click(within(dialog).getByRole("button", { name: "Correct bill" }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(location()).toBe(EDIT);
  });

  it("does not take over a later version that was loaded behind the form", async () => {
    let bill: object = confirmedBill;
    const { user, api } = await openAs(undefined, EDIT, {
      ...routes,
      "GET /purchase-bills/:id": () => ok(bill),
      "POST /purchase-bills/:id/amend": () => {
        bill = corrected;
        return fail(409, "PURCHASE_BILL_OUTDATED", "The bill was corrected after you opened it");
      },
    });
    const send = async (dialog: HTMLElement) => {
      await user.type(within(dialog).getByLabelText(/^Reason/), "Wrong price");
      await user.click(within(dialog).getByRole("button", { name: "Correct bill" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    };
    await send(await change(user, "75"));
    await waitFor(() => expect(api.to("GET /purchase-bills/bill-1").length).toBeGreaterThan(1));
    await user.click(screen.getByRole("button", { name: "Save correction" }));
    await send(await screen.findByRole("dialog", { name: "Correct this confirmed bill?" }));
    const sent = api.to("POST /purchase-bills/bill-1/amend").map(({ body }) => (body as { revision: number }).revision);
    expect(sent).toEqual([0, 0]);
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

  describe("and its history", () => {
    const show = async (values: Partial<typeof correction>, bill: object = corrected) => {
      const view = await openAs(undefined, "/purchase-bills/bill-1", {
        ...routes,
        "GET /purchase-bills/:id": () => ok(bill),
        "GET /purchase-bills/:id/corrections": () => ok([{ ...correction, ...values }]),
      });
      return { ...view, region: await screen.findByRole("region", { name: "Correction 1" }) };
    };

    it("shows both dates, who and why, and what the bill said before and after", async () => {
      const { region } = await show({});
      const details = (label: string) => screen.getAllByText(label).map((term) => term.nextSibling?.textContent);
      expect(details("Bill date")).toEqual(["19 Dec 2026", "19 Dec 2026"]);
      expect(details("Modified bill date")).toEqual(["28 Dec 2026", "28 Dec 2026"]);
      expect(region).toHaveTextContent("Wrong price");
      expect(region).toHaveTextContent("₹1,120.00 more, in the creditor's ledger");
      const changed = within(within(region).getByRole("table", { name: "What correction 1 changed" }));
      const row = (name: RegExp) => changed.getByRole("row", { name });
      expect(row(/^Latex gloves/)).toHaveTextContent("100 box at ₹100.00");
      expect(row(/^Latex gloves/)).toHaveTextContent("100 box at ₹110.00");
      expect(row(/^Grand total/)).toHaveTextContent("₹11,200.00₹12,320.00");
      // What stayed the same is not listed.
      expect(changed.queryByRole("row", { name: /^Creditor/ })).not.toBeInTheDocument();
    });

    it("says how much went to the goods that were left, and what was only recorded", async () => {
      const { region } = await show({});
      const goods = within(region).getByRole("table", { name: "Goods of correction 1" });
      expect(within(goods).getByRole("row", { name: /Latex gloves/ })).toHaveTextContent("40₹1,000.00₹400.00");
      expect(region).toHaveTextContent("The stock is worth ₹400.00 more.");
      expect(region).toHaveTextContent("₹600.00 of the difference did not go to the stock");
    });

    it("names the batch that was taken off, not another one of the product", async () => {
      const [item] = version.items;
      const [a, b] = [
        { ...item!, batchNumber: "A" },
        { ...item!, batchNumber: "B", quantity: "5" },
      ];
      const { region } = await show({ before: { ...version, items: [a, b] }, after: { ...version, items: [b] } });
      const changed = within(region).getByRole("table", { name: "What correction 1 changed" });
      const row = within(changed).getByRole("row", { name: /Latex gloves/ });
      expect(row).toHaveTextContent("batch A");
      expect(row).toHaveTextContent("Taken off the bill");
      expect(row).not.toHaveTextContent("batch B");
    });

    it("says that nothing was posted if no goods were left", async () => {
      const lines = [{ ...correction.lines[0]!, remainingQuantity: "0", stockAdjustment: "0", stockMovementId: null }];
      const { region } = await show({ stockAdjustment: "0", lines });
      expect(region).toHaveTextContent(/Nothing of the difference of ₹1,000\.00 was posted to the stock/);
      expect(region).toHaveTextContent("because none of these goods were left");
      expect(region).toHaveTextContent("Earlier sales and their profit did not change");
    });

    it("has no amounts for users who may not see costs", async () => {
      const [line] = correction.lines;
      const { region } = await show(
        {
          ...{ before: undefined, after: undefined, totalDifference: undefined },
          ...{ costDifference: undefined, stockAdjustment: undefined },
          lines: [{ ...line!, costDifference: undefined, stockAdjustment: undefined }],
        },
        withoutAmounts(corrected),
      );
      expect(region).toHaveTextContent("Wrong price");
      expect(region).not.toHaveTextContent("₹");
    });

    it("is not asked for if the bill was never corrected", async () => {
      const { api } = await openAs(undefined, "/purchase-bills/bill-1", routes);
      expect(await screen.findByText("Bill date")).toBeInTheDocument();
      expect(screen.queryByText("Modified bill date")).not.toBeInTheDocument();
      expect(api.to("GET /purchase-bills/bill-1/corrections")).toHaveLength(0);
    });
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

    await user.click(screen.getByRole("combobox", { name: "Creditor" }));
    await user.click(await screen.findByRole("button", { name: "New creditor" }));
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
    const { user } = await openAs(without, "/purchase-bills/new", routes);
    await user.click(await screen.findByRole("combobox", { name: "Creditor" }));
    await screen.findAllByRole("option");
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
