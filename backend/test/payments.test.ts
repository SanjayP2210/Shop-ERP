import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "../src/generated/prisma/client.ts";
import { type Row, type Session, TestDatabase, assertRejected, databaseUrl, withServer } from "./support/database.ts";
import {
  DAY, type Shop, TOTAL, addToTotals, confirmPurchase, confirmSalesReturn, confirmedPurchaseReturn, confirmedSale,
  createShop, draftPurchase, draftSale, draftSalesReturn, insertAllocation, insertCustomer, insertPayment,
  insertUnpostedPayment, insertUntotalledAllocation, next, postToAccount, reverseInAccount,
} from "./support/fixtures.ts";

describe("payments and ledgers", () => {
  let db: TestDatabase;
  let shop: Shop;

  before(async () => {
    db = await TestDatabase.create();
    shop = await createShop(db);
  });
  after(() => db.drop());

  const run = <T>(work: (s: Session) => Promise<T>) => db.run(shop.tenantId, work);
  const reversed = () => ({
    status: "REVERSED", reversed_at: new Date(), reversed_by_id: shop.userId, reversal_reason: "Cheque bounced",
  });
  const entry = (s: Session, values: Row) => s.insert("customer_ledger_entries", {
    tenant_id: shop.tenantId, customer_id: shop.customerId, entry_date: DAY, created_by_id: shop.userId, ...values,
  });
  const openingBalance = async (s: Session, values: Row) => {
    const { supplier_id, customer_id, side = "DEBIT" } = values;
    const opening_balance_id = await s.insert("opening_balances", {
      tenant_id: shop.tenantId, balance_date: DAY, side, amount: "500.00", created_by_id: shop.userId,
      updated_at: new Date(), ...values,
    });
    await s.insert(supplier_id ? "supplier_ledger_entries" : "customer_ledger_entries", {
      tenant_id: shop.tenantId, ...(supplier_id ? { supplier_id } : { customer_id }), entry_date: DAY,
      entry_type: "OPENING_BALANCE", [side === "DEBIT" ? "debit" : "credit"]: "500.00", opening_balance_id,
      created_by_id: shop.userId,
    });
    return opening_balance_id;
  };
  /** The opposite of the ledger entry of a payment or opening balance. */
  const reverseEntry = (s: Session, source: "payment_id" | "opening_balance_id", id: string, party = "customer") =>
    s.query(`INSERT INTO ${party}_ledger_entries (id, tenant_id, ${party}_id, entry_date, entry_type, debit, credit,
        reverses_entry_id, created_by_id)
      SELECT gen_random_uuid(), tenant_id, ${party}_id, entry_date, 'REVERSAL', credit, debit, id, created_by_id
      FROM ${party}_ledger_entries WHERE ${source} = $1`, [id]);

  it("splits one payment over invoices and settles one invoice with several payments", () =>
    run(async (s) => {
      const [x, y] = [await confirmedSale(s, shop), await confirmedSale(s, shop)];
      const [p, q] = [await insertPayment(s, shop), await insertPayment(s, shop)];
      await insertAllocation(s, shop, { source_payment_id: p, target_sale_id: x.id });
      await insertAllocation(s, shop, { source_payment_id: p, target_sale_id: y.id });
      await insertAllocation(s, shop, { source_payment_id: q, target_sale_id: x.id });
      const [payment] = await s.query("SELECT amount - allocated_amount AS advance FROM payments WHERE id = $1", [p]);
      assert.equal(payment?.advance, "500.00");
    }));

  it("cannot allocate more than the payment", async () => {
    const id = await run((s) => insertPayment(s, shop));
    await assertRejected(run((s) => s.update("payments", id, { allocated_amount: "700.01" })), /payments_amount_check/);
  });

  it("requires one source, one target and a single party", async () => {
    const [sale, draft, payment, strangerPayment] = await run(async (s) => [
      (await confirmedSale(s, shop)).id, (await draftSale(s, shop)).id, await insertPayment(s, shop),
      await insertPayment(s, shop, { customer_id: await insertCustomer(s, shop.tenantId) }),
    ] as const);
    const allocate = (values: Row) => run((s) => insertAllocation(s, shop, values));
    await assertRejected(allocate({ source_payment_id: strangerPayment, target_sale_id: sale }), /same party/);
    await assertRejected(allocate({ source_payment_id: payment, target_sale_id: draft }), /must be in effect/);
    await assertRejected(allocate({ source_payment_id: payment }), /same party/);
    const opening = await run((s) => openingBalance(s, { customer_id: shop.customerId }));
    await assertRejected(
      allocate({ source_payment_id: payment, target_sale_id: sale, target_opening_balance_id: opening }),
      /payment_allocations_target_check/);
    await allocate({ source_payment_id: payment, target_opening_balance_id: opening });
    await assertRejected(
      allocate({ source_opening_balance_id: opening, target_sale_id: sale }), /same party/); // A debit is not an advance.
  });

  it("refunds the credit of a sales return", () =>
    run(async (s) => {
      const sale = await confirmedSale(s, shop);
      const credit = await draftSalesReturn(s, shop, sale);
      await confirmSalesReturn(s, shop, credit.id);
      const refund = await insertPayment(s, shop, { payment_type: "CUSTOMER_REFUND", amount: "700.00" });
      await insertAllocation(s, shop, { source_sales_return_id: credit.id, target_refund_id: refund, amount: "700.00" });
    }));

  it("matches the party to the payment type and requires a positive amount", async () => {
    await assertRejected(run((s) => insertPayment(s, shop, { payment_type: "SUPPLIER_PAYMENT" })), /payments_party_check/);
    await assertRejected(run((s) => insertPayment(s, shop, { amount: "0" })), /payments_amount_check/);
  });

  it("reverses a payment without losing it", async () => {
    const source_payment_id = await run((s) => insertPayment(s, shop));
    const id = source_payment_id;
    await assertRejected(run((s) => s.update("payments", id, { amount: "800.00" })), /cannot be edited/);
    await assertRejected(run((s) => s.query("DELETE FROM payments WHERE id = $1", [id])), /permission denied/);
    const allocation = await run(async (s) => {
      const target_sale_id = (await confirmedSale(s, shop)).id;
      return { id: await insertAllocation(s, shop, { source_payment_id, target_sale_id }), target_sale_id };
    });
    await assertRejected(run((s) => s.update("payments", id, reversed())), /payments_reversal_check/);
    // Neither without releasing the allocation, nor without the opposite ledger entry.
    const reverse = (s: Session) => s.update("payments", id, { ...reversed(), allocated_amount: "0" });
    await assertRejected(run(async (s) => { await reverse(s); await reverseEntry(s, "payment_id", id); await reverseInAccount(s, "payment_id", id); }), /does not match its allocations/);
    const release = async (s: Session) => {
      await s.update("payment_allocations", allocation.id, { released_at: new Date(), released_by_id: shop.userId, release_reason: "x" });
      await addToTotals(s, { source_payment_id, target_sale_id: allocation.target_sale_id }, "-100.00");
    };
    await assertRejected(run(async (s) => { await release(s); await reverse(s); await reverseInAccount(s, "payment_id", id); }), /does not match its ledger/);
    await assertRejected(
      run(async (s) => { await release(s); await reverse(s); await reverseEntry(s, "payment_id", id); }), /does not match its account/);
    await run(async (s) => {
      await release(s);
      await reverse(s);
      await reverseEntry(s, "payment_id", id);
      await reverseInAccount(s, "payment_id", id);
    });
    await assertRejected(run((s) => s.update("payments", id, { status: "POSTED" })), /cannot be edited/);
  });

  it("releases an allocation once and keeps it as history", async () => {
    const release = { released_at: new Date(), released_by_id: shop.userId, release_reason: "Wrong invoice" };
    const names = await run(async (s) => ({
      source_payment_id: await insertPayment(s, shop), target_sale_id: (await confirmedSale(s, shop)).id,
    }));
    const id = await run((s) => insertAllocation(s, shop, names));
    await assertRejected(run((s) => s.update("payment_allocations", id, { amount: "1.00" })), /cannot be edited/);
    await assertRejected(run((s) => s.update("payment_allocations", id, release)), /does not match its allocations/);
    await run(async (s) => {
      await s.update("payment_allocations", id, release);
      await addToTotals(s, names, "-100.00");
    });
    await assertRejected(run((s) => s.update("payment_allocations", id, { release_reason: "x" })), /cannot be edited/);
  });

  it("processes one idempotency key once under concurrency", async () => {
    const key = next("KEY");
    const pay = () => run(async (s) => {
      await s.insert("idempotency_keys", {
        tenant_id: shop.tenantId, key, operation: "payment.create", request_hash: "h", created_by_id: shop.userId,
      });
      return insertPayment(s, shop, { reference_number: key });
    });
    const results = await Promise.allSettled([pay(), pay()]);
    assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    assert.equal((await run((s) => s.query("SELECT id FROM payments WHERE reference_number = $1", [key]))).length, 1);
  });

  it("derives the customer balance shown in the requirements", () =>
    run(async (s) => {
      const customer_id = await insertCustomer(s, shop.tenantId);
      const sale = await confirmedSale(s, shop, { customer_id });
      const credit = await draftSalesReturn(s, shop, sale, { customer_id });
      await confirmSalesReturn(s, shop, credit.id);
      await openingBalance(s, { customer_id });
      await entry(s, { customer_id, entry_type: "SALE", sale_id: sale.id, debit: "1000.00" });
      await insertPayment(s, shop, { customer_id });
      await entry(s, { customer_id, entry_type: "SALES_RETURN", sales_return_id: credit.id, credit: "200.00" });
      const rows = await s.query<{ balance: string }>(
        `SELECT sum(debit - credit) OVER (ORDER BY entry_date, posting_seq) AS balance
         FROM customer_ledger_entries WHERE customer_id = $1`, [customer_id]);
      assert.deepEqual(rows.map((r) => r.balance), ["500.00", "1500.00", "800.00", "600.00"]);
    }));

  it("posts a source once, on the right side, for its own party, and reverses it once", async () => {
    const sale_id = await run(async (s) => (await confirmedSale(s, shop)).id);
    const sale = { entry_type: "SALE", sale_id };
    await assertRejected(run((s) => entry(s, { ...sale, credit: "1.00" })), /customer_ledger_entries_side_check/);
    await assertRejected(run((s) => entry(s, { ...sale, debit: "1.00", credit: "1.00" })), /customer_ledger_entries_amount_check/);
    await assertRejected(run((s) => entry(s, { entry_type: "SALE", debit: "1.00" })), /customer_ledger_entries_source_check/);
    await assertRejected(
      run(async (s) => entry(s, { ...sale, debit: "1.00", customer_id: await insertCustomer(s, shop.tenantId) })), /sale_id_fkey/);
    const reverses_entry_id = await run((s) => entry(s, { ...sale, debit: "1181.00" }));
    await assertRejected(run((s) => entry(s, { ...sale, debit: "1181.00" })), /sale_id_key/);
    const reverse = () => run((s) => entry(s, { entry_type: "REVERSAL", reverses_entry_id, credit: "1181.00" }));
    await reverse();
    await assertRejected(reverse(), /reverses_entr_key/);
    await assertRejected(run((s) => s.query("UPDATE customer_ledger_entries SET debit = 1")), /permission denied/);
  });

  it("allows one opening balance per party until it is reversed", async () => {
    const supplier_id = shop.supplierId;
    const id = await run((s) => openingBalance(s, { supplier_id, side: "CREDIT" }));
    await assertRejected(run((s) => openingBalance(s, { supplier_id })), /opening_balances_supplier_posted_key/);
    await run(async (s) => {
      await s.update("opening_balances", id, reversed());
      await reverseEntry(s, "opening_balance_id", id, "supplier");
    });
    await run((s) => openingBalance(s, { supplier_id }));
  });

  it("keeps no payment that is not in the ledger with its amount", async () => {
    await assertRejected(
      run(async (s) => postToAccount(s, shop, await insertUnpostedPayment(s, shop))), /does not match its ledger/);
    await assertRejected(run(async (s) => {
      const payment_id = await insertUnpostedPayment(s, shop);
      await postToAccount(s, shop, payment_id);
      await entry(s, { entry_type: "RECEIPT", payment_id, credit: "699.99" });
    }), /does not match its ledger/);
  });

  it("keeps no total that differs from the allocations behind it", async () => {
    const [source_payment_id, target_sale_id] = await run(async (s) =>
      [await insertPayment(s, shop), (await confirmedSale(s, shop)).id] as const);
    const names = { source_payment_id, target_sale_id };
    await assertRejected(run((s) => insertUntotalledAllocation(s, shop, names)), /payment .* does not match its allocations/);
    await assertRejected(run((s) => s.update("payments", source_payment_id, { allocated_amount: "1.00" })), /payment .* does not match/);
    await assertRejected(run((s) => addToTotals(s, { target_sale_id }, "1.00")), /sale .* does not match/);
    await assertRejected(run(async (s) => {
      await insertUntotalledAllocation(s, shop, names);
      await addToTotals(s, { source_payment_id }, "100.00");
      await addToTotals(s, { target_sale_id }, "99.00");
    }), /sale .* does not match/);
  });

  it("compares every other total too, and undoes the whole transaction", async () => {
    const records = await run(async (s) => {
      const credit = await draftSalesReturn(s, shop, await confirmedSale(s, shop));
      await confirmSalesReturn(s, shop, credit.id);
      const purchase = await draftPurchase(s, shop);
      await confirmPurchase(s, shop, purchase.id);
      const customer_id = await insertCustomer(s, shop.tenantId);
      return {
        target_purchase_id: purchase.id, source_sales_return_id: credit.id,
        source_purchase_return_id: (await confirmedPurchaseReturn(s, shop, purchase)).id,
        source_opening_balance_id: await openingBalance(s, { customer_id, side: "CREDIT" }),
      };
    });
    const reference_number = next("UNDONE");
    for (const [column, id] of Object.entries(records)) {
      const name = column.replace(/^(source|target)_|_id$/g, "").replaceAll("_", " ");
      await assertRejected(run(async (s) => {
        await insertPayment(s, shop, { reference_number });
        await addToTotals(s, { [column]: id }, "1.00");
      }), new RegExp(`the settled amount of ${name} ${id} does not match its allocations`));
    }
    // What a return settles of its own document counts too, and so does what the return says about it.
    const credited = `credited_amount = credited_amount + 1, outstanding_amount = outstanding_amount - 1,
      payment_status = 'PARTIALLY_PAID'`;
    const [returned, sentBack] = [records.source_sales_return_id, records.source_purchase_return_id];
    const own = { sales: returned, purchases: sentBack, sales_returns: returned, purchase_returns: sentBack };
    const ids = {
      sales: "SELECT sale_id FROM sales_returns WHERE id = $1", sales_returns: "SELECT $1::uuid",
      purchases: "SELECT purchase_id FROM purchase_returns WHERE id = $1", purchase_returns: "SELECT $1::uuid",
    };
    for (const [table, set] of [
      ["sales", credited], ["purchases", credited],
      ["sales_returns", "applied_amount = applied_amount + 1"],
      ["purchase_returns", "applied_amount = applied_amount + 1"],
    ] as const) {
      await assertRejected(run((s) => s.query(`UPDATE ${table} SET ${set} WHERE id = (${ids[table]})`, [own[table]])),
        new RegExp(`the settled amount of (sale|purchase) \\S+ does not match its allocations`));
    }
    const read = (sql: string, values: unknown[]) => run((s) => s.query(sql, values));
    assert.deepEqual(await read("SELECT id FROM payments WHERE reference_number = $1", [reference_number]), []);
    assert.deepEqual(
      await read("SELECT paid_amount, outstanding_amount FROM purchases WHERE id = $1", [records.target_purchase_id]),
      [{ paid_amount: "0.00", outstanding_amount: TOTAL }]);
  });

  it("refunds only credit that it names", async () => {
    await assertRejected(run(async (s) => {
      const source_payment_id = await insertPayment(s, shop);
      const target_refund_id = await insertPayment(s, shop, { payment_type: "CUSTOMER_REFUND", amount: "100.01" });
      await insertAllocation(s, shop, { source_payment_id, target_refund_id });
    }), /does not match its allocations/);
  });

  it("lets a refund lack only what payments covered that were reversed since", async () => {
    const release = async (s: Session, id: string, names: Row, amount: string) => {
      await s.update("payment_allocations", id, {
        released_at: new Date(), released_by_id: shop.userId, release_reason: "Bounced",
      });
      await addToTotals(s, names, `-${amount}`);
    };
    const reverse = async (s: Session, id: string, kind: string) => {
      await s.update("payments", id, reversed());
      await reverseEntry(s, "payment_id", id, kind.toLowerCase());
      await reverseInAccount(s, "payment_id", id);
    };
    for (const [kind, party] of [["CUSTOMER", {}], ["SUPPLIER", { customer_id: null, supplier_id: shop.supplierId }]] as const) {
      const payment_type = kind === "CUSTOMER" ? "CUSTOMER_RECEIPT" : "SUPPLIER_PAYMENT";
      const pay = (s: Session, amount: string) => insertPayment(s, shop, { payment_type, amount, ...party });
      const [bounced, kept, target_refund_id, first, second] = await run(async (s) => {
        const [bounced, kept] = [await pay(s, "1000.00"), await pay(s, "50.00")];
        const refund = await insertPayment(s, shop, { payment_type: `${kind}_REFUND`, amount: "450.00", ...party });
        const allocate = (source_payment_id: string, amount: string) =>
          insertAllocation(s, shop, { source_payment_id, target_refund_id: refund, amount });
        return [bounced, kept, refund, await allocate(bounced, "400.00"), await allocate(kept, "50.00")] as const;
      });
      const [names, others] = [bounced, kept].map((source_payment_id) => ({ source_payment_id, target_refund_id }));
      // Released alone, both payments would still be there, and the refund without cover.
      await assertRejected(run((s) => release(s, first, names!, "400.00")), /payment .* does not match its allocations/);
      // One more than the reversed payment covered.
      await assertRejected(run(async (s) => {
        await release(s, first, names!, "400.00");
        await reverse(s, bounced, kind);
        await release(s, second, others!, "50.00");
      }), /payment .* does not match its allocations/);
      await run(async (s) => { await release(s, first, names!, "400.00"); await reverse(s, bounced, kind); });
      const left = () => run((s) => s.query(
        "SELECT status, amount - allocated_amount AS owed FROM payments WHERE id = $1", [target_refund_id]));
      assert.deepEqual(await left(), [{ status: "POSTED", owed: "400.00" }]);
      await assertRejected(run((s) => release(s, second, others!, "50.00")), /payment .* does not match its allocations/);
      // A later payment settles it, and no more than is owed.
      const settle = (amount: string) => run(async (s) =>
        insertAllocation(s, shop, { source_payment_id: await pay(s, "500.00"), target_refund_id, amount }));
      await assertRejected(settle("400.01"), /payments_amount_check/);
      await settle("400.00");
      assert.deepEqual(await left(), [{ status: "POSTED", owed: "0.00" }]);
    }
  });

  it("does not let two allocations at the same time exceed the payment or the invoice", async () => {
    const [source_payment_id, x, y] = await run(async (s) =>
      [await insertPayment(s, shop), (await confirmedSale(s, shop)).id, (await confirmedSale(s, shop)).id] as const);
    const allocate = (target_sale_id: string) =>
      run((s) => insertAllocation(s, shop, { source_payment_id, target_sale_id, amount: "400.00" }));
    const results = await Promise.allSettled([allocate(x), allocate(y)]);
    assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  });

  it("keeps exact decimals through the Prisma client", async () => {
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl(db.name) }) });
    try {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE shop_erp_app`;
        await tx.$executeRaw`SELECT set_config('app.tenant_id', ${shop.tenantId}, true)`;
        const payment = async (amount: string) => {
          const created = await tx.payment.create({ data: {
            tenantId: shop.tenantId, paymentNumber: next("PRC"), financialYearId: shop.yearId, amount,
            paymentType: "CUSTOMER_RECEIPT", paymentDate: new Date(DAY), customerId: shop.customerId,
            paymentMethodId: shop.cashId, financialAccountId: shop.cashAccountId, createdById: shop.userId,
            referenceNumber: "precision",
          } });
          await tx.accountEntry.create({ data: {
            tenantId: shop.tenantId, financialAccountId: shop.cashAccountId, entryDate: new Date(DAY),
            entryType: "CUSTOMER_RECEIPT", moneyIn: amount, documentNumber: created.paymentNumber,
            paymentId: created.id, createdById: shop.userId,
          } });
          await tx.customerLedgerEntry.create({ data: {
            tenantId: shop.tenantId, customerId: shop.customerId, entryDate: new Date(DAY), entryType: "RECEIPT",
            credit: amount, paymentId: created.id, createdById: shop.userId,
          } });
          return created;
        };
        // Neither the sum of the small amounts nor the large amount is exact in binary floating point.
        const large = await payment("9007199254740993.01");
        assert.equal(large.amount.toFixed(2), "9007199254740993.01");
        await payment("0.10");
        await payment("0.20");
        const { _sum } = await tx.payment.aggregate({ _sum: { amount: true }, where: { referenceNumber: "precision" } });
        assert.ok(_sum.amount?.equals(new Prisma.Decimal("9007199254740993.31")));
        const product = await tx.product.update({
          where: { id: shop.productId }, data: { purchasePrice: "12.3456", minimumStockLevel: "0.125" },
        });
        assert.equal(product.purchasePrice.toFixed(4), "12.3456");
        assert.equal(product.minimumStockLevel?.toFixed(3), "0.125");
      });
    } finally {
      await prisma.$disconnect();
    }
  });
});

describe("migration that checks payments", () => {
  const sql = readFileSync(
    new URL("../prisma/migrations/20261226000000_payment_integrity/migration.sql", import.meta.url), "utf8");
  const TABLES = [
    "businesses", "payment_methods", "payments", "payment_allocations", "opening_balances", "sales", "purchases",
    "sales_returns", "purchase_returns", "customer_ledger_entries", "supplier_ledger_entries",
  ];
  let db: TestDatabase;
  let owner: string;

  before(async () => {
    db = await TestDatabase.create();
    // Not a superuser, so Row-Level Security applies to it (as for the migration of dispatches).
    owner = `${db.name}_owner`;
    await withServer((client) => client.query(`CREATE ROLE ${owner}`));
    await db.pool.query(`GRANT CREATE ON SCHEMA public TO ${owner}`);
    // As it was before.
    await db.pool.query(`
      DROP FUNCTION check_posted_to_account() CASCADE;
      DROP FUNCTION check_settlement() CASCADE;
      DROP FUNCTION check_posted_to_ledger() CASCADE;
      DROP FUNCTION assert_settled(uuid, uuid, uuid, uuid, uuid, uuid);
      DROP FUNCTION assert_in_ledger(text, uuid, uuid, numeric, boolean, boolean);
      DROP INDEX payment_methods_tenant_id_name_key;
      CREATE UNIQUE INDEX payment_methods_tenant_id_name_key ON payment_methods (tenant_id, name)`);
    for (const table of TABLES) await db.pool.query(`ALTER TABLE ${table} OWNER TO ${owner}`);
  });
  after(async () => {
    await db.drop();
    await withServer((client) => client.query(`DROP ROLE ${owner}`));
  });

  /** In a connection of its own, as Prisma does it. */
  const migrate = async () => {
    const client = await db.pool.connect();
    try {
      await client.query(`SET ROLE ${owner}`);
      await client.query(sql);
    } finally {
      client.release(true);
    }
  };
  const isApplied = async () => (await db.pool.query(
    "SELECT EXISTS (SELECT FROM pg_proc WHERE proname IN ('assert_settled', 'check_posted_to_ledger')) AS applied",
  )).rows[0]!.applied as boolean;
  const rows = async () => Promise.all(TABLES.map(async (table) =>
    (await db.pool.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY id`)).rows));

  it("refuses nothing that the queries in its documentation do not find before", async () => {
    const document = readFileSync(new URL("../../docs/accounting-financial-management.md", import.meta.url), "utf8");
    const queries = /## Migration\n.*?```sql\n(.*?)```/s.exec(document)?.[1];
    assert.ok(queries, "the documentation has no queries");
    /** Everything that an operator must not see. */
    const problems = async (): Promise<Row[]> => {
      const [, counts, ...others] = (await db.pool.query(queries)) as unknown as { rows: Row[] }[];
      const { sees_all_businesses, ...records } = counts!.rows[0]!;
      assert.equal(sees_all_businesses, true);
      const existing = Object.entries(records).filter(([, count]) => count !== "0");
      return [...existing.map(([table, count]) => ({ [table]: count })), ...others.flatMap(({ rows }) => rows)];
    };

    // What Task 8 leaves behind: a bill, and an invoice whose credit note settles a part of it.
    const shop = await createShop(db);
    const ids = await db.run(shop.tenantId, async (s) => {
      const sale = await confirmedSale(s, shop);
      const credit = await draftSalesReturn(s, shop, sale);
      await confirmSalesReturn(s, shop, credit.id, { applied_amount: "1000.00" });
      await s.update("sales", sale.id, {
        credited_amount: "1000.00", outstanding_amount: "181.00", payment_status: "PARTIALLY_PAID",
      });
      const purchase = await draftPurchase(s, shop);
      await confirmPurchase(s, shop, purchase.id);
      const debit = await confirmedPurchaseReturn(s, shop, purchase);
      return { sales: sale.id, sales_returns: credit.id, purchases: purchase.id, purchase_returns: debit.id };
    });
    assert.deepEqual(await problems(), []);

    const partly = (column: string, amount: number) =>
      `${column} = ${column} + ${amount}, outstanding_amount = outstanding_amount - ${amount}, payment_status = 'PARTIALLY_PAID'`;
    const unpaid = "credited_amount = 0, outstanding_amount = grand_total, payment_status = 'UNPAID'";
    for (const [table, change, undo] of [
      ["sales", partly("paid_amount", 1), partly("paid_amount", -1)],
      ["sales", partly("credited_amount", 1), partly("credited_amount", -1)],
      ["purchases", partly("paid_amount", 1), `paid_amount = 0, ${unpaid}`],
      ["purchases", partly("credited_amount", 1), unpaid],
      ["sales_returns", "allocated_amount = 1", "allocated_amount = 0"],
      ["purchase_returns", "allocated_amount = 1", "allocated_amount = 0"],
    ] as const) {
      await db.pool.query(`UPDATE ${table} SET ${change} WHERE id = $1`, [ids[table]]);
      assert.deepEqual((await problems()).map(({ id }) => id), [ids[table]], change);
      await assertRejected(migrate(), /does not match its allocations/);
      await db.pool.query(`UPDATE ${table} SET ${undo} WHERE id = $1`, [ids[table]]);
    }
    const paymentId = await db.run(shop.tenantId, (s) => insertUnpostedPayment(s, shop));
    assert.deepEqual(await problems(), [{ payments: "1" }]);
    await assertRejected(migrate(), /does not match its ledger entries/);
    await db.pool.query("DELETE FROM payments WHERE id = $1", [paymentId]);
    const methodId = await db.run(shop.tenantId, (s) => s.insert("payment_methods", {
      tenant_id: shop.tenantId, name: "CASH ", kind: "CASH", updated_at: new Date(),
    }));
    assert.deepEqual((await problems()).map(({ name }) => name), ["cash"]);
    await assertRejected(migrate(), /payment_methods_tenant_id_name_key/);
    await db.pool.query("DELETE FROM payment_methods WHERE id = $1", [methodId]);

    assert.deepEqual(await problems(), []);
    assert.equal(await isApplied(), false);
  });

  it("accepts complete records, and changes nothing if any business has others", async () => {
    // The first business is in order, so the checks must reach the second one.
    const [first, shop] = [await createShop(db), await createShop(db)];
    await db.run(first.tenantId, async (s) => {
      const sale = await confirmedSale(s, first);
      const source_payment_id = await insertPayment(s, first);
      await insertAllocation(s, first, { source_payment_id, target_sale_id: sale.id });
    });
    const refused = async (expected: RegExp) => {
      const before = await rows();
      await assertRejected(migrate(), expected);
      assert.equal(await isApplied(), false);
      assert.deepEqual(await rows(), before);
    };

    const paymentId = await db.run(shop.tenantId, (s) => insertUnpostedPayment(s, shop));
    await refused(/does not match its ledger entries/);
    await db.pool.query("DELETE FROM payments WHERE id = $1", [paymentId]);

    const allocationId = await db.run(shop.tenantId, async (s) => {
      const sale = await confirmedSale(s, shop);
      const source_payment_id = await insertPayment(s, shop);
      return insertUntotalledAllocation(s, shop, { source_payment_id, target_sale_id: sale.id });
    });
    await refused(/settled amount of (payment|sale) .* does not match its allocations/);
    await db.pool.query("DELETE FROM payment_allocations WHERE id = $1", [allocationId]);

    const methodId = await db.run(shop.tenantId, (s) => s.insert("payment_methods", {
      tenant_id: shop.tenantId, name: " cash", kind: "CASH", updated_at: new Date(),
    }));
    await refused(/payment_methods_tenant_id_name_key/);
    await db.pool.query("DELETE FROM payment_methods WHERE id = $1", [methodId]);

    const before = await rows();
    await migrate();
    assert.equal(await isApplied(), true);
    assert.deepEqual(await rows(), before);
  });
});
