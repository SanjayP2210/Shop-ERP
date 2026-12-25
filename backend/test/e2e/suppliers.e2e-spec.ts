import { expect, it } from "@jest/globals";
import { describeParties } from "../support/party-suite.ts";

describeParties({ kind: "supplier", prefix: "SUP", types: ["COMPANY", "INDIVIDUAL"], staffEdits: false }, (c) => {
  it("have one shipping address", async () => {
    const { browser } = await c.signIn(c.a, "BUSINESS_ADMIN");
    const path = `${c.path}/${c.a.supplierId}`;
    const { body } = await browser.patch(path, { shippingAddress: "Gate 2\nMain Road" });
    expect(body.data.shippingAddress).toBe("Gate 2\nMain Road");
    expect((await browser.patch(path, { shippingAddress: null })).body.data.shippingAddress).toBeNull();
  });
});
