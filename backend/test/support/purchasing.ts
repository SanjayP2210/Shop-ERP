import { expect } from "@jest/globals";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Response } from "supertest";
import { addDays, today } from "../../src/common/business-date.ts";
import { ZERO, exact } from "../../src/common/decimal.ts";
import { averageAfterCorrection, averageAfterReceipt } from "../../src/modules/inventory/average-cost.ts";
import { financialYearOf, yearsOf } from "../../src/modules/settings/financial-year.ts";
import { type Account, Browser, createAccount, joinBusiness } from "./accounts.ts";
import { ApplicationDatabase, LogRecorder, createApplication } from "./application.ts";
import { type Row, databaseUrl } from "./database.ts";
import { type Shop, createShop, insertProduct, next } from "./fixtures.ts";
import { runSeed } from "./seed.ts";

export const BILLS = "/api/v1/purchase-bills";
export const RETURNS = "/api/v1/purchase-returns";
export const ADJUSTMENTS = "/api/v1/stock-adjustments";
export const INVENTORY = "/api/v1/inventory";

/** Today in the businesses of the tests, and other days from there. */
export const TODAY = today("Asia/Kolkata");
export const daysAgo = (days: number) => addDays(TODAY, -days);
export const inDays = (days: number) => addDays(TODAY, days);

const YEARS = [financialYearOf(TODAY), financialYearOf(addDays(TODAY, -365))] as const;
/** How document numbers of today end their prefix, for example `26-27`. */
export const YEAR = yearsOf(YEARS[0]);

export interface SignedIn {
  account: Account;
  browser: Browser;
}

/** Two businesses with users of every role, and shortcuts for what the tests of purchases and stock share. */
export class Purchasing {
  readonly database: ApplicationDatabase;
  readonly app: NestExpressApplication;
  readonly shop: Shop;
  readonly otherShop: Shop;
  readonly logs: LogRecorder;
  owner!: Browser;
  admin!: Browser;
  adminAccount!: Account;
  staff!: Browser;
  /** The owner of the other business. */
  outsider!: Browser;

  private constructor(
    database: ApplicationDatabase,
    app: NestExpressApplication,
    logs: LogRecorder,
    shop: Shop,
    otherShop: Shop,
  ) {
    this.database = database;
    this.app = app;
    this.logs = logs;
    this.shop = shop;
    this.otherShop = otherShop;
  }

  static async start(): Promise<Purchasing> {
    const database = await ApplicationDatabase.create();
    const logger = new LogRecorder();
    const app = await createApplication({ DATABASE_URL: database.url, TRUST_PROXY_HOPS: "1" }, { logger });
    const [shop, otherShop] = [await createShop(database.owner), await createShop(database.owner)];
    const suite = new Purchasing(database, app, logger, shop, otherShop);
    // The usual supplier is registered for GST. Another one is not.
    await suite.sql("UPDATE suppliers SET gstin = '24ABCDE1234F1Z5'");
    // Without a GSTIN they could not sell anything with GST.
    await suite.sql("UPDATE businesses SET gstin = '24ZZZZZ9999Z1Z5', address = '1 Test Road'");
    for (const { tenantId, yearId } of [shop, otherShop]) await suite.useCurrentYears(tenantId, yearId);
    await runSeed(databaseUrl(database.owner.name));
    suite.owner = (await suite.signIn(shop, "BUSINESS_OWNER")).browser;
    ({ browser: suite.admin, account: suite.adminAccount } = await suite.signIn(shop, "BUSINESS_ADMIN"));
    suite.staff = (await suite.signIn(shop, "STAFF")).browser;
    suite.outsider = (await suite.signIn(otherShop, "BUSINESS_OWNER")).browser;
    return suite;
  }

  async stop(): Promise<void> {
    await this.app.close();
    await this.database.drop();
  }

  /** This financial year and the one before, whenever the tests run. */
  private async useCurrentYears(tenantId: string, yearId: string): Promise<void> {
    const [current, previous] = YEARS;
    await this.sql("UPDATE financial_years SET name = $2, start_date = $3, end_date = $4 WHERE id = $1", [
      ...[yearId, current.name, current.startDate, current.endDate],
    ]);
    await this.sql(
      `INSERT INTO financial_years (id, tenant_id, name, start_date, end_date, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, now())`,
      [tenantId, previous.name, previous.startDate, previous.endDate],
    );
  }

  async signIn(shop: Shop, role: string, permissions: string[] = []): Promise<SignedIn> {
    const account = await createAccount(this.database.owner);
    await joinBusiness(this.database.owner, account.id, shop.tenantId, role, permissions);
    const browser = new Browser(this.app);
    expect((await browser.login(account.email)).status).toBe(200);
    return { account, browser };
  }

