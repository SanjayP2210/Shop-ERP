import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, ok, page, permissionsOf } from "./support/api";
import { openAs } from "./support/render-app";
import { supplier } from "./support/records";

describe("suppliers", () => {
  it("adds a supplier without a code, in the form the API stores, and passes on its warnings", async () => {
    const { user, api, location } = await openAs(undefined, "/suppliers/new", {
      "POST /suppliers": () =>
        ok(supplier, {
          message: "Supplier created",
          meta: { warnings: [{ field: "name", message: "Another supplier has this name" }] },
        }),
      "GET /suppliers/:id": () => ok(supplier),
    });
    await user.type(await screen.findByLabelText(/^Supplier name/), "Sample Distributors");
    await user.type(screen.getByLabelText("Phone"), "98000 00001");
    await user.type(screen.getByLabelText("GSTIN"), "24aaaaa0000a1z5");
    await user.click(screen.getByRole("button", { name: "Add supplier" }));
    expect(await screen.findByText("Choose a state")).toBeInTheDocument();
    expect(api.to("POST /suppliers")).toHaveLength(0);

    await user.click(screen.getByRole("combobox", { name: "State" }));
    await user.type(await screen.findByPlaceholderText("Search…"), "guj");
    await user.click(screen.getByRole("option", { name: "Gujarat (24)" }));
    await user.click(screen.getByRole("button", { name: "Add supplier" }));

    expect(await screen.findByText(/Another supplier has this name/)).toBeInTheDocument();
    expect(location()).toBe("/suppliers/supplier-1");
    expect(api.to("POST /suppliers")[0]?.body).toEqual({
      name: "Sample Distributors",
      supplierType: "COMPANY",
      phone: "9800000001",
      gstin: "24AAAAA0000A1Z5",
      stateCode: "24",
    });
  });

  it("shows a duplicate GSTIN at its field", async () => {
    const message = "Another supplier, possibly an inactive one, has this GSTIN";
    const { user } = await openAs(undefined, "/suppliers/supplier-1/edit", {
      "GET /suppliers/:id": () => ok(supplier),
      "PATCH /suppliers/:id": () => fail(409, "SUPPLIER_GSTIN_EXISTS", message, [{ field: "gstin", message }]),
    });
    await user.type(await screen.findByLabelText("GSTIN"), "24AAAAA0000A1Z5");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText("GSTIN")).toBeInvalid();
  });

  it("needs a code once the supplier has one", async () => {
    const { user, api } = await openAs(undefined, "/suppliers/supplier-1/edit", {
      "GET /suppliers/:id": () => ok(supplier),
    });
    await user.clear(await screen.findByLabelText(/^Supplier code/));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("This field is required")).toBeInTheDocument();
    expect(api.calls.filter(({ method }) => method === "PATCH")).toHaveLength(0);
  });

  it("filters by type and state from the URL, and lets staff only look", async () => {
    const { api } = await openAs(permissionsOf("STAFF"), "/suppliers?supplierType=COMPANY&stateCode=24", {
      "GET /suppliers": () => page([supplier]),
    });
    expect(await screen.findByText("Sample Distributors")).toBeInTheDocument();
    expect(api.to("GET /suppliers")[0]?.query).toMatchObject({ supplierType: "COMPANY", stateCode: "24" });
    expect(screen.queryByRole("link", { name: "Add supplier" })).not.toBeInTheDocument();
  });

  it("says when a supplier does not exist", async () => {
    await openAs(undefined, "/suppliers/unknown", {
      "GET /suppliers/:id": () => fail(404, "SUPPLIER_NOT_FOUND", "Supplier not found"),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Supplier not found");
  });
});
