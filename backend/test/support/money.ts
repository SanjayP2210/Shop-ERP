import { randomUUID } from "node:crypto";
import { expect } from "@jest/globals";
import type { Browser } from "./accounts.ts";
import { type Row, databaseUrl } from "./database.ts";
import { type Shop, insertCustomer, next } from "./fixtures.ts";
import { Purchasing, TODAY, data } from "./purchasing.ts";
import { runSeed } from "./seed.ts";

export const OPENINGS = "/api/v1/opening-balances";
export const PAYMENTS = "/api/v1/payments";
export const ALLOCATIONS = "/api/v1/payment-allocations";
export const ACCOUNTS = "/api/v1/financial-accounts";
export const TRANSFERS = "/api/v1/account-transfers";
export const ADJUSTMENTS = "/api/v1/account-adjustments";
export const EXPENSES = "/api/v1/expenses";
export const CATEGORIES = "/api/v1/expense-categories";
export const METHODS = "/api/v1/payment-methods";

/** An `Idempotency-Key` header that was not used before. */
export const once = (key: string = randomUUID()) => ({ "Idempotency-Key": key });

/** Shortcuts for the tests of payments, opening balances and ledgers. */
export class Money {
  readonly p: Purchasing;
  private suppliers = 0;
  /** The payment methods of the first business by name. */
  methods: Record<string, string> = {};
  /** Its cash and bank accounts by name. */
  accounts: Record<string, string> = {};

  private constructor(p: Purchasing) {
    this.p = p;
  }

  static async start(): Promise<Money> {
    const p = await Purchasing.start();
    await p.sql("UPDATE businesses SET gstin = '24ABCDE1234F1Z5'");
    // Only what the seed gives a new business.
    await p.sql("DELETE FROM financial_accounts");
    await p.sql("DELETE FROM payment_methods");
    await runSeed(databaseUrl(p.database.owner.name));
    const money = new Money(p);
    for (const { id, name } of data(await p.owner.get(METHODS), 200)) money.methods[name] = id;
    for (const { id, name } of data(await p.owner.get(ACCOUNTS), 200)) money.accounts[name] = id;
    // Money to pay from. Nothing may be paid from an empty drawer without a confirmation.
    await money.adjusted("OWNER_CONTRIBUTION", "1000000", { notes: "Money for the drawer" });
    return money;
  }

  get cash(): string {
    return this.methods.Cash!;
  }

  /** A new customer, so that balances of other tests do not matter. */
  customer(shop: Shop = this.p.shop): Promise<string> {
    return this.p.database.owner.run(shop.tenantId, (s) => insertCustomer(s, shop.tenantId));
  }

  /** A confirmed invoice of 118.00 for each piece. */
  async sale(customerId: string, quantity = "1", values: Row = {}) {
    const { p } = this;
    const productId = await p.product({ gst_rate: "18", selling_price: "118" });
    const stock = { productId, adjustmentType: "OPENING_STOCK", reason: null, unitCost: "80", quantity: "100" };
    await p.confirmedAdjustment(stock);
    const request = { customerId, invoiceDate: TODAY, items: [{ productId, quantity }], ...values };
    const { id } = data(await p.admin.post("/api/v1/sales", request), 201);
    return data(await p.admin.post(`/api/v1/sales/${id}/confirm`), 200);
  }

  async draftSalesReturn(sale: { id: string; items: { id: string }[] }, quantity: string) {
    const items = [{ saleItemId: sale.items[0]!.id, quantity, disposition: "SELLABLE" }];
    const request = { saleId: sale.id, returnDate: TODAY, reason: "Wrong size", items };
    return data(await this.p.admin.post("/api/v1/sales-returns", request), 201);
  }

  /** A credit note for some pieces of an invoice. */
  async salesReturn(sale: { id: string; items: { id: string }[] }, quantity: string) {
    const { id } = await this.draftSalesReturn(sale, quantity);
    return data(await this.p.admin.post(`/api/v1/sales-returns/${id}/confirm`), 200);
  }

  /** The amounts of an invoice or a purchase bill. */
  async settled(path: "sales" | "purchase-bills", id: string) {
    const document = data(await this.p.admin.get(`/api/v1/${path}/${id}`), 200);
    return [document.paidAmount, document.creditedAmount, document.outstandingAmount, document.paymentStatus];
  }

  receipt(customerId: string, amount: string, values: Row = {}) {
    return { customerId, amount, paymentDate: TODAY, paymentMethodId: this.cash, ...values };
  }

  supplierPayment(supplierId: string, amount: string, values: Row = {}) {
    return { supplierId, amount, paymentDate: TODAY, paymentMethodId: this.cash, ...values };
  }

  send(path: string, request: Row, browser: Browser = this.p.admin, key?: string) {
    return browser.post(`/api/v1/${path}`, request).set(once(key));
  }

