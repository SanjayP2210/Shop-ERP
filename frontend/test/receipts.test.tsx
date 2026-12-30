import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { allocation, moneyRoutes, outstanding, payment } from "./support/accounting";
import { fail, ok, page, permissionsOf } from "./support/api";
import { openAs } from "./support/render-app";

const NEW = "/customer-receipts/new?customerId=customer-1";
const STAFF = permissionsOf("STAFF");

const routes = {
  ...moneyRoutes,
  "POST /customer-receipts": () => ok(payment(), { message: "Receipt recorded" }),
  "GET /payments": () => page([payment()]),
  "GET /payments/:id": () => ok(payment({ allocations: [allocation()] })),
};

type User = Awaited<ReturnType<typeof openAs>>["user"];

async function choose(user: User, label: string, option: string) {
  await user.click(await screen.findByRole("combobox", { name: label }));
  await user.click(await screen.findByRole("option", { name: option }));
}

async function fill(user: User, amount = "1000", method = "UPI") {
  await user.type(await screen.findByLabelText(/^Amount/), amount);
  await choose(user, "Payment method", method);
}

async function record(user: User) {
  await user.click(screen.getByRole("button", { name: "Review receipt" }));
  await user.click(await screen.findByRole("button", { name: "Record receipt" }));
}

const posted = (api: Awaited<ReturnType<typeof openAs>>["api"]) => api.to("POST /customer-receipts");
const keyOf = (call: { headers: Headers } | undefined) => call?.headers.get("Idempotency-Key");

