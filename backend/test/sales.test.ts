import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, describe, it } from "node:test";
import { type Row, type Session, TestDatabase, assertRejected, withServer } from "./support/database.ts";
import {
  DAY, type Document, type Shop, cancelled, confirmSale, confirmSalesReturn, confirmedSale, createShop, draftSale,
  draftSalesReturn, next,
} from "./support/fixtures.ts";
import { waitForLocks } from "./support/overlap.ts";

/** When documents of one day are recorded. The clocks of the database and of this process can differ. */
const at = (minute: number) => new Date(Date.UTC(2026, 5, 15, 10, minute));

// What the database itself guarantees for dispatches, discounts and returned goods, whoever writes them.
describe("sales and dispatches in the database", () => {
  let db: TestDatabase;
  let shop: Shop;
  let sale: Document;

  before(async () => { db = await TestDatabase.create(); });
  beforeEach(async () => {
    shop = await createShop(db);
    sale = await run((s) => confirmedSale(s, shop)); // 10 pieces.
  });
  after(() => db.drop());

  const run = <T>(work: (s: Session) => Promise<T>) => db.run(shop.tenantId, work);
  const addDispatch = (s: Session, of: Document = sale, values: Row = {}) =>
    s.insert("dispatches", {
      tenant_id: shop.tenantId, dispatch_number: next("DSP"), financial_year_id: shop.yearId, sale_id: of.id,
      dispatch_date: DAY, created_by_id: shop.userId, updated_at: new Date(), ...values,
    });
  const addLine = (s: Session, dispatchId: string, quantity: string) =>
    s.insert("dispatch_items", {
      tenant_id: shop.tenantId, sale_id: sale.id, dispatch_id: dispatchId, sale_item_id: sale.itemId, quantity,
    });
  const setDispatched = (s: Session, quantity: string) =>
    s.update("sale_items", sale.itemId, { dispatched_quantity: quantity });
  const setReturned = (s: Session, quantity: string, dispatchable: string) =>
    s.update("sale_items", sale.itemId, { returned_quantity: quantity, dispatchable_quantity: dispatchable });
  /** As the service writes one. */
  const dispatch = (quantity: string, total = quantity, values: Row = {}) => run(async (s) => {
    const id = await addDispatch(s, sale, values);
    await addLine(s, id, quantity);
    await setDispatched(s, total);
    return id;
  });
  /** Two pieces, as the service confirms their return. */
  const takeBack = async (s: Session, dispatchable: string, confirmedAt: Date) => {
    const salesReturn = await draftSalesReturn(s, shop, sale);
    await s.update("sales_return_items", salesReturn.itemId, { quantity: "2" });
    await confirmSalesReturn(s, shop, salesReturn.id, { confirmed_at: confirmedAt });
    await setReturned(s, "2", dispatchable);
  };
  const cancelDispatch = (s: Session, id: string) => s.update("dispatches", id, {
    status: "CANCELLED", cancelled_at: new Date(), cancelled_by_id: shop.userId, cancellation_reason: "Not sent",
  });

  it("never lets more be dispatched than was sold", async () => {
    await dispatch("6");
    await assertRejected(dispatch("5", "11"), /sale_items_dispatched_quantity_check/);
    await dispatch("4", "10");
  });

  it("requires the dispatched quantity of a line to be that of its active dispatches", async () => {
    await assertRejected(run((s) => setDispatched(s, "1")), /does not match its dispatches/);
    await assertRejected(dispatch("2", "3"), /does not match its dispatches/);
    const id = await dispatch("2");
    await assertRejected(run((s) => cancelDispatch(s, id)), /does not match its dispatches/);
    await run(async (s) => {
      await cancelDispatch(s, id);
      await setDispatched(s, "0");
    });
  });

  it("accounts for returned goods as dispatched or no longer dispatchable", async () => {
    const wrong = /sale_items_undispatched_return_check/;
    await assertRejected(run((s) => setReturned(s, "2", "10")), wrong); // Nothing had been dispatched.
    await assertRejected(run((s) => setReturned(s, "2", "7")), wrong); // Only 2 came back.
    await assertRejected(run((s) => draftSale(s, shop, {}, { dispatchable_quantity: "10.001" })), wrong);
    await run((s) => setReturned(s, "2", "8"));
    await dispatch("5");
    await assertRejected(run((s) => setReturned(s, "8", "8")), wrong); // Of these, at most 5 had been dispatched.
    await run((s) => setReturned(s, "8", "7"));
  });

  it("never dispatches goods that came back before they were dispatched", async () => {
    await run((s) => setReturned(s, "2", "8"));
    await assertRejected(dispatch("9"), /sale_items_dispatched_quantity_check/);
    await dispatch("8");
    await assertRejected(run((s) => setReturned(s, "2", "10")), /cannot become dispatchable again/);
    await assertRejected(run((s) => setReturned(s, "3", "9")), /cannot become dispatchable again/);
  });

  it("keeps a dispatch once goods of its lines came back after it", async () => {
    const before = await dispatch("5", "5", { created_at: at(1) });
    const nextDay = await dispatch("1", "6", { created_at: at(2), dispatch_date: "2026-06-16" });
    await run((s) => takeBack(s, "10", at(3)));
    const sameDay = await dispatch("3", "9", { created_at: at(4) });
    const cancel = (id: string, left: string) => run(async (s) => {
      await cancelDispatch(s, id);
      await setDispatched(s, left);
    });
    const returned = /were returned, so it cannot be cancelled/;
    await assertRejected(cancel(before, "4"), returned);
    await cancel(nextDay, "8");
    await cancel(sameDay, "5");
    await assertRejected(cancel(before, "0"), returned);
  });

  it("makes the cancellation of a dispatch wait for a return that is being recorded", async () => {
    const id = await dispatch("5", "5", { created_at: at(1) });
    let refused!: Promise<void>;
    await run(async (s) => {
      await takeBack(s, "10", at(2));
      // Without the lock of the sale that the service takes.
      refused = assertRejected(run((other) => cancelDispatch(other, id)), /were returned, so it cannot be cancelled/);
      await waitForLocks(db, 1);
    });
    await refused;
  });

  it("keeps dispatches as they were written", async () => {
    const id = await dispatch("2");
    await assertRejected(run((s) => s.update("dispatches", id, { remarks: "changed" })), /cannot be edited/);
    await assertRejected(run((s) => s.query("DELETE FROM dispatches")), /permission denied/);
    await assertRejected(run((s) => s.query("UPDATE dispatch_items SET quantity = 3")), /permission denied/);
  });

  it("adds no lines to a cancelled dispatch", async () => {
    const id = await run((s) => addDispatch(s));
    await run((s) => cancelDispatch(s, id));
    await assertRejected(run((s) => addLine(s, id, "1")), /only to an active dispatch/);
  });

  it("rounds a total to whole rupees, by no more than half of one", async () => {
    const sold = (grandTotal: string, roundOff: string) =>
      run((s) => draftSale(s, shop, { grand_total: grandTotal, round_off: roundOff }));
    await assertRejected(sold("1181.26", "0"), /sales_whole_rupee_check/);
    await assertRejected(sold("1182.00", "0.74"), /sales_whole_rupee_check/);
  });

  it("dispatches only a confirmed sale", async () => {
    const draft = await run((s) => draftSale(s, shop));
    await assertRejected(run((s) => addDispatch(s, draft)), /for a confirmed sale/);
  });

  it("does not cancel a sale with an active dispatch or a confirmed return", async () => {
    await dispatch("2");
    await assertRejected(run((s) => s.update("sales", sale.id, { ...cancelled(shop), outstanding_amount: "0" })),
      /has a dispatch or a return/);
    const other = await run((s) => confirmedSale(s, shop));
    await run(async (s) => {
      const salesReturn = await draftSalesReturn(s, shop, other);
      await confirmSalesReturn(s, shop, salesReturn.id);
    });
    await assertRejected(run((s) => s.update("sales", other.id, { ...cancelled(shop), outstanding_amount: "0" })),
      /has a dispatch or a return/);
  });

  it("lets nobody change a draft between the check of its version and its confirmation", async () => {
    const draft = await run((s) => draftSale(s, shop));
    let refused!: Promise<void>;
    await run(async (s) => {
      await s.query("SELECT 1 FROM sales WHERE id = $1 FOR UPDATE", [draft.id]);
      const change = run((other) => other.update("sales", draft.id, { effective_discount_percent: "60" }));
      refused = assertRejected(change, /cannot be edited/);
      await waitForLocks(db, 1);
      await confirmSale(s, shop, draft.id);
    });
    await refused;
    const [row] = await run((s) => s.query("SELECT effective_discount_percent FROM sales WHERE id = $1", [draft.id]));
    assert.equal(row!.effective_discount_percent, "0.0000");
  });

  it("shows a confirmation that waited for a change the changed version, to the millisecond", async () => {
    const [reviewed, changed] = [new Date("2026-06-15T10:00:00.123Z"), new Date("2026-06-15T10:00:00.124Z")];
    const draft = await run((s) => draftSale(s, shop, { updated_at: reviewed }));
    const version = async (s: Session) =>
      (await s.query<{ updated_at: Date }>("SELECT updated_at FROM sales WHERE id = $1", [draft.id]))[0]!.updated_at;
    let seen!: Promise<Date[]>;
    await run(async (s) => {
      await s.update("sales", draft.id, { effective_discount_percent: "60", updated_at: changed });
      seen = run(async (other) => {
        const before = await version(other);
        await other.query("SELECT 1 FROM sales WHERE id = $1 FOR UPDATE", [draft.id]);
        return [before, await version(other)];
      });
      await waitForLocks(db, 1);
    });
    assert.deepEqual(await seen, [reviewed, changed]);
  });

  it("confirms an exceptional discount only with who allowed it", async () => {
    const values = { effective_discount_percent: "5.0001" };
    await assertRejected(run((s) => confirmedSale(s, shop, values)), /sales_discount_authorization_check/);
    await run((s) => confirmedSale(s, shop, { ...values, discount_authorized_by_id: shop.userId }));
    await run((s) => confirmedSale(s, shop, { effective_discount_percent: "5" }));
  });

  it("restocks exactly the goods recorded as sellable", async () => {
    await assertRejected(run(async (s) => {
      const salesReturn = await draftSalesReturn(s, shop, sale);
      await s.update("sales_return_items", salesReturn.itemId, { disposition: "DAMAGED" });
    }), /sales_return_items_disposition_check/);
  });

  it("hides dispatches from other businesses and refuses their records", async () => {
    await dispatch("2");
    const other = await createShop(db);
    const count = (tenantId: string | null) => db.run(tenantId, (s) =>
      s.query("SELECT (SELECT count(*) FROM dispatches) + (SELECT count(*) FROM dispatch_items) AS rows"));
    assert.deepEqual(await count(other.tenantId), [{ rows: "0" }]);
    assert.deepEqual(await count(null), [{ rows: "0" }]);
    await assertRejected(db.run(other.tenantId, (s) => addDispatch(s)), /for a confirmed sale/);
    await assertRejected(db.run(other.tenantId, (s) => s.insert("dispatches", {
      tenant_id: shop.tenantId, dispatch_number: next("DSP"), financial_year_id: shop.yearId, sale_id: sale.id,
      dispatch_date: DAY, created_by_id: shop.userId, updated_at: new Date(),
    })), /row-level security|for a confirmed sale/);
  });
});

