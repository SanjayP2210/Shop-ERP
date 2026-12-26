import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { type Call, fail, ok, page, permissionsOf } from "./support/api";
import { confirmedSale, dispatch, partlyDispatchedSale, saleItem, TODAY } from "./support/sales";
import { openAs } from "./support/render-app";

const second = { ...saleItem, id: "sale-line-2", productName: "Face mask", productCode: "MSK-1", quantity: "5" };
const sale = {
  ...partlyDispatchedSale,
  items: [...partlyDispatchedSale.items, { ...second, dispatchableQuantity: "5" }],
};
const routes = {
  "GET /business/settings": () => ok({ timezone: "Asia/Kolkata", salesPricesIncludeTax: true }),
  "GET /business/members": () => page([]),
  "GET /customers": () => page([]),
  "GET /dispatches": () => page([dispatch]),
  "GET /dispatches/:id": () => ok(dispatch),
  "GET /sales": ({ query }: Call) => page(query.dispatchStatus === "PENDING" ? [confirmedSale] : []),
  "GET /sales/:id": () => ok(sale),
};

const openForm = (more: Parameters<typeof openAs>[2] = {}, permissions?: readonly string[]) =>
  openAs(permissions, "/dispatches/new?saleId=sale-1", { ...routes, ...more });

const line = (name: string) => screen.findByRole("listitem", { name });
const quantityOf = (container: HTMLElement) => within(container).getByLabelText(/^Send now/);
const review = (user: UserEvent) => user.click(screen.getByRole("button", { name: "Review dispatch" }));

describe("dispatch list", () => {
  it("shows the dispatches and filters them on the server", async () => {
    const { user, api } = await openAs(undefined, "/dispatches", routes);
    const row = await screen.findByRole("row", { name: /DSP\/26-27\/00001/ });
    expect(row).toHaveTextContent("Example Hospital");
    expect(row).toHaveTextContent("INV/26-27/00001");
    expect(row).toHaveTextContent("Active");
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Cancelled" }));
    await waitFor(() => expect(api.to("GET /dispatches").at(-1)?.query).toMatchObject({ status: "CANCELLED" }));
  });

  it("finds a bill with goods still in the shop", async () => {
    const { user, api, location } = await openAs(undefined, "/dispatches/new", routes);
    await user.click(await screen.findByRole("combobox", { name: /Sales bill/ }));
    await user.click(await screen.findByRole("option", { name: /INV\/26-27\/00001/ }));
    await waitFor(() => expect(location()).toBe("/dispatches/new?saleId=sale-1"));
    const statuses = api.to("GET /sales").map(({ query }) => [query.status, query.dispatchStatus]);
    expect(statuses).toEqual(
      expect.arrayContaining([
        ["CONFIRMED", "PENDING"],
        ["CONFIRMED", "PARTIALLY_DISPATCHED"],
      ]),
    );
  });
});

