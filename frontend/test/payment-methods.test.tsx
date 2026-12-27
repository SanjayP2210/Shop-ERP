import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, ok } from "./support/api";
import { paymentMethod, businessRoutes as routes } from "./support/business";
import { choose } from "./support/cash-bank";
import { openAs } from "./support/render-app";

const PATH = "/payment-methods";

describe("payment methods", () => {
  it("lists the methods with their kind, and searches them", async () => {
    const { user } = await openAs(undefined, PATH, routes);
    expect(await screen.findByRole("row", { name: /NEFT/ })).toHaveTextContent("Bank transfer");
    expect(screen.getByRole("row", { name: /Old wallet/ })).toHaveTextContent("Inactive");
    await user.type(screen.getByRole("searchbox"), "neft");
    await waitFor(() => expect(screen.queryByText("Old wallet")).not.toBeInTheDocument());
    expect(screen.getByRole("row", { name: /NEFT/ })).toBeInTheDocument();
  });

  it("adds a method with its kind", async () => {
    const { user, api } = await openAs(undefined, PATH, {
      ...routes,
      "POST /payment-methods": () => ok(paymentMethod({ id: "card" }), { message: "Payment method created" }),
    });
    await user.click(await screen.findByRole("button", { name: "Add payment method" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Default accounts");
    await user.type(within(dialog).getByLabelText(/^Name/), "Card");
    await user.click(within(dialog).getByRole("button", { name: "Add payment method" }));
    expect(await within(dialog).findByText("Choose the kind")).toBeInTheDocument();
    expect(api.to("POST /payment-methods")).toHaveLength(0);
    await choose(user, /^Kind/, "Other");
    await user.click(within(dialog).getByRole("button", { name: "Add payment method" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.to("POST /payment-methods")[0]?.body).toEqual({ name: "Card", kind: "OTHER" });
  });

  it("shows why a used method cannot be renamed", async () => {
    const message = "Payments or expenses use this method, so its name is part of them";
    const { user, api } = await openAs(undefined, PATH, {
      ...routes,
      "PATCH /payment-methods/:id": () => fail(409, "PAYMENT_METHOD_USED", message, [{ field: "name", message }]),
    });
    await user.click(await screen.findByRole("button", { name: "Actions for Cash" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Kind")).toBeDisabled();
    const name = within(dialog).getByLabelText(/^Name/);
    await user.clear(name);
    await user.type(name, "Till");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await within(dialog).findByText(message)).toBeInTheDocument();
    expect(name).toHaveValue("Till");
    expect(api.to("PATCH /payment-methods/cash")[0]?.body).toEqual({ name: "Till" });
  });

  it("asks before deactivating", async () => {
    const { user, api } = await openAs(undefined, PATH, {
      ...routes,
      "POST /payment-methods/:id/deactivate": () => ok(paymentMethod({ status: "INACTIVE" })),
    });
    await user.click(await screen.findByRole("button", { name: "Actions for Cash" }));
    await user.click(await screen.findByRole("menuitem", { name: "Deactivate" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Deactivate Cash?" });
    expect(api.to("POST /payment-methods/cash/deactivate")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Deactivate payment method" }));
    await waitFor(() => expect(api.to("POST /payment-methods/cash/deactivate")).toHaveLength(1));
  });

  it("offers a user who may only look nothing to change", async () => {
    await openAs(["settings:view"], PATH, routes);
    expect(await screen.findByRole("row", { name: /NEFT/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Actions for|Add payment method/ })).not.toBeInTheDocument();
  });
});
