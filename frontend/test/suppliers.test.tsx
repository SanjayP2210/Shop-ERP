import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, ok, page, permissionsOf } from "./support/api";
import { choose } from "./support/cash-bank";
import { openAs } from "./support/render-app";
import { supplier } from "./support/records";

describe("suppliers", () => {
  it("adds a creditor without a code, in the form the API stores, and passes on its warnings", async () => {
    const { user, api, location } = await openAs(undefined, "/suppliers/new", {
      "POST /suppliers": () =>
        ok(supplier, {
          message: "Creditor created",
          meta: { warnings: [{ field: "name", message: "Another creditor has this name" }] },
        }),
      "GET /suppliers/:id": () => ok(supplier),
    });
    await user.type(await screen.findByLabelText(/^Creditor name/), "Sample Distributors");
    await user.type(screen.getByLabelText("Mobile number"), "98000 00001");
    await user.type(screen.getByLabelText("GSTIN"), "24aaaaa0000a1z5");
    await user.click(screen.getByRole("combobox", { name: "State" }));
    await user.type(await screen.findByPlaceholderText("Search…"), "guj");
    await user.click(screen.getByRole("option", { name: "Gujarat (24)" }));
    await choose(user, "Creditor type", "Wholesaler");
    await user.click(screen.getByRole("button", { name: "Create creditor" }));

    expect(await screen.findByText(/Another creditor has this name/)).toBeInTheDocument();
    expect(location()).toBe("/suppliers/supplier-1");
    expect(api.to("POST /suppliers")[0]?.body).toEqual({
      name: "Sample Distributors",
      tradeType: "WHOLESALER",
      phone: "9800000001",
      gstin: "24AAAAA0000A1Z5",
      stateCode: "24",
    });
  });

  it("shows a duplicate GSTIN at its field", async () => {
    const message = "Another creditor, possibly an inactive one, has this GSTIN";
    const { user } = await openAs(undefined, "/suppliers/supplier-1/edit", {
      "GET /suppliers/:id": () => ok(supplier),
      "PATCH /suppliers/:id": () => fail(409, "SUPPLIER_GSTIN_EXISTS", message, [{ field: "gstin", message }]),
    });
    await user.type(await screen.findByLabelText("GSTIN"), "24AAAAA0000A1Z5");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText("GSTIN")).toBeInvalid();
  });

  it("keeps the kind and the code of an earlier record, which are not in the form", async () => {
    const { user, api } = await openAs(undefined, "/suppliers/supplier-1/edit", {
      "GET /suppliers/:id": () => ok(supplier),
      "PATCH /suppliers/:id": () => ok(supplier, { message: "Creditor updated", meta: { warnings: [] } }),
    });
    await user.type(await screen.findByLabelText("City"), " West");
    expect(screen.queryByLabelText(/^Creditor code|^Supplier code/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Creditor updated");
    expect(api.to("PATCH /suppliers/supplier-1")[0]?.body).toEqual({ city: "Ahmedabad West" });
  });

  it("filters by type and state from the URL, and lets staff only look", async () => {
    const { api } = await openAs(permissionsOf("STAFF"), "/suppliers?tradeType=RETAILER&stateCode=24", {
      "GET /suppliers": () => page([supplier]),
    });
    expect(await screen.findByText("Sample Distributors")).toBeInTheDocument();
    expect(api.to("GET /suppliers")[0]?.query).toMatchObject({ tradeType: "RETAILER", stateCode: "24" });
    expect(screen.queryByRole("link", { name: "Create creditor" })).not.toBeInTheDocument();
  });

  it("says when a creditor does not exist", async () => {
    await openAs(undefined, "/suppliers/unknown", {
      "GET /suppliers/:id": () => fail(404, "SUPPLIER_NOT_FOUND", "Creditor not found"),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Creditor not found");
  });
});
