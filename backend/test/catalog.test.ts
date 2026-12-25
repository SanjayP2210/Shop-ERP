import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { type Row, type Session, TestDatabase, assertRejected } from "./support/database.ts";
import { type Shop, createShop, insertProduct, next } from "./support/fixtures.ts";

const TABLES = ["product_categories", "brands", "units", "products"];

const record = (s: Session, shop: Shop, table: string, values: Row = {}) => {
  if (table === "products") return insertProduct(s, shop, values);
  const unit = table === "units" ? { symbol: next("u") } : {};
  return s.insert(table, { tenant_id: shop.tenantId, name: next("Name"), ...unit, updated_at: new Date(), ...values });
};

const UNIQUE_VALUES = [
  { table: "product_categories", column: "name", value: "Dressings", index: "product_categories_tenant_id_name_key" },
  { table: "brands", column: "name", value: "Acme", index: "brands_tenant_id_name_key" },
  { table: "units", column: "name", value: "Box", index: "units_tenant_id_name_key" },
  { table: "units", column: "symbol", value: "bx", index: "units_tenant_id_symbol_key" },
  { table: "products", column: "product_code", value: "Item-9", index: "products_tenant_id_product_code_key" },
];

describe("catalog uniqueness", () => {
  let db: TestDatabase;
  let a: Shop;
  let b: Shop;

  before(async () => {
    db = await TestDatabase.create();
    a = await createShop(db);
    b = await createShop(db);
  });
  after(() => db.drop());

  for (const { table, column, value, index } of UNIQUE_VALUES) {
    describe(`${table}.${column}`, () => {
      let first: string;
      before(async () => {
        first = await db.run(a.tenantId, (s) => record(s, a, table, { [column]: value, status: "INACTIVE" }));
      });
      const variants = [value.toUpperCase(), `  ${value}  `];

      it("is unique ignoring case and surrounding spaces, against inactive records too", async () => {
        const other = await db.run(a.tenantId, (s) => record(s, a, table));
        for (const variant of variants) {
          const values = { [column]: variant };
          await assertRejected(db.run(a.tenantId, (s) => record(s, a, table, values)), new RegExp(index));
          await assertRejected(db.run(a.tenantId, (s) => s.update(table, other, values)), new RegExp(index));
        }
      });

      it("can be repeated in another business", async () => {
        await db.run(b.tenantId, (s) => record(s, b, table, { [column]: value }));
      });

      it("can change its case and spaces on its own record", async () => {
        await db.run(a.tenantId, async (s) => {
          for (const variant of variants) await s.update(table, first, { [column]: variant });
        });
      });
    });
  }

  // The same rules for a product's category are in tenancy.test.ts.
  for (const [table, column] of [["brands", "brand_id"], ["units", "unit_id"]] as const) {
    it(`keeps a product's ${column} in its business and does not delete it while used`, async () => {
      const constraint = new RegExp(`products_tenant_id_${column}_fkey`);
      const foreign = await db.run(b.tenantId, (s) => record(s, b, table));
      await assertRejected(db.run(a.tenantId, (s) => insertProduct(s, a, { [column]: foreign })), constraint);
      const used = await db.run(a.tenantId, async (s) => {
        const id = await record(s, a, table);
        await insertProduct(s, a, { [column]: id });
        return id;
      });
      await assertRejected(
        db.run(a.tenantId, (s) => s.query(`DELETE FROM ${table} WHERE id = $1`, [used])), constraint);
    });
  }

  // That RLS is enabled, forced and has a policy is checked for all tables in tenancy.test.ts.
  for (const table of TABLES) {
    it(`isolates ${table} between businesses`, async () => {
      const id = await db.run(b.tenantId, (s) => record(s, b, table));
      const seen = await db.run(a.tenantId, async (s) => [
        ...(await s.query(`SELECT id FROM ${table} WHERE tenant_id = $1`, [b.tenantId])),
        ...(await s.query(`UPDATE ${table} SET status = 'INACTIVE' WHERE id = $1 RETURNING id`, [id])),
      ]);
      assert.deepEqual(seen, []);
      await assertRejected(db.run(a.tenantId, (s) => record(s, b, table)), /row-level security/);
    });
  }

  it("starts every unique index except the primary keys with tenant_id", async () => {
    const { rows } = await db.pool.query(
      `SELECT pg_get_indexdef(indexrelid, 1, true) AS first FROM pg_index
       WHERE indrelid = ANY ($1::regclass[]) AND indisunique AND NOT indisprimary`, [TABLES]);
    // (tenant_id, id) on each table, the five case-insensitive indexes and the barcode.
    assert.deepEqual(rows.map((r) => r.first), Array(10).fill("tenant_id"));
  });
});

describe("case-insensitive uniqueness migration", () => {
  const sql = readFileSync(
    new URL("../prisma/migrations/20261225000000_case_insensitive_uniqueness/migration.sql", import.meta.url), "utf8");
  let db: TestDatabase;
  before(async () => { db = await TestDatabase.create(); });
  after(() => db.drop());

  const indexed = async () => {
    const { rows } = await db.pool.query(
      `SELECT pg_get_indexdef(to_regclass(name), 2, true) AS expression
       FROM unnest($1::text[]) WITH ORDINALITY AS i(name, n) ORDER BY n`, [UNIQUE_VALUES.map((v) => v.index)]);
    return rows.map((r) => r.expression as string);
  };

  // Prisma runs the statements of a migration one by one. A named query takes only one, so this
  // fails if the indexes are no longer replaced by a single statement.
  const migrate = () => db.pool.query({ name: "migration", text: sql });

  it("replaces every index or none, without changing data", async () => {
    for (const { table, column, index } of UNIQUE_VALUES) {
      await db.pool.query(`DROP INDEX ${index}; CREATE UNIQUE INDEX ${index} ON ${table} (tenant_id, ${column})`);
    }
    const shop = await createShop(db);
    const ids = await db.run(shop.tenantId, async (s) => [
      await record(s, shop, "brands", { name: "Acme" }),
      await record(s, shop, "brands", { name: "ACME" }),
    ]);
    const brands = async () => (await db.pool.query("SELECT * FROM brands ORDER BY id")).rows;
    const existing = await brands();

    // brands is second, so the category index has already been replaced when this fails.
    await assertRejected(migrate(), /brands_tenant_id_name_key/);
    assert.deepEqual(await indexed(), UNIQUE_VALUES.map((v) => v.column));
    assert.deepEqual(await brands(), existing);

    await db.run(shop.tenantId, (s) => s.update("brands", ids[1]!, { name: "Acme Two" }));
    await migrate();
    for (const expression of await indexed()) assert.match(expression, /^lower\(btrim\(/);
  });
});
