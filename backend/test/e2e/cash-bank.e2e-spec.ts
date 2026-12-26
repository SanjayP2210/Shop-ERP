import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "@jest/globals";
import type { Browser } from "../support/accounts.ts";
import { type Row, databaseUrl } from "../support/database.ts";
import { next } from "../support/fixtures.ts";
import { ACCOUNTS, ADJUSTMENTS, METHODS, Money, PAYMENTS, TRANSFERS } from "../support/money.ts";
import { heldUp, overlapping } from "../support/overlap.ts";
import { type Purchasing, TODAY, YEAR, data, daysAgo, inDays, outcomes } from "../support/purchasing.ts";
import { runSeed } from "../support/seed.ts";

const VIEW = ["financial-accounts:view", "inventory:view-cost"];

describe("cash and bank accounts", () => {
  let m: Money;
  let p: Purchasing;

  beforeAll(async () => {
    m = await Money.start();
    p = m.p;
  });
  // After every single workflow, the accounts agree with the documents, and so do the ledgers.
  afterEach(() => m?.reconcile());
  afterAll(() => p?.stop());

  const newAccount = async (kind: "CASH" | "BANK" = "CASH", values: Row = {}): Promise<string> =>
    data(await p.admin.post(ACCOUNTS, { name: next("Account"), kind, ...values }), 201).id;
  const account = async (id: string) => data(await p.admin.get(`${ACCOUNTS}/${id}`), 200);
  const balance = async (id: string): Promise<string> => (await account(id)).balance;
  const statement = async (id: string, query = "") =>
    data(await p.admin.get(`${ACCOUNTS}/${id}/statement${query}`), 200);
  const adjusted = (financialAccountId: string, adjustmentType: string, amount: string, values: Row = {}) =>
    m.adjusted(adjustmentType, amount, { financialAccountId, notes: "Noted", ...values });
  /** What is in the drawer at the start of a day. */
  const opens = (id: string, amount: string, adjustmentDate = TODAY, values: Row = {}) =>
    adjusted(id, "OPENING_BALANCE", amount, { adjustmentDate, ...values });
  const adjustment = (financialAccountId: string, adjustmentType: string, amount: string, values: Row = {}) => ({
    ...{ financialAccountId, adjustmentType, amount, adjustmentDate: TODAY, notes: "Noted", ...values },
  });
  const transfer = (fromAccountId: string, toAccountId: string, amount: string, values: Row = {}) => ({
    ...{ fromAccountId, toAccountId, amount, transferDate: TODAY, ...values },
  });
  const transferred = async (...request: Parameters<typeof transfer>) =>
    data(await m.send("account-transfers", transfer(...request)), 201);
  const reverse = (path: string, id: string, values: Row = {}) =>
    p.admin.post(`${path}/${id}/reverse`, { reason: "By mistake", ...values });
  const lastAudit = async (id: string) => (await p.audits(id)).at(-1)!;

  describe("accounts", () => {
    it("start with cash and a bank account, which the payment methods use by default", async () => {
      const options = data(await p.staff.get(`${ACCOUNTS}/options`), 200);
      expect(options.map(({ name, kind }: Row) => [name, kind])).toEqual([
        ["Bank account", "BANK"],
        ["Cash", "CASH"],
      ]);
      const methods = data(await p.owner.get(METHODS), 200) as { id: string; kind: string }[];
      const of = (kinds: string[]) =>
        methods
          .filter(({ kind }) => kinds.includes(kind))
          .map(({ id }) => id)
          .sort();
      expect([...options[1].defaultForMethodIds].sort()).toEqual(of(["CASH"]));
      expect([...options[0].defaultForMethodIds].sort()).toEqual(of(["UPI", "BANK_TRANSFER", "CHEQUE"]));
      // Repeating the seed changes nothing.
      const tables = "SELECT count(*) FROM financial_accounts UNION ALL SELECT count(*) FROM payment_method_accounts";
      const before = await p.sql(tables);
      await runSeed(databaseUrl(p.database.owner.name));
      expect(await p.sql(tables)).toEqual(before);
    });

    it("are created and changed, but keep their kind", async () => {
      const name = next("Current account");
      const values = { name, kind: "BANK", bankName: "Any Bank", accountNumberLast4: "0042", notes: "Main branch" };
      const created = data(await p.admin.post(ACCOUNTS, values), 201);
      expect(created).toMatchObject({ ...values, status: "ACTIVE", defaultFor: [] });
      expect(await account(created.id)).toMatchObject({ balance: "0", openingBalance: null });
      expect(await lastAudit(created.id)).toMatchObject({ action: "financial-account.create", after: values });

      const change = { name: `${name} 2`, accountNumberLast4: null };
      const url = `${ACCOUNTS}/${created.id}`;
      expect(data(await p.admin.patch(url, change), 200)).toMatchObject({ ...values, ...change });
      expect(await lastAudit(created.id)).toMatchObject({
        action: "financial-account.update",
        before: { name, accountNumberLast4: "0042" },
        after: change,
      });
      expect((await p.admin.patch(url, { kind: "CASH" })).status).toBe(400);

      const create = (request: Row) => () => p.admin.post(ACCOUNTS, request);
      await p.refused(create({ name: ` ${name.toUpperCase()} 2 `, kind: "CASH" }), 409, "ACCOUNT_NAME_EXISTS", "name");
      await p.refused(
        create({ name: next("Drawer"), kind: "CASH", bankName: "Any Bank" }),
        ...([400, "BANK_DETAILS_NOT_ALLOWED", "bankName"] as const),
      );
      // Never the whole number (CB-27).
      for (const accountNumberLast4 of ["123456789012", "12", "12a4"]) {
        const request = { name: next("Bank"), kind: "BANK", accountNumberLast4 };
        await p.refused(create(request), 400, "VALIDATION_FAILED", "accountNumberLast4");
      }
    });

    it("are deactivated only when empty and not needed by a payment method", async () => {
      const id = await newAccount("CASH");
      const other = await newAccount("CASH");
      const deactivate = (of = id) => p.admin.post(`${ACCOUNTS}/${of}/deactivate`);
      await p.refused(() => deactivate(m.accounts.Cash), 409, "ACCOUNT_IS_DEFAULT");
      await adjusted(id, "OWNER_CONTRIBUTION", "50");
      await p.refused(() => deactivate(), 409, "ACCOUNT_NOT_EMPTY");
      const moved = await transferred(id, other, "50");
      expect(data(await deactivate(), 200).status).toBe("INACTIVE");
      expect(await lastAudit(id)).toMatchObject({
        action: "financial-account.deactivate",
        after: { status: "INACTIVE" },
      });

      // It takes nothing new, and is no longer offered, but what was recorded can still be taken back.
      const names = data(await p.staff.get(`${ACCOUNTS}/options`), 200).map((option: Row) => option.id);
      expect([names.includes(id), names.includes(other)]).toEqual([false, true]);
      const customerId = await m.customer();
      await p.refused(
        () => m.send("customer-receipts", m.receipt(customerId, "5", { financialAccountId: id })),
        ...([400, "ACCOUNT_NOT_AVAILABLE", "financialAccountId"] as const),
      );
      await p.refused(
        () => m.send("account-transfers", transfer(other, id, "5")),
        ...([400, "ACCOUNT_NOT_AVAILABLE", "toAccountId"] as const),
      );
      data(await reverse(TRANSFERS, moved.id), 200);
      expect([await balance(id), await balance(other)]).toEqual(["50", "0"]);
      expect(data(await p.admin.post(`${ACCOUNTS}/${id}/activate`), 200).status).toBe("ACTIVE");
    });

    it("can be the default of a payment method that fits", async () => {
      const add = async (kind: string) => data(await p.admin.post(METHODS, { name: next(kind), kind }), 201).id;
      const [bank, cash] = [await newAccount("BANK"), await newAccount("CASH")];
      const [upi, other] = [await add("UPI"), await add("OTHER")];
      const setDefault = (method: string, financialAccountId: string) =>
        p.admin.put(`${ACCOUNTS}/defaults/${method}`, { financialAccountId });
      const send = async (paymentMethodId: string, values: Row = {}) => {
        const receipt = m.receipt(p.shop.customerId, "10", { paymentMethodId, confirmDuplicate: true, ...values });
        return m.send("customer-receipts", receipt);
      };

      await p.refused(() => send(upi), 400, "ACCOUNT_REQUIRED", "financialAccountId");
      await p.refused(() => setDefault(upi, cash), 400, "ACCOUNT_KIND_NOT_ALLOWED", "financialAccountId");
      expect(data(await setDefault(upi, bank), 200)).toMatchObject({ id: bank, defaultFor: [{ id: upi }] });
      expect(await lastAudit(upi)).toMatchObject({
        action: "financial-account.set-default",
        before: { financialAccountId: null },
        after: { financialAccountId: bank },
      });
      expect(data(await send(upi), 201).financialAccount.id).toBe(bank);
      // Another account can be named each time, if it fits. A method of the kind OTHER takes either.
      const second = await newAccount("BANK");
      expect(data(await send(upi, { financialAccountId: second }), 201).financialAccount.id).toBe(second);
      await p.refused(
        () => send(upi, { financialAccountId: cash }),
        ...([400, "ACCOUNT_KIND_NOT_ALLOWED", "financialAccountId"] as const),
      );
      await p.refused(() => send(other), 400, "ACCOUNT_REQUIRED", "financialAccountId");
      data(await setDefault(other, cash), 200);
      data(await setDefault(other, second), 200);
      expect(data(await send(other), 201).financialAccount.id).toBe(second);
      expect([await balance(bank), await balance(second)]).toEqual(["10", "20"]);
    });
  });

  describe("payments", () => {
    it("move money in one account each, and back", async () => {
      const id = await newAccount();
      const at = { financialAccountId: id };
      const [customerId, supplierId] = [await m.customer(), await m.newSupplier()];
      const receipt = await m.received(customerId, "100.10", at);
      expect(receipt.financialAccount).toMatchObject({ id, kind: "CASH" });
      const paid = await m.paid(supplierId, "30.05", at);
      const credit = (paymentId: string, amount: string) => [{ type: "PAYMENT", id: paymentId, amount }];
      const back = { paymentDate: TODAY, paymentMethodId: m.cash, ...at };
      const refund = data(
        await m.send("customer-refunds", { customerId, credits: credit(receipt.id, "20.20"), ...back }),
        201,
      );
      const returned = data(
        await m.send("supplier-refunds", { supplierId, credits: credit(paid.id, "10.15"), ...back }),
        201,
      );
      const { entries, closingBalance } = await statement(id);
      expect(entries.map((e: Row) => [e.type, e.moneyIn, e.moneyOut, e.balance, e.documentNumber])).toEqual([
        ["CUSTOMER_RECEIPT", "100.1", "0", "100.1", receipt.paymentNumber],
        ["SUPPLIER_PAYMENT", "0", "30.05", "70.05", paid.paymentNumber],
        ["CUSTOMER_REFUND", "0", "20.2", "49.85", refund.paymentNumber],
        ["SUPPLIER_REFUND", "10.15", "0", "60", returned.paymentNumber],
      ]);
      expect(closingBalance).toBe("60");
      const found = data(await p.admin.get(`${PAYMENTS}?financialAccountId=${id}`), 200);
      expect(found).toHaveLength(4);

      data(await m.reverse(refund.id, p.admin, "Not paid out", { confirmMoneyReturned: true }), 200);
      data(await m.reverse(receipt.id), 200);
      expect(await balance(id)).toBe("-19.9");
      expect((await statement(id)).entries.at(-1)).toMatchObject({
        ...{ type: "REVERSAL", moneyOut: "100.1", documentNumber: receipt.paymentNumber },
        document: { type: "PAYMENT", id: receipt.id },
      });
    });

    it("let staff record receipts, and nothing else about money", async () => {
      const customerId = await m.customer();
      const before = await balance(m.accounts.Cash!);
      const receipt = data(await m.send("customer-receipts", m.receipt(customerId, "12.34"), p.staff), 201);
      expect(receipt.financialAccount).toEqual({ id: m.accounts.Cash, name: "Cash", kind: "CASH" });
      const [entry] = await p.sql("SELECT * FROM account_entries WHERE payment_id = $1", [receipt.id]);
      expect(entry).toMatchObject({ entry_type: "CUSTOMER_RECEIPT", money_in: "12.34", tenant_id: p.shop.tenantId });
      expect(Number(await balance(m.accounts.Cash!)) - Number(before)).toBeCloseTo(12.34);

      // Names without balances or bank details.
      const [option] = data(await p.staff.get(`${ACCOUNTS}/options`), 200);
      expect(Object.keys(option).sort()).toEqual(["defaultForMethodIds", "id", "kind", "name"]);
      const id = m.accounts.Cash!;
      const { Cash: cash, "Bank account": bank } = m.accounts;
      for (const send of [
        () => p.staff.get(ACCOUNTS),
        () => p.staff.get(`${ACCOUNTS}/${id}`),
        () => p.staff.get(`${ACCOUNTS}/${id}/statement`),
        () => p.staff.post(ACCOUNTS, { name: "Mine", kind: "CASH" }),
        () => p.staff.patch(`${ACCOUNTS}/${id}`, { name: "Mine" }),
        () => p.staff.post(`${ACCOUNTS}/${id}/activate`),
        () => p.staff.post(`${ACCOUNTS}/${id}/deactivate`),
        () => p.staff.put(`${ACCOUNTS}/defaults/${m.cash}`, { financialAccountId: id }),
        () => p.staff.get(ADJUSTMENTS),
        () => p.staff.get(TRANSFERS),
        () => m.send("account-adjustments", adjustment(id, "OWNER_CONTRIBUTION", "1"), p.staff),
        () => m.send("account-transfers", transfer(cash!, bank!, "1"), p.staff),
        () => p.staff.post(`${ADJUSTMENTS}/${randomUUID()}/reverse`, { reason: "No" }),
        () => p.staff.post(`${TRANSFERS}/${randomUUID()}/reverse`, { reason: "No" }),
        () => m.reverse(receipt.id, p.staff),
      ]) {
        expect((await send()).status).toBe(403);
      }
    });

    it("need each permission of its own", async () => {
      const id = m.accounts.Cash!;
      // Balances also tell what suppliers are paid (CB-25).
      for (const browser of [await p.userWith(VIEW[0]!), await p.userWith(VIEW[1]!)]) {
        expect((await browser.get(ACCOUNTS)).status).toBe(403);
        expect((await browser.get(`${ACCOUNTS}/${id}/statement`)).status).toBe(403);
        expect((await browser.get(ADJUSTMENTS)).status).toBe(403);
      }
      const viewer = await p.userWith(...VIEW);
      expect((await viewer.get(ACCOUNTS)).status).toBe(200);
      const contribution = adjustment(id, "OWNER_CONTRIBUTION", "1");
      expect((await m.send("account-adjustments", contribution, viewer)).status).toBe(403);
      const recorder = await p.userWith("account-transactions:create");
      const created = data(await m.send("account-adjustments", contribution, recorder), 201);
      const undo = (browser: Browser) => browser.post(`${ADJUSTMENTS}/${created.id}/reverse`, { reason: "Test" });
      expect((await undo(recorder)).status).toBe(403);
      expect((await undo(await p.userWith("account-transactions:reverse"))).status).toBe(200);
    });

    it("warn before cash goes below zero, and go on once that is confirmed", async () => {
      const id = await newAccount();
      const at = { financialAccountId: id };
      const supplierId = await m.newSupplier();
      await adjusted(id, "OWNER_CONTRIBUTION", "100");
      data(await m.send("supplier-payments", m.supplierPayment(supplierId, "100", at)), 201);
      const one = m.supplierPayment(supplierId, "0.01", at);
      await p.refused(() => m.send("supplier-payments", one), 409, "NEGATIVE_CASH_BALANCE");
      const withdrawal = adjustment(id, "OWNER_WITHDRAWAL", "1");
      await p.refused(() => m.send("account-adjustments", withdrawal), 409, "NEGATIVE_CASH_BALANCE");
      await p.refused(
        () => m.send("account-transfers", transfer(id, m.accounts["Bank account"]!, "1")),
        ...([409, "NEGATIVE_CASH_BALANCE"] as const),
      );
      // The answer tells no balance to someone who may not see one.
      const payer = await p.userWith("supplier-payments:create");
      expect((await m.send("supplier-payments", one, payer)).body.message).not.toMatch(/\d/);

      const paid = data(await m.send("supplier-payments", { ...one, confirmNegativeBalance: true }), 201);
      expect((await lastAudit(paid.id)).after).toMatchObject({
        confirmedNegativeBalance: true,
        financialAccountId: id,
      });
      expect(await balance(id)).toBe("-0.01");
      // A bank account may be overdrawn. A payment that did not need the confirmation does not claim one.
      const bank = { financialAccountId: await newAccount("BANK"), paymentMethodId: m.methods.UPI };
      const overdrawn = await m.paid(supplierId, "5", { ...bank, confirmNegativeBalance: true });
      expect((await lastAudit(overdrawn.id)).after).not.toHaveProperty("confirmedNegativeBalance");
      expect(await balance(bank.financialAccountId)).toBe("-5");
    });

    it("cannot spend the last cash twice at the same moment", async () => {
      const id = await newAccount();
      const [a, b] = [await m.newSupplier(), await m.newSupplier()];
      await adjusted(id, "OWNER_CONTRIBUTION", "100");
      const pay = (supplierId: string) => () =>
        m.send("supplier-payments", m.supplierPayment(supplierId, "60", { financialAccountId: id }));
      const responses = await overlapping(p.database.owner, p.shop.tenantId, [pay(a), pay(b)]);
      expect(outcomes(responses)).toEqual(["201", "409 NEGATIVE_CASH_BALANCE"]);
      expect(await balance(id)).toBe("40");
    });
  });

  describe("opening balances", () => {
    it("say from when the entries of an account count", async () => {
      const id = await newAccount();
      const at = { financialAccountId: id };
      const customerId = await m.customer();
      const before = await m.received(customerId, "70", { ...at, paymentDate: daysAgo(3) });
      const same = await m.received(customerId, "5", { ...at, paymentDate: daysAgo(2) });
      const opening = await opens(id, "1000", daysAgo(2), { notes: null });
      expect(opening).toMatchObject({
        adjustmentType: "OPENING_BALANCE",
        direction: "IN",
        amount: "1000",
        notes: null,
      });
      await m.received(customerId, "7", { ...at, paymentDate: daysAgo(1) });
      expect(await account(id)).toMatchObject({
        balance: "1012",
        openingBalance: { id: opening.id, date: daysAgo(2), direction: "IN", amount: "1000" },
      });
      // The day starts with its opening balance, although it was entered later.
      const { entries, ...totals } = await statement(id);
      expect(entries.map((e: Row) => [e.date, e.documentNumber, e.counted, e.balance])).toEqual([
        [daysAgo(3), before.paymentNumber, false, null],
        [daysAgo(2), opening.adjustmentNumber, true, "1000"],
        [daysAgo(2), same.paymentNumber, true, "1005"],
        [daysAgo(1), expect.any(String), true, "1012"],
      ]);
      expect(totals).toMatchObject({ openingBalance: "0", totalMoneyIn: "1012", closingBalance: "1012" });
      // Paging and dates do not change the balance after an entry.
      const response = await p.admin.get(`${ACCOUNTS}/${id}/statement?dateFrom=${daysAgo(2)}&page=2&pageSize=2`);
      expect(response.body.meta).toEqual({ page: 2, pageSize: 2, total: 3 });
      expect(data(response, 200)).toMatchObject({ openingBalance: "0", entries: [{ balance: "1012" }] });
      expect(await statement(id, `?dateFrom=${daysAgo(1)}&dateTo=${daysAgo(1)}`)).toMatchObject({
        ...{ openingBalance: "1005", totalMoneyIn: "7", totalMoneyOut: "0", closingBalance: "1012" },
        entries: [{ balance: "1012" }],
      });

      // An older payment is recorded, but the opening balance already contains it.
      await m.received(customerId, "3", { ...at, paymentDate: daysAgo(4) });
      const supplierId = await m.newSupplier();
      await m.paid(supplierId, "5000", { ...at, paymentDate: daysAgo(4) });
      expect(await balance(id)).toBe("1012");
    });

    it("are entered once, and again after a reversal", async () => {
      const id = await newAccount();
      const opening = await opens(id, "0", daysAgo(1));
      expect(opening.amount).toBe("0");
      const again = adjustment(id, "OPENING_BALANCE", "100", { adjustmentDate: daysAgo(1) });
      const refused = [409, "ACCOUNT_OPENING_BALANCE_EXISTS", "financialAccountId"] as const;
      await p.refused(() => m.send("account-adjustments", again), ...refused);
      await p.refused(
        () => reverse(ADJUSTMENTS, opening.id, { moneyMoved: true }),
        ...([400, "MONEY_MOVED_NOT_APPLICABLE", "moneyMoved"] as const),
      );
      data(await reverse(ADJUSTMENTS, opening.id), 200);
      await p.refused(() => reverse(ADJUSTMENTS, opening.id), 409, "ADJUSTMENT_NOT_POSTED");
      expect(await account(id)).toMatchObject({ balance: "0", openingBalance: null });
      await opens(id, "100", daysAgo(2));
      expect(await balance(id)).toBe("100");
    });

    it("can be overdrawn at a bank, but not in a drawer", async () => {
      const bank = await newAccount("BANK");
      await opens(bank, "250.50", TODAY, { direction: "OUT" });
      expect(await account(bank)).toMatchObject({ balance: "-250.5", openingBalance: { direction: "OUT" } });
      const cash = await newAccount("CASH");
      const overdrawn = adjustment(cash, "OPENING_BALANCE", "1", { direction: "OUT" });
      await p.refused(() => m.send("account-adjustments", overdrawn), 400, "DIRECTION_NOT_ALLOWED", "direction");

      // Too little for what was already paid since then.
      await adjusted(cash, "OWNER_CONTRIBUTION", "80", { adjustmentDate: daysAgo(3) });
      await m.paid(await m.newSupplier(), "80", { financialAccountId: cash });
      const short = adjustment(cash, "OPENING_BALANCE", "79", { adjustmentDate: daysAgo(1) });
      await p.refused(() => m.send("account-adjustments", short), 409, "NEGATIVE_CASH_BALANCE");
      const confirmed = data(await m.send("account-adjustments", { ...short, confirmNegativeBalance: true }), 201);
      expect((await lastAudit(confirmed.id)).after).toMatchObject({ confirmedNegativeBalance: true });
      expect(await balance(cash)).toBe("-1");
    });

    it("ask whether money moves when something older is reversed", async () => {
      const id = await newAccount("BANK");
      const at = { financialAccountId: id, paymentMethodId: m.methods.Cheque, chequeDate: daysAgo(3) };
      const customerId = await m.customer();
      const cheque = (referenceNumber: string) =>
        m.received(customerId, "40", { ...at, referenceNumber, paymentDate: daysAgo(3) });
      const [bounced, mistaken] = [await cheque("000001"), await cheque("000002")];
      await opens(id, "500", daysAgo(2));
      const later = await m.received(customerId, "9", { financialAccountId: id, paymentMethodId: m.methods.UPI });
      expect(await balance(id)).toBe("509");

      await p.refused(() => m.reverse(bounced.id), 409, "MONEY_MOVED_REQUIRED");
      const notNeeded = [400, "MONEY_MOVED_NOT_APPLICABLE", "moneyMoved"] as const;
      await p.refused(() => m.reverse(later.id, p.admin, "No", { moneyMoved: true }), ...notNeeded);
      // The bank takes the money of the cheque back now.
      data(await m.reverse(bounced.id, p.admin, "Cheque bounced", { moneyMoved: true }), 200);
      expect(await balance(id)).toBe("469");
      expect((await lastAudit(bounced.id)).after).toMatchObject({ moneyMoved: true });
      // This one was never paid in, so the opening balance is right without it.
      data(await m.reverse(mistaken.id, p.admin, "Entered twice", { moneyMoved: false }), 200);
      expect(await balance(id)).toBe("469");
      expect((await lastAudit(mistaken.id)).after).toMatchObject({ moneyMoved: false });
      const { entries } = await statement(id);
      expect(
        entries
          .filter(({ document }: { document: Row }) => document.id === mistaken.id)
          .map((e: Row) => [e.type, e.date, e.counted]),
      ).toEqual([
        ["CUSTOMER_RECEIPT", daysAgo(3), false],
        ["REVERSAL", daysAgo(3), false],
      ]);
      data(await m.reverse(later.id), 200);
      expect((await lastAudit(later.id)).after).not.toHaveProperty("moneyMoved");
      expect(await balance(id)).toBe("460");
    });

    it("do not come between a document and its reversal, if nobody was asked", async () => {
      const id = await newAccount();
      const receipt = await m.received(await m.customer(), "25", { financialAccountId: id, paymentDate: daysAgo(3) });
      data(await m.reverse(receipt.id), 200);
      const between = adjustment(id, "OPENING_BALANCE", "100", { adjustmentDate: daysAgo(1) });
      const refused = [409, "OPENING_BALANCE_SPLITS_REVERSAL", "adjustmentDate"] as const;
      await p.refused(() => m.send("account-adjustments", between), ...refused);
      // Before both of them, they cancel out.
      const opening = await opens(id, "100", daysAgo(3));
      expect(await balance(id)).toBe("100");
      data(await reverse(ADJUSTMENTS, opening.id), 200);
      expect(await balance(id)).toBe("0");
    });

    it("can move after the answer was given, without changing what it means", async () => {
      const id = await newAccount();
      const receipt = await m.received(await m.customer(), "25", { financialAccountId: id, paymentDate: daysAgo(3) });
      const first = await opens(id, "100", daysAgo(1));
      data(await m.reverse(receipt.id, p.admin, "Returned", { moneyMoved: true }), 200);
      expect(await balance(id)).toBe("75");
      data(await reverse(ADJUSTMENTS, first.id), 200);
      await opens(id, "110", daysAgo(2));
      expect(await balance(id)).toBe("85");
    });
  });

  describe("adjustments", () => {
    it("record money of the owner, count differences and other money, without income or expense", async () => {
      const id = await newAccount();
      for (const [type, amount, values, after] of [
        ["OWNER_CONTRIBUTION", "500", {}, "500"],
        ["OWNER_WITHDRAWAL", "120.50", {}, "379.5"],
        ["COUNT_DIFFERENCE", "0.50", { direction: "IN" }, "380"],
        ["COUNT_DIFFERENCE", "10", { direction: "OUT" }, "370"],
        ["OTHER", "30", { direction: "IN" }, "400"],
      ] as const) {
        const created = await adjusted(id, type, amount, values);
        expect(created.adjustmentNumber).toMatch(new RegExp(`^CBA/${YEAR}/\\d{5}$`));
        expect(await balance(id)).toBe(after);
        expect(await lastAudit(created.id)).toMatchObject({
          action: "account-adjustment.create",
          after: { adjustmentType: type, financialAccountId: id, notes: "Noted" },
        });
      }
      const list = (query: string) => p.admin.get(`${ADJUSTMENTS}?financialAccountId=${id}&${query}`);
      expect((await list("adjustmentType=COUNT_DIFFERENCE")).body.meta.total).toBe(2);
      expect((await list(`dateTo=${daysAgo(1)}`)).body.meta.total).toBe(0);

      const send = (type: string, amount: string, values: Row) => () =>
        m.send("account-adjustments", adjustment(id, type, amount, values));
      await p.refused(send("OTHER", "1", { direction: "IN", notes: null }), 400, "NOTES_REQUIRED", "notes");
      await p.refused(send("OWNER_WITHDRAWAL", "0", {}), 400, "AMOUNT_REQUIRED", "amount");
      await p.refused(send("COUNT_DIFFERENCE", "1", {}), 400, "DIRECTION_REQUIRED", "direction");
      await p.refused(
        send("OWNER_CONTRIBUTION", "1", { direction: "OUT" }),
        ...([400, "DIRECTION_NOT_ALLOWED", "direction"] as const),
      );
      await p.refused(send("OTHER", "0.001", { direction: "IN" }), 400, "VALIDATION_FAILED", "amount");
      expect((await send("OTHER", "1", { direction: "IN", adjustmentDate: inDays(1) })()).status).toBe(400);
    });

    it("are taken back once, with a reason", async () => {
      const id = await newAccount();
      const { id: adjustmentId } = await adjusted(id, "OWNER_CONTRIBUTION", "75");
      const url = `${ADJUSTMENTS}/${adjustmentId}/reverse`;
      await p.refused(() => p.admin.post(url, {}), 400, "VALIDATION_FAILED", "reason");
      const undo = () => p.admin.post(url, { reason: "By mistake" });
      const responses = await overlapping(p.database.owner, p.shop.tenantId, [undo, undo]);
      expect(outcomes(responses)).toEqual(["200", "409 ADJUSTMENT_NOT_POSTED"]);
      expect(data(await p.admin.get(`${ADJUSTMENTS}/${adjustmentId}`), 200)).toMatchObject({
        ...{ status: "REVERSED", reversalReason: "By mistake", reversedById: expect.any(String) },
      });
      expect(await balance(id)).toBe("0");
      expect((await p.audits(adjustmentId)).map(({ action }) => action)).toEqual([
        "account-adjustment.create",
        "account-adjustment.reverse",
      ]);
    });
  });

  describe("transfers", () => {
    it("move money between any two accounts, both at once", async () => {
      const [drawer, counter] = [await newAccount("CASH"), await newAccount("CASH")];
      const [bank, savings] = [await newAccount("BANK"), await newAccount("BANK")];
      await adjusted(drawer, "OWNER_CONTRIBUTION", "1000");
      const deposit = await transferred(drawer, bank, "600.60", { notes: "Paid in" });
      expect(deposit).toMatchObject({
        transferNumber: expect.stringMatching(new RegExp(`^TRF/${YEAR}/\\d{5}$`)),
        ...{ fromAccount: { id: drawer }, toAccount: { id: bank }, amount: "600.6", status: "POSTED" },
      });
      await transferred(bank, savings, "100", { referenceNumber: next("NEFT") });
      await transferred(drawer, counter, "50");
      await transferred(bank, counter, "0.60");
      const all = async () => Promise.all([drawer, counter, bank, savings].map(balance));
      expect(await all()).toEqual(["349.4", "50.6", "500", "100"]);
      expect(await lastAudit(deposit.id)).toMatchObject({
        action: "account-transfer.create",
        after: { fromAccountId: drawer, toAccountId: bank, amount: "600.6" },
      });
      expect((await p.admin.get(`${TRANSFERS}?financialAccountId=${counter}`)).body.meta.total).toBe(2);

      const undo = () => reverse(TRANSFERS, deposit.id);
      expect(outcomes(await overlapping(p.database.owner, p.shop.tenantId, [undo, undo]))).toEqual([
        "200",
        "409 TRANSFER_NOT_POSTED",
      ]);
      expect(await all()).toEqual(["950", "50.6", "-100.6", "100"]);
      expect(await lastAudit(deposit.id)).toMatchObject({
        action: "account-transfer.reverse",
        after: { status: "REVERSED", reason: "By mistake", date: TODAY },
      });
    });

    it("need two accounts and an amount, and warn about the same transfer", async () => {
      const [a, b] = [await newAccount("BANK"), await newAccount("BANK")];
      const send = (request: Row) => () => m.send("account-transfers", request);
      await p.refused(send(transfer(a, a, "1")), 400, "SAME_ACCOUNT", "toAccountId");
      await p.refused(send(transfer(a, b, "0")), 400, "VALIDATION_FAILED", "amount");
      await p.refused(send(transfer(randomUUID(), b, "1")), 400, "ACCOUNT_NOT_AVAILABLE", "fromAccountId");
      const first = await transferred(a, b, "10");
      await p.refused(send(transfer(a, b, "10")), 409, "POSSIBLE_DUPLICATE");
      const second = await transferred(a, b, "10", { confirmDuplicate: true });
      expect((await lastAudit(second.id)).after).toMatchObject({ confirmedDuplicateOf: first.transferNumber });
      await transferred(b, a, "10");

      // A reference names one movement of money, whatever document has it.
      const referenceNumber = next("Utr");
      const customerId = await m.customer();
      const upi = { paymentMethodId: m.methods.UPI, referenceNumber };
      const receipt = await m.received(customerId, "20", upi);
      const same = transfer(a, b, "33", { referenceNumber: referenceNumber.toUpperCase() });
      await p.refused(send(same), 409, "POSSIBLE_DUPLICATE");
      data(await m.reverse(receipt.id), 200);
      const moved = data(await send(same)(), 201);
      await p.refused(() => m.send("customer-receipts", m.receipt(customerId, "21", upi)), 409, "POSSIBLE_DUPLICATE");
      data(await reverse(TRANSFERS, moved.id), 200);
      await m.received(customerId, "21", upi);
    });

    it("ask about the money only if one of the accounts opened later", async () => {
      const [a, b] = [await newAccount("BANK"), await newAccount("CASH")];
      const make = (amount: string) => transferred(a, b, amount, { transferDate: daysAgo(3) });
      const [moved, mistaken] = [await make("30"), await make("31")];
      // One account counts the transfers, and the other one has them in its opening balance.
      await opens(b, "61", daysAgo(1));
      expect([await balance(a), await balance(b)]).toEqual(["-61", "61"]);
      await p.refused(() => reverse(TRANSFERS, moved.id), 409, "MONEY_MOVED_REQUIRED");
      data(await reverse(TRANSFERS, moved.id, { moneyMoved: true }), 200);
      expect([await balance(a), await balance(b)]).toEqual(["-31", "31"]);
      // Never moved: only the account that still counts the transfer changes.
      data(await reverse(TRANSFERS, mistaken.id, { moneyMoved: false }), 200);
      expect([await balance(a), await balance(b)]).toEqual(["0", "31"]);
      expect((await lastAudit(mistaken.id)).after).toMatchObject({ moneyMoved: false });
    });

    it("do not block each other in opposite directions", async () => {
      const [a, b] = [await newAccount(), await newAccount()];
      await adjusted(a, "OWNER_CONTRIBUTION", "100");
      await adjusted(b, "OWNER_CONTRIBUTION", "100");
      const requests = ["1", "2", "3"].flatMap((amount) => [
        () => m.send("account-transfers", transfer(a, b, amount)),
        () => m.send("account-transfers", transfer(b, a, amount)),
      ]);
      const responses = await overlapping(p.database.owner, p.shop.tenantId, requests);
      expect(outcomes(responses)).toEqual(Array(6).fill("201"));
      expect([await balance(a), await balance(b)]).toEqual(["100", "100"]);
    });

    it("do not reach an account that is being deactivated", async () => {
      const [a, b] = [await newAccount("BANK"), await newAccount("BANK")];
      const lock: [string, string[]] = ["SELECT 1 FROM financial_accounts WHERE id = $1 FOR UPDATE", [b]];
      const responses = await heldUp(p.database.owner, lock, [
        () => p.admin.post(`${ACCOUNTS}/${b}/deactivate`),
        () => m.send("account-transfers", transfer(a, b, "5")),
      ]);
      expect(responses.map(({ status, body }) => [status, body.code])).toEqual([
        [200, undefined],
        [400, "ACCOUNT_NOT_AVAILABLE"],
      ]);
    });
  });

  it("are recorded once for each idempotency key", async () => {
    const [a, b] = [await newAccount("BANK"), await newAccount("BANK")];
    for (const [path, request] of [
      ["account-transfers", transfer(a, b, "15")],
      ["account-adjustments", adjustment(a, "OWNER_CONTRIBUTION", "15")],
    ] as const) {
      const key = randomUUID();
      const send = (values: Row = {}) => m.send(path, { ...request, ...values }, p.admin, key);
      const [first, second] = await Promise.all([send(), send()]);
      expect(data(first, 201).id).toBe(data(second, 201).id);
      await p.refused(() => send({ amount: "16" }), 422, "IDEMPOTENCY_KEY_REUSED");
      const without = await p.admin.post(`/api/v1/${path}`, request);
      expect(without.status).toBe(400);
    }
    expect([await balance(a), await balance(b)]).toEqual(["0", "15"]);
  });

  it("are hidden from other businesses", async () => {
    const [a, b] = [await newAccount("BANK"), await newAccount("CASH")];
    const moved = await transferred(a, b, "5");
    const adjustedId = (await adjusted(b, "OWNER_CONTRIBUTION", "5")).id;
    const { outsider } = p;
    const theirs = data(await outsider.get(`${ACCOUNTS}/options`), 200) as { id: string; kind: string }[];
    expect(theirs.map(({ id }) => id)).not.toContain(a);
    for (const url of [`${ACCOUNTS}/${a}`, `${ACCOUNTS}/${a}/statement`, `${TRANSFERS}/${moved.id}`]) {
      expect((await outsider.get(url)).status).toBe(404);
    }
    expect((await outsider.get(`${ADJUSTMENTS}/${adjustedId}`)).status).toBe(404);
    expect((await outsider.get(`${TRANSFERS}?financialAccountId=${a}`)).body.meta.total).toBe(0);
    const reason = { reason: "Not mine" };
    await p.refused(() => outsider.patch(`${ACCOUNTS}/${a}`, { name: "Taken" }), 404, "FINANCIAL_ACCOUNT_NOT_FOUND");
    await p.refused(
      () => outsider.post(`${TRANSFERS}/${moved.id}/reverse`, reason),
      ...([404, "ACCOUNT_TRANSFER_NOT_FOUND"] as const),
    );
    await p.refused(
      () => outsider.post(`${ADJUSTMENTS}/${adjustedId}/reverse`, reason),
      ...([404, "ACCOUNT_ADJUSTMENT_NOT_FOUND"] as const),
    );
    await p.refused(
      () => m.send("account-transfers", transfer(theirs[0]!.id, a, "1"), outsider),
      ...([400, "ACCOUNT_NOT_AVAILABLE", "toAccountId"] as const),
    );
    await p.refused(
      () => m.send("account-adjustments", adjustment(a, "OWNER_CONTRIBUTION", "1"), outsider),
      ...([400, "ACCOUNT_NOT_AVAILABLE", "financialAccountId"] as const),
    );
    // An identifier of the business in the request is refused, and never used.
    const spoofed = { ...transfer(a, b, "1"), tenantId: p.otherShop.tenantId };
    await p.refused(() => m.send("account-transfers", spoofed), 400, "VALIDATION_FAILED", "tenantId");
  });
});
