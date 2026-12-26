import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "@jest/globals";
import type { Browser } from "../support/accounts.ts";
import { type Row, databaseUrl } from "../support/database.ts";
import { next } from "../support/fixtures.ts";
import { ACCOUNTS, CATEGORIES, EXPENSES, Money } from "../support/money.ts";
import { heldUp, overlapping } from "../support/overlap.ts";
import { type Purchasing, TODAY, YEAR, data, daysAgo, inDays, outcomes } from "../support/purchasing.ts";
import { runSeed } from "../support/seed.ts";

const CATEGORY_NAMES = [
  "Bank charges",
  "Electricity",
  "Miscellaneous",
  "Packing and stationery",
  "Rent",
  "Repairs and maintenance",
  "Salaries and wages",
  "Telephone and internet",
  "Transport and freight",
];

describe("expenses", () => {
  let m: Money;
  let p: Purchasing;
  const categories: Record<string, string> = {};

  beforeAll(async () => {
    m = await Money.start();
    p = m.p;
    for (const { id, name } of data(await p.admin.get(CATEGORIES), 200)) categories[name] = id;
  });
  afterEach(() => m?.reconcile());
  afterAll(() => p?.stop());

  const expense = (amount: string, values: Row = {}) => ({
    ...{ categoryId: categories.Rent, amount, expenseDate: TODAY, paymentMethodId: m.cash },
    // So that expenses of other tests are never similar.
    description: next("Expense"),
    payeeName: next("Payee"),
    ...values,
  });
  const send = (request: Row, browser: Browser = p.admin, key?: string) => m.send("expenses", request, browser, key);
  const spent = async (amount: string, values: Row = {}) => data(await send(expense(amount, values)), 201);
  const reverse = (id: string, values: Row = {}, browser = p.admin) =>
    browser.post(`${EXPENSES}/${id}/reverse`, { reason: "Entered twice", ...values });
  const balance = async (id: string): Promise<string> => data(await p.admin.get(`${ACCOUNTS}/${id}`), 200).balance;
  const newBank = async (): Promise<string> =>
    data(await p.admin.post(ACCOUNTS, { name: next("Bank"), kind: "BANK" }), 201).id;
  const upi = (values: Row = {}) => ({ paymentMethodId: m.methods.UPI, ...values });
  const gstBill = (values: Row = {}) => ({
    ...{ payeeGstin: "24ABCDE1234F1Z5", billNumber: next("E"), billDate: daysAgo(40) },
    ...{ taxableAmount: "100", cgstAmount: "9", sgstAmount: "9", igstAmount: "0", ...values },
  });

  describe("categories", () => {
    it("start with the approved list, once", async () => {
      expect(Object.keys(categories)).toEqual(CATEGORY_NAMES);
      const rename = await p.admin.patch(`${CATEGORIES}/${categories.Miscellaneous}`, { name: "Other costs" });
      data(rename, 200);
      await runSeed(databaseUrl(p.database.owner.name));
      const names = data(await p.admin.get(CATEGORIES), 200).map(({ name }: Row) => name);
      expect(names).toEqual(CATEGORY_NAMES.map((name) => (name === "Miscellaneous" ? "Other costs" : name)).sort());
    });

    it("are added, renamed until they are used, and deactivated", async () => {
      const name = next("Insurance");
      const { id } = data(await p.admin.post(CATEGORIES, { name }), 201);
      const url = `${CATEGORIES}/${id}`;
      const refused = [409, "EXPENSE_CATEGORY_NAME_EXISTS", "name"] as const;
      await p.refused(() => p.admin.post(CATEGORIES, { name: ` ${name.toUpperCase()}` }), ...refused);
      expect(data(await p.admin.patch(url, { name: `${name} 2` }), 200).name).toBe(`${name} 2`);
      const { id: expenseId } = await spent("5", { categoryId: id });
      const used = [409, "EXPENSE_CATEGORY_USED", "name"] as const;
      await p.refused(() => p.admin.patch(url, { name }), ...used);
      data(await reverse(expenseId), 200);
      await p.refused(() => p.admin.patch(url, { name }), ...used);

      data(await p.admin.post(`${url}/deactivate`), 200);
      const active = data(await p.admin.get(`${CATEGORIES}?status=ACTIVE`), 200).map((category: Row) => category.id);
      expect(active).not.toContain(id);
      const unavailable = [400, "EXPENSE_CATEGORY_NOT_AVAILABLE", "categoryId"] as const;
      await p.refused(() => send(expense("5", { categoryId: id })), ...unavailable);
      expect(data(await p.admin.get(`${EXPENSES}/${expenseId}`), 200).category).toEqual({ id, name: `${name} 2` });
      data(await p.admin.post(`${url}/activate`), 200);
      expect((await p.audits(id)).map(({ action }) => action)).toEqual([
        "expense-category.create",
        "expense-category.update",
        "expense-category.deactivate",
        "expense-category.activate",
      ]);
      // There is no way to delete one.
      expect((await p.admin.delete(url)).status).toBe(404);
    });

    it("cannot be renamed while an expense is being saved", async () => {
      const { id } = data(await p.admin.post(CATEGORIES, { name: next("Fuel") }), 201);
      const lock: [string, string[]] = ["SELECT 1 FROM expense_categories WHERE id = $1 FOR UPDATE", [id]];
      const responses = await heldUp(p.database.owner, lock, [
        () => send(expense("5", { categoryId: id })),
        () => p.admin.patch(`${CATEGORIES}/${id}`, { name: next("Fuel") }),
      ]);
      expect(responses.map(({ status, body }) => [status, body.code])).toEqual([
        [201, undefined],
        [409, "EXPENSE_CATEGORY_USED"],
      ]);
    });
  });

  it("are paid from an account when they are recorded", async () => {
    const before = await balance(m.accounts.Cash!);
    const created = await spent("1500.75", { payeeName: "Landlord", notes: "December" });
    expect(created).toMatchObject({
      expenseNumber: expect.stringMatching(new RegExp(`^EXP/${YEAR}/\\d{5}$`)),
      ...{ expenseDate: TODAY, billDate: null, amount: "1500.75", status: "POSTED", payeeName: "Landlord" },
      category: { id: categories.Rent, name: "Rent" },
      paymentMethod: { kind: "CASH" },
      financialAccount: { id: m.accounts.Cash, name: "Cash", kind: "CASH" },
      ...{ payeeGstin: null, taxableAmount: null, cgstAmount: null, sgstAmount: null, igstAmount: null },
      roundOff: null,
    });
    expect(Number(before) - Number(await balance(m.accounts.Cash!))).toBeCloseTo(1500.75);
    const [audit] = await p.audits(created.id);
    expect(audit).toMatchObject({ action: "expense.create", entity_type: "expense", tenant_id: p.shop.tenantId });
    expect(audit!.after).toMatchObject({
      ...{ expenseNumber: created.expenseNumber, amount: "1500.75", expenseDate: TODAY, billDate: null },
      ...{ financialAccountId: m.accounts.Cash, payeeName: "Landlord" },
    });
    // It never touches a ledger, and it cannot be edited or deleted.
    const entries = `SELECT (SELECT count(*) FROM supplier_ledger_entries) + (SELECT count(*) FROM customer_ledger_entries) AS n`;
    expect(await p.sql(entries)).toEqual([{ n: "0" }]);
    expect((await p.admin.patch(`${EXPENSES}/${created.id}`, { amount: "1" })).status).toBe(404);
    expect((await p.admin.delete(`${EXPENSES}/${created.id}`)).status).toBe(404);
  });

  it("follow the rules of payment methods, accounts and dates", async () => {
    const refused = (values: Row, code: string, ...fields: string[]) =>
      p.refused(() => send(expense("10", values)), 400, code, ...fields);
    await refused({ financialAccountId: m.accounts["Bank account"] }, "ACCOUNT_KIND_NOT_ALLOWED", "financialAccountId");
    await refused({ financialAccountId: randomUUID() }, "ACCOUNT_NOT_AVAILABLE", "financialAccountId");
    await refused({ paymentMethodId: randomUUID() }, "PAYMENT_METHOD_NOT_AVAILABLE", "paymentMethodId");
    await refused({ categoryId: randomUUID() }, "EXPENSE_CATEGORY_NOT_AVAILABLE", "categoryId");
    await refused({ paymentMethodId: m.methods.Cheque }, "CHEQUE_DETAILS_REQUIRED", "referenceNumber");
    await refused({ chequeDate: TODAY }, "CHEQUE_DATE_NOT_ALLOWED", "chequeDate");
    await refused({ amount: "0" }, "VALIDATION_FAILED", "amount");
    await refused({ amount: "1.001" }, "VALIDATION_FAILED", "amount");
    await refused({ expenseDate: undefined }, "VALIDATION_FAILED", "expenseDate");
    // No withholding of tax (CB-30), and nothing else that the API does not know.
    await refused({ tdsAmount: "1" }, "VALIDATION_FAILED", "tdsAmount");
    expect((await send(expense("10", { expenseDate: inDays(1) }))).status).toBe(400);
    expect((await send(expense("10", { billNumber: "7", billDate: inDays(1) }))).status).toBe(400);
    const cheque = { paymentMethodId: m.methods.Cheque, referenceNumber: "000777", chequeDate: daysAgo(1) };
    expect(await spent("10", cheque)).toMatchObject({ referenceNumber: "000777", chequeDate: daysAgo(1) });
  });

  it("warn before cash goes below zero", async () => {
    const id = data(await p.admin.post(ACCOUNTS, { name: next("Drawer"), kind: "CASH" }), 201).id;
    const request = expense("20", { financialAccountId: id });
    await p.refused(() => send(request), 409, "NEGATIVE_CASH_BALANCE");
    const created = data(await send({ ...request, confirmNegativeBalance: true }), 201);
    expect((await p.audits(created.id))[0]!.after).toMatchObject({ confirmedNegativeBalance: true });
    expect(await balance(id)).toBe("-20");
  });

  describe("with GST", () => {
    it("keep the amounts of the bill, and both dates", async () => {
      const local = await spent("118.40", gstBill({ roundOff: "0.40" }));
      expect(local).toMatchObject({
        ...{ amount: "118.4", taxableAmount: "100", cgstAmount: "9", sgstAmount: "9", igstAmount: "0" },
        // The bill is older than what may be posted, but only the payment is posted.
        ...{ roundOff: "0.4", expenseDate: TODAY, billDate: daysAgo(40) },
      });
      const integrated = gstBill({ cgstAmount: "0", sgstAmount: "0", igstAmount: "18" });
      expect(await spent("118", integrated)).toMatchObject({ igstAmount: "18", roundOff: "0" });
      expect((await p.audits(local.id))[0]!.after).toMatchObject({ taxableAmount: "100", roundOff: "0.4" });
    });

    it("are refused unless complete and adding up exactly", async () => {
      const refused = (amount: string, values: Row, code: string, ...fields: string[]) =>
        p.refused(() => send(expense(amount, values)), 400, code, ...fields);
      await refused("118.40", gstBill(), "GST_TOTAL_MISMATCH", "amount");
      await refused("119.50", gstBill({ roundOff: "1.50" }), "ROUND_OFF_TOO_HIGH", "roundOff");
      await refused("118", gstBill({ sgstAmount: null }), "GST_DETAILS_INCOMPLETE", "sgstAmount");
      await refused("117", gstBill({ sgstAmount: "8" }), "GST_INVALID", "sgstAmount");
      await refused("136", gstBill({ igstAmount: "18" }), "GST_INVALID", "igstAmount");
      await refused("118", { ...gstBill(), payeeGstin: null }, "GST_BILL_DETAILS_REQUIRED", "payeeGstin");
      await refused("118", { ...gstBill(), billDate: null }, "BILL_DATE_REQUIRED", "billDate");
      await refused("50", { billNumber: "B-1" }, "BILL_DATE_REQUIRED", "billDate");
    });
  });

  describe("that look the same", () => {
    it("need a confirmation, which is audited", async () => {
      const request = expense("77", { payeeName: "Same payee" });
      const first = data(await send(request), 201);
      await p.refused(() => send({ ...request, payeeName: "SAME PAYEE" }), 409, "POSSIBLE_DUPLICATE");
      const second = data(await send({ ...request, confirmDuplicate: true }), 201);
      expect((await p.audits(second.id))[0]!.after).toMatchObject({ confirmedDuplicateOf: first.expenseNumber });
      // Anything that makes it another expense needs none.
      for (const values of [{ amount: "78" }, { payeeName: "Same_payee" }, { categoryId: categories.Electricity }]) {
        data(await send({ ...request, ...values }), 201);
      }
      data(await reverse(first.id), 200);
      data(await reverse(second.id), 200);
      data(await send(request), 201);
    });

    it("are found by their UPI or bank reference, whatever document has it", async () => {
      const referenceNumber = next("Upi");
      const customerId = await m.customer();
      await m.received(customerId, "9", upi({ referenceNumber }));
      const same = expense("44", upi({ referenceNumber: referenceNumber.toLowerCase() }));
      await p.refused(() => send(same), 409, "POSSIBLE_DUPLICATE");
      // The number of a cheque or a receipt for cash names nothing that is unique.
      data(await send({ ...same, paymentMethodId: m.cash }), 201);

      const other = next("Upi");
      await spent("12", upi({ referenceNumber: other }));
      const receipt = m.receipt(customerId, "3", upi({ referenceNumber: other }));
      await p.refused(() => m.send("customer-receipts", receipt), 409, "POSSIBLE_DUPLICATE");
    });

    it("are not the two parts of one bill, paid together", async () => {
      const bill = { billNumber: next("Mixed"), billDate: daysAgo(2), payeeName: "Printer", ...upi() };
      const referenceNumber = next("Upi");
      const withGst = { ...gstBill(), ...bill, referenceNumber };
      const [first, second] = [
        await spent("118", withGst),
        await spent("118", { ...bill, referenceNumber, payeeGstin: "24ABCDE1234F1Z5" }),
      ];
      expect([first.billNumber, second.taxableAmount]).toEqual([second.billNumber, null]);
      // A third one is.
      await p.refused(() => send(expense("5", { ...bill, referenceNumber })), 409, "POSSIBLE_DUPLICATE");
      await p.refused(() => send(expense("118", withGst)), 409, "POSSIBLE_DUPLICATE");
    });

    it("are noticed at the same moment", async () => {
      const equal = expense("61", { payeeName: next("Twice") });
      const sameReference = upi({ referenceNumber: next("Upi") });
      for (const requests of [
        [equal, equal],
        [expense("62", sameReference), expense("63", { ...sameReference, categoryId: categories.Electricity })],
      ]) {
        const responses = await overlapping(
          p.database.owner,
          p.shop.tenantId,
          requests.map((request) => () => send(request)),
        );
        expect(outcomes(responses)).toEqual(["201", "409 POSSIBLE_DUPLICATE"]);
      }
    });
  });

  it("are recorded once for each idempotency key", async () => {
    const id = await newBank();
    const key = randomUUID();
    const request = expense("25", upi({ financialAccountId: id }));
    const [first, second] = await Promise.all([send(request, p.admin, key), send(request, p.admin, key)]);
    expect(data(first, 201).id).toBe(data(second, 201).id);
    expect(await balance(id)).toBe("-25");
    await p.refused(() => send({ ...request, amount: "26" }, p.admin, key), 422, "IDEMPOTENCY_KEY_REUSED");
    expect((await p.admin.post(EXPENSES, request)).status).toBe(400);
  });

  it("are taken back whole, once, with a reason", async () => {
    const id = await newBank();
    const created = await spent("90", upi({ financialAccountId: id }));
    await p.refused(() => reverse(created.id, { reason: " " }), 400, "VALIDATION_FAILED", "reason");
    await p.refused(() => reverse(created.id, { moneyMoved: true }), 400, "MONEY_MOVED_NOT_APPLICABLE", "moneyMoved");
    const undo = () => reverse(created.id);
    expect(outcomes(await overlapping(p.database.owner, p.shop.tenantId, [undo, undo]))).toEqual([
      "200",
      "409 EXPENSE_NOT_POSTED",
    ]);
    expect(await balance(id)).toBe("0");
    expect(data(await p.admin.get(`${EXPENSES}/${created.id}`), 200)).toMatchObject({
      ...{ status: "REVERSED", reversalReason: "Entered twice", amount: "90", reversedById: expect.any(String) },
    });
    const audits = await p.audits(created.id);
    expect(audits.map(({ action }) => action)).toEqual(["expense.create", "expense.reverse"]);
    expect(audits[1]!.after).toMatchObject({ reason: "Entered twice", date: TODAY });
  });

  it("from before the opening balance ask whether money comes back", async () => {
    const id = await newBank();
    const old = (amount: string) => spent(amount, upi({ financialAccountId: id, expenseDate: daysAgo(3) }));
    const [returned, never] = [await old("30"), await old("31")];
    const opening = { financialAccountId: id, adjustmentDate: daysAgo(1) };
    await m.adjusted("OPENING_BALANCE", "100", opening);
    await p.refused(() => reverse(returned.id), 409, "MONEY_MOVED_REQUIRED");
    data(await reverse(returned.id, { moneyMoved: true }), 200);
    expect(await balance(id)).toBe("130");
    data(await reverse(never.id, { moneyMoved: false }), 200);
    expect(await balance(id)).toBe("130");
    expect((await p.audits(never.id))[1]!.after).toMatchObject({ moneyMoved: false });
  });

  it("are found by what is known about them, with their total", async () => {
    const categoryId = data(await p.admin.post(CATEGORIES, { name: next("Freight") }), 201).id;
    const financialAccountId = await newBank();
    const at = upi({ categoryId, financialAccountId });
    const old = await spent("10.10", { ...at, expenseDate: daysAgo(5), description: "100% cotton_bags" });
    const billed = await spent("20.20", {
      ...at,
      billNumber: "ZX-9",
      billDate: daysAgo(30),
      payeeName: "Quick Couriers",
    });
    const mistake = await spent("40.40", { ...at, billNumber: "ZX-10", billDate: daysAgo(10) });
    data(await reverse(mistake.id), 200);
    const find = async (query: string) => {
      const response = await p.admin.get(`${EXPENSES}?categoryId=${categoryId}&${query}`);
      const rows = data(response, 200).map(({ id }: Row) => id);
      return [rows, response.body.meta.total, response.body.meta.amount];
    };
    // The total leaves out what was reversed, on all pages.
    expect(await find("")).toEqual([[mistake.id, billed.id, old.id], 3, "30.3"]);
    expect(await find("pageSize=1")).toEqual([[mistake.id], 3, "30.3"]);
    expect(await find("status=REVERSED")).toEqual([[mistake.id], 1, "0"]);
    expect(await find("search=quick+cour")).toEqual([[billed.id], 1, "20.2"]);
    expect(await find("search=100%25")).toEqual([[old.id], 1, "10.1"]);
    expect(await find("search=zx-9")).toEqual([[billed.id], 1, "20.2"]);
    expect(await find(`expenseDateTo=${daysAgo(4)}`)).toEqual([[old.id], 1, "10.1"]);
    expect(await find(`billDateFrom=${daysAgo(30)}&billDateTo=${daysAgo(20)}`)).toEqual([[billed.id], 1, "20.2"]);
    expect((await find("sortBy=billDate&sortOrder=asc"))[0]).toEqual([billed.id, mistake.id, old.id]);
    expect((await find(`financialAccountId=${financialAccountId}`))[1]).toBe(3);
    expect((await find(`financialAccountId=${m.accounts.Cash}`))[1]).toBe(0);
  });

  it("need permissions that staff do not have, each its own", async () => {
    const { id } = await spent("11");
    const { staff, outsider } = p;
    for (const response of [
      await staff.get(EXPENSES),
      await staff.get(`${EXPENSES}/${id}`),
      await staff.get(CATEGORIES),
      await staff.post(CATEGORIES, { name: "Mine" }),
      await send(expense("1"), staff),
      await reverse(id, {}, staff),
    ]) {
      expect(response.status).toBe(403);
    }
    const [viewer, creator] = [await p.userWith("expenses:view"), await p.userWith("expenses:create")];
    expect((await viewer.get(`${EXPENSES}/${id}`)).status).toBe(200);
    expect((await send(expense("1"), viewer)).status).toBe(403);
    expect((await creator.get(EXPENSES)).status).toBe(403);
    expect((await creator.get(CATEGORIES)).status).toBe(200);
    const created = data(await send(expense("1"), creator), 201);
    expect((await reverse(created.id, {}, creator)).status).toBe(403);
    expect((await reverse(created.id, {}, await p.userWith("expenses:reverse"))).status).toBe(200);
    expect((await creator.post(CATEGORIES, { name: "Mine" })).status).toBe(403);

    // Another business finds none of it, and cannot use it.
    expect((await outsider.get(`${EXPENSES}/${id}`)).status).toBe(404);
    expect(data(await outsider.get(EXPENSES), 200)).toEqual([]);
    await p.refused(() => reverse(id, {}, outsider), 404, "EXPENSE_NOT_FOUND");
    const rename = () => outsider.patch(`${CATEGORIES}/${categories.Rent}`, { name: "Taken" });
    await p.refused(rename, 404, "EXPENSE_CATEGORY_NOT_FOUND");
    await p.refused(() => send(expense("1"), outsider), 400, "EXPENSE_CATEGORY_NOT_AVAILABLE", "categoryId");
    const spoofed = { ...expense("1"), tenantId: p.otherShop.tenantId };
    await p.refused(() => send(spoofed), 400, "VALIDATION_FAILED", "tenantId");
  });
});
