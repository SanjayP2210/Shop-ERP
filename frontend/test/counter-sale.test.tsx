import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, type Mock } from "vitest";
import { fail, ok, page, permissionsOf } from "./support/api";
import { profile, settings } from "./support/business";
import { stock } from "./support/documents";
import { paper, stubPrint } from "./support/printing";
import { customer, product } from "./support/records";
import { openAs } from "./support/render-app";
import { TODAY, confirmedSale, draftSale, saleItem } from "./support/sales";

const mask = {
  ...product,
  id: "product-2",
  productCode: "MSK-1",
  name: "Face mask",
  sellingPrice: "118",
  gstRate: "18",
  mrp: null,
  trackBatches: false,
};
const routes = {
  "GET /business": () => ok(profile()),
  "GET /business/settings": () => ok(settings()),
  "GET /business/members": () => page([]),
  "GET /customers": () => page([]),
  "GET /customers/:id": () => ok({ ...customer, billingAddress: "1 Lane" }),
  "GET /products": () => page([mask]),
  "GET /inventory/stock-status": () => page([{ ...stock, productId: "product-2", batches: [], trackBatches: false }]),
  "GET /outstanding/customers/:id": () => ok({ balance: "0", dueAmount: "0", creditAmount: "0" }),
  "GET /sales/:id": () => ok(draftSale),
  "GET /sales-returns": () => page([]),
  "GET /dispatches": () => page([]),
  "GET /payment-allocations": () => ok([]),
};
const field = (container: HTMLElement, label: string) => within(container).getByLabelText(new RegExp(`^${label}`));
const addMask = async (user: UserEvent, quantity: string) => {
  await user.click(await screen.findByRole("combobox", { name: "Add product" }));
  await user.click(await screen.findByRole("option", { name: /Face mask/ }));
  const line = await screen.findByRole("listitem", { name: /Face mask/ });
  await user.type(field(line, "Quantity"), quantity);
  return line;
};
/** Everything that a counter sale needs of its customer. */
const enter = async (user: UserEvent, name: string) => {
  await user.type(await screen.findByLabelText(/^Customer name/), name);
  await user.type(screen.getByLabelText(/^Mobile number/), "9876543210");
  await user.type(screen.getByLabelText(/^Address/), "12 Station Road");
};
const save = (user: UserEvent) => user.click(screen.getByRole("button", { name: /^Save/ }));