describe("migration that adds what can be dispatched", () => {
  const sql = readFileSync(
    new URL("../prisma/migrations/20261225210000_returned_goods_and_dispatch/migration.sql", import.meta.url), "utf8");
  const NEXT_DAY = "2026-06-16";
  const TABLES = [
    "businesses", "sales", "sale_items", "dispatches", "dispatch_items", "sales_returns", "sales_return_items",
  ];
  let db: TestDatabase;
  let owner: string;

  before(async () => {
    db = await TestDatabase.create();
    // Not a superuser, as the owner of a production schema need not be one. Row-Level Security applies to it.
    owner = `${db.name}_owner`;
    await withServer((client) => client.query(`CREATE ROLE ${owner}`));
    await db.pool.query(`GRANT CREATE ON SCHEMA public TO ${owner}`);
    for (const table of TABLES) await db.pool.query(`ALTER TABLE ${table} OWNER TO ${owner}`);
  });
  after(async () => {
    await db.drop();
    await withServer((client) => client.query(`DROP ROLE ${owner}`));
  });

  type Step = (s: Session, shop: Shop, sale: Document) => Promise<{ dispatched?: number; returned?: number }>;
  const sent = (dispatched: number, minute: number, date = DAY, isCancelled = false): Step => async (s, shop, sale) => {
    const t = { tenant_id: shop.tenantId, sale_id: sale.id };
    const id = await s.insert("dispatches", {
      ...t, dispatch_number: next("DSP"), financial_year_id: shop.yearId, dispatch_date: date,
      created_by_id: shop.userId, created_at: at(minute), updated_at: new Date(),
    });
    await s.insert("dispatch_items", { ...t, dispatch_id: id, sale_item_id: sale.itemId, quantity: dispatched });
    if (!isCancelled) return { dispatched };
    await s.update("dispatches", id, cancelled(shop));
    return {};
  };
  const back = (returned: number, entered: number, confirmed?: number): Step => async (s, shop, sale) => {
    const { id, itemId } = await draftSalesReturn(s, shop, sale, { created_at: at(entered) });
    await s.update("sales_return_items", itemId, { quantity: returned });
    if (!confirmed) return {};
    await confirmSalesReturn(s, shop, id, { confirmed_at: at(confirmed) });
    return { returned };
  };

  it("calculates it for existing lines from their dispatches and returns", async () => {
    const expected = new Map<string, string>();
    for (const shop of [await createShop(db), await createShop(db)]) {
      const line = (left: string, ...steps: Step[]) => db.run(shop.tenantId, async (s) => {
        const sale = await confirmedSale(s, shop); // 10 pieces.
        let [dispatched, returned] = [0, 0];
        for (const step of steps) {
          const quantities = await step(s, shop, sale);
          dispatched += quantities.dispatched ?? 0;
          returned += quantities.returned ?? 0;
        }
        await s.update("sale_items", sale.itemId, {
          dispatched_quantity: dispatched, returned_quantity: returned, dispatchable_quantity: left,
        });
        expected.set(sale.itemId, `${left}.000`);
      });
      await line("10");
      await line("10", sent(5, 1), back(2, 2, 3));
      await line("8", back(2, 1, 2), sent(5, 3));
      await line("8", back(2, 1, 3), sent(5, 2)); // Entered before the dispatch, and confirmed after it.
      await line("8", sent(5, 1, NEXT_DAY), back(2, 2, 3)); // Recorded later, with an earlier date.
      await line("8", back(5, 1, 2), sent(8, 3)); // More was dispatched than had been left.
      await line("8", sent(4, 1, DAY, true), back(2, 2, 3), sent(5, 4)); // The first dispatch was cancelled.
      await line("10", back(2, 1), sent(5, 2)); // The return is a draft.
    }

    // As it was before. Dropping the column also drops its constraints.
    await db.pool.query(`
      DROP FUNCTION keep_returned_undispatchable() CASCADE;
      DROP FUNCTION check_dispatch_cancellation() CASCADE;
      ALTER TABLE sale_items DROP COLUMN dispatchable_quantity;
      ALTER TABLE sale_items ADD CONSTRAINT sale_items_dispatched_quantity_check
        CHECK (dispatched_quantity BETWEEN 0 AND quantity)`);
    const rows = async (columns: string) => (await db.pool.query(`SELECT ${columns} FROM sale_items s ORDER BY id`)).rows;
    const before = await rows("to_jsonb(s)");
    await db.pool.query(`SET ROLE ${owner}; ${sql} RESET ROLE`);
    assert.deepEqual(await rows("to_jsonb(s) - 'dispatchable_quantity' AS to_jsonb"), before);
    const calculated = await rows("id, dispatchable_quantity::text AS quantity");
    assert.deepEqual(new Map(calculated.map(({ id, quantity }) => [id, quantity])), expected);
  });
});