describe("receipt list", () => {
  it("shows the amounts of the API and filters on the server", async () => {
    const { user, api } = await openAs(undefined, "/customer-receipts", routes);
    const row = await screen.findByRole("row", { name: /Example Hospital/ });
    expect(row).toHaveTextContent("₹1,000.00");
    expect(row).toHaveTextContent("₹300.00");
    expect(api.to("GET /payments")[0]?.query).toMatchObject({ paymentType: "CUSTOMER_RECEIPT", sortOrder: "desc" });

    await user.type(screen.getByRole("searchbox"), "UTR1");
    // The search waits for a pause in typing, and would replace a filter that is chosen meanwhile.
    await waitFor(() => expect(api.to("GET /payments").at(-1)?.query).toMatchObject({ search: "UTR1" }));
    await choose(user, "Status", "Reversed");
    await waitFor(() =>
      expect(api.to("GET /payments").at(-1)?.query).toMatchObject({ search: "UTR1", status: "REVERSED" }),
    );
    expect(api.to("GET /payments").at(-1)?.query).not.toHaveProperty("order");
  });

  it("offers staff a new receipt but not the list", async () => {
    const { api } = await openAs(STAFF, "/customer-receipts", routes);
    expect(await screen.findByText("You can record a receipt")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New receipt" })).toHaveAttribute("href", "/customer-receipts/new");
    expect(api.to("GET /payments")).toHaveLength(0);
  });
});

describe("new receipt", () => {
  it("offers the active methods of the business and sends what was reviewed", async () => {
    const { user, api } = await openAs(undefined, NEW, routes);
    await user.click(await screen.findByRole("combobox", { name: "Payment method" }));
    expect(screen.queryByRole("option", { name: "Old wallet" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "UPI" }));
    await user.type(screen.getByLabelText(/^Amount/), "1000.50");
    await user.type(screen.getByLabelText("Reference number"), "UTR1");
    await user.type(await screen.findByLabelText("Allocate to Sales bill INV/26-27/00001"), "700.25");
    await user.click(screen.getByRole("button", { name: "Review receipt" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("₹300.25 is kept as an advance");
    expect(dialog).toHaveTextContent("does not collect or send money");
    expect(posted(api)).toHaveLength(0);

    await user.click(within(dialog).getByRole("button", { name: "Record receipt" }));
    expect(await screen.findByText("RCT/26-27/00001 is recorded")).toBeInTheDocument();
    expect(posted(api)[0]?.body).toEqual({
      customerId: "customer-1",
      amount: "1000.50",
      paymentDate: expect.any(String) as string,
      paymentMethodId: "upi",
      financialAccountId: "bank",
      referenceNumber: "UTR1",
      chequeDate: null,
      notes: null,
      allocations: [{ type: "SALE", id: "sale-1", amount: "700.25" }],
    });
    expect(keyOf(posted(api)[0])).toMatch(/^[0-9a-f]{32}$/);
  });

  it("refuses more than is outstanding or than was received", async () => {
    const { user, api } = await openAs(undefined, NEW, routes);
    await fill(user, "100");
    const input = await screen.findByLabelText("Allocate to Sales bill INV/26-27/00001");
    await user.type(input, "3000");
    expect(screen.getByText("Only ₹2,890.00 is outstanding")).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, "100.01");
    await user.click(screen.getByRole("button", { name: "Review receipt" }));
    expect(await screen.findByText("More is allocated than the ₹100.00 that there is")).toBeInTheDocument();
    expect(posted(api)).toHaveLength(0);
  });

  it("asks for the number and date of a cheque", async () => {
    const { user } = await openAs(undefined, NEW, routes);
    await fill(user, "100", "Cheque");
    await user.click(screen.getByRole("button", { name: "Review receipt" }));
    expect(await screen.findByText("Enter the number of the cheque")).toBeInTheDocument();
    expect(screen.getByText("Enter the date of the cheque")).toBeInTheDocument();
  });

  it("records nothing twice when the answer is lost", async () => {
    let attempts = 0;
    const { user, api } = await openAs(undefined, NEW, {
      ...routes,
      "POST /customer-receipts": () => {
        attempts += 1;
        if (attempts === 1) return fail(504, "GATEWAY_TIMEOUT", "No answer");
        if (attempts === 2) return fail(429, "RATE_LIMITED", "Too many requests");
        return ok(payment(), { message: "Receipt recorded" });
      },
    });
    await fill(user);
    await record(user);
    expect(await screen.findByText("This receipt may already be recorded")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Amount/)).toBeDisabled();
    expect(screen.getByRole("button", { name: "Review receipt" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: /^Customer/ })).toBeDisabled();
    expect(screen.getByRole("link", { name: "Look in the list" })).toHaveAttribute("target", "_blank");
    expect(posted(api)).toHaveLength(1);

    // A limit does not say that the first request failed.
    await user.click(screen.getByRole("button", { name: "Send the same receipt again" }));
    await waitFor(() => expect(posted(api)).toHaveLength(2));
    expect(screen.getByText("This receipt may already be recorded")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Send the same receipt again" }));
    expect(await screen.findByText("RCT/26-27/00001 is recorded")).toBeInTheDocument();
    const [first, second, third] = posted(api);
    expect(keyOf(second)).toBe(keyOf(first));
    expect(keyOf(third)).toBe(keyOf(first));
    expect(third?.body).toEqual(first?.body);
  });

  it("stays unclear while the first request is still being saved", async () => {
    let attempts = 0;
    const { user, api } = await openAs(undefined, NEW, {
      ...routes,
      "POST /customer-receipts": () => {
        attempts += 1;
        return attempts === 1
          ? fail(504, "GATEWAY_TIMEOUT", "No answer")
          : fail(409, "CONCURRENT_CHANGE", "Nothing was saved");
      },
    });
    await fill(user);
    await record(user);
    await user.click(await screen.findByRole("button", { name: "Send the same receipt again" }));
    await waitFor(() => expect(posted(api)).toHaveLength(2));
    expect(screen.getByText("This receipt may already be recorded")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Amount/)).toBeDisabled();

    await user.click(screen.getByRole("link", { name: "Dashboard" }));
    expect(await screen.findByText("Leave without knowing if it was saved?")).toBeInTheDocument();
  });

  it("changes an unclear request only after the user has checked", async () => {
    const { user, api } = await openAs(undefined, NEW, {
      ...routes,
      "POST /customer-receipts": () => fail(500, "INTERNAL_ERROR", "Something broke"),
    });
    await fill(user);
    await record(user);
    await user.click(await screen.findByRole("button", { name: "It was not recorded, change it" }));
    expect(screen.getByLabelText(/^Amount/)).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "It is not recorded" }));
    expect(screen.getByLabelText(/^Amount/)).toBeEnabled();
    expect(posted(api)).toHaveLength(1);
  });

  it("records a similar receipt only when the user says that it is another one", async () => {
    const { user, api } = await openAs(undefined, NEW, {
      ...routes,
      "POST /customer-receipts": ({ body }) =>
        (body as { confirmDuplicate?: boolean }).confirmDuplicate
          ? ok(payment())
          : fail(409, "POSSIBLE_DUPLICATE", "It looks the same"),
    });
    await fill(user);
    await record(user);
    expect(await screen.findByText("Is this another one?")).toBeInTheDocument();
    expect(posted(api)).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Record it as another one" }));
    expect(await screen.findByText("RCT/26-27/00001 is recorded")).toBeInTheDocument();
    expect(posted(api)[1]?.body).toMatchObject({ confirmDuplicate: true });
    expect(keyOf(posted(api)[1])).not.toBe(keyOf(posted(api)[0]));
  });

  it("lets staff record and allocate, without opening the receipt", async () => {
    const { user, api } = await openAs(STAFF, NEW, routes);
    await fill(user);
    await screen.findByLabelText("Allocate to Sales bill INV/26-27/00001");
    await record(user);
    await screen.findByText("RCT/26-27/00001 is recorded");
    expect(screen.queryByRole("link", { name: "Open the receipt" })).not.toBeInTheDocument();
    expect(within(screen.getByRole("main")).getByRole("link", { name: "Customer ledger" })).toBeInTheDocument();
    expect(api.to("GET /payments/receipt-1")).toHaveLength(0);
  });
});

