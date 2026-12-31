import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { page, ok, permissionsOf } from "./support/api";
import { stock } from "./support/documents";
import { product } from "./support/records";
import { openAs } from "./support/render-app";
import { confirmedSale } from "./support/sales";

const bill = {
  id: "bill-1",
  purchaseNumber: "PUR/1",
  purchaseDate: "2026-12-26",
  supplierName: "Sample Distributors",
};
const routes = {
  "GET /products/:id": () => ok(product),
  "GET /inventory/stock-status": () => page([stock]),
  "GET /sales": () => page([confirmedSale]),
  "GET /purchase-bills": () => page([bill]),
};
const region = (name: string) => screen.findByRole("region", { name });

describe("product page", () => {
  it("shows the stock and the latest confirmed bills with the product", async () => {
    const { api } = await openAs(undefined, "/products/product-1", routes);
    expect(await within(await region("Recent sales")).findByText("Example Hospital")).toBeInTheDocument();
    expect(await within(await region("Recent purchases")).findByText("Sample Distributors")).toBeInTheDocument();
    await waitFor(async () => expect(await region("Stock now")).toHaveTextContent("Available for sale"));
    for (const path of ["GET /sales", "GET /purchase-bills"]) {
      expect(api.to(path)[0]?.query).toMatchObject({ productId: "product-1", status: "CONFIRMED" });
    }
  });

  it("asks only for what the user may see, and shows no amount that the API withheld", async () => {
    await openAs(permissionsOf("STAFF"), "/products/product-1", routes);
    const purchases = await region("Recent purchases");
    expect(await within(purchases).findByText("Sample Distributors")).toBeInTheDocument();
    expect(purchases).not.toHaveTextContent("₹");

    document.body.innerHTML = "";
    const second = await openAs(["products:view"], "/products/product-1", routes);
    expect(await screen.findByRole("heading", { level: 1, name: product.name })).toBeInTheDocument();
    for (const name of ["Stock now", "Recent sales", "Recent purchases"]) {
      expect(screen.queryByRole("region", { name })).not.toBeInTheDocument();
    }
    expect(second.api.calls.map(({ path }) => path)).not.toContain("/sales");
  });
});
