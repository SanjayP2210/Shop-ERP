import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { type Row, type Session, TestDatabase, assertRejected } from "./support/database.ts";
import { type Shop, confirmSale, confirmedSale, createShop, draftSale } from "./support/fixtures.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

// What the database itself guarantees for bank details and the invoices that show them, whoever writes them.
describe("bank details in the database", () => {
  let db: TestDatabase;
  let shop: Shop;

  before(async () => { db = await TestDatabase.create(); });
  beforeEach(async () => { shop = await createShop(db); });
  after(() => db.drop());

  const run = <T>(work: (s: Session) => Promise<T>, of = shop) => db.run(of.tenantId, work);
  const add = (s: Session, values: Row = {}, of = shop) =>
    s.insert("business_bank_details", { tenant_id: of.tenantId, created_by_id: of.userId, bank_name: "Demo Bank", ...values });

  it("has one version in use", async () => {
    const first = await run((s) => add(s));
    await assertRejected(run((s) => add(s)), /business_bank_details_current_key/);
    await run(async (s) => {
      await s.update("business_bank_details", first, { replaced_at: new Date() });
      await add(s);
    });
  });

  it("never changes or deletes a version", async () => {
    const id = await run((s) => add(s));
    for (const change of ["UPDATE business_bank_details SET bank_name = 'x'", "DELETE FROM business_bank_details"]) {
      await assertRejected(run((s) => s.query(`${change} WHERE id = $1`, [id])), /permission denied/);
    }
  });

  it("refuses values that are none", async () => {
    for (const [values, check] of [
      [{ account_number: "12 34 56" }, /account_number_check/],
      [{ ifsc: "DEMO1123456" }, /ifsc_check/],
      [{ qr_image: PNG }, /qr_image_check/],
      [{ qr_image: PNG, qr_image_type: "image/jpeg" }, /qr_image_check/],
      [{ qr_image: Buffer.from("<svg/>"), qr_image_type: "image/svg+xml" }, /qr_image_check/],
      [{ qr_image: Buffer.concat([PNG, Buffer.alloc(524288)]), qr_image_type: "image/png" }, /qr_image_check/],
    ] as const) await assertRejected(run((s) => add(s, values)), check);
    await run((s) => add(s, { qr_image: PNG, qr_image_type: "image/png" }));
    await assertRejected(db.pool.query("UPDATE businesses SET pan = 'abc' WHERE id = $1", [shop.tenantId]), /pan_check/);
  });

  it("belongs to one business, also on an invoice", async () => {
    const other = await createShop(db);
    const theirs = await run((s) => add(s, {}, other), other);
    assert.deepEqual(await run((s) => s.query("SELECT id FROM business_bank_details")), []);
    await assertRejected(run((s) => add(s, {}, other)), /row-level security/);
    await assertRejected(
      run((s) => draftSale(s, shop, { bank_details_id: theirs })), /sales_tenant_id_bank_details_id_fkey/);
  });

  it("stays as it was on a confirmed invoice, and so does the seller", async () => {
    const [first, sale] = await run(async (s) => {
      const id = await add(s);
      const draft = await draftSale(s, shop, { bank_details_id: id, seller_phone: "0281 222222" });
      await confirmSale(s, shop, draft.id);
      return [id, draft] as const;
    });
    const second = await run(async (s) => {
      await s.update("business_bank_details", first, { replaced_at: new Date() });
      return add(s, { bank_name: "Other Bank" });
    });
    for (const values of [
      { bank_details_id: second }, { bank_details_id: null }, { seller_phone: null }, { seller_email: "x@example.test" },
      { seller_pan: "ABCDE1234F" }, { seller_drug_licence_numbers: "1" }, { seller_name: "x" }, { document_type: "INVOICE" },
      { seller_is_composition_taxpayer: true },
    ]) {
      await assertRejected(run((s) => s.update("sales", sale.id, values)), /sales/);
    }
    // A sale from before these columns stays valid without them.
    const { id } = await run((s) => confirmedSale(s, shop));
    assert.deepEqual(await run((s) => s.query("SELECT bank_details_id, seller_pan FROM sales WHERE id = $1", [id])), [
      { bank_details_id: null, seller_pan: null },
    ]);
  });
});
