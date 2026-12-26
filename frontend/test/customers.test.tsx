import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ok, permissionsOf } from "./support/api";
import { openAs } from "./support/render-app";
import { customer } from "./support/records";

const noWarnings = { warnings: [] };

describe("customers", () => {
  const routes = {
    "GET /customers/:id": () => ok(customer),
    "PATCH /customers/:id": () => ok(customer, { message: "Customer updated", meta: noWarnings }),
  };
  const [main, ward] = customer.shippingAddresses;

  it("sends the whole list of addresses when one is added, with a single default", async () => {
    const { user, api } = await openAs(undefined, "/customers/customer-1/edit", routes);
    await user.click(await screen.findByRole("button", { name: "Add address" }));
    const added = screen.getByRole("listitem", { name: "Address 3" });
    await user.type(within(added).getByLabelText(/^Label/), "Annex");
    await user.type(within(added).getByLabelText(/^Address/), "3 Example Road");
    await user.click(within(added).getByRole("combobox", { name: "State" }));
    await user.click(await screen.findByRole("option", { name: "Maharashtra (27)" }));
    await user.click(within(added).getByRole("checkbox", { name: "Default address" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Customer updated")).toBeInTheDocument();
    expect(api.to("PATCH /customers/customer-1")[0]?.body).toEqual({
      shippingAddresses: [
        { ...main, isDefault: false },
        ward,
        { label: "Annex", address: "3 Example Road", stateCode: "27", isDefault: true },
      ],
    });
  });

  it("leaves a removed address out of the list", async () => {
    const { user, api } = await openAs(undefined, "/customers/customer-1/edit", routes);
    await user.click(await screen.findByRole("button", { name: "Remove address 1" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Customer updated");
    expect(api.to("PATCH /customers/customer-1")[0]?.body).toEqual({ shippingAddresses: [ward] });
  });

  it("does not send the addresses when something else was changed", async () => {
    const { user, api } = await openAs(undefined, "/customers/customer-1/edit", routes);
    await user.type(await screen.findByLabelText("Email"), "store@example.test");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Customer updated");
    expect(api.to("PATCH /customers/customer-1")[0]?.body).toEqual({ email: "store@example.test" });
  });

  it("changes the default address from the details page", async () => {
    const { user, api } = await openAs(undefined, "/customers/customer-1", routes);
    await user.click(await screen.findByRole("button", { name: "Make Ward 3 the default" }));
    await screen.findByText("Customer updated");
    expect(api.to("PATCH /customers/customer-1")[0]?.body).toEqual({
      shippingAddresses: [
        { ...main, isDefault: false },
        { ...ward, isDefault: true },
      ],
    });
  });

  it("requires a type", async () => {
    const { user, api } = await openAs(undefined, "/customers/new", {});
    await user.type(await screen.findByLabelText(/^Customer name/), "Example Clinic");
    await user.click(screen.getByRole("button", { name: "Add customer" }));
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: /^Type/ })).toHaveAccessibleDescription("Choose a type"),
    );
    expect(api.to("POST /customers")).toHaveLength(0);
  });

  it("does not let staff deactivate or activate, as AD-31 says", async () => {
    await openAs(permissionsOf("STAFF"), "/customers/customer-1", routes);
    expect(await screen.findByRole("link", { name: "Edit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Deactivate" })).not.toBeInTheDocument();
  });
});
