import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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

  const addImage = (s: Session, values: Row = {}, of = shop) => {
    const content = (values.content ?? PNG) as Buffer;
    const content_hash = createHash("sha256").update(content).digest();
    return s.insert("business_qr_images", {
      tenant_id: of.tenantId, created_by_id: of.userId, type: "image/png", content, content_hash, ...values,
    });
  };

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

  it("never brings an old version back into use, or changes one, whoever tries", async () => {
    const old = await run((s) => add(s));
    await run((s) => s.update("business_bank_details", old, { replaced_at: new Date() }));
    for (const replaced_at of [null, new Date(0)]) {
      await assertRejected(run((s) => s.update("business_bank_details", old, { replaced_at })), /cannot be edited/);
    }
    const current = await run((s) => add(s));
    // As the owner of the tables, whom the grants do not hold back.
    for (const [id, change] of [[old, "replaced_at = NULL"], [old, "bank_name = 'x'"], [current, "bank_name = 'x'"]]) {
      const update = db.pool.query(`UPDATE business_bank_details SET ${change} WHERE id = $1`, [id]);
      await assertRejected(update, /cannot be edited/);
    }
  });

  it("refuses values that are none", async () => {
    for (const [values, check] of [
      [{ account_number: "12 34 56" }, /account_number_check/],
      [{ ifsc: "DEMO1123456" }, /ifsc_check/],
    ] as const) await assertRejected(run((s) => add(s, values)), check);
    for (const [values, check] of [
      [{ type: "image/jpeg" }, /content_check/],
      [{ content: Buffer.from("<svg/>"), type: "image/svg+xml" }, /content_check/],
      [{ content: Buffer.concat([PNG, Buffer.alloc(524288)]) }, /content_check/],
      [{ content_hash: Buffer.alloc(32) }, /content_hash_check/],
    ] as const) await assertRejected(run((s) => addImage(s, values)), check);
    await assertRejected(db.pool.query("UPDATE businesses SET pan = 'abc' WHERE id = $1", [shop.tenantId]), /pan_check/);
  });

  it("keeps each QR code once in a business, and never changes it", async () => {
    const other = await createShop(db);
    const id = await run((s) => addImage(s));
    await assertRejected(run((s) => addImage(s)), /business_qr_images_tenant_id_content_hash_key/);
    for (const change of ["UPDATE business_qr_images SET type = 'x'", "DELETE FROM business_qr_images"]) {
      await assertRejected(run((s) => s.query(`${change} WHERE id = $1`, [id])), /permission denied/);
    }
    // Another business has its own copy, and neither sees nor uses this one.
    await run((s) => addImage(s, {}, other), other);
    await assertRejected(run((s) => add(s, { qr_image_id: id }, other), other), /qr_image_id_fkey/);
    assert.deepEqual(await run((s) => s.query("SELECT id FROM business_qr_images")), [{ id }]);
    await run((s) => add(s, { qr_image_id: id }));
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
