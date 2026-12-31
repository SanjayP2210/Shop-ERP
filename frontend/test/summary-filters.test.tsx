import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { type Call, fail, ok, page } from "./support/api";
import { openAs } from "./support/render-app";
import { confirmedSale } from "./support/sales";

const routes = {
  "GET /business/settings": () => ok({ timezone: "Asia/Kolkata", salesPricesIncludeTax: true }),
  "GET /business/members": () => page([]),
  "GET /customers": () => page([]),
  "GET /sales": ({ query }: Call) => page([confirmedSale], query.paymentStatus === "UNPAID" ? 4 : 10),
};
const summary = async () => within(await screen.findByRole("group", { name: "Sales bills by state" }));

describe("summary of a list", () => {
  it("shows counts of the API, and a click shows exactly those records", async () => {
    const { user, location } = await openAs(undefined, "/sales-bills?search=abc&page=2", routes);
    const unpaid = await (await summary()).findByRole("button", { name: /Unpaid 4/ });
    await user.click(unpaid);
    await waitFor(() => expect(location()).toBe("/sales-bills?status=CONFIRMED&paymentStatus=UNPAID"));
    expect(unpaid).toHaveAttribute("aria-pressed", "true");
    await user.click(unpaid);
    await waitFor(() => expect(location()).toBe("/sales-bills"));
  });

  it("never shows zero for a count that failed", async () => {
    await openAs(undefined, "/sales-bills", { ...routes, "GET /sales": () => fail(500, "ERROR", "Broken") });
    const all = await (await summary()).findByRole("button", { name: /All bills —/ });
    expect(all).not.toHaveTextContent("0");
  });
});