describe("allocation that was already entered", () => {
  it("stays visible and removable when its document is no longer unpaid", async () => {
    let isSettled = false;
    const { user, api } = await openAs(undefined, NEW, {
      ...routes,
      "GET /outstanding/customers/:id": () => (isSettled ? outstanding({ documents: [] }) : outstanding()),
      "POST /customer-receipts": () => {
        isSettled = true;
        return fail(409, "ALLOCATION_TOO_HIGH", "More than is outstanding");
      },
    });
    await fill(user);
    await user.type(await screen.findByLabelText("Allocate to Sales bill INV/26-27/00001"), "100");
    await record(user);
    await user.click(await screen.findByRole("button", { name: "Remove Sales bill INV/26-27/00001" }));
    expect(screen.getByText("Nothing is outstanding.")).toBeInTheDocument();
    expect(posted(api)).toHaveLength(1);
  });
});

describe("receipt details", () => {
  it("shows the receipt and releases an allocation with a reason", async () => {
    const { user, api } = await openAs(undefined, "/payments/receipt-1", {
      ...routes,
      "POST /payment-allocations/:id/release": () => ok(allocation({ releasedAt: "2026-12-26T00:00:00.000Z" })),
    });
    await user.click(await screen.findByRole("button", { name: /^Release Advance RCT/ }));
    await user.click(screen.getByRole("button", { name: "Release" }));
    expect(await screen.findByText("This field is required")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Reason/), "Wrong bill");
    await user.click(screen.getByRole("button", { name: "Release" }));
    await waitFor(() =>
      expect(api.to("POST /payment-allocations/allocation-1/release")[0]?.body).toEqual({ reason: "Wrong bill" }),
    );
  });

  it("sends an allocation with a lost answer again, although it used up the advance", async () => {
    let attempts = 0;
    const { user, api } = await openAs(undefined, "/payments/receipt-1", {
      ...routes,
      "GET /payments/:id": () =>
        ok(payment(attempts > 0 ? { allocatedAmount: "1000.00", unallocatedAmount: "0.00" } : {})),
      "GET /outstanding/customers/:id": () => outstanding(),
      "POST /payment-allocations": () => {
        attempts += 1;
        return attempts === 1 ? fail(504, "GATEWAY_TIMEOUT", "No answer") : ok([allocation()]);
      },
    });
    await user.click(await screen.findByRole("button", { name: "Allocate advance" }));
    await user.click(await screen.findByRole("button", { name: "Fill in Sales bill INV/26-27/00001" }));
    await user.click(screen.getByRole("button", { name: "Allocate" }));
    await user.click(await screen.findByRole("button", { name: "Send again" }));
    await waitFor(() => expect(api.to("POST /payment-allocations")).toHaveLength(2));
    const [first, second] = api.to("POST /payment-allocations");
    expect(keyOf(second)).toBe(keyOf(first));
    expect(second?.body).toEqual(first?.body);
  });

  it("allocates the advance to an unpaid bill, and never more than is left", async () => {
    const { user, api } = await openAs(undefined, "/payments/receipt-1", {
      ...routes,
      "GET /outstanding/customers/:id": () => outstanding(),
      "POST /payment-allocations": () => ok([allocation()]),
    });
    await user.click(await screen.findByRole("button", { name: "Allocate advance" }));
    const input = await screen.findByLabelText("Allocate to Sales bill INV/26-27/00001");
    await user.type(input, "300.01");
    await user.click(screen.getByRole("button", { name: "Allocate" }));
    expect(await screen.findByText("More is allocated than the ₹300.00 that there is")).toBeInTheDocument();
    expect(api.to("POST /payment-allocations")).toHaveLength(0);
    await user.clear(input);
    await user.click(screen.getByRole("button", { name: "Fill in Sales bill INV/26-27/00001" }));
    expect(input).toHaveValue("300");
    await user.click(screen.getByRole("button", { name: "Allocate" }));
    await waitFor(() =>
      expect(api.to("POST /payment-allocations")[0]?.body).toEqual({
        partyKind: "customer",
        source: { type: "PAYMENT", id: "receipt-1" },
        targets: [{ type: "SALE", id: "sale-1", amount: "300" }],
      }),
    );
    expect(keyOf(api.to("POST /payment-allocations")[0])).toMatch(/^[0-9a-f]{32}$/);
  });

  it("reverses with a reason, and never with an edit", async () => {
    const { user, api } = await openAs(undefined, "/payments/receipt-1", {
      ...routes,
      "POST /payments/:id/reverse": () => ok(payment({ status: "REVERSED" })),
    });
    await user.click(await screen.findByRole("button", { name: "Reverse" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("unpaid again");
    expect(screen.queryByRole("button", { name: /Edit|Delete/ })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Reason/), "Cheque bounced");
    await user.click(screen.getByRole("button", { name: "Reverse receipt" }));
    await waitFor(() =>
      expect(api.to("POST /payments/receipt-1/reverse")[0]?.body).toEqual({ reason: "Cheque bounced" }),
    );
  });

  it("offers no action without its permission", async () => {
    await openAs(["payments:view"], "/payments/receipt-1", routes);
    await screen.findByRole("heading", { name: "RCT/26-27/00001" });
    expect(screen.queryByRole("button", { name: /Reverse|Allocate|Release/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Refund advance" })).not.toBeInTheDocument();
  });
});