describe("counter sale", () => {
  it("needs the name, mobile number and address but no GSTIN, and sends the debtor with the sale", async () => {
    const { user, api, location } = await openAs(permissionsOf("BUSINESS_ADMIN"), "/counter-sale", {
      ...routes,
      "POST /sales/counter": () => ok(draftSale, { message: "Counter sale created", meta: { warnings: [] } }),
    });
    expect(await screen.findByRole("heading", { name: "Counter sale" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/GSTIN/)).not.toBeInTheDocument();
    await addMask(user, "2");
    expect(await screen.findByText("Grand total")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Total" })).toHaveTextContent("CGST₹18.00SGST₹18.00");
    await save(user);
    expect(await screen.findAllByText("This field is required")).toHaveLength(3);
    await user.type(screen.getByLabelText(/^Customer name/), "Ravi Patel");
    await user.type(screen.getByLabelText(/^Address/), "12 Station Road");
    await save(user);
    await waitFor(() => expect(screen.getAllByText("This field is required")).toHaveLength(1));
    expect(screen.getByLabelText(/^Mobile number/)).toHaveAttribute("aria-invalid", "true");
    expect(api.to("POST /sales/counter")).toHaveLength(0);
    await user.type(screen.getByLabelText(/^Mobile number/), "98765 43210");
    await save(user);
    await waitFor(() => expect(location()).toBe("/sales-bills/sale-1"));
    const [request] = api.to("POST /sales/counter");
    expect(request?.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f]{32}$/);
    expect(request?.body).toEqual({
      customer: { name: "Ravi Patel", phone: "9876543210", billingAddress: "12 Station Road" },
      invoiceDate: TODAY,
      invoiceDiscountAmount: "0",
      items: [{ productId: "product-2", batchId: null, quantity: "2", unitPrice: "118", discountAmount: "0" }],
    });
    expect(api.to("POST /sales")).toHaveLength(0);
  });

  it("refuses a number that is no Indian mobile number", async () => {
    const { user, api } = await openAs(undefined, "/counter-sale", routes);
    await addMask(user, "1");
    await enter(user, "Ravi Patel");
    await user.clear(screen.getByLabelText(/^Mobile number/));
    await user.type(screen.getByLabelText(/^Mobile number/), "000000");
    await save(user);
    expect(await screen.findByText("Enter a 10-digit mobile number")).toBeInTheDocument();
    expect(api.to("POST /sales/counter")).toHaveLength(0);
  });

  it("offers a debtor who has the mobile number already", async () => {
    const { user, api } = await openAs(undefined, "/counter-sale", {
      ...routes,
      "GET /customers": ({ query }) => page(query.search === "9800000001" || !query.search ? [customer] : []),
      "POST /sales/counter": () => ok(draftSale, { message: "Counter sale created", meta: { warnings: [] } }),
    });
    await addMask(user, "1");
    // The country code does not matter, whichever way the number was saved.
    await user.type(screen.getByLabelText(/^Mobile number/), "+91 98000 00001");
    await user.click(await screen.findByRole("button", { name: "Use Example Hospital · 9800000001 · Ahmedabad" }));
    expect(await screen.findByRole("combobox", { name: "Debtor: Example Hospital" })).toBeInTheDocument();
    await save(user);
    await waitFor(() => expect(api.to("POST /sales/counter")).toHaveLength(1));
    expect(api.to("POST /sales/counter")[0]?.body).toMatchObject({ customerId: "customer-1" });
    expect(api.to("POST /sales/counter")[0]?.body).not.toHaveProperty("customer");
    expect(api.to("POST /sales")).toHaveLength(0);
  });

  it("saves for an existing debtor although a mobile number was half typed for a new one", async () => {
    const { user, api } = await openAs(undefined, "/counter-sale", {
      ...routes,
      "GET /customers": () => page([customer]),
      "POST /sales/counter": () => ok(draftSale, { message: "Counter sale created", meta: { warnings: [] } }),
    });
    await addMask(user, "1");
    await user.type(screen.getByLabelText(/^Mobile number/), "98");
    await user.click(screen.getByRole("button", { name: "Existing debtor" }));
    await user.click(await screen.findByRole("combobox", { name: "Debtor" }));
    await user.click(await screen.findByRole("option", { name: /Example Hospital/ }));
    await save(user);
    await waitFor(() => expect(api.to("POST /sales/counter")).toHaveLength(1));
  });

  it("does not save a chosen debtor without a mobile number or address", async () => {
    const bare = { ...customer, phone: null, city: null };
    const { user, api } = await openAs(undefined, "/counter-sale", {
      ...routes,
      "GET /customers": () => page([bare]),
      "GET /customers/:id": () => ok(bare),
    });
    await user.click(await screen.findByRole("button", { name: "Existing debtor" }));
    await user.click(await screen.findByRole("combobox", { name: "Debtor" }));
    await user.click(await screen.findByRole("option", { name: /Example Hospital/ }));
    expect(await screen.findByText(/needs the mobile number and address of the debtor/)).toBeInTheDocument();
    await addMask(user, "1");
    await save(user);
    expect(api.calls.filter(({ method, path }) => method === "POST" && path.startsWith("/sales"))).toEqual([]);
  });

  it("offers a debtor of the same name, but not one whose name only contains it", async () => {
    const other = { ...customer, id: "customer-2", name: "Example Hospital Annex" };
    const { user } = await openAs(undefined, "/counter-sale", {
      ...routes,
      "GET /customers": () => page([customer, other]),
    });
    await user.type(await screen.findByLabelText(/^Customer name/), "example hospital");
    expect(await screen.findByRole("button", { name: /^Use Example Hospital · / })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Annex/ })).not.toBeInTheDocument();
  });

  it("shows what the API refuses at the field of the debtor", async () => {
    const message = "This debtor exists already, but is inactive. Activate it first";
    const { user, location } = await openAs(undefined, "/counter-sale", {
      ...routes,
      "POST /sales/counter": () => fail(409, "CUSTOMER_INACTIVE", message, [{ field: "customer.name", message }]),
    });
    await addMask(user, "1");
    await enter(user, "Gone Away");
    await save(user);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Customer name/)).toHaveValue("Gone Away");
    expect(location()).toBe("/counter-sale");
  });

  it("is in the menu of staff, and closed without the permission to add debtors", async () => {
    await openAs(permissionsOf("STAFF"), "/counter-sale", routes);
    expect(await screen.findByRole("link", { name: "Counter sale" })).toHaveAttribute("href", "/counter-sale");
  });

  it("is refused without the permission to add debtors", async () => {
    await openAs(["sales:create", "customers:view", "products:view"], "/counter-sale", routes);
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
  });
});

