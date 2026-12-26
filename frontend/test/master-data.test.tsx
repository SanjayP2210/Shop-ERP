import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, ok, page } from "./support/api";
import { openAs } from "./support/render-app";
import { brand, category, unit } from "./support/records";

describe("categories, brands and units", () => {
  it("adds a category and loads the list again", async () => {
    const rows = [category];
    const { user, api } = await openAs(undefined, "/categories", {
      "GET /product-categories": () => page(rows),
      "POST /product-categories": () => {
        const created = { ...category, id: "cat-2", name: "Masks" };
        rows.push(created);
        return ok(created, { message: "Category created" });
      },
    });
    await user.click(await screen.findByRole("button", { name: "Add category" }));
    const dialog = await screen.findByRole("dialog", { name: "Add category" });
    await user.click(within(dialog).getByRole("button", { name: "Add category" }));
    expect(await within(dialog).findByText("This field is required")).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText(/^Name/), "Masks{Enter}");
    expect(await screen.findByText("Category created")).toBeInTheDocument();
    expect(await screen.findByRole("cell", { name: "Masks" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.to("POST /product-categories").map(({ body }) => body)).toEqual([{ name: "Masks" }]);
  });

  it("keeps the dialog open when a unit can no longer be changed", async () => {
    const message = "A product with stock movements uses this unit, so it can no longer be changed";
    const { user, api } = await openAs(undefined, "/units", {
      "GET /units": () => page([unit]),
      "PATCH /units/:id": () => fail(409, "UNIT_HAS_STOCK_MOVEMENTS", message),
    });
    await user.click(await screen.findByRole("button", { name: "Actions for Box" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit unit" });
    await user.type(within(dialog).getByLabelText(/^Symbol/), "es");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
    expect(within(dialog).getByLabelText(/^Symbol/)).toHaveValue("boxes");
    expect(api.to("PATCH /units/unit-1")[0]?.body).toEqual({ symbol: "boxes" });
  });

  it("asks before it deactivates, but not before it activates", async () => {
    let status = "ACTIVE";
    const { user, api } = await openAs(undefined, "/brands", {
      "GET /brands": () => page([{ ...brand, status }]),
      "POST /brands/:id/deactivate": () => ok({ ...brand, status: (status = "INACTIVE") }),
      "POST /brands/:id/activate": () => ok({ ...brand, status: (status = "ACTIVE") }),
    });
    const toggle = async (name: string) => {
      await user.click(await screen.findByRole("button", { name: "Actions for Sample Brand" }));
      await user.click(await screen.findByRole("menuitem", { name }));
    };
    await toggle("Deactivate");
    const dialog = await screen.findByRole("alertdialog", { name: "Deactivate Sample Brand?" });
    expect(api.to("POST /brands/brand-1/deactivate")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Deactivate brand" }));
    expect(await screen.findByRole("cell", { name: "Inactive" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await toggle("Activate");
    expect(await screen.findByRole("cell", { name: "Active" })).toBeInTheDocument();
  });

  it("offers activation and deactivation by their own permissions", async () => {
    const { user } = await openAs(["categories:view", "categories:update"], "/brands", {
      "GET /brands": () => page([brand, { ...brand, id: "brand-2", name: "Old Brand", status: "INACTIVE" }]),
    });
    await user.click(await screen.findByRole("button", { name: "Actions for Sample Brand" }));
    expect(await screen.findByRole("menuitem", { name: "Edit" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Deactivate" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: "Actions for Old Brand" }));
    expect(await screen.findByRole("menuitem", { name: "Activate" })).toBeInTheDocument();
  });

  it("reports a failed status change", async () => {
    const { user } = await openAs(undefined, "/brands", {
      "GET /brands": () => page([{ ...brand, status: "INACTIVE" }]),
      "POST /brands/:id/activate": () => fail(404, "BRAND_NOT_FOUND", "Brand not found"),
    });
    await user.click(await screen.findByRole("button", { name: "Actions for Sample Brand" }));
    await user.click(await screen.findByRole("menuitem", { name: "Activate" }));
    expect(await screen.findByText("Brand not found")).toBeInTheDocument();
  });
});
