import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, ok, page, permissionsOf } from "./support/api";
import { batch, stock } from "./support/documents";
import { category, product } from "./support/records";
import { openAs } from "./support/render-app";

const lot = (values: object) => ({
  batchId: "batch-1",
  batchNumber: "LOT-7",
  expiryDate: "2028-06-30",
  quantity: "10",
  mrp: "320",
  purchaseRate: "80",
  ...values,
});
const details = {
  productId: "product-1",
  productCode: "GLV-1",
  name: "Latex gloves",
  unit: "box",
  manufacturer: "Sample Brand",
  hsnCode: "4015",
  gstRate: "12",
  trackBatches: true,
  lots: [
    lot({}),
    lot({ batchId: "batch-2", batchNumber: "LOT-8", expiryDate: "2029-01-31", mrp: "350", purchaseRate: null }),
  ],
  totalLots: 2,
};
const DETAILS = "GET /inventory/products/product-1/details";
const routes = {
  "GET /business/settings": () => ok({ timezone: "Asia/Kolkata" }),
  "GET /product-categories": () => page([category]),
  "GET /products": () => page([product]),
  "GET /inventory/stock-status": () => page([stock]),
  "GET /inventory/batches": () => page([batch]),
  "GET /inventory/products/:id/details": () => ok(details),
};
const popover = () => screen.findByRole("dialog", { name: "Stock details of Latex gloves" });
const button = () => screen.findByRole("button", { name: "Stock details of Latex gloves" });

describe("details of a stock item", () => {
  it("open with the button, for touch and keyboard, with each batch on its own", async () => {
    const { user, api } = await openAs(undefined, "/stock", routes);
    (await button()).focus();
    expect(api.to(DETAILS)).toHaveLength(0);
    await user.keyboard("{Enter}");
    const shown = await popover();
    await within(shown).findByText("Sample Brand");
    for (const text of ["Company name", "GST rate12%", "HSN code4015", "Pur. rate₹80.00", "Pur. rate—"]) {
      expect(shown).toHaveTextContent(text);
    }
    expect(shown).toHaveTextContent("Batch LOT-710 boxPur. rate₹80.00MRP₹320.00Expiry date30 Jun 2028");
    expect(shown).toHaveTextContent("Batch LOT-810 boxPur. rate—MRP₹350.00Expiry date31 Jan 2029");
    expect(api.to(DETAILS)[0]?.query).toEqual({});
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("open when the mouse rests on the item, and close when it leaves", async () => {
    await openAs(undefined, "/stock", routes);
    const anchor = (await button()).parentElement!;
    fireEvent.pointerEnter(anchor, { pointerType: "mouse" });
    await within(await popover()).findByText("Sample Brand");
    fireEvent.pointerLeave(anchor, { pointerType: "mouse" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("have no purchase rate for users who may not see costs", async () => {
    const lots = details.lots.map((each) => ({ ...each, purchaseRate: undefined }));
    const { user } = await openAs(permissionsOf("STAFF"), "/stock", {
      ...routes,
      "GET /inventory/products/:id/details": () => ok({ ...details, lots }),
    });
    await user.click(await button());
    const shown = await popover();
    await within(shown).findByText("Sample Brand");
    expect(shown).not.toHaveTextContent("Pur. rate");
    expect(shown).toHaveTextContent("MRP₹320.00");
  });

  it("are those of the batch in the list of batches", async () => {
    const { user, api } = await openAs(undefined, "/batches", routes);
    await user.click(await button());
    await popover();
    await waitFor(() => expect(api.to(DETAILS)[0]?.query).toEqual({ batchId: "batch-1" }));
  });

  it("show an error of the API", async () => {
    const { user } = await openAs(undefined, "/stock", {
      ...routes,
      "GET /inventory/products/:id/details": () => fail(404, "PRODUCT_NOT_FOUND", "Product not found"),
    });
    await user.click(await button());
    expect(await within(await popover()).findByRole("alert")).toHaveTextContent("Product not found");
  });
});
