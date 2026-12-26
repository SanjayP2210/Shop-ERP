import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "@jest/globals";
import type { Row } from "../support/database.ts";
import { ALLOCATIONS, METHODS, Money, OPENINGS } from "../support/money.ts";
import { exact } from "../../src/common/decimal.ts";
import { heldUp, overlapping } from "../support/overlap.ts";
import { type Purchasing, TODAY, data, daysAgo, inDays, outcomes } from "../support/purchasing.ts";
import { databaseUrl } from "../support/database.ts";
import { runSeed } from "../support/seed.ts";

describe("ledgers, opening balances and payment methods", () => {
  let m: Money;
  let p: Purchasing;

  beforeAll(async () => {
    m = await Money.start();
    p = m.p;
  });
  afterEach(() => m?.reconcile());
  afterAll(() => p?.stop());

  const statement = async (path: string, browser = p.admin) => data(await browser.get(`/api/v1/${path}`), 200);
  const outstanding = (path: string, browser = p.admin) => statement(`outstanding/${path}`, browser);
  const reverseOpening = (id: string, browser = p.admin) =>
    browser.post(`${OPENINGS}/${id}/reverse`, { reason: "Wrong amount" });

  describe("opening balances", () => {
    it("is settled by payments like an invoice, and reversed once it is free", async () => {
      const customerId = await m.customer();
      const opening = await m.opening("customer", customerId, "DUE", "500");
      expect(opening).toMatchObject({
        party: { kind: "customer", id: customerId },
        ...{ kind: "DUE", amount: "500", remainingAmount: "500", status: "POSTED" },
      });
      const allocations = [{ type: "OPENING_BALANCE", id: opening.id, amount: "200" }];
      const receipt = await m.received(customerId, "200", { allocations });
      expect(data(await p.admin.get(`${OPENINGS}/${opening.id}`), 200).remainingAmount).toBe("300");
      await p.refused(() => reverseOpening(opening.id), 409, "OPENING_BALANCE_ALLOCATED");
      const { id } = receipt.allocations[0];
      data(await p.admin.post(`${ALLOCATIONS}/${id}/release`, { reason: "Wrong balance" }), 200);
      expect(data(await reverseOpening(opening.id), 200)).toMatchObject({ status: "REVERSED", remainingAmount: "0" });
      await p.refused(() => reverseOpening(opening.id), 409, "OPENING_BALANCE_NOT_POSTED");
      await m.opening("customer", customerId, "DUE", "550");
      expect((await p.audits(opening.id)).map(({ action }) => action)).toEqual([
        "opening-balance.create",
        "opening-balance.reverse",
      ]);
    });

    it("uses an old advance for invoices and bills", async () => {
      const [customerId, supplierId] = [await m.customer(), await m.newSupplier()];
      const [sale, bill] = [await m.sale(customerId), await p.confirmedBill({ supplierId })];
      for (const [partyKind, partyId, target, path, expected] of [
        ["customer", customerId, { type: "SALE", id: sale.id }, "sales", ["100", "0", "18", "PARTIALLY_PAID"]],
        [
          ...(["supplier", supplierId, { type: "PURCHASE", id: bill.id }, "purchase-bills"] as const),
          ["100", "0", "740", "PARTIALLY_PAID"],
        ],
      ] as const) {
        const { id } = await m.opening(partyKind, partyId, "ADVANCE", "100");
        const source = { type: "OPENING_BALANCE", id };
        const request = { partyKind, source, targets: [{ ...target, amount: "100" }] };
        data(await m.send("payment-allocations", request), 201);
        expect(await m.settled(path, target.id)).toEqual(expected);
      }
    });

    it("allows one for each customer or supplier, also at the same moment", async () => {
      const customerId = await m.customer();
      const send = () => m.p.admin.post(OPENINGS, request);
      const request = { partyKind: "customer", partyId: customerId, kind: "DUE", amount: "5", balanceDate: TODAY };
      const responses = await overlapping(p.database.owner, p.shop.tenantId, [send, send]);
      expect(outcomes(responses)).toEqual(["201", "409 OPENING_BALANCE_EXISTS"]);
      await p.refused(send, 409, "OPENING_BALANCE_EXISTS", "partyId");
    });

    it("refuses wrong parties, dates and users", async () => {
      const [customerId, supplierId] = [await m.customer(), await m.newSupplier()];
      const request = (values: Row) => ({
        ...{ partyKind: "customer", partyId: customerId, kind: "DUE", amount: "5", balanceDate: TODAY },
        ...values,
      });
      const send =
        (values: Row, browser = p.admin) =>
        () =>
          browser.post(OPENINGS, request(values));
      await p.refused(send({ partyId: supplierId }), 400, "PARTY_NOT_AVAILABLE", "partyId");
      await p.refused(send({}, p.outsider), 400, "PARTY_NOT_AVAILABLE", "partyId");
      await p.refused(send({ balanceDate: inDays(1) }), 400, "DATE_IN_FUTURE", "balanceDate");
      await p.refused(send({ balanceDate: daysAgo(8) }), 403, "BACKDATING_NOT_ALLOWED", "balanceDate");
      expect((await send({}, p.staff)()).status).toBe(403);
      expect((await p.staff.get(OPENINGS)).status).toBe(403);
      await p.refused(send({ balanceDate: "2001-04-01" }, p.owner), 409, "FINANCIAL_YEAR_NOT_FOUND", "balanceDate");
      data(await send({ balanceDate: daysAgo(8) }, p.owner)(), 201);

      const { id } = await m.opening("supplier", supplierId, "DUE", "70");
      const browser = await p.userWith("opening-balances:create", "opening-balances:reverse");
      const [listed] = data(await browser.get(`${OPENINGS}?partyKind=supplier&partyId=${supplierId}`), 200);
      expect(listed.id).toBe(id);
      expect(listed).not.toHaveProperty("amount");
      expect((await send({ partyKind: "supplier", partyId: await m.newSupplier() }, browser)()).status).toBe(403);
      expect((await reverseOpening(id, browser)).status).toBe(403);
      expect((await reverseOpening(id, p.outsider)).status).toBe(404);
    });
  });

  describe("ledgers", () => {
    it("shows every entry with the balance after it", async () => {
      const customerId = await m.customer();
      const opening = await m.opening("customer", customerId, "DUE", "100");
      const sale = await m.sale(customerId, "2");
      const allocations = [{ type: "SALE", id: sale.id, amount: "236" }];
      const receipt = await m.received(customerId, "250", { allocations });
      const returned = await m.salesReturn(sale, "1");
      data(await m.reverse(receipt.id), 200);
      const all = await statement(`customer-ledgers/${customerId}`, p.staff);
      expect(all).toMatchObject({ openingBalance: "0", totalDebit: "586", totalCredit: "368", closingBalance: "218" });
      expect(all.entries.map((e: Row) => [e.type, e.debit, e.credit, e.balance, e.document])).toEqual([
        ["OPENING_BALANCE", "100", "0", "100", { type: "OPENING_BALANCE", id: opening.id }],
        ["SALE", "236", "0", "336", { type: "SALE", id: sale.id }],
        ["RECEIPT", "0", "250", "86", { type: "PAYMENT", id: receipt.id }],
        ["SALES_RETURN", "0", "118", "-32", { type: "SALES_RETURN", id: returned.id }],
        ["REVERSAL", "250", "0", "218", { type: "PAYMENT", id: receipt.id }],
      ]);
    });

    it("sorts by date, and carries the balance over periods and pages", async () => {
      const customerId = await m.customer();
      await m.received(customerId, "10");
      await m.received(customerId, "20", { paymentDate: daysAgo(5) });
      await m.received(customerId, "30", { paymentDate: daysAgo(2) });
      const path = `customer-ledgers/${customerId}`;
      const period = await statement(`${path}?dateFrom=${daysAgo(3)}&dateTo=${daysAgo(1)}`);
      expect(period).toMatchObject({ openingBalance: "-20", totalCredit: "30", closingBalance: "-50" });
      expect(period.entries.map((e: Row) => e.balance)).toEqual(["-50"]);
      const page = await statement(`${path}?page=3&pageSize=1`);
      expect(page.entries.map((e: Row) => [e.date, e.balance])).toEqual([[TODAY, "-60"]]);
      expect(page.closingBalance).toBe("-60");
      expect((await p.admin.get(`/api/v1/customer-ledgers/${randomUUID()}`)).status).toBe(404);
    });

    it("shows staff the entries of a supplier without any amount", async () => {
      const supplierId = await m.newSupplier();
      const bill = await p.confirmedBill({ supplierId });
      await m.paid(supplierId, "40");
      const path = `supplier-ledgers/${supplierId}`;
      expect(await statement(path)).toMatchObject({ closingBalance: "800", entries: [{ balance: "840" }, {}] });
      const seen = await statement(path, p.staff);
      expect(Object.keys(seen).sort()).toEqual(["dateFrom", "dateTo", "entries", "party"]);
      expect(seen.entries).toHaveLength(2);
      expect(Object.keys(seen.entries[0]).sort()).toEqual([
        ...["createdAt", "date", "description", "document", "id", "type"],
      ]);
      expect(seen.entries[0].document).toEqual({ type: "PURCHASE", id: bill.id });
      // Random IDs and times may contain the same digits.
      const text = JSON.stringify(seen, (key, value: unknown) => (/^(id|createdAt)$/.test(key) ? undefined : value));
      expect(text).toContain("PAY/");
      expect(text).not.toMatch(/840|800|"40/);
    });
  });

  describe("outstanding amounts", () => {
    it("lists what a customer can pay and with what", async () => {
      const customerId = await m.customer();
      const opening = await m.opening("customer", customerId, "DUE", "50");
      const sale = await m.sale(customerId, "1", { invoiceDate: daysAgo(4) });
      const receipt = await m.received(customerId, "30");
      const result = await outstanding(`customers/${customerId}`, p.staff);
      expect(result).toMatchObject({
        ...{ balance: "138", dueAmount: "168", creditAmount: "30" },
        documents: [
          { type: "SALE", id: sale.id, outstandingAmount: "118", totalAmount: "118", ageDays: 4 },
          { type: "OPENING_BALANCE", id: opening.id, number: null, outstandingAmount: "50", ageDays: 0 },
        ],
        credits: [{ type: "PAYMENT", id: receipt.id, availableAmount: "30" }],
      });
      const page = await p.staff.get(`/api/v1/outstanding/customers/${customerId}?pageSize=1&page=2`);
      expect(page.body.meta.total).toBe(2);
      expect(page.body.data).toMatchObject({ dueAmount: "168", documents: [{ id: opening.id }] });
    });

    /** Ledger, details and list of a party say the same: its balance, what is due, and unused credit. */
    const agree = async (kind: "customer" | "supplier", id: string, ...expected: [string, string, string]) => {
      const { closingBalance } = await statement(`${kind}-ledgers/${id}`);
      const { party, balance, dueAmount, creditAmount, documents, credits } = await outstanding(`${kind}s/${id}`);
      expect([balance, dueAmount, creditAmount]).toEqual(expected);
      expect(closingBalance).toBe(balance);
      expect(exact(dueAmount).minus(creditAmount).toFixed()).toBe(balance);
      const total = (rows: Row[], field: string) =>
        rows.reduce((sum, row) => sum.plus(row[field] as string), exact(0)).toFixed();
      expect([total(documents, "outstandingAmount"), total(credits, "availableAmount")]).toEqual(expected.slice(1));
      const rows = await outstanding(`${kind}s?pageSize=100&search=${party.code}`);
      const row = rows.find((listed: Row) => listed.id === id);
      expect(row ? [row.balance, row.dueAmount, row.creditAmount] : ["0", "0", "0"]).toEqual(expected);
    };
    const refund = async (path: string, request: Row) =>
      data(await m.send(path, { paymentDate: TODAY, paymentMethodId: m.cash, ...request }), 201);
    const releaseFirst = async (allocations: Row[]) =>
      data(
        await p.admin.post(`${ALLOCATIONS}/${allocations[0]!.id as string}/release`, { reason: "Wrong invoice" }),
        200,
      );

    it("agree with the ledger of a customer after every step", async () => {
      const customerId = await m.customer();
      await agree("customer", customerId, "0", "0", "0");
      const cancelled = await m.sale(customerId);
      data(await p.admin.post(`/api/v1/sales/${cancelled.id}/cancel`, { reason: "Entered twice" }), 200);
      const items = cancelled.items.map(({ productId }: Row) => ({ productId, quantity: "1" }));
      data(await p.admin.post("/api/v1/sales", { customerId, invoiceDate: TODAY, items }), 201);
      // Neither a cancelled invoice nor a draft counts.
      await agree("customer", customerId, "0", "0", "0");

      const sale = await m.sale(customerId);
      const opening = await m.opening("customer", customerId, "DUE", "50");
      await agree("customer", customerId, "168", "168", "0");
      const invoice = (amount: string) => ({ type: "SALE", id: sale.id, amount });
      const receipt = await m.received(customerId, "200", { allocations: [invoice("100")] });
      await agree("customer", customerId, "-32", "68", "100");

      const allocate = async (source: Row, target: Row) =>
        data(await m.send("payment-allocations", { partyKind: "customer", source, targets: [target] }), 201);
      const allocations = await allocate({ type: "PAYMENT", id: receipt.id }, invoice("18"));
      await agree("customer", customerId, "-32", "50", "82");
      await releaseFirst(allocations.slice(1));
      await agree("customer", customerId, "-32", "68", "100");

      // The credit note settles the last 18.00 of its own invoice, and 100.00 are left of it.
      const returned = await m.salesReturn(sale, "1");
      await agree("customer", customerId, "-150", "50", "200");
      const target = { type: "OPENING_BALANCE", id: opening.id, amount: "50" };
      await allocate({ type: "SALES_RETURN", id: returned.id }, target);
      await agree("customer", customerId, "-150", "0", "150");

      const credits = [{ type: "PAYMENT", id: receipt.id, amount: "60" }];
      const { id } = await refund("customer-refunds", { customerId, credits });
      await agree("customer", customerId, "-90", "0", "90");
      data(await m.reverse(id, p.admin, "Never paid out", { confirmMoneyReturned: true }), 200);
      await agree("customer", customerId, "-150", "0", "150");
      data(await m.reverse(receipt.id), 200);
      await agree("customer", customerId, "50", "100", "50");
    });

    it("agree with the ledger of a supplier after every step", async () => {
      const supplierId = await m.newSupplier();
      await p.draftBill({ supplierId });
      const bill = await p.confirmedBill({ supplierId });
      await agree("supplier", supplierId, "840", "840", "0");
      const advance = await m.opening("supplier", supplierId, "ADVANCE", "40");
      await agree("supplier", supplierId, "800", "840", "40");
      const settled = (amount: string) => ({ type: "PURCHASE", id: bill.id, amount });
      const source = { type: "OPENING_BALANCE", id: advance.id };
      const request = { partyKind: "supplier", source, targets: [settled("40")] };
      const allocations = data(await m.send("payment-allocations", request), 201);
      await agree("supplier", supplierId, "800", "800", "0");
      const paid = await m.paid(supplierId, "1000", { allocations: [settled("800")] });
      await agree("supplier", supplierId, "-200", "0", "200");
      // 5 x 80 and 5% GST.
      const returned = await p.confirmedReturn(bill, "5");
      await agree("supplier", supplierId, "-620", "0", "620");
      const credits = [
        { type: "PURCHASE_RETURN", id: returned.id, amount: "420" },
        { type: "PAYMENT", id: paid.id, amount: "0.01" },
      ];
      const { id } = await refund("supplier-refunds", { supplierId, credits });
      await agree("supplier", supplierId, "-199.99", "0", "199.99");
      data(await m.reverse(id, p.admin, "Never paid out", { confirmMoneyReturned: true }), 200);
      data(await m.reverse(paid.id), 200);
      await agree("supplier", supplierId, "380", "800", "420");
      await releaseFirst(allocations);
      await agree("supplier", supplierId, "380", "840", "460");
    });

    it("lists customers and suppliers with open amounts", async () => {
      const [settled, open] = [await m.customer(), await m.customer()];
      const supplierId = await m.newSupplier();
      await p.sql("UPDATE customers SET name = 'Zebra Clinic' WHERE id = ANY($1)", [[settled, open]]);
      const sale = await m.sale(settled);
      await m.received(settled, "118", { allocations: [{ type: "SALE", id: sale.id, amount: "118" }] });
      await m.sale(open, "1", { invoiceDate: daysAgo(3) });
      await m.received(open, "200");
      const rows = await outstanding("customers?search=zebra", p.staff);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        ...{ id: open, balance: "-82", dueAmount: "118", creditAmount: "200", oldestDueDate: daysAgo(3) },
      });
      await p.confirmedBill({ supplierId });
      const suppliers = await outstanding("suppliers");
      expect(suppliers.find((row: Row) => row.id === supplierId)).toMatchObject({ balance: "840", creditAmount: "0" });
      const supplier = await outstanding(`suppliers/${supplierId}`);
      expect(supplier.documents).toMatchObject([{ type: "PURCHASE", outstandingAmount: "840" }]);
    });
  });

  it("lists those that owe most first, in pages, and counts all entries of a statement", async () => {
    const customers = [await m.customer(), await m.customer(), await m.customer()];
    await p.sql("UPDATE customers SET name = 'Orchid Clinic' WHERE id = ANY($1)", [customers]);
    for (const [index, quantity] of ["1", "3", "2"].entries()) await m.sale(customers[index]!, quantity);
    const page = async (number: number) => {
      const response = await p.admin.get(`/api/v1/outstanding/customers?search=orchid&page=${number}&pageSize=2`);
      expect(response.body.meta).toEqual({ page: number, pageSize: 2, total: 3 });
      return data(response, 200).map(({ id }: Row) => id);
    };
    expect([await page(1), await page(2)]).toEqual([[customers[1], customers[2]], [customers[0]]]);

    await m.received(customers[0]!, "10");
    const ledger = await p.admin.get(`/api/v1/customer-ledgers/${customers[0]}?pageSize=1`);
    expect(ledger.body.meta).toMatchObject({ pageSize: 1, total: 2 });
  });

  it("settles what a supplier was owed before the first bill", async () => {
    const supplierId = await m.newSupplier();
    const { id } = await m.opening("supplier", supplierId, "DUE", "300");
    await m.paid(supplierId, "120", { allocations: [{ type: "OPENING_BALANCE", id, amount: "120" }] });
    expect(data(await p.admin.get(`${OPENINGS}/${id}`), 200).remainingAmount).toBe("180");
    expect(await outstanding(`suppliers/${supplierId}`)).toMatchObject({ balance: "180", dueAmount: "180" });
  });

  describe("payment methods", () => {
    it("starts with the usual four, which a second seed does not touch", async () => {
      const names = async (browser = p.outsider) =>
        data(await browser.get(METHODS), 200).map(({ name, kind }: Row) => [name, kind]);
      const usual = [
        ["Bank transfer", "BANK_TRANSFER"],
        ["Cash", "CASH"],
        ["Cheque", "CHEQUE"],
        ["UPI", "UPI"],
      ];
      expect(await names()).toEqual(usual);
      const cash = data(await p.outsider.get(METHODS), 200).find(({ name }: Row) => name === "Cash");
      data(await p.outsider.patch(`${METHODS}/${cash.id}`, { name: "Drawer" }), 200);
      await runSeed(databaseUrl(p.database.owner.name));
      expect((await names()).map(([name]: string[]) => name)).toEqual(["Bank transfer", "Cheque", "Drawer", "UPI"]);
    });

    it("lets staff choose from them, and the admin change them", async () => {
      expect(data(await p.staff.get(METHODS), 200).length).toBeGreaterThan(0);
      expect((await p.staff.post(METHODS, { name: "Card", kind: "OTHER" })).status).toBe(403);
      const { id } = data(await p.admin.post(METHODS, { name: "Card", kind: "OTHER" }), 201);
      const send = () => p.admin.post(METHODS, { name: " cARD ", kind: "OTHER" });
      await p.refused(send, 409, "PAYMENT_METHOD_NAME_EXISTS", "name");
      data(await p.admin.patch(`${METHODS}/${id}`, { name: "Card machine" }), 200);
      data(await p.admin.post(`${METHODS}/${id}/deactivate`), 200);
      const listed = async (status: string) =>
        data(await p.staff.get(`${METHODS}?status=${status}`), 200).map((method: Row) => method.id);
      expect(await listed("ACTIVE")).not.toContain(id);
      expect(await listed("INACTIVE")).toContain(id);
      data(await p.admin.post(`${METHODS}/${id}/activate`), 200);
      expect((await p.audits(id)).map(({ action }) => action)).toEqual([
        ...["create", "update", "deactivate", "activate"].map((action) => `payment-method.${action}`),
      ]);
      expect((await p.outsider.patch(`${METHODS}/${id}`, { name: "Mine" })).status).toBe(404);
    });

    it("lets everyone who records or sees payments choose from them, and change nothing", async () => {
      const permissions = ["customer-receipts:create", "supplier-payments:create", "refunds:create", "payments:view"];
      for (const permission of permissions) {
        const browser = await p.userWith(permission);
        const listed = data(await browser.get(`${METHODS}?status=ACTIVE`), 200);
        expect(listed.map(({ id }: Row) => id)).toContain(m.cash);
        for (const attempt of [
          () => browser.post(METHODS, { name: "Mine", kind: "OTHER" }),
          () => browser.patch(`${METHODS}/${m.cash}`, { name: "Mine" }),
          () => browser.post(`${METHODS}/${m.cash}/deactivate`),
        ]) {
          expect((await attempt()).status).toBe(403);
        }
      }
      expect((await (await p.userWith("customers:view")).get(METHODS)).status).toBe(403);
    });

    it("keeps what payments say about their method", async () => {
      const add = async (name: string) => data(await p.admin.post(METHODS, { name, kind: "OTHER" }), 201).id as string;
      // A method of the kind OTHER has no default account (CB-03).
      const financialAccountId = m.accounts.Cash;
      const rename = (id: string, name: string) => p.admin.patch(`${METHODS}/${id}`, { name });
      const customerId = await m.customer();
      const paymentMethodId = await add("Walet");
      data(await rename(paymentMethodId, "Wallet"), 200);
      const receipt = await m.received(customerId, "5", { paymentMethodId, financialAccountId });
      await p.refused(() => rename(paymentMethodId, "Cash counter"), 409, "PAYMENT_METHOD_USED", "name");
      // Also after its reversal, which stays as history. It can still be replaced.
      data(await m.reverse(receipt.id), 200);
      await p.refused(() => rename(paymentMethodId, "Cash counter"), 409, "PAYMENT_METHOD_USED", "name");
      data(await p.admin.post(`${METHODS}/${paymentMethodId}/deactivate`), 200);
      const { paymentMethod } = data(await p.admin.get(`/api/v1/payments/${receipt.id}`), 200);
      expect(paymentMethod).toEqual({ id: paymentMethodId, name: "Wallet", kind: "OTHER" });

      // The old name stays on receipts, supplier payments and refunds, and new ones get the new method.
      const name = "Wallet 2";
      const supplierId = await m.newSupplier();
      const later = await add("Terminal");
      const [advance, payout] = [
        await m.received(customerId, "7", { paymentMethodId: later, financialAccountId }),
        await m.paid(supplierId, "7", { paymentMethodId: later, financialAccountId }),
      ];
      const credits = [{ type: "PAYMENT", id: advance.id, amount: "7" }];
      const back = { customerId, credits, paymentDate: TODAY, paymentMethodId: later, financialAccountId };
      const refund = data(await m.send("customer-refunds", back), 201);
      data(await p.admin.post(`${METHODS}/${later}/deactivate`), 200);
      const replacement = await add(name);
      expect(
        (await m.received(customerId, "8", { paymentMethodId: replacement, financialAccountId })).paymentMethod.name,
      ).toBe(name);
      for (const { id } of [advance, payout, refund]) {
        const shown = data(await p.admin.get(`/api/v1/payments/${id}`), 200);
        expect(shown.paymentMethod).toEqual({ id: later, name: "Terminal", kind: "OTHER" });
      }

      // A payment that is being saved counts too.
      const other = await add("Voucher");
      const lock: [string, string[]] = ["SELECT 1 FROM payment_methods WHERE id = $1 FOR UPDATE", [other]];
      const responses = await heldUp(p.database.owner, lock, [
        () => m.send("customer-receipts", m.receipt(customerId, "6", { paymentMethodId: other, financialAccountId })),
        () => rename(other, "Cash counter"),
      ]);
      expect(responses.map(({ status, body }) => [status, body.code])).toEqual([
        [201, undefined],
        [409, "PAYMENT_METHOD_USED"],
      ]);
    });
  });
});
