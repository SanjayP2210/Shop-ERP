import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ok, permissionsOf } from "./support/api";
import { choose } from "./support/cash-bank";
import { openAs } from "./support/render-app";
import { customer } from "./support/records";

const noWarnings = { warnings: [] };

describe("customers", () => {
  const routes = {
    "GET /customers/:id": () => ok(customer),
    "PATCH /customers/:id": () => ok(customer, { message: "Debtor updated", meta: noWarnings }),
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
    expect(await screen.findByText("Debtor updated")).toBeInTheDocument();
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
    await screen.findByText("Debtor updated");
    expect(api.to("PATCH /customers/customer-1")[0]?.body).toEqual({ shippingAddresses: [ward] });
  });

  it("does not send the addresses when something else was changed", async () => {
    const { user, api } = await openAs(undefined, "/customers/customer-1/edit", routes);
    await user.type(await screen.findByLabelText("Email"), "store@example.test");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Debtor updated");
    expect(api.to("PATCH /customers/customer-1")[0]?.body).toEqual({ email: "store@example.test" });
  });

  it("changes the default address from the details page", async () => {
    const { user, api } = await openAs(undefined, "/customers/customer-1", routes);
    await user.click(await screen.findByRole("button", { name: "Make Ward 3 the default" }));
    await screen.findByText("Debtor updated");
    expect(api.to("PATCH /customers/customer-1")[0]?.body).toEqual({
      shippingAddresses: [
        { ...main, isDefault: false },
        { ...ward, isDefault: true },
      ],
    });
  });

  it("needs only a name, and has neither a code nor more than one field for D.L. numbers", async () => {
    const { user, api } = await openAs(undefined, "/customers/new", {
      ...routes,
      "POST /customers": () => ok(customer, { message: "Debtor created", meta: noWarnings }),
    });
    expect(await screen.findByRole("heading", { name: "Create debtor" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Debtor code|^Customer code/)).not.toBeInTheDocument();
    expect(screen.getAllByLabelText(/D\.L\./)).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Create debtor" }));
    expect(await screen.findByText("This field is required")).toBeInTheDocument();
    expect(api.to("POST /customers")).toHaveLength(0);
    await user.type(screen.getByLabelText(/^Debtor name/), "Example Clinic");
    await user.click(screen.getByRole("button", { name: "Create debtor" }));
    await screen.findByText("Debtor created");
    expect(api.to("POST /customers")[0]?.body).toEqual({ name: "Example Clinic", shippingAddresses: [] });
  });

  it("sends the tax and licence numbers in the form the API stores, and the type", async () => {
    const { user, api } = await openAs(undefined, "/customers/new", {
      ...routes,
      "POST /customers": () => ok(customer, { message: "Debtor created", meta: noWarnings }),
    });
    await user.type(await screen.findByLabelText(/^Debtor name/), "Example Clinic");
    const licences = screen.getByLabelText("D.L. number");
    await user.type(licences, "XX-YYY-20B-000000, XX-YYY-20B-000001,XX-YYY-20B-000000,");
    await user.type(screen.getByLabelText("PAN number"), "abcde1234");
    await user.type(screen.getByLabelText("Food licence number"), "123");
    await choose(user, "Debtors type", "Retailer");
    await user.click(screen.getByRole("button", { name: "Create debtor" }));
    expect(await screen.findByText("Enter 10 characters: 5 letters, 4 digits and a letter")).toBeInTheDocument();
    expect(screen.getByText("Enter 14 digits")).toBeInTheDocument();
    expect(api.to("POST /customers")).toHaveLength(0);

    await user.type(screen.getByLabelText("PAN number"), "f");
    await user.type(screen.getByLabelText("Food licence number"), "45678901234");
    await user.click(screen.getByRole("button", { name: "Create debtor" }));
    await screen.findByText("Debtor created");
    expect(api.to("POST /customers")[0]?.body).toEqual({
      name: "Example Clinic",
      drugLicenceNumbers: "XX-YYY-20B-000000,XX-YYY-20B-000001",
      pan: "ABCDE1234F",
      foodLicenceNumber: "12345678901234",
      tradeType: "RETAILER",
      shippingAddresses: [],
    });
  });

  it("shows the numbers and the type, and no code", async () => {
    const known = { ...customer, tradeType: "WHOLESALER", drugLicenceNumbers: "20B-1,21B-1", pan: "ABCDE1234F" };
    await openAs(undefined, "/customers/customer-1", { "GET /customers/:id": () => ok(known) });
    expect(await screen.findByText("20B-1, 21B-1")).toBeInTheDocument();
    expect(screen.getByText("Wholesaler · Hospital")).toBeInTheDocument();
    expect(screen.getByText("ABCDE1234F")).toBeInTheDocument();
    expect(screen.queryByText(/CUS-0001/)).not.toBeInTheDocument();
  });

  it("does not let staff deactivate or activate, as AD-31 says", async () => {
    await openAs(permissionsOf("STAFF"), "/customers/customer-1", routes);
    expect(await screen.findByRole("link", { name: "Edit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Deactivate" })).not.toBeInTheDocument();
  });
});