describe("new dispatch", () => {
  it("shows what is still to go and does not take more", async () => {
    const { user, api } = await openForm();
    const gloves = await line("Latex gloves");
    expect(gloves).toHaveTextContent("Billed10 box");
    expect(gloves).toHaveTextContent("Dispatched4 box");
    expect(gloves).toHaveTextContent("Still to go6 box");
    await review(user);
    expect(await screen.findByText("Enter the quantity of at least one product")).toBeInTheDocument();
    await user.type(quantityOf(gloves), "7");
    await review(user);
    expect(await within(gloves).findByText("At most 6 is still to be dispatched")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(api.to("POST /dispatches")).toHaveLength(0);
  });

  it("records a part of the bill after a review, and only the lines that have a quantity", async () => {
    const { user, api, location } = await openForm({ "POST /dispatches": () => ok(dispatch) });
    await user.type(quantityOf(await line("Latex gloves")), "4");
    await review(user);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Latex gloves4 box");
    expect(dialog).not.toHaveTextContent("Face mask");
    expect(api.to("POST /dispatches")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Record dispatch" }));
    await waitFor(() => expect(location()).toBe("/dispatches/dispatch-1"));
    const requests = api.to("POST /dispatches");
    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f]{32}$/);
    expect(requests[0]?.body).toEqual({
      saleId: "sale-1",
      dispatchDate: TODAY,
      items: [{ saleItemId: "sale-line-1", quantity: "4" }],
    });
  });

  it("cannot be sent twice while the request is on its way", async () => {
    const { user, api } = await openForm({ "POST /dispatches": () => new Promise<Response>(() => undefined) });
    await user.type(quantityOf(await line("Latex gloves")), "1");
    await review(user);
    const button = await screen.findByRole("button", { name: "Record dispatch" });
    await user.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    await user.click(button);
    expect(api.to("POST /dispatches")).toHaveLength(1);
  });

  it("fills in everything that is left", async () => {
    const { user } = await openForm();
    const gloves = await line("Latex gloves");
    await user.click(screen.getByRole("button", { name: "Send everything that is left" }));
    expect(quantityOf(gloves)).toHaveValue("6");
    expect(quantityOf(await line("Face mask"))).toHaveValue("5");
  });

  it("puts an error of the API at its line, and uses the same key when the same is sent again", async () => {
    const { user, api } = await openForm({
      "POST /dispatches": () =>
        fail(409, "DISPATCH_QUANTITY_EXCEEDED", "Somebody else dispatched it", [
          { field: "items.0.quantity", message: "Only 1 is left" },
        ]),
    });
    const gloves = await line("Latex gloves");
    const masks = await line("Face mask");
    await user.type(quantityOf(masks), "2");
    const record = async () => {
      await review(user);
      await user.click(await screen.findByRole("button", { name: "Record dispatch" }));
    };
    await record();
    // The first line of the request is the second of the form.
    expect(await within(masks).findByText(/Only 1 is left/)).toBeInTheDocument();
    expect(within(gloves).queryByText(/Only 1 is left/)).not.toBeInTheDocument();
    await record();
    await waitFor(() => expect(api.to("POST /dispatches")).toHaveLength(2));
    const [first, again] = api.to("POST /dispatches").map(({ headers }) => headers.get("Idempotency-Key"));
    expect(again).toBe(first);
  });

  it("warns that it may be recorded when no answer arrives", async () => {
    const { user } = await openForm({ "POST /dispatches": () => Promise.reject(new TypeError("Failed to fetch")) });
    await user.type(quantityOf(await line("Latex gloves")), "1");
    await review(user);
    await user.click(await screen.findByRole("button", { name: "Record dispatch" }));
    expect(await screen.findByText(/It may have been recorded all the same/)).toBeInTheDocument();
  });

  it("does not send a dispatch that is dated too far back for the user", async () => {
    const { user, api } = await openForm(
      { "GET /sales/:id": () => ok({ ...sale, invoiceDate: "2020-01-01" }) },
      permissionsOf("STAFF"),
    );
    await user.type(quantityOf(await line("Latex gloves")), "1");
    const date = screen.getByLabelText(/^Dispatch date/);
    await user.clear(date);
    await user.type(date, "2020-01-02");
    await review(user);
    expect(await screen.findByText(/cannot record a dispatch dated this far back/)).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(api.to("POST /dispatches")).toHaveLength(0);
  });

  it("has nothing to dispatch once all goods have left", async () => {
    await openForm({
      "GET /sales/:id": () => ok({ ...confirmedSale, items: [{ ...saleItem, dispatchedQuantity: "10" }] }),
    });
    expect(await screen.findByText("Nothing to dispatch")).toBeInTheDocument();
  });

  it("is refused without the permission to dispatch", async () => {
    await openForm({}, ["dispatches:view", "sales:view"]);
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
  });
});

describe("dispatch details", () => {
  it("cancels a dispatch with a reason", async () => {
    let saved: object = dispatch;
    const cancelled = { ...dispatch, status: "CANCELLED", cancellationReason: "Wrong courier" };
    const { user, api } = await openAs(undefined, "/dispatches/dispatch-1", {
      ...routes,
      "GET /dispatches/:id": () => ok(saved),
      "POST /dispatches/:id/cancel": () => ok((saved = cancelled), { message: "Dispatch cancelled" }),
    });
    await user.click(await screen.findByRole("button", { name: /Cancel dispatch/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Reason/), "Wrong courier");
    await user.click(within(dialog).getByRole("button", { name: "Cancel dispatch" }));
    expect(await screen.findByText(/This dispatch was cancelled/)).toBeInTheDocument();
    expect(api.to("POST /dispatches/dispatch-1/cancel")[0]?.body).toEqual({ reason: "Wrong courier" });
    expect(screen.queryByRole("button", { name: /Cancel dispatch/ })).not.toBeInTheDocument();
  });

  it("keeps the dialog with the reason of the API when it refuses", async () => {
    const { user } = await openAs(undefined, "/dispatches/dispatch-1", {
      ...routes,
      "POST /dispatches/:id/cancel": () => fail(409, "DISPATCH_HAS_RETURNS", "Goods of it came back"),
    });
    await user.click(await screen.findByRole("button", { name: /Cancel dispatch/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Reason/), "Wrong courier");
    await user.click(within(dialog).getByRole("button", { name: "Cancel dispatch" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Goods of it came back");
  });

  it("offers staff no cancellation", async () => {
    await openAs(permissionsOf("STAFF"), "/dispatches/dispatch-1", routes);
    await screen.findByRole("heading", { name: "DSP/26-27/00001" });
    expect(screen.queryByRole("button", { name: /Cancel dispatch/ })).not.toBeInTheDocument();
  });
});
