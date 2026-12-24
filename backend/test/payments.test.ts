import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "../src/generated/prisma/client.ts";
import { type Row, type Session, TestDatabase, assertRejected, databaseUrl } from "./support/database.ts";
import {
  DAY, type Shop, confirmSalesReturn, confirmedSale, createShop, draftSale, draftSalesReturn, insertAllocation,
  insertCustomer, insertPayment, next,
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
  const openingBalance = (s: Session, values: Row) => s.insert("opening_balances", {
    tenant_id: shop.tenantId, balance_date: DAY, side: "DEBIT", amount: "500.00", created_by_id: shop.userId,
    updated_at: new Date(), ...values,
  });

  it("splits one payment over invoices and settles one invoice with several payments", () =>
    run(async (s) => {
      const [x, y] = [await confirmedSale(s, shop), await confirmedSale(s, shop)];
      const [p, q] = [await insertPayment(s, shop), await insertPayment(s, shop)];
      await insertAllocation(s, shop, { source_payment_id: p, target_sale_id: x.id });
      await insertAllocation(s, shop, { source_payment_id: p, target_sale_id: y.id });
      await insertAllocation(s, shop, { source_payment_id: q, target_sale_id: x.id });
      await s.update("payments", p, { allocated_amount: "200.00" }); // 500.00 stays as an advance.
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
      const refund = await insertPayment(s, shop, { payment_type: "CUSTOMER_REFUND" });
      await insertAllocation(s, shop, { source_sales_return_id: credit.id, target_refund_id: refund, amount: "700.00" });
    }));

  it("matches the party to the payment type and requires a positive amount", async () => {
    await assertRejected(run((s) => insertPayment(s, shop, { payment_type: "SUPPLIER_PAYMENT" })), /payments_party_check/);
    await assertRejected(run((s) => insertPayment(s, shop, { amount: "0" })), /payments_amount_check/);
  });

  it("reverses a payment without losing it", async () => {
    const id = await run((s) => insertPayment(s, shop));
    await assertRejected(run((s) => s.update("payments", id, { amount: "800.00" })), /cannot be edited/);
    await assertRejected(run((s) => s.query("DELETE FROM payments WHERE id = $1", [id])), /permission denied/);
    await run((s) => s.update("payments", id, { allocated_amount: "100.00" }));
    await assertRejected(run((s) => s.update("payments", id, reversed())), /payments_reversal_check/);
    await run((s) => s.update("payments", id, { ...reversed(), allocated_amount: "0" }));
    await assertRejected(run((s) => s.update("payments", id, { status: "POSTED" })), /cannot be edited/);
  });

  it("releases an allocation once and keeps it as history", async () => {
    const release = { released_at: new Date(), released_by_id: shop.userId, release_reason: "Wrong invoice" };
    const id = await run(async (s) => insertAllocation(s, shop, {
      source_payment_id: await insertPayment(s, shop), target_sale_id: (await confirmedSale(s, shop)).id,
    }));
    await assertRejected(run((s) => s.update("payment_allocations", id, { amount: "1.00" })), /cannot be edited/);
    await run((s) => s.update("payment_allocations", id, release));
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
      const opening_balance_id = await openingBalance(s, { customer_id });
      await entry(s, { customer_id, entry_type: "OPENING_BALANCE", opening_balance_id, debit: "500.00" });
      await entry(s, { customer_id, entry_type: "SALE", sale_id: sale.id, debit: "1000.00" });
      await entry(s, { customer_id, entry_type: "RECEIPT", payment_id: await insertPayment(s, shop, { customer_id }), credit: "700.00" });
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
    await run((s) => s.update("opening_balances", id, reversed()));
    await run((s) => openingBalance(s, { supplier_id }));
  });

  it("keeps exact decimals through the Prisma client", async () => {
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl(db.name) }) });
    try {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE shop_erp_app`;
        await tx.$executeRaw`SELECT set_config('app.tenant_id', ${shop.tenantId}, true)`;
        const payment = (amount: string) => tx.payment.create({
          data: {
            tenantId: shop.tenantId, paymentNumber: next("PRC"), financialYearId: shop.yearId, amount,
            paymentType: "CUSTOMER_RECEIPT", paymentDate: new Date(DAY), customerId: shop.customerId,
            paymentMethodId: shop.cashId, createdById: shop.userId, referenceNumber: "precision",
          },
        });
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
