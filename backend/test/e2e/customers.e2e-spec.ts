import { beforeEach, describe, expect, it } from "@jest/globals";
import type { Browser } from "../support/accounts.ts";
import { insertCustomer } from "../support/fixtures.ts";
import { describeParties } from "../support/party-suite.ts";

describeParties({ kind: "customer", prefix: "CUS", types: ["INDIVIDUAL", "HOSPITAL"], staffEdits: true }, (c) => {
  it.each(["INDIVIDUAL", "BUSINESS", "HOSPITAL", "CLINIC", "DOCTOR"])(
    "can be a %s, with nothing more",
    async (type) => {
      const { browser } = await c.signIn(c.a, "STAFF");
      const { status, body } = await browser.post(c.path, { name: "Demo", customerType: type, stateCode: "24" });
      expect([status, body.data.customerType]).toEqual([201, type]);
      expect((await browser.get(`${c.path}?customerType=${type}&search=Demo`)).body.data).toHaveLength(1);
    },
  );

  describe("shipping addresses", () => {
    interface Address {
      id: string;
      label: string;
    }
    const MAIN = { label: "Main", address: "1 Road", stateCode: "24", isDefault: true };
    const WARD = { label: "Ward", address: "2 Road", stateCode: "27", isDefault: false };
    let browser: Browser;
    let id: string;
    const save = (shippingAddresses: object[], customer = id) =>
      browser.patch(`${c.path}/${customer}`, { shippingAddresses });
    const saved = async (): Promise<Address[]> => (await browser.get(`${c.path}/${id}`)).body.data.shippingAddresses;
    const rows = async () =>
      (await c.sql("SELECT * FROM customer_shipping_addresses WHERE customer_id = $1 ORDER BY label", [id])).rows;

    beforeEach(async () => {
      ({ browser } = await c.signIn(c.a, "BUSINESS_ADMIN"));
      const customer = { name: "Hospital", customerType: "HOSPITAL", stateCode: "24" };
      const { body } = await browser.post(c.path, { ...customer, shippingAddresses: [WARD, MAIN] });
      id = body.data.id;
    });

    it("are saved with the customer, the default first", async () => {
      const addresses = [
        { ...MAIN, id: expect.any(String) },
        { ...WARD, id: expect.any(String) },
      ];
      expect(await saved()).toEqual(addresses);
      expect((await c.audits(c.a))[0]!.after.shippingAddresses).toEqual(addresses);
      expect((await rows()).map((row) => row.tenant_id)).toEqual([c.a.tenantId, c.a.tenantId]);
    });

    it("are not part of the list", async () => {
      const { body } = await browser.get(`${c.path}?search=Hospital`);
      expect(body.data[0]).toMatchObject({ id });
      expect(body.data[0]).not.toHaveProperty("shippingAddresses");
    });

    it("are changed, added and deactivated together, and audited", async () => {
      const [main, ward] = await saved();
      const store = { label: "Store", address: "3 Road", stateCode: "24" };
      const { status, body } = await save([{ ...ward, address: "2 New Road", isDefault: true }, store]);
      expect(status).toBe(200);
      expect(body.data.shippingAddresses).toEqual([
        { ...ward, address: "2 New Road", isDefault: true },
        { ...store, id: expect.any(String), isDefault: false },
      ]);
      expect((await rows()).map((row) => [row.label, row.status, row.is_default])).toEqual([
        ["Main", "INACTIVE", false],
        ["Store", "ACTIVE", false],
        ["Ward", "ACTIVE", true],
      ]);
      const audits = await c.audits(c.a);
      expect(audits).toHaveLength(2);
      expect(audits[1]).toMatchObject({
        action: "customer.update",
        before: { shippingAddresses: [main, ward] },
        after: { shippingAddresses: body.data.shippingAddresses },
      });
    });

    it("can swap the default", async () => {
      const [main, ward] = await saved();
      const swapped = [
        { ...ward, isDefault: true },
        { ...main, isDefault: false },
      ];
      expect((await save(swapped)).body.data.shippingAddresses).toEqual(swapped);
    });

    it("stay as they are when left out or the same", async () => {
      const before = await rows();
      await browser.patch(`${c.path}/${id}`, { shippingAddresses: await saved() }).expect(200);
      expect(await c.audits(c.a)).toHaveLength(1);
      await browser.patch(`${c.path}/${id}`, { notes: "x" }).expect(200);
      expect((await c.audits(c.a))[1]!.after).toEqual({ notes: "x" });
      expect(await rows()).toEqual(before);
    });

    it("can all be removed", async () => {
      expect((await save([])).body.data.shippingAddresses).toEqual([]);
      expect((await rows()).map((row) => row.status)).toEqual(["INACTIVE", "INACTIVE"]);
    });

    it("cannot be taken from another customer or business, or used twice", async () => {
      const [main, ward] = await saved();
      const second = await c.database.owner.run(c.a.tenantId, (s) => insertCustomer(s, c.a.tenantId));
      const foreign = await c.database.owner.run(c.b.tenantId, (s) =>
        s.insert("customer_shipping_addresses", {
          tenant_id: c.b.tenantId,
          customer_id: c.b.customerId,
          label: "Foreign",
          address: "Secret",
          state_code: "24",
          updated_at: new Date(),
        }),
      );
      const before = await rows();
      const responses = [
        await save([main!], second),
        await save([{ ...WARD, id: foreign }]),
        await save([{ ...main!, isDefault: false }, main!]),
        await save([main!, { ...ward!, isDefault: true }]),
      ];
      for (const { status, body } of responses) {
        expect([status, body.code]).toEqual([400, "VALIDATION_FAILED"]);
        expect(body.errors[0].field).toBe("shippingAddresses");
      }
      expect(await rows()).toEqual(before);
      const { rows: others } = await c.sql("SELECT label FROM customer_shipping_addresses WHERE id = $1", [foreign]);
      expect(others).toEqual([{ label: "Foreign" }]);
      expect(await c.audits(c.a)).toHaveLength(1);
    });

    it("cannot be brought back by an old id", async () => {
      const [main, ward] = await saved();
      await save([ward!]).expect(200);
      expect((await save([main!, ward!])).status).toBe(400);
    });
  });
});