  async received(customerId: string, amount: string, values: Row = {}) {
    return data(await this.send("customer-receipts", this.receipt(customerId, amount, values)), 201);
  }

  async paid(supplierId: string, amount: string, values: Row = {}) {
    return data(await this.send("supplier-payments", this.supplierPayment(supplierId, amount, values)), 201);
  }

  /** An adjustment of the drawer, unless another account is given. */
  async adjusted(adjustmentType: string, amount: string, values: Row = {}) {
    const request = {
      adjustmentType,
      amount,
      adjustmentDate: TODAY,
      financialAccountId: this.accounts.Cash,
      ...values,
    };
    return data(await this.send("account-adjustments", request), 201);
  }

  reverse(id: string, browser: Browser = this.p.admin, reason = "Cheque bounced", values: Row = {}) {
    return browser.post(`${PAYMENTS}/${id}/reverse`, { reason, ...values });
  }

  async opening(partyKind: "customer" | "supplier", partyId: string, kind: "DUE" | "ADVANCE", amount: string) {
    const request = { partyKind, partyId, kind, amount, balanceDate: TODAY };
    return data(await this.p.admin.post(OPENINGS, request), 201);
  }

  /** Registered for GST, like the usual supplier. */
  newSupplier(shop: Shop = this.p.shop): Promise<string> {
    return this.p.supplier({ name: next("Supplier"), gstin: `24${String(++this.suppliers).padStart(13, "0")}` }, shop);
  }

  /**
   * For every party of every business: the ledger says the same as the documents, advances and credits. It
   * would not if anything counted twice, or changed without the other. For every document with money: what it did in
   * its cash and bank accounts is what it says, and nothing once it is reversed.
   */
  async reconcile(): Promise<void> {
    for (const [party, ledger, side, documents, returns, payment, due] of [
      [
        "customer_id",
        "customer_ledger_entries",
        "debit - credit",
        "sales",
        "sales_returns",
        "CUSTOMER_RECEIPT",
        "DEBIT",
      ],
      [
        ...["supplier_id", "supplier_ledger_entries", "credit - debit", "purchases", "purchase_returns"],
        ...["SUPPLIER_PAYMENT", "CREDIT"],
      ],
    ]) {
      const rows = await this.p.sql(`
        SELECT party, sum(ledger) AS ledger, sum(open) AS open FROM (
          SELECT ${party} AS party, ${side} AS ledger, 0 AS open FROM ${ledger}
          UNION ALL SELECT ${party}, 0, outstanding_amount FROM ${documents} WHERE status = 'CONFIRMED'
          UNION ALL SELECT ${party}, 0, applied_amount + allocated_amount - grand_total
            FROM ${returns} WHERE status = 'CONFIRMED'
          UNION ALL SELECT ${party}, 0, allocated_amount - amount
            FROM payments WHERE status = 'POSTED' AND payment_type = '${payment}'
          UNION ALL SELECT ${party}, 0, amount - allocated_amount
            FROM payments WHERE status = 'POSTED' AND payment_type = '${party!.slice(0, 8).toUpperCase()}_REFUND'
          UNION ALL SELECT ${party}, 0,
              CASE WHEN side = '${due}' THEN amount - allocated_amount ELSE allocated_amount - amount END
            FROM opening_balances WHERE status = 'POSTED' AND ${party} IS NOT NULL
        ) x GROUP BY party HAVING sum(ledger) <> sum(open)`);
      expect(rows).toEqual([]);
    }
    const wrong = await this.p.sql(`
      SELECT d.id, d.account_id FROM (
        SELECT id, status, financial_account_id AS account_id,
          CASE WHEN payment_type IN ('CUSTOMER_RECEIPT', 'SUPPLIER_REFUND') THEN amount ELSE -amount END AS change FROM payments
        UNION ALL SELECT id, status, financial_account_id, -amount FROM expenses
        UNION ALL SELECT id, status, from_account_id, -amount FROM account_transfers
        UNION ALL SELECT id, status, to_account_id, amount FROM account_transfers
        UNION ALL SELECT id, status, financial_account_id, CASE direction WHEN 'IN' THEN amount ELSE -amount END
          FROM account_adjustments
      ) d LEFT JOIN (
        SELECT coalesce(s.payment_id, s.expense_id, s.account_transfer_id, s.account_adjustment_id) AS id,
          e.financial_account_id AS account_id, sum(e.money_in - e.money_out) AS change
        FROM account_entries e JOIN account_entries s ON s.id = coalesce(e.reverses_entry_id, e.id) GROUP BY 1, 2
      ) e USING (id, account_id)
      WHERE e.change IS DISTINCT FROM CASE d.status WHEN 'POSTED' THEN d.change ELSE 0 END`);
    expect(wrong).toEqual([]);
  }
}