describe("the GST rate of a sales line", () => {
  const created = {
    ...routes,
    "GET /customers": () => page([customer]),
    "POST /sales": () => ok(draftSale, { message: "Sale created" }),
  };
  const choose = async (user: UserEvent) => {
    await user.click(await screen.findByRole("combobox", { name: "Debtor" }));
    await user.click(await screen.findByRole("option", { name: /Example Hospital/ }));
  };

  it("starts with that of the product, and is sent only when it was changed", async () => {
    const { user, api } = await openAs(undefined, "/sales-bills/new", created);
    await choose(user);
    const line = await addMask(user, "1");
    expect(field(line, "Price")).toHaveValue("118");
    expect(field(line, "GST rate")).toHaveValue("18");
    const total = screen.getByRole("region", { name: "Total" });
    await waitFor(() => expect(total).toHaveTextContent("Taxable amount₹100.00"));

    await user.clear(field(line, "GST rate"));
    await user.type(field(line, "GST rate"), "101");
    await save(user);
    expect(await within(line).findByText(/Enter a rate from 0 to 100/)).toBeInTheDocument();
    expect(api.to("POST /sales")).toHaveLength(0);
    await user.clear(field(line, "GST rate"));
    await user.type(field(line, "GST rate"), "5");
    // 118 including 5%: 2.81 of each tax.
    await waitFor(() => expect(total).toHaveTextContent("Taxable amount₹112.38CGST₹2.81SGST₹2.81"));
    await save(user);
    await waitFor(() => expect(api.to("POST /sales")).toHaveLength(1));
    expect(api.to("POST /sales")[0]?.body).toMatchObject({ items: [{ productId: "product-2", gstRate: "5" }] });
  });

  it("cannot be changed by staff", async () => {
    const { user, api } = await openAs(permissionsOf("STAFF"), "/sales-bills/new", created);
    await choose(user);
    const line = await addMask(user, "1");
    expect(field(line, "GST rate")).toHaveAttribute("readonly");
    await save(user);
    await waitFor(() => expect(api.to("POST /sales")).toHaveLength(1));
    expect((api.to("POST /sales")[0]?.body as { items: object[] }).items[0]).not.toHaveProperty("gstRate");
  });

  it("is sent again for a line that was saved with another rate", async () => {
    const sale = { ...draftSale, items: [{ ...saleItem, gstRate: "5", listGstRate: "12" }] };
    const { user, api } = await openAs(undefined, "/sales-bills/sale-1/edit", {
      ...created,
      "GET /sales/:id": () => ok(sale),
      "GET /inventory/batches": () => page([]),
      "GET /inventory/batches/:id": () => fail(404, "BATCH_NOT_FOUND", "Batch not found"),
      "PATCH /sales/:id": () => ok(sale, { message: "Sale updated" }),
    });
    const line = await screen.findByRole("listitem", { name: /Latex gloves/ });
    await user.clear(field(line, "Quantity"));
    await user.type(field(line, "Quantity"), "8");
    await save(user);
    await waitFor(() => expect(api.to("PATCH /sales/sale-1")).toHaveLength(1));
    expect(api.to("PATCH /sales/sale-1")[0]?.body).toMatchObject({ items: [{ quantity: "8", gstRate: "5" }] });
    expect(api.to("PATCH /sales/sale-1")[0]?.body).not.toHaveProperty("customer");
  });
});