  /** A user of the first business whose role has exactly these permissions. */
  async userWith(...permissions: string[]): Promise<Browser> {
    return (await this.signIn(this.shop, next("CUSTOM"), permissions)).browser;
  }

  async sql(text: string, values: unknown[] = []): Promise<Row[]> {
    return (await this.database.owner.pool.query(text, values)).rows;
  }

  insert(table: string, values: Row, shop = this.shop): Promise<string> {
    return this.database.owner.run(shop.tenantId, (s) =>
      s.insert(table, { tenant_id: shop.tenantId, updated_at: new Date(), ...values }),
    );
  }

  product(values: Row = {}, shop = this.shop): Promise<string> {
    return this.database.owner.run(shop.tenantId, (s) => insertProduct(s, shop, values));
  }

  supplier(values: Row = {}, shop = this.shop): Promise<string> {
    return this.insert(
      "suppliers",
      { supplier_code: next("SUP"), supplier_type: "COMPANY", name: "Other Supplier", state_code: "24", ...values },
      shop,
    );
  }

  /** 10 x 80.00 and 5% GST in the same state: 840.00. */
  bill(values: Row = {}): Row {
    return {
      supplierId: this.shop.supplierId,
      supplierInvoiceNumber: next("INV"),
      invoiceDate: TODAY,
      purchaseDate: TODAY,
      items: [this.line()],
      ...values,
    };
  }

  line(values: Row = {}): Row {
    return { productId: this.shop.productId, quantity: "10", unitPrice: "80", ...values };
  }

  async draftBill(values: Row = {}, browser = this.admin) {
    return data(await browser.post(BILLS, this.bill(values)), 201);
  }

  async confirmedBill(values: Row = {}, browser = this.admin) {
    const { id } = await this.draftBill(values, browser);
    return data(await browser.post(`${BILLS}/${id}/confirm`), 200);
  }

  async draftReturn(bill: { id: string; items: { id: string }[] }, quantity: string, values: Row = {}) {
    const request = {
      purchaseId: bill.id,
      returnDate: TODAY,
      reason: "Damaged in transit",
      items: [{ purchaseItemId: bill.items[0]!.id, quantity }],
      ...values,
    };
    return data(await this.admin.post(RETURNS, request), 201);
  }

  async confirmedReturn(bill: { id: string; items: { id: string }[] }, quantity: string, values: Row = {}) {
    const { id } = await this.draftReturn(bill, quantity, values);
    return data(await this.admin.post(`${RETURNS}/${id}/confirm`), 200);
  }

  async draftAdjustment(values: Row) {
    const request = { adjustmentDate: TODAY, productId: this.shop.productId, reason: "COUNT_DIFFERENCE", ...values };
    return data(await this.admin.post(ADJUSTMENTS, request), 201);
  }

  async confirmedAdjustment(values: Row) {
    const { id } = await this.draftAdjustment(values);
    return data(await this.admin.post(`${ADJUSTMENTS}/${id}/confirm`), 200);
  }

  /** The balance in the database, or null if there never was one. */
  async stock(productId = this.shop.productId, batchId: string | null = null): Promise<string | null> {
    const [row] = await this.sql(
      "SELECT quantity FROM inventory WHERE product_id = $1 AND batch_id IS NOT DISTINCT FROM $2",
      [productId, batchId],
    );
    return (row?.quantity as string | undefined) ?? null;
  }

  movements(productId = this.shop.productId): Promise<Row[]> {
    return this.sql("SELECT * FROM stock_movements WHERE product_id = $1 ORDER BY posting_seq", [productId]);
  }

  audits(entityId: string): Promise<Row[]> {
    return this.sql("SELECT * FROM audit_logs WHERE entity_id = $1 ORDER BY created_at, id", [entityId]);
  }

  /**
   * Makes PostgreSQL fail with this error in the middle of a posting, for the first `times` attempts.
   * Returns how to undo it.
   */
  async failing(table: string, code: string, times = 1_000): Promise<() => Promise<unknown>> {
    // The sequence counts attempts even though each of them is rolled back.
    await this.sql(`
      CREATE SEQUENCE test_attempts;
      CREATE FUNCTION test_fail() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
      BEGIN
        IF nextval('test_attempts') <= ${times} THEN RAISE EXCEPTION 'test failure' USING ERRCODE = '${code}'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER test_fail BEFORE INSERT ON ${table} FOR EACH STATEMENT EXECUTE FUNCTION test_fail();`);
    return () => this.sql("DROP FUNCTION test_fail() CASCADE; DROP SEQUENCE test_attempts;");
  }

