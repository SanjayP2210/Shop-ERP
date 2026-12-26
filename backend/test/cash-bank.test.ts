import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import pg from "pg";
import { type Row, type Session, TestDatabase, assertRejected, databaseUrl, withServer } from "./support/database.ts";
import {
  DAY, type Shop, createShop, insertPayment, insertUnpostedPayment, next, postToAccount, reverseInAccount,
} from "./support/fixtures.ts";

describe("cash and bank accounts", () => {
  let db: TestDatabase;
  let shop: Shop;
  let bankId: string;
  let categoryId: string;

  before(async () => {
    db = await TestDatabase.create();
    shop = await createShop(db);
    bankId = await run((s) => account(s, "BANK"));
    categoryId = await run((s) => s.insert("expense_categories", { ...base(), name: "Rent" }));
  });
  after(() => db.drop());

  const run = <T>(work: (s: Session) => Promise<T>) => db.run(shop.tenantId, work);
  const base = () => ({ tenant_id: shop.tenantId, updated_at: new Date() });
  const document = () => ({ ...base(), financial_year_id: shop.yearId, created_by_id: shop.userId });
  const account = (s: Session, kind: string, values: Row = {}) =>
    s.insert("financial_accounts", { ...base(), name: next("Account"), kind, ...values });
  const reversed = () => ({
    status: "REVERSED", reversed_at: new Date(), reversed_by_id: shop.userId, reversal_reason: "By mistake",
  });

  const entry = (s: Session, values: Row) => s.insert("account_entries", {
    tenant_id: shop.tenantId, financial_account_id: shop.cashAccountId, entry_date: DAY, document_number: "X/1",
    created_by_id: shop.userId, ...values,
  });
  const adjustment = (s: Session, values: Row = {}) => s.insert("account_adjustments", {
    ...document(), adjustment_number: next("CBA"), adjustment_type: "COUNT_DIFFERENCE", adjustment_date: DAY,
    financial_account_id: shop.cashAccountId, direction: "IN", amount: "10.00", notes: "Counted", ...values,
  });
  const postedAdjustment = async (s: Session, values: Row = {}) => {
    const id = await adjustment(s, values);
    const { direction = "IN", amount = "10.00", adjustment_type = "COUNT_DIFFERENCE" } = values;
    await entry(s, {
      entry_type: adjustment_type, [direction === "IN" ? "money_in" : "money_out"]: amount, account_adjustment_id: id,
      entry_date: values.adjustment_date ?? DAY, financial_account_id: values.financial_account_id ?? shop.cashAccountId,
    });
    return id;
  };
  const transfer = (s: Session, values: Row = {}) => s.insert("account_transfers", {
    ...document(), transfer_number: next("TRF"), transfer_date: DAY, from_account_id: shop.cashAccountId,
    to_account_id: bankId, amount: "10.00", ...values,
  });
  const transferEntry = (s: Session, id: string, side: "money_in" | "money_out", values: Row = {}) => entry(s, {
    entry_type: "TRANSFER", account_transfer_id: id, [side]: "10.00",
    financial_account_id: side === "money_in" ? bankId : shop.cashAccountId, ...values,
  });
  const postedTransfer = async (s: Session) => {
    const id = await transfer(s);
    await transferEntry(s, id, "money_out");
    await transferEntry(s, id, "money_in");
    return id;
  };
  const expense = (s: Session, values: Row = {}) => s.insert("expenses", {
    ...document(), expense_number: next("EXP"), expense_date: DAY, category_id: categoryId, amount: "118.00",
    payment_method_id: shop.cashId, financial_account_id: shop.cashAccountId, ...values,
  });
  const postedExpense = async (s: Session, values: Row = {}) => {
    const id = await expense(s, values);
    await entry(s, { entry_type: "EXPENSE", expense_id: id, money_out: values.amount ?? "118.00" });
    return id;
  };

  it("needs an account for every payment, of the kind that its method uses", async () => {
    await assertRejected(run((s) => insertPayment(s, shop, { financial_account_id: null })), /financial_account_id/);
    await assertRejected(
      run((s) => insertPayment(s, shop, { financial_account_id: bankId })), /a CASH method cannot use a BANK account/);
    await assertRejected(
      run((s) => expense(s, { financial_account_id: bankId })), /a CASH method cannot use a BANK account/);
    const method = (s: Session, kind: string) => s.insert("payment_methods", { ...base(), name: next(kind), kind });
    const setDefault = (s: Session, payment_method_id: string, financial_account_id: string) =>
      s.insert("payment_method_accounts", { ...base(), payment_method_id, financial_account_id });
    for (const kind of ["UPI", "BANK_TRANSFER", "CHEQUE"]) {
      await assertRejected(
        run(async (s) => setDefault(s, await method(s, kind), shop.cashAccountId)), /cannot use a CASH account/);
      await run(async (s) => setDefault(s, await method(s, kind), bankId));
    }
    for (const id of [shop.cashAccountId, bankId]) await run(async (s) => setDefault(s, await method(s, "OTHER"), id));
  });

  it("accepts only what the documents say, on both sides", async () => {
    await run((s) => postedAdjustment(s));
    await run((s) => postedTransfer(s));
    await run((s) => postedExpense(s));

    await assertRejected(run((s) => adjustment(s)), /does not match its account entries/);
    await assertRejected(run((s) => expense(s)), /does not match its account entries/);
    await assertRejected(run((s) => insertUnpostedPayment(s, shop)), /does not match its/);
    // Another amount, direction, day or account than the document has.
    for (const values of [
      { money_in: "9.99" }, { money_out: "10.00" }, { money_in: "10.00", entry_date: "2026-12-01" },
      { money_in: "10.00", financial_account_id: bankId },
    ]) {
      await assertRejected(
        run(async (s) => entry(s, {
          entry_type: "COUNT_DIFFERENCE", account_adjustment_id: await adjustment(s), ...values,
        })), /does not match its account entries/);
    }
    // A transfer changes both accounts or none.
    for (const side of ["money_in", "money_out"] as const) {
      await assertRejected(run(async (s) => transferEntry(s, await transfer(s), side)), /does not match its account/);
    }
    await assertRejected(
      run(async (s) => {
        const id = await postedTransfer(s);
        await transferEntry(s, id, "money_in", { financial_account_id: await account(s, "BANK") });
      }), /must have two entries/);
    // A payment counts once in its account.
    await assertRejected(
      run(async (s) => postToAccount(s, shop, await insertPayment(s, shop))), /account_entries_tenant_id_payment_id_key/);
  });

  it("reverses a document completely, once, and on the right day", async () => {
    for (const [table, source, create] of [
      ["account_adjustments", "account_adjustment_id", postedAdjustment],
      ["account_transfers", "account_transfer_id", postedTransfer],
      ["expenses", "expense_id", postedExpense],
    ] as const) {
      const id = await run((s) => create(s));
      await assertRejected(run((s) => s.update(table, id, reversed())), /does not match its account entries/);
      await assertRejected(run((s) => reverseInAccount(s, source, id)), /does not match its account entries/);
      const with_ = (values: string) =>
        run(async (s) => { await s.update(table, id, reversed()); await reverseInAccount(s, source, id, values); });
      await assertRejected(with_("entry_date, NULL::boolean"), /does not match its account entries/);
      // Nobody had to be asked: the account has no opening balance.
      await assertRejected(with_("entry_date, false"), /does not match its account entries/);
      await run(async (s) => { await s.update(table, id, reversed()); await reverseInAccount(s, source, id); });
      await assertRejected(run((s) => reverseInAccount(s, source, id)), /reverses_en/);
      await assertRejected(
        run((s) => s.query(`UPDATE ${table} SET status = 'POSTED', reversed_at = NULL, reversed_by_id = NULL,
          reversal_reason = NULL WHERE id = $1`, [id])), /cannot be edited/);
      const [balance] = await run((s) => s.query(
        `SELECT sum(e.money_in - e.money_out) AS sum FROM account_entries e
         JOIN account_entries o ON o.id = coalesce(e.reverses_entry_id, e.id) WHERE o.${source} = $1`, [id]));
      assert.equal(balance?.sum, "0.00");
    }
  });

  it("needs the answer about the money exactly for what is from before the opening balance", async () => {
    const id = await run((s) => account(s, "CASH"));
    const own = { financial_account_id: id };
    const [first, second] = await run(async (s) => [await postedAdjustment(s, own), await postedAdjustment(s, own)]);
    const opening = { ...own, adjustment_type: "OPENING_BALANCE", adjustment_date: "2026-12-25", notes: null };
    await run((s) => postedAdjustment(s, { ...opening, amount: "0.00" }));
    await assertRejected(
      run((s) => postedAdjustment(s, { ...opening, amount: "1.00" })), /account_adjustments_opening_balance_posted_key/);
    const undo = (adjustmentId: string, values: string) => run(async (s) => {
      await s.update("account_adjustments", adjustmentId, reversed());
      await reverseInAccount(s, "account_adjustment_id", adjustmentId, values);
    });
    const now = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
    for (const values of [`${now}, NULL::boolean`, `${now}, false`, "entry_date, true"]) {
      await assertRejected(undo(first, values), /does not match its account entries/);
    }
    await undo(first, `${now}, true`);
    await undo(second, "entry_date, false");
  });

  it("never changes or deletes an entry, or what a document says", async () => {
    const [adjustmentId, transferId, expenseId] = await run(async (s) =>
      [await postedAdjustment(s), await postedTransfer(s), await postedExpense(s)]);
    for (const statement of [
      "UPDATE account_entries SET money_in = 1", "DELETE FROM account_entries", "DELETE FROM account_adjustments",
      "DELETE FROM account_transfers", "DELETE FROM expenses", "DELETE FROM financial_accounts",
      "DELETE FROM expense_categories", "DELETE FROM payment_method_accounts",
    ]) {
      await assertRejected(run((s) => s.query(statement)), /permission denied/);
    }
    for (const [table, id, values] of [
      ["account_adjustments", adjustmentId, { amount: "11.00" }],
      ["account_adjustments", adjustmentId, { notes: "Other" }],
      ["account_transfers", transferId, { to_account_id: shop.cashAccountId }],
      ["expenses", expenseId, { amount: "119.00" }],
      ["expenses", expenseId, { bill_date: DAY }],
      ["financial_accounts", bankId, { kind: "CASH" }],
    ] as const) {
      await assertRejected(run((s) => s.update(table, id, values)), /cannot be edited/);
    }
  });

  it("checks accounts and entries", async () => {
    await run((s) => account(s, "BANK", { bank_name: "Any Bank", account_number_last4: "1234" }));
    for (const last4 of ["12a4", "123"]) {
      await assertRejected(
        run((s) => account(s, "BANK", { account_number_last4: last4 })), /financial_accounts_number_check/);
    }
    await assertRejected(run((s) => account(s, "CASH", { bank_name: "Any Bank" })), /financial_accounts_bank_check/);
    await assertRejected(run((s) => account(s, "CASH", { name: " DRAWER " })), /financial_accounts_tenant_id_name_key/);
    await assertRejected(
      run((s) => s.insert("expense_categories", { ...base(), name: "rent " })), /expense_categories_tenant_id_name_key/);
    for (const [values, constraint] of [
      [{ entry_type: "OTHER", money_in: "1", money_out: "1" }, /amount_check/],
      [{ entry_type: "OTHER" }, /amount_check/],
      [{ entry_type: "OTHER", money_in: "-1" }, /amount_check/],
      [{ entry_type: "OWNER_WITHDRAWAL", money_in: "1" }, /side_check/],
      [{ entry_type: "EXPENSE", money_out: "1" }, /source_check/],
      [{ entry_type: "OTHER", money_in: "1", money_moved: true }, /money_moved_check/],
      [{ entry_type: "OTHER", money_in: "1", unique_reference: true }, /reference_check/],
    ] as const) {
      await assertRejected(
        run(async (s) => entry(s, { account_adjustment_id: await adjustment(s), ...values })), constraint);
    }
    for (const [values, constraint] of [
      [{ amount: "0.00" }, /amount_check/], [{ notes: null }, /notes_check/],
      [{ adjustment_type: "OWNER_WITHDRAWAL" }, /direction_check/],
      [{ adjustment_type: "OWNER_CONTRIBUTION", direction: "OUT" }, /direction_check/],
      [{ adjustment_type: "OPENING_BALANCE", direction: "OUT", amount: "0.00" }, /direction_check/],
      [{ status: "REVERSED" }, /reversal_check/],
    ] as const) {
      await assertRejected(run((s) => adjustment(s, values)), constraint);
    }
    await assertRejected(run((s) => transfer(s, { amount: "0" })), /account_transfers_amount_check/);
    await assertRejected(
      run((s) => transfer(s, { to_account_id: shop.cashAccountId })), /account_transfers_accounts_check/);
  });

  it("accepts the details of GST complete and adding up, or not at all", async () => {
    const bill = { payee_gstin: "24ABCDE1234F1Z5", bill_number: "E-1", bill_date: DAY };
    const gst = {
      ...bill, taxable_amount: "100.00", cgst_amount: "9.00", sgst_amount: "9.00", igst_amount: "0.00", round_off: "0.00",
    };
    await run((s) => postedExpense(s, gst));
    await run((s) => postedExpense(s, { ...gst, cgst_amount: "0", sgst_amount: "0", igst_amount: "18.00" }));
    await run((s) => postedExpense(s, { ...gst, amount: "119.00", round_off: "1.00" }));
    await run((s) => postedExpense(s, bill));
    for (const values of [
      { taxable_amount: null }, { round_off: null }, { payee_gstin: null }, { amount: "118.01" },
      { sgst_amount: "8.99", amount: "117.99" }, { igst_amount: "18.00", amount: "136.00" },
      { cgst_amount: "0", sgst_amount: "0", amount: "100.00" }, { round_off: "1.01", amount: "119.01" },
    ]) {
      await assertRejected(run((s) => expense(s, { ...gst, ...values })), /expenses_gst_check/);
    }
    await assertRejected(run((s) => expense(s, { bill_number: "7" })), /expenses_bill_check/);
    await assertRejected(run((s) => expense(s, { payee_gstin: "24" })), /expenses_gstin_check/);
    await assertRejected(run((s) => expense(s, { amount: "0" })), /expenses_amount_check/);
  });

  it("keeps businesses apart", async () => {
    const other = await createShop(db);
    const [id] = await run(async (s) => [await postedAdjustment(s)]);
    const tables = [
      "financial_accounts", "account_entries", "account_adjustments", "account_transfers", "expenses",
      "expense_categories",
    ];
    for (const table of tables) {
      const [seen] = await db.run(other.tenantId, (s) => s.query(
        `SELECT count(*)::int AS count FROM ${table} WHERE tenant_id = $1`, [shop.tenantId]));
      assert.equal(seen?.count, 0, table);
      const [without] = await db.run(null, (s) => s.query(`SELECT count(*)::int AS count FROM ${table}`));
      assert.equal(without?.count, 0, table);
    }
    await assertRejected(
      db.run(other.tenantId, (s) => reverseInAccount(s, "account_adjustment_id", id).then(() =>
        s.insert("financial_accounts", { ...base(), name: "Spy", kind: "CASH" }))), /row-level security/);
    // The account of another business is unknown, also where a foreign key would find it.
    await assertRejected(run((s) => insertPayment(s, shop, { financial_account_id: other.cashAccountId })), /fkey/);
    await assertRejected(run((s) => transfer(s, { to_account_id: other.cashAccountId })), /fkey/);
    await assertRejected(run((s) => adjustment(s, { financial_account_id: other.cashAccountId })), /fkey/);
  });
});

