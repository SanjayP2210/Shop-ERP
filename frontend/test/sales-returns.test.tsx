import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fail, ok, page, permissionsOf } from "./support/api";
import { confirmedSale, creditNote, draftSalesReturn, saleItem, TODAY } from "./support/sales";
import { openAs } from "./support/render-app";

const sale = { ...confirmedSale, dispatchStatus: "FULLY_DISPATCHED", items: [{ ...saleItem, returnedQuantity: "2" }] };
const routes = {
  "GET /business/settings": () => ok({ timezone: "Asia/Kolkata", salesPricesIncludeTax: true }),
  "GET /business/members": () => page([]),
  "GET /customers": () => page([]),
  "GET /sales": () => page([confirmedSale]),
  "GET /sales/:id": () => ok(sale),
  "GET /sales-returns": () => page([creditNote]),
  "GET /sales-returns/:id": () => ok(draftSalesReturn),
};

const openForm = (more: Parameters<typeof openAs>[2] = {}) =>
  openAs(undefined, "/sales-returns/new?saleId=sale-1", { ...routes, ...more });
const gloves = () => screen.findByRole("listitem", { name: "Latex gloves" });
const field = (container: HTMLElement, label: string) => within(container).getByLabelText(new RegExp(`^${label}`));
const save = (user: UserEvent) => user.click(screen.getByRole("button", { name: "Save as draft" }));

describe("sales return list", () => {
  it("shows the credit notes with their bill and amount", async () => {
    await openAs(undefined, "/sales-returns", routes);
    const row = await screen.findByRole("row", { name: /Example Hospital/ });
    for (const text of ["CRN/26-27/00001", "INV/26-27/00001", "₹578.00", "Confirmed"]) {
      expect(row).toHaveTextContent(text);
    }
  });

  it("is refused to staff", async () => {
    await openAs(permissionsOf("STAFF"), "/sales-returns", routes);
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
  });
});

describe("new sales return", () => {
  it("starts from a confirmed bill", async () => {
    const { user, location } = await openAs(undefined, "/sales-returns/new", routes);
    await user.click(await screen.findByRole("combobox", { name: /Sales bill/ }));
    await user.click(await screen.findByRole("option", { name: /INV\/26-27\/00001/ }));
    await waitFor(() => expect(location()).toBe("/sales-returns/new?saleId=sale-1"));
  });

  it("does not take more than can come back over all conditions", async () => {
    const { user, api } = await openForm();
    const line = await gloves();
    expect(line).toHaveTextContent("At most 8 box can come back");
    await user.type(field(line, "Sellable"), "5");
    await user.type(field(line, "Damaged"), "4");
    await user.type(screen.getByLabelText(/^Reason/), "Wrong size");
    await save(user);
    expect(await within(line).findByText("At most 8 can come back in all")).toBeInTheDocument();
    expect(api.to("POST /sales-returns")).toHaveLength(0);
  });

  it("sends one line for each condition and previews the credit", async () => {
    const { user, api, location } = await openForm({ "POST /sales-returns": () => ok(draftSalesReturn) });
    const line = await gloves();
    await user.type(field(line, "Sellable"), "2");
    await user.type(field(line, "Damaged"), "1");
    // 3 more of 10 boxes, after the 2 that were returned. Each tax is rounded on all that came back, as by the API.
    expect(line).toHaveTextContent("Credit ₹867.01 with GST");
    await user.type(screen.getByLabelText(/^Reason/), "Wrong size");
    await save(user);
    await waitFor(() => expect(location()).toBe("/sales-returns/sales-return-1"));
    expect(api.to("POST /sales-returns")[0]?.body).toEqual({
      saleId: "sale-1",
      returnDate: TODAY,
      reason: "Wrong size",
      items: [
        { saleItemId: "sale-line-1", quantity: "2", disposition: "SELLABLE" },
        { saleItemId: "sale-line-1", quantity: "1", disposition: "DAMAGED" },
      ],
    });
  });

  it("does not let goods of an expired batch be sellable", async () => {
    await openForm({
      "GET /sales/:id": () => ok({ ...confirmedSale, items: [{ ...saleItem, expiryDate: "2020-01-31" }] }),
    });
    const line = await gloves();
    expect(field(line, "Sellable")).toHaveAttribute("readonly");
    expect(field(line, "Expired")).not.toHaveAttribute("readonly");
    expect(line).toHaveTextContent("The batch has expired");
  });

  it("puts an error of the API at the field of its condition", async () => {
    const { user } = await openForm({
      "POST /sales-returns": () =>
        fail(409, "RETURN_QUANTITY_EXCEEDED", "Too much", [{ field: "items.0.quantity", message: "Only 1 is left" }]),
    });
    const line = await gloves();
    await user.type(field(line, "Damaged"), "2");
    await user.type(screen.getByLabelText(/^Reason/), "Torn");
    await save(user);
    await waitFor(() => expect(field(line, "Damaged")).toHaveAccessibleDescription(/Only 1 is left/));
  });
});

describe("sales return details", () => {
  it("confirms a draft once and shows the credit note", async () => {
    let saved: object = draftSalesReturn;
    const { user, api } = await openAs(undefined, "/sales-returns/sales-return-1", {
      ...routes,
      "GET /sales-returns/:id": () => ok(saved),
      "POST /sales-returns/:id/confirm": () => ok((saved = creditNote), { message: "Sales return confirmed" }),
    });
    await user.click(await screen.findByRole("button", { name: "Confirm" }));
    await user.click(await screen.findByRole("button", { name: "Confirm sales return" }));
    expect(await screen.findByRole("heading", { name: "CRN/26-27/00001" })).toBeInTheDocument();
    const requests = api.to("POST /sales-returns/sales-return-1/confirm");
    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f]{32}$/);
    expect(requests[0]?.body).toBeUndefined();
    expect(screen.getByRole("link", { name: "INV/26-27/00001" })).toHaveAttribute("href", "/sales-bills/sale-1");
    expect(screen.getByRole("link", { name: /Customer ledger/ })).toHaveAttribute(
      "href",
      "/customer-ledger?customerId=customer-1",
    );
    expect(screen.getByText("Set off against this bill").parentElement).toHaveTextContent("₹578.00");
    expect(screen.getByText(/No money was paid out/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Confirm|Delete|Cancel/ })).not.toBeInTheDocument();
  });

  it("asks to check a draft that was changed meanwhile", async () => {
    let saved = draftSalesReturn;
    const { user, api } = await openAs(undefined, "/sales-returns/sales-return-1", {
      ...routes,
      "GET /sales-returns/:id": () => ok(saved),
    });
    await screen.findByRole("button", { name: "Confirm" });
    saved = { ...draftSalesReturn, updatedAt: "2026-12-20T12:00:00.000Z" };
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText(/was changed after you opened it/)).toBeInTheDocument();
    expect(api.to("POST /sales-returns/sales-return-1/confirm")).toHaveLength(0);
  });

  it("offers only what the permissions allow", async () => {
    await openAs(["sales-returns:view"], "/sales-returns/sales-return-1", routes);
    await screen.findByRole("heading", { name: "Draft sales return" });
    expect(screen.queryByRole("button", { name: /Confirm|Delete/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Edit|Customer ledger|INV/ })).not.toBeInTheDocument();
  });
});