  /** Replays every movement of the business, and compares the result with the balances and average costs. */
  async reconcile(shop = this.shop): Promise<void> {
    const movements = await this.sql("SELECT * FROM stock_movements WHERE tenant_id = $1 ORDER BY posting_seq", [
      shop.tenantId,
    ]);
    const lines = await this.sql("SELECT * FROM purchase_correction_lines WHERE tenant_id = $1", [shop.tenantId]);
    const corrections = new Map((lines as Record<string, string>[]).map((line) => [line.id!, line]));
    // What is left of the goods, at the corrected cost instead of the one before.
    const valueOf = (line: Record<string, string>) => {
      const added = exact(line.new_quantity!).minus(line.previous_quantity!);
      const before = exact(line.remaining_quantity!).times(line.previous_unit_cost!);
      return exact(line.remaining_quantity!).plus(added).times(line.new_unit_cost!).minus(before);
    };
    const balances = new Map<string, string>();
    const products = new Map<string, { quantity: typeof ZERO; averageCost: typeof ZERO }>();
    for (const movement of movements as Record<string, string>[]) {
      const key = `${movement.product_id}/${movement.batch_id}`;
      const quantity = exact(movement.quantity!);
      expect(movement.previous_quantity).toBe(balances.get(key) ?? "0.000");
      expect(exact(movement.previous_quantity!).plus(quantity).toFixed(3)).toBe(movement.new_quantity);
      balances.set(key, movement.new_quantity!);

      const stock = products.get(movement.product_id!) ?? { quantity: ZERO, averageCost: ZERO };
      const unitCost = exact(movement.unit_cost!);
      const correction = corrections.get(movement.purchase_correction_line_id ?? "");
      const averageCost = correction
        ? averageAfterCorrection(stock, { quantity, value: valueOf(correction) })!
        : quantity.isPositive()
          ? averageAfterReceipt(stock, { quantity, unitCost })
          : stock.averageCost;
      expect(averageCost.toFixed(4)).toBe(movement.average_cost);
      products.set(movement.product_id!, { quantity: stock.quantity.plus(quantity), averageCost });
    }
    const rows = (await this.sql("SELECT * FROM inventory WHERE tenant_id = $1", [shop.tenantId])) as Record<
      string,
      string
    >[];
    expect(new Map(rows.map((row) => [`${row.product_id}/${row.batch_id}`, row.quantity]))).toEqual(balances);
  }

  /** Checks how a request is refused, and that it changed nothing at all. */
  async refused(send: () => PromiseLike<Response>, status: number, code: string, ...fields: string[]): Promise<void> {
    const before = await this.state();
    expect(refusal(await send())).toEqual({ status, code, fields });
    expect(await this.state()).toEqual(before);
  }

  /** Every row that a refused request must leave as it was. */
  async state(): Promise<unknown> {
    const tables = [
      "customers",
      "suppliers",
      "purchases",
      "purchase_items",
      "purchase_corrections",
      "purchase_correction_lines",
      "purchase_returns",
      "purchase_return_items",
      "stock_adjustments",
      "stock_movements",
      "inventory",
      "product_batches",
      "supplier_ledger_entries",
      "sales",
      "sale_items",
      "sales_returns",
      "sales_return_items",
      "dispatches",
      "dispatch_items",
      "customer_ledger_entries",
      "payments",
      "payment_allocations",
      "opening_balances",
      "payment_methods",
      "financial_accounts",
      "payment_method_accounts",
      "account_entries",
      "account_transfers",
      "account_adjustments",
      "expense_categories",
      "expenses",
      "document_sequences",
      "idempotency_keys",
      "audit_logs",
    ];
    const [state] = await this.sql(
      `SELECT ${tables.map((t) => `(SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY id), '')) FROM ${t} x) AS ${t}`).join(", ")}`,
    );
    return state;
  }
}

/** The data of a successful answer. Shows the error otherwise. */
export function data(response: Response, status: number) {
  const { code, errors } = response.body;
  expect({ status: response.status, code, errors }).toEqual({ status, code: undefined, errors: undefined });
  return response.body.data;
}

/** What an error says, for comparison. */
export const refusal = ({ status, body }: Response) => ({
  status,
  code: body.code,
  fields: body.errors?.map((error: { field: string }) => error.field),
});

/** What became of requests that overlapped. Which of them came first is not certain, so this has no order. */
export const outcomes = (responses: Response[]) =>
  responses.map(({ status, body }) => (body.code ? `${status} ${body.code}` : String(status))).sort();