describe("migration that adds cash and bank accounts", () => {
  const folder = new URL("../prisma/migrations/", import.meta.url);
  const sql = (name: string) => readFileSync(new URL(`${name}/migration.sql`, folder), "utf8");
  const NAME = "20261227000000_cash_bank_and_expenses";
  const database = `shop_erp_test_${randomUUID().replaceAll("-", "")}`;
  const owner = `${database}_owner`;
  let pool: pg.Pool;

  before(async () => {
    await withServer(async (client) => {
      await client.query(`CREATE ROLE ${owner}`);
      await client.query(`CREATE DATABASE ${database}`);
    });
    pool = new pg.Pool({ connectionString: databaseUrl(database), max: 1 });
    const earlier = readdirSync(folder).filter((name) => /^\d/.test(name) && name < NAME).sort();
    for (const name of earlier) await pool.query(sql(name));
    // Not a superuser, so Row-Level Security applies to it.
    await pool.query(`GRANT CREATE ON SCHEMA public TO ${owner}`);
    await pool.query(`DO $$ DECLARE x record; BEGIN
      FOR x IN SELECT oid::regclass AS name FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace
        LOOP EXECUTE format('ALTER TABLE %s OWNER TO ${owner}', x.name); END LOOP;
      FOR x IN SELECT oid::regtype AS name FROM pg_type WHERE typtype = 'e' AND typnamespace = 'public'::regnamespace
        LOOP EXECUTE format('ALTER TYPE %s OWNER TO ${owner}', x.name); END LOOP;
    END $$`);
  });
  after(async () => {
    await pool?.end();
    await withServer(async (client) => {
      await client.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      await client.query(`DROP ROLE ${owner}`);
    });
  });

  const migrate = async () => {
    const client = await pool.connect();
    try {
      await client.query(`SET ROLE ${owner}`);
      await client.query(sql(NAME));
    } finally {
      client.release(true);
    }
  };
  const isApplied = async () =>
    (await pool.query("SELECT to_regclass('account_entries') IS NOT NULL AS applied")).rows[0]!.applied as boolean;

  it("refuses any payment of any business, changes nothing, and goes on without one", async () => {
    // Two businesses, because the owner must look at each of them. Their other records do not matter here.
    const ids = [randomUUID(), randomUUID()];
    for (const [index, id] of ids.entries()) {
      await pool.query(`INSERT INTO businesses (id, code, name, state_code, timezone, currency, updated_at)
        VALUES ($1, $2, 'Test Business', '24', 'Asia/Kolkata', 'INR', now())`, [id, `B-${index}`]);
    }
    // A payment without anything around it: what counts is that there is one.
    const client = await pool.connect();
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(`INSERT INTO payments (id, tenant_id, payment_number, payment_type, payment_date,
        financial_year_id, customer_id, amount, payment_method_id, created_by_id, updated_at)
      VALUES ($1, $2, 'RCT/1', 'CUSTOMER_RECEIPT', '2026-12-25', $1, $1, 100, $1, $1, now())`, [randomUUID(), ids[1]]);
    await client.query("COMMIT");
    client.release();

    await assertRejected(migrate(), /1 payment\(s\) exist without a cash or bank account. Nothing was changed/);
    assert.equal(await isApplied(), false);
    const { rows } = await pool.query("SELECT payment_number, amount FROM payments");
    assert.deepEqual(rows, [{ payment_number: "RCT/1", amount: "100.00" }]);
    const added = "SELECT count(*)::int AS count FROM pg_enum WHERE enumlabel = 'ACCOUNT_TRANSFER'";
    assert.equal((await pool.query(added)).rows[0]!.count, 0);

    await pool.query("DELETE FROM payments");
    await migrate();
    assert.equal(await isApplied(), true);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM businesses")).rows[0]!.count, 2);
  });
});