describe("a sales line without GST", () => {
  const free = { ...mask, gstRate: "0", gstTreatment: null as string | null };
  const open = async (product: object, permissions?: Parameters<typeof openAs>[0]) => {
    const view = await openAs(permissions, "/sales-bills/new", {
      ...routes,
      "GET /customers": () => page([customer]),
      "GET /products": () => page([product]),
      "POST /sales": () => ok(draftSale, { message: "Sale created" }),
    });
    await view.user.click(await screen.findByRole("combobox", { name: "Debtor" }));
    await view.user.click(await screen.findByRole("option", { name: /Example Hospital/ }));
    return { ...view, line: await addMask(view.user, "1") };
  };
  const sentLine = async (api: Awaited<ReturnType<typeof open>>["api"]) => {
    await waitFor(() => expect(api.to("POST /sales")).toHaveLength(1));
    return (api.to("POST /sales")[0]?.body as { items: object[] }).items[0];
  };

  it("asks for the reason if the product does not say it, and never assumes one", async () => {
    const { user, api, line } = await open(free);
    const reason = within(line).getByRole("combobox", { name: "Reason for no GST" });
    expect(reason).toHaveTextContent("Not known yet");
    await user.click(reason);
    await user.click(await screen.findByRole("option", { name: "Nil-rated" }));
    await save(user);
    expect(await sentLine(api)).toMatchObject({ gstTreatment: "NIL_RATED" });
  });

  it("can be saved as a draft without the reason", async () => {
    const { user, api } = await open(free);
    await save(user);
    expect(await sentLine(api)).not.toHaveProperty("gstTreatment");
  });

  it("shows what the product says instead of asking, and asks for none with a rate", async () => {
    const { user, line } = await open({ ...free, gstTreatment: "EXEMPT" });
    expect(line).toHaveTextContent("No GST: Exempt");
    expect(within(line).queryByRole("combobox", { name: "Reason for no GST" })).not.toBeInTheDocument();
    await user.clear(field(line, "GST rate"));
    await user.type(field(line, "GST rate"), "5");
    expect(line).not.toHaveTextContent("No GST");
  });

  it("is explained to staff, who may not say it", async () => {
    const { line } = await open(free, permissionsOf("STAFF"));
    expect(within(line).getByRole("combobox", { name: "Reason for no GST" })).toBeDisabled();
    expect(line).toHaveTextContent("An owner or admin has to say it");
  });
});

describe("printing a sales bill", () => {
  let print: Mock;
  beforeEach(() => {
    print = stubPrint();
  });

  it("prints the form of a counter sale, which is no invoice yet", async () => {
    const { user } = await openAs(undefined, "/counter-sale", routes);
    await enter(user, "Ravi Patel");
    await addMask(user, "2");
    await user.click(screen.getByRole("button", { name: "Print" }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const { bill, line } = await paper();
    expect(line(/Face mask/)).toHaveTextContent("2 box₹118.00₹200.0018%₹36.00₹236.00");
    for (const text of ["Ravi Patel", "GSTIN 24AAAAA0000A1Z5", "Not an invoice", "Grand total₹236.00"]) {
      expect(bill).toHaveTextContent(text);
    }
  });

  it("leads from a confirmed bill to its invoice, and not to the plain print", async () => {
    await openAs(undefined, "/sales-bills/sale-1", { ...routes, "GET /sales/:id": () => ok(confirmedSale) });
    const link = await screen.findByRole("link", { name: "Print invoice" });
    expect(link).toHaveAttribute("href", "/sales-bills/sale-1/invoice");
    expect(screen.queryByRole("button", { name: "Print" })).not.toBeInTheDocument();
  });

  it.each([
    ["draft", { ...confirmedSale, status: "DRAFT", invoiceNumber: null }, /Draft\. Not an invoice/],
    ["cancelled bill", { ...confirmedSale, status: "CANCELLED" }, /Cancelled\. Nothing is owed/],
  ])("prints a %s as the API has it, and says what it is", async (_what, sale, notice) => {
    const { user } = await openAs(undefined, "/sales-bills/sale-1", { ...routes, "GET /sales/:id": () => ok(sale) });
    expect(screen.queryByRole("link", { name: "Print invoice" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Print" }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const { bill, line } = await paper();
    expect(line(/Latex gloves/)).toHaveTextContent("₹2,580.3612%₹309.64₹2,890.00");
    for (const text of ["First Shop", "Example Hospital", "Gujarat (24)", "Prices include GST.", notice]) {
      expect(bill).toHaveTextContent(text);
    }
  });

  it("asks staff to save first, because their role does not show whether prices include GST", async () => {
    const { user } = await openAs(permissionsOf("STAFF"), "/counter-sale", routes);
    await enter(user, "Ravi Patel");
    await addMask(user, "2");
    await user.click(screen.getByRole("button", { name: "Print" }));
    expect(await screen.findByText(/Save it as a draft, and print it then/)).toBeInTheDocument();
    expect(print).not.toHaveBeenCalled();
  });
});
