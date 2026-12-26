import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "@jest/globals";
import type { Row } from "../support/database.ts";
import { ALLOCATIONS, Money, PAYMENTS, once } from "../support/money.ts";
import { heldUp, overlapping } from "../support/overlap.ts";
import { type Purchasing, TODAY, YEAR, data, daysAgo, inDays, outcomes, refusal } from "../support/purchasing.ts";

const RECEIPTS = "customer-receipts";

describe("payments", () => {
  let m: Money;
  let p: Purchasing;

  beforeAll(async () => {
    m = await Money.start();
    p = m.p;
  });
  // After every single workflow, the ledgers agree with documents, advances and credits.
  afterEach(() => m?.reconcile());
  afterAll(() => p?.stop());

  const invoice = (id: string, amount: string) => ({ type: "SALE", id, amount });
  const bill = (id: string, amount: string) => ({ type: "PURCHASE", id, amount });
  const payment = async (id: string, browser = p.admin) => data(await browser.get(`${PAYMENTS}/${id}`), 200);
  const audits = async (id: string) => (await p.audits(id)).map(({ action }) => action);
  const refused = (path: string, request: Row, status: number, code: string, ...fields: string[]) =>
    p.refused(() => m.send(path, request), status, code, ...fields);
  const allocate = (source: Row, targets: Row[], partyKind = "customer", browser = p.admin, key?: string) =>
    m.send("payment-allocations", { partyKind, source, targets }, browser, key);
  /** Everything that was allocated from or to a record. */
  const allocated = async (recordType: string, recordId: string, browser = p.admin) =>
    data(await browser.get(`${ALLOCATIONS}?recordType=${recordType}&recordId=${recordId}`), 200);
  const release = (id: string, browser = p.admin) =>
    browser.post(`${ALLOCATIONS}/${id}/release`, { reason: "Wrong invoice" });

  describe("customer receipts", () => {
    it("settles an invoice in parts", async () => {
      const customerId = await m.customer();
      const sale = await m.sale(customerId, "2");
      const request = m.receipt(customerId, "100.50", { allocations: [invoice(sale.id, "100.50")] });
      const first = data(await m.send(RECEIPTS, request, p.staff), 201);
      expect(first).toMatchObject({
        paymentNumber: `RCT/${YEAR}/00001`,
        paymentType: "CUSTOMER_RECEIPT",
        status: "POSTED",
        party: { kind: "customer", id: customerId },
        amount: "100.5",
        allocatedAmount: "100.5",
        unallocatedAmount: "0",
        paymentMethod: { name: "Cash", kind: "CASH" },
        allocations: [{ target: { type: "SALE", id: sale.id, number: sale.invoiceNumber }, amount: "100.5" }],
      });
      expect(await m.settled("sales", sale.id)).toEqual(["100.5", "0", "135.5", "PARTIALLY_PAID"]);
      await m.received(customerId, "135.50", { allocations: [invoice(sale.id, "135.50")] });
      expect(await m.settled("sales", sale.id)).toEqual(["236", "0", "0", "PAID"]);
      const [audit] = await p.audits(first.id);
      expect(audit).toMatchObject({ action: "customer-receipt.create", tenant_id: p.shop.tenantId });
      expect(audit!.after).toMatchObject({ amount: "100.5", partyId: customerId });
    });

    it("settles several invoices, and keeps the rest as an advance for later", async () => {
      const customerId = await m.customer();
      const sales = [await m.sale(customerId), await m.sale(customerId), await m.sale(customerId)];
      const allocations = [invoice(sales[0]!.id, "118"), invoice(sales[1]!.id, "18")];
      const receipt = await m.received(customerId, "300", { allocations });
      expect(receipt).toMatchObject({ allocatedAmount: "136", unallocatedAmount: "164" });

      const source = { type: "PAYMENT", id: receipt.id };
      const targets = [invoice(sales[1]!.id, "100"), invoice(sales[2]!.id, "64")];
      expect(data(await allocate(source, targets), 201)).toHaveLength(4);
      expect(await m.settled("sales", sales[1]!.id)).toEqual(["118", "0", "0", "PAID"]);
      expect(await m.settled("sales", sales[2]!.id)).toEqual(["64", "0", "54", "PARTIALLY_PAID"]);
      const more = { partyKind: "customer", source, targets: [invoice(sales[2]!.id, "0.01")] };
      await p.refused(() => m.send("payment-allocations", more), 409, "CREDIT_TOO_LOW");
      expect(await audits(receipt.id)).toEqual(["customer-receipt.create", "payment-allocation.create"]);
    });

    it("refuses to settle more than there is, and documents that are not the customer's", async () => {
      const customerId = await m.customer();
      const sale = await m.sale(customerId);
      const foreign = await m.sale(await m.customer());
      const purchase = await p.confirmedBill();
      const request = (amount: string, allocations: Row[], values: Row = {}) =>
        m.receipt(customerId, amount, { allocations, ...values });
      const cases: [Row, number, string, ...string[]][] = [
        [request("200", [invoice(sale.id, "118.01")]), 409, "ALLOCATION_TOO_HIGH", "allocations.0.amount"],
        [request("100", [invoice(sale.id, "118")]), 400, "ALLOCATION_EXCEEDS_PAYMENT", "allocations"],
        [
          request("100", [invoice(sale.id, "1"), invoice(sale.id.toUpperCase(), "1")]),
          ...([400, "ALLOCATION_REPEATED", "allocations.1.id"] as const),
        ],
        [request("100", [invoice(foreign.id, "1")]), 400, "ALLOCATION_NOT_AVAILABLE", "allocations.0.id"],
        [request("100", [invoice(purchase.id, "1")]), 400, "ALLOCATION_NOT_AVAILABLE", "allocations.0.id"],
        [request("100", [invoice(randomUUID(), "1")]), 400, "ALLOCATION_NOT_AVAILABLE", "allocations.0.id"],
        [request("100", [], { customerId: randomUUID() }), 400, "PARTY_NOT_AVAILABLE", "customerId"],
        [request("100", [], { paymentMethodId: randomUUID() }), 400, "PAYMENT_METHOD_NOT_AVAILABLE", "paymentMethodId"],
        [request("100", [], { paymentDate: inDays(1) }), 400, "DATE_IN_FUTURE", "paymentDate"],
        [request("100", [], { paymentDate: daysAgo(8) }), 403, "BACKDATING_NOT_ALLOWED", "paymentDate"],
      ];
      for (const [body, status, code, ...fields] of cases) await refused(RECEIPTS, body, status, code, ...fields);
    });

    it("refuses malformed amounts, unknown fields and a request without a key", async () => {
      const customerId = await m.customer();
      for (const amount of ["0", "0.00", "-1", "1.001", 5, "1e3", "", "12345678901234567", null]) {
        const response = await m.send(RECEIPTS, { ...m.receipt(customerId, "1"), amount });
        expect({ amount, ...refusal(response) }).toMatchObject({ status: 400, fields: ["amount"] });
      }
      for (const extra of [
        { tenantId: p.otherShop.tenantId },
        { paymentNumber: "X" },
        { allocations: [bill(randomUUID(), "1")] },
      ]) {
        expect((await m.send(RECEIPTS, m.receipt(customerId, "1", extra))).status).toBe(400);
      }
      await p.refused(
        () => p.admin.post(`/api/v1/${RECEIPTS}`, m.receipt(customerId, "1")),
        400,
        "IDEMPOTENCY_KEY_REQUIRED",
      );
    });

    it("refuses a list inside a list of allocations or credits", async () => {
      const [customerId, supplierId] = [await m.customer(), await m.newSupplier()];
      const { id } = await m.received(customerId, "9");
      const money = { paymentDate: TODAY, paymentMethodId: m.cash };
      const before = await p.state();
      for (const [path, field, request] of [
        [RECEIPTS, "allocations", m.receipt(customerId, "1")],
        ["supplier-payments", "allocations", m.supplierPayment(supplierId, "1")],
        ["customer-refunds", "credits", { customerId, ...money }],
        ["supplier-refunds", "credits", { supplierId, ...money }],
        ["payment-allocations", "targets", { partyKind: "customer", source: { type: "PAYMENT", id } }],
      ] as const) {
        const part = { type: "PAYMENT", id, amount: "1" };
        for (const parts of [[[]], [[part]], [part, []]]) {
          const response = await m.send(path, { ...request, [field]: parts });
          expect([path, response.status, response.body.code]).toEqual([path, 400, "VALIDATION_FAILED"]);
        }
      }
      expect(await p.state()).toEqual(before);
    });

    it("dates an allocation when both the payment and the invoice exist, and a later one today", async () => {
      const customerId = await m.customer();
      const [old, recent] = [
        await m.sale(customerId, "1", { invoiceDate: daysAgo(5) }),
        await m.sale(customerId, "1", { invoiceDate: daysAgo(2) }),
      ];
      const allocations = [invoice(old.id, "10"), invoice(recent.id, "10")];
      const paid = await m.received(customerId, "30", { paymentDate: daysAgo(3), allocations });
      expect(paid.allocations.map((row: Row) => row.allocationDate)).toEqual([daysAgo(3), daysAgo(2)]);
      data(await allocate({ type: "PAYMENT", id: paid.id }, [invoice(old.id, "10")]), 201);
      const [first, later] = await allocated("SALE", old.id);
      expect([first.allocationDate, later.allocationDate]).toEqual([daysAgo(3), TODAY]);
    });

    it("takes money from an inactive customer, but not with an inactive method", async () => {
      const customerId = await m.customer();
      await p.sql("UPDATE customers SET status = 'INACTIVE' WHERE id = $1", [customerId]);
      await m.received(customerId, "10");
      const { id } = data(await p.admin.post("/api/v1/payment-methods", { name: "Old wallet", kind: "OTHER" }), 201);
      data(await p.admin.post(`/api/v1/payment-methods/${id}/deactivate`), 200);
      const request = m.receipt(customerId, "10", { paymentMethodId: id });
      await refused(RECEIPTS, request, 400, "PAYMENT_METHOD_NOT_AVAILABLE", "paymentMethodId");
    });

    it("refuses a date in a closed financial year", async () => {
      const customerId = await m.customer();
      await p.sql("UPDATE financial_years SET status = 'CLOSED' WHERE tenant_id = $1", [p.shop.tenantId]);
      try {
        const request = m.receipt(customerId, "10");
        await refused(RECEIPTS, request, 409, "FINANCIAL_YEAR_CLOSED", "paymentDate");
      } finally {
        await p.sql("UPDATE financial_years SET status = 'OPEN' WHERE tenant_id = $1", [p.shop.tenantId]);
      }
    });
  });

  describe("cheques, repeated requests and duplicates", () => {
    it("needs the number and the date of a cheque, which must have come", async () => {
      const customerId = await m.customer();
      const cheque = (values: Row) =>
        m.receipt(customerId, "10", { paymentMethodId: m.methods.Cheque, referenceNumber: "000123", ...values });
      await refused(RECEIPTS, cheque({}), 400, "CHEQUE_DETAILS_REQUIRED", "chequeDate");
      const unnumbered = cheque({ chequeDate: TODAY, referenceNumber: null });
      await refused(RECEIPTS, unnumbered, 400, "CHEQUE_DETAILS_REQUIRED", "referenceNumber");
      await refused(RECEIPTS, cheque({ chequeDate: inDays(1) }), 400, "CHEQUE_POST_DATED", "chequeDate");
      const cash = m.receipt(customerId, "10", { chequeDate: TODAY });
      await refused(RECEIPTS, cash, 400, "CHEQUE_DATE_NOT_ALLOWED", "chequeDate");
      const saved = data(await m.send(RECEIPTS, cheque({ chequeDate: daysAgo(20) })), 201);
      expect(saved).toMatchObject({ chequeDate: daysAgo(20), referenceNumber: "000123" });
    });

    it("saves a repeated request once", async () => {
      const customerId = await m.customer();
      const key = randomUUID();
      const request = m.receipt(customerId, "42");
      const first = data(await m.send(RECEIPTS, request, p.admin, key), 201);
      expect(data(await m.send(RECEIPTS, request, p.admin, key), 201).id).toBe(first.id);
      const changed = { ...request, amount: "43" };
      await p.refused(() => m.send(RECEIPTS, changed, p.admin, key), 422, "IDEMPOTENCY_KEY_REUSED");
      expect(await audits(first.id)).toEqual(["customer-receipt.create"]);
    });

    it("needs a key for everything that posts or allocates money, and does each of them once", async () => {
      const [customerId, supplierId] = [await m.customer(), await m.newSupplier()];
      const sale = await m.sale(customerId);
      const [advance, prepaid] = [await m.received(customerId, "50"), await m.paid(supplierId, "50")];
      const credits = (id: string) => [{ type: "PAYMENT", id, amount: "10" }];
      const money = { paymentDate: TODAY, paymentMethodId: m.cash };
      const source = { type: "PAYMENT", id: advance.id };
      const requests: [string, Row][] = [
        [RECEIPTS, m.receipt(customerId, "7")],
        ["supplier-payments", m.supplierPayment(supplierId, "7")],
        ["customer-refunds", { customerId, credits: credits(advance.id), ...money }],
        ["supplier-refunds", { supplierId, credits: credits(prepaid.id), ...money }],
        ["payment-allocations", { partyKind: "customer", source, targets: [invoice(sale.id, "5")] }],
      ];
      for (const [path, request] of requests) {
        await p.refused(() => p.admin.post(`/api/v1/${path}`, request), 400, "IDEMPOTENCY_KEY_REQUIRED");
        const key = randomUUID();
        const first = data(await m.send(path, request, p.admin, key), 201);
        const before = await p.state();
        expect(data(await m.send(path, request, p.admin, key), 201)).toEqual(first);
        expect(await p.state()).toEqual(before);
        // The key belongs to this request, also for another kind of payment.
        const other = () => m.send(RECEIPTS, m.receipt(customerId, "8"), p.admin, key);
        await p.refused(other, 422, "IDEMPOTENCY_KEY_REUSED");
      }
    });

    it("leaves the key free if the request was refused", async () => {
      const customerId = await m.customer();
      await m.received(customerId, "42");
      const key = randomUUID();
      const request = m.receipt(customerId, "42");
      await p.refused(() => m.send(RECEIPTS, request, p.admin, key), 409, "POSSIBLE_DUPLICATE");
      data(await m.send(RECEIPTS, { ...request, confirmDuplicate: true }, p.admin, key), 201);
    });

    it("repeats an answer only for the same user, who still has the permission", async () => {
      const supplierId = await m.newSupplier();
      const permissions = ["supplier-payments:create", "inventory:view-cost"];
      const { account, browser } = await p.signIn(p.shop, "CASHIER", permissions);
      const key = randomUUID();
      const request = m.supplierPayment(supplierId, "42");
      const { id } = data(await m.send("supplier-payments", request, browser, key), 201);
      await p.refused(() => m.send("supplier-payments", request, p.admin, key), 422, "IDEMPOTENCY_KEY_REUSED");

      expect(data(await m.send("supplier-payments", request, browser, key), 201).id).toBe(id);
      await p.sql(
        `DELETE FROM role_permissions USING permissions p, business_memberships m
         WHERE p.id = permission_id AND p.code = 'inventory:view-cost' AND m.role_id = role_permissions.role_id
           AND m.user_id = $1`,
        [account.id],
      );
      const replay = await m.send("supplier-payments", request, browser, key);
      expect([replay.status, replay.body.data]).toEqual([403, undefined]);
    });

    it("saves two equal requests at the same moment once", async () => {
      const customerId = await m.customer();
      const request = m.receipt(customerId, "42");
      const send = (key?: string) => () => m.send(RECEIPTS, request, p.admin, key);
      const key = randomUUID();
      // The repetition waits for the key instead of the business, so these are simply sent together.
      const same = await Promise.all([send(key)(), send(key)()]);
      expect(outcomes(same)).toEqual(["201", "201"]);
      expect(new Set(same.map(({ body }) => body.data.id)).size).toBe(1);

      const other = await m.customer();
      const twice = () => m.send(RECEIPTS, m.receipt(other, "42"));
      const responses = await overlapping(p.database.owner, p.shop.tenantId, [twice, twice]);
      expect(outcomes(responses)).toEqual(["201", "409 POSSIBLE_DUPLICATE"]);
    });

    it("notices one transfer that is entered for two customers at the same moment", async () => {
      const values = { paymentMethodId: m.methods.UPI, referenceNumber: "UTR-SAME" };
      const requests = [await m.customer(), await m.customer()].map((id) => m.receipt(id, "42", values));
      const sends = requests.map((request) => () => m.send(RECEIPTS, request));
      const responses = await overlapping(p.database.owner, p.shop.tenantId, sends);
      expect(outcomes(responses)).toEqual(["201", "409 POSSIBLE_DUPLICATE"]);
    });

    it("asks before it saves what looks like the same payment", async () => {
      const [customerId, other] = [await m.customer(), await m.customer()];
      const first = await m.received(customerId, "75");
      await refused(RECEIPTS, m.receipt(customerId, "75"), 409, "POSSIBLE_DUPLICATE");
      const second = await m.received(customerId, "75", { confirmDuplicate: true });
      const [audit] = await p.audits(second.id);
      expect(audit!.after).toMatchObject({ confirmedDuplicateOf: first.paymentNumber });
      // Another amount, date or customer is another payment.
      await m.received(customerId, "75.01");
      await m.received(customerId, "75", { paymentDate: daysAgo(1) });
      await m.received(other, "75");

      const upi = { paymentMethodId: m.methods.UPI, referenceNumber: "UPI_100%a" };
      const { id } = await m.received(customerId, "20", upi);
      const repeated = m.receipt(other, "30", { ...upi, referenceNumber: "upi_100%A" });
      await refused(RECEIPTS, repeated, 409, "POSSIBLE_DUPLICATE");
      const asBank = { ...repeated, paymentMethodId: m.methods["Bank transfer"] };
      await refused(RECEIPTS, asBank, 409, "POSSIBLE_DUPLICATE");
      await m.received(other, "30", { ...upi, referenceNumber: "UPIx100ya" });
      // The reference is of one transfer, so another type of payment with it is suspicious as well.
      const supplierId = await m.newSupplier();
      await refused("supplier-payments", m.supplierPayment(supplierId, "20", upi), 409, "POSSIBLE_DUPLICATE");
      const advance = await m.received(customerId, "21");
      const credits = [{ type: "PAYMENT", id: advance.id, amount: "21" }];
      const back = { customerId, credits, paymentDate: TODAY, ...upi };
      await refused("customer-refunds", back, 409, "POSSIBLE_DUPLICATE");
      // Without a reference, only the same type counts.
      await m.paid(supplierId, "75");
      // A reversed payment is no longer in the way.
      data(await m.reverse(id), 200);
      data(await m.send(RECEIPTS, repeated), 201);
    });
  });

  describe("supplier payments", () => {
    it("settles bills, also with the credit of a purchase return", async () => {
      const supplierId = await m.newSupplier();
      const [first, second] = [await p.confirmedBill({ supplierId }), await p.confirmedBill({ supplierId })];
      const paid = await m.paid(supplierId, "1000", { allocations: [bill(first.id, "840")] });
      const [audit] = await p.audits(paid.id);
      expect(audit).toMatchObject({
        action: "supplier-payment.create",
        after: { paymentMethodId: m.cash, referenceNumber: null, allocations: [bill(first.id, "840")] },
      });
      expect(paid).toMatchObject({
        paymentNumber: expect.stringMatching(/^PAY\//),
        paymentType: "SUPPLIER_PAYMENT",
        unallocatedAmount: "160",
      });
      expect(await m.settled("purchase-bills", first.id)).toEqual(["840", "0", "0", "PAID"]);

      // The bill is paid, so all of the return is credit: 5 x 80 and 5% GST.
      const returned = await p.confirmedReturn(first, "5");
      const target = (amount: string) => [bill(second.id, amount)];
      data(await allocate({ type: "PURCHASE_RETURN", id: returned.id }, target("420"), "supplier"), 201);
      data(await allocate({ type: "PAYMENT", id: paid.id }, target("160"), "supplier"), 201);
      expect(await m.settled("purchase-bills", second.id)).toEqual(["160", "420", "260", "PARTIALLY_PAID"]);
    });

    it("pays several bills at once, and each of them only once at the same moment", async () => {
      const supplierId = await m.newSupplier();
      const [first, second] = [await p.confirmedBill({ supplierId }), await p.confirmedBill({ supplierId })];
      const allocations = [bill(first.id, "840"), bill(second.id, "140.50")];
      const paid = await m.paid(supplierId, "1000", { allocations });
      expect(paid).toMatchObject({ allocatedAmount: "980.5", unallocatedAmount: "19.5" });
      expect(await m.settled("purchase-bills", first.id)).toEqual(["840", "0", "0", "PAID"]);
      expect(await m.settled("purchase-bills", second.id)).toEqual(["140.5", "0", "699.5", "PARTIALLY_PAID"]);

      const send = (amount: string) => () =>
        m.send(
          "supplier-payments",
          m.supplierPayment(supplierId, amount, { allocations: [bill(second.id, "699.50")] }),
        );
      const responses = await overlapping(p.database.owner, p.shop.tenantId, [send("699.50"), send("700")]);
      expect(outcomes(responses)).toEqual(["201", "409 ALLOCATION_TOO_HIGH"]);
      expect(await m.settled("purchase-bills", second.id)).toEqual(["840", "0", "0", "PAID"]);
    });

    it("keeps customers and suppliers apart", async () => {
      const [customerId, supplierId] = [await m.customer(), await m.newSupplier()];
      const sale = await m.sale(customerId);
      const purchase = await p.confirmedBill();
      const paid = await m.paid(supplierId, "100");
      const received = await m.received(customerId, "100");
      const send = (source: Row, target: Row, partyKind: string) => () => allocate(source, [target], partyKind);
      const [ours, theirs] = [
        { type: "PAYMENT", id: received.id },
        { type: "PAYMENT", id: paid.id },
      ];
      const code = "ALLOCATION_NOT_AVAILABLE";
      await p.refused(send(theirs, invoice(sale.id, "1"), "customer"), 400, code, "source.id");
      await p.refused(send(ours, bill(purchase.id, "1"), "supplier"), 400, code, "source.id");
      await p.refused(send(ours, bill(purchase.id, "1"), "customer"), 400, code, "targets.0.type");
      // The bill is of another supplier.
      await p.refused(send(theirs, bill(purchase.id, "1"), "supplier"), 400, code, "targets.0.id");
    });
  });

  describe("credits and refunds", () => {
    /** An invoice that was paid and returned in part, so that 118.00 is credit. */
    const credit = async (customerId: string) => {
      const sale = await m.sale(customerId, "2");
      await m.received(customerId, "236", { allocations: [invoice(sale.id, "236")] });
      return { sale, returned: await m.salesReturn(sale, "1") };
    };
    const refund = (customerId: string, credits: Row[], values: Row = {}) => ({
      ...{ customerId, credits, paymentDate: TODAY, paymentMethodId: m.cash },
      ...values,
    });

    it("pays another invoice with a credit note, which then cannot be cancelled", async () => {
      const customerId = await m.customer();
      const { returned } = await credit(customerId);
      const other = await m.sale(customerId);
      const source = { type: "SALES_RETURN", id: returned.id };
      const [allocation] = data(await allocate(source, [invoice(other.id, "118")]), 201);
      expect(await m.settled("sales", other.id)).toEqual(["0", "118", "0", "PAID"]);
      const cancel = () => p.admin.post(`/api/v1/sales/${other.id}/cancel`, { reason: "Wrong customer" });
      await p.refused(cancel, 409, "SALE_HAS_PAYMENTS");

      expect(data(await release(allocation.id), 200)).toMatchObject({ releaseReason: "Wrong invoice" });
      await p.refused(() => release(allocation.id), 409, "ALLOCATION_RELEASED");
      expect(await m.settled("sales", other.id)).toEqual(["0", "0", "118", "UNPAID"]);
      expect(await audits(allocation.id)).toEqual(["payment-allocation.release"]);
      data(await cancel(), 200);
    });

    it("finds what was allocated from or to a record, so that it can be released later", async () => {
      const [customerId, supplierId] = [await m.customer(), await m.newSupplier()];
      const { sale, returned } = await credit(customerId);
      const other = await m.sale(customerId);
      const source = { type: "SALES_RETURN", id: returned.id };
      const [allocation] = data(await allocate(source, [invoice(other.id, "118")]), 201);
      expect(await allocated("SALE", other.id)).toEqual([allocation]);
      expect(await allocated("SALES_RETURN", returned.id)).toEqual([allocation]);
      expect(await allocated("SALE", sale.id)).toMatchObject([{ source: { type: "PAYMENT" }, amount: "236" }]);
      // The type belongs to the ID.
      expect(await allocated("PAYMENT", other.id)).toEqual([]);

      data(await release((await allocated("SALE", other.id))[0].id), 200);
      expect(await allocated("SALE", other.id)).toMatchObject([{ releaseReason: "Wrong invoice", amount: "118" }]);

      const [bought, second] = [await p.confirmedBill({ supplierId }), await p.confirmedBill({ supplierId })];
      const paid = await m.paid(supplierId, "840", { allocations: [bill(bought.id, "840")] });
      const goodsBack = await p.confirmedReturn(bought, "5");
      const debit = { type: "PURCHASE_RETURN", id: goodsBack.id };
      const targets = [bill(second.id, "420")];
      const [used] = data(await allocate(debit, targets, "supplier"), 201);
      expect(await allocated("PURCHASE", second.id)).toEqual([used]);
      expect(await allocated("PURCHASE_RETURN", goodsBack.id)).toEqual([used]);

      const opening = await m.opening("supplier", supplierId, "ADVANCE", "5");
      const old = { type: "OPENING_BALANCE", id: opening.id };
      data(await allocate(old, [bill(second.id, "5")], "supplier"), 201);
      expect(await allocated("OPENING_BALANCE", opening.id)).toMatchObject([{ target: { id: second.id } }]);

      // Whoever may not see costs gets no amount, and another business nothing at all.
      const browser = await p.userWith("payments:view");
      const [seen] = await allocated("PAYMENT", paid.id, browser);
      expect(seen).toMatchObject({ target: { type: "PURCHASE", id: bought.id } });
      expect(seen).not.toHaveProperty("amount");
      expect(await allocated("SALE", other.id, p.outsider)).toEqual([]);
      const url = `${ALLOCATIONS}?recordType=PURCHASE&recordId=${second.id}`;
      expect((await p.staff.get(url)).status).toBe(403);
      const page = await p.admin.get(`${url}&page=2&pageSize=1`);
      expect(page.body.data).toMatchObject([{ source: old }]);
      expect(page.body.meta).toEqual({ page: 2, pageSize: 1, total: 2 });
      for (const query of ["", "?recordType=SALE", "?recordType=CUSTOMER&recordId=" + sale.id]) {
        expect((await p.admin.get(ALLOCATIONS + query)).status).toBe(400);
      }
    });

    it("refunds no credit while its own invoice is unpaid again", async () => {
      const customerId = await m.customer();
      const sale = await m.sale(customerId, "2");
      const paid = await m.received(customerId, "236", { allocations: [invoice(sale.id, "236")] });
      const returned = await m.salesReturn(sale, "1");
      data(await m.reverse(paid.id), 200);
      const source = { type: "SALES_RETURN", id: returned.id };
      const request = (amount: string) => refund(customerId, [{ ...source, amount }]);
      await refused("customer-refunds", request("118"), 409, "CREDIT_OWED", "credits.0.id");

      // 200 of 236 come in. The credit settles the other 36 first, before any of it is paid out.
      await m.received(customerId, "200", { allocations: [invoice(sale.id, "200")] });
      await refused("customer-refunds", request("1"), 409, "CREDIT_OWED", "credits.0.id");
      data(await allocate(source, [invoice(sale.id, "36")]), 201);
      await refused("customer-refunds", request("82.01"), 409, "ALLOCATION_TOO_HIGH", "credits.0.amount");
      const send = () =>
        m.send("customer-refunds", refund(customerId, request("82").credits, { confirmDuplicate: true }));
      const responses = await overlapping(p.database.owner, p.shop.tenantId, [send, send]);
      expect(outcomes(responses)).toEqual(["201", "409 ALLOCATION_TOO_HIGH"]);
      expect(await m.settled("sales", sale.id)).toEqual(["200", "36", "0", "PAID"]);
      const [open] = data(await p.admin.get("/api/v1/outstanding/customers?search=" + paid.party.code), 200);
      expect(open).toBeUndefined();
    });

    it("refunds no credit of an unpaid bill, also together with other credits", async () => {
      const supplierId = await m.newSupplier();
      const purchase = await p.confirmedBill({ supplierId });
      const paid = await m.paid(supplierId, "840", { allocations: [bill(purchase.id, "840")] });
      const returned = await p.confirmedReturn(purchase, "10");
      data(await release(paid.allocations[0].id), 200);
      const [credit, advance] = [
        { type: "PURCHASE_RETURN", id: returned.id, amount: "840" },
        { type: "PAYMENT", id: paid.id, amount: "840" },
      ];
      const request = (credits: Row[]) => ({
        ...{ supplierId, credits, paymentDate: TODAY, paymentMethodId: m.cash },
      });
      // Only 840 were paid, so not both.
      await refused("supplier-refunds", request([advance, credit]), 409, "CREDIT_OWED", "credits.1.id");
      data(await allocate({ type: "PURCHASE_RETURN", id: returned.id }, [bill(purchase.id, "840")], "supplier"), 201);
      const { id } = data(await m.send("supplier-refunds", request([advance])), 201);
      expect(await audits(id)).toEqual(["supplier-refund.create"]);
    });

    it("refunds a credit before or after its receipt is reversed at the same moment, never in between", async () => {
      const customerId = await m.customer();
      for (const refundFirst of [true, false]) {
        const sale = await m.sale(customerId);
        const paid = await m.received(customerId, "118", {
          ...{ allocations: [invoice(sale.id, "118")], confirmDuplicate: true },
        });
        const returned = await m.salesReturn(sale, "1");
        const credits = [{ type: "SALES_RETURN", id: returned.id, amount: "118" }];
        const requests = [
          () => m.send("customer-refunds", refund(customerId, credits, { confirmDuplicate: true })),
          () => m.reverse(paid.id),
        ];
        const lock: [string, string[]] = ["SELECT 1 FROM sales WHERE id = $1 FOR UPDATE", [sale.id]];
        const responses = await heldUp(p.database.owner, lock, refundFirst ? requests : requests.toReversed());
        expect(responses.map(({ status, body }) => body.code ?? status)).toEqual(
          refundFirst ? [201, 200] : [200, "CREDIT_OWED"],
        );
      }
    });

    it("refunds an old advance, and refuses a total that is too high", async () => {
      const customerId = await m.customer();
      const opening = await m.opening("customer", customerId, "ADVANCE", "90");
      const part = { type: "OPENING_BALANCE", id: opening.id, amount: "90" };
      const { id } = data(await m.send("customer-refunds", refund(customerId, [part])), 201);
      expect(await audits(id)).toEqual(["customer-refund.create"]);
      const reverse = () => p.admin.post(`/api/v1/opening-balances/${opening.id}/reverse`, { reason: "Wrong" });
      await p.refused(reverse, 409, "OPENING_BALANCE_ALLOCATED");
      const highest = "9999999999999999.99";
      const both = [
        { ...part, amount: highest },
        { type: "PAYMENT", id: randomUUID(), amount: highest },
      ];
      await refused("customer-refunds", refund(customerId, both), 400, "AMOUNT_TOO_HIGH", "credits");
    });

    it("refunds a credit and an advance together, once", async () => {
      const customerId = await m.customer();
      const { returned } = await credit(customerId);
      const advance = await m.received(customerId, "50.25");
      const credits = [
        { type: "SALES_RETURN", id: returned.id, amount: "118" },
        { type: "PAYMENT", id: advance.id, amount: "50.25" },
      ];
      const refunded = data(await m.send("customer-refunds", refund(customerId, credits)), 201);
      expect(refunded).toMatchObject({
        paymentNumber: expect.stringMatching(/^CRF\//),
        ...{ amount: "168.25", allocatedAmount: "168.25", unallocatedAmount: "0" },
      });
      expect(refunded.allocations).toHaveLength(2);
      const again = refund(customerId, credits, { confirmDuplicate: true });
      await refused("customer-refunds", again, 409, "ALLOCATION_TOO_HIGH", "credits.0.amount");

      // The refund needs its credits, so they are not released alone.
      await p.refused(() => release(refunded.allocations[0].id), 409, "REFUND_ALLOCATION");
      await p.refused(() => m.reverse(refunded.id), 409, "REFUND_NOT_RETURNED");
      data(await m.reverse(refunded.id, p.admin, "Never paid out", { confirmMoneyReturned: true }), 200);
      expect((await payment(advance.id)).unallocatedAmount).toBe("50.25");
      data(await m.reverse(advance.id), 200);
    });

    it("refuses a refund before its credit and one of another customer", async () => {
      const [customerId, other] = [await m.customer(), await m.customer()];
      const { id } = await m.received(customerId, "10");
      const credits = [{ type: "PAYMENT", id, amount: "10" }];
      const early = refund(customerId, credits, { paymentDate: daysAgo(1) });
      await refused("customer-refunds", early, 400, "REFUND_BEFORE_CREDIT", "paymentDate");
      await refused("customer-refunds", refund(other, credits), 400, "ALLOCATION_NOT_AVAILABLE", "credits.0.id");
      expect((await m.send("customer-refunds", refund(customerId, []))).status).toBe(400);
    });

    it("receives an advance back from a supplier", async () => {
      const supplierId = await m.newSupplier();
      const { id } = await m.paid(supplierId, "300");
      const credits = [{ type: "PAYMENT", id, amount: "120" }];
      const request = { supplierId, credits, paymentDate: TODAY, paymentMethodId: m.cash };
      const refunded = data(await m.send("supplier-refunds", request), 201);
      expect(refunded).toMatchObject({ paymentType: "SUPPLIER_REFUND", amount: "120" });
      expect((await payment(id)).unallocatedAmount).toBe("180");
      const more = { ...request, credits: [{ type: "PAYMENT", id, amount: "180.01" }] };
      await refused("supplier-refunds", more, 409, "ALLOCATION_TOO_HIGH", "credits.0.amount");
    });
  });

  describe("reversal", () => {
    it("makes the invoices unpaid again and keeps the history", async () => {
      const customerId = await m.customer();
      const sales = [await m.sale(customerId), await m.sale(customerId)];
      const allocations = sales.map(({ id }) => invoice(id, "118"));
      const { id, paymentNumber } = await m.received(customerId, "250", { allocations });
      const reversed = data(await m.reverse(id), 200);
      expect(reversed).toMatchObject({
        ...{ status: "REVERSED", amount: "250", allocatedAmount: "0", unallocatedAmount: "0" },
        reversalReason: "Cheque bounced",
      });
      expect(reversed.allocations.map((row: Row) => row.releaseReason)).toEqual(["Cheque bounced", "Cheque bounced"]);
      for (const sale of sales) expect(await m.settled("sales", sale.id)).toEqual(["0", "0", "118", "UNPAID"]);
      expect(await audits(id)).toEqual(["customer-receipt.create", "payment.reverse"]);
      await p.refused(() => m.reverse(id), 409, "PAYMENT_NOT_POSTED");
      // The number stays taken.
      expect((await m.received(customerId, "250")).paymentNumber).not.toBe(paymentNumber);
    });

    describe.each(["customer", "supplier"] as const)("of a payment of a %s that was refunded in part", (kind) => {
      const refundType = kind === "customer" ? "CRF/" : "SRF/";
      const party = () => (kind === "customer" ? m.customer() : m.newSupplier());
      const pay = (id: string, amount: string, values: Row = {}) =>
        kind === "customer" ? m.received(id, amount, values) : m.paid(id, amount, values);
      const payBack = (id: string, credits: Row[], values: Row = {}) => ({
        ...{ [`${kind}Id`]: id, paymentDate: TODAY, paymentMethodId: m.cash, credits },
        ...values,
      });
      let cheques = 0;
      const cheque = () => ({
        ...{ paymentMethodId: m.methods.Cheque, chequeDate: TODAY },
        referenceNumber: `${kind}-${++cheques}`,
      });
      /** What ledger, details and list say. They must be the same. */
      const standing = async (id: string) => {
        const ledger = data(await p.admin.get(`/api/v1/${kind}-ledgers/${id}`), 200);
        const open = data(await p.admin.get(`/api/v1/outstanding/${kind}s/${id}`), 200);
        const listed = data(await p.admin.get(`/api/v1/outstanding/${kind}s?search=${open.party.code}`), 200);
        const row = listed.find((other: Row) => other.id === id) ?? { balance: "0", dueAmount: "0", creditAmount: "0" };
        const amounts = ({ balance, dueAmount, creditAmount }: Row) => [balance, dueAmount, creditAmount];
        expect(amounts(row)).toEqual(amounts(open));
        expect(ledger.closingBalance).toBe(open.balance);
        return { amounts: amounts(open), open, entries: ledger.entries as Row[] };
      };
      const returned = { confirmMoneyReturned: true };

      it("shows at once what is owed, keeps the refund, and leaves no advance", async () => {
        const id = await party();
        const paid = await pay(id, "1000", cheque());
        const key = randomUUID();
        const request = payBack(id, [{ type: "PAYMENT", id: paid.id, amount: "400" }]);
        const refunded = data(await m.send(`${kind}-refunds`, request, p.admin, key), 201);
        expect((await standing(id)).amounts).toEqual(["-600", "0", "600"]);

        // Nobody else may do it.
        const before = await p.state();
        expect((await m.reverse(paid.id, p.outsider)).status).toBe(404);
        expect((await m.reverse(paid.id, p.staff)).status).toBe(403);
        expect(await p.state()).toEqual(before);

        const reversed = data(await m.reverse(paid.id), 200);
        expect(reversed).toMatchObject({ status: "REVERSED", allocatedAmount: "0", unallocatedAmount: "0" });
        const { amounts, open, entries } = await standing(id);
        expect(amounts).toEqual(["400", "400", "0"]);
        expect(open.credits).toEqual([]);
        expect(open.documents).toMatchObject([
          {
            ...{ type: "PAYMENT", id: refunded.id, number: expect.stringContaining(refundType) },
            ...{ totalAmount: "400", outstandingAmount: "400", ageDays: 0 },
          },
        ]);
        // Each of the three counts once, and the refund was not touched.
        expect(entries.map((entry) => [entry.type, (entry.document as Row).id])).toEqual([
          [kind === "customer" ? "RECEIPT" : "PAYMENT", paid.id],
          ["REFUND", refunded.id],
          ["REVERSAL", paid.id],
        ]);
        expect(await payment(refunded.id)).toMatchObject({
          ...{ status: "POSTED", amount: "400", allocatedAmount: "0", unallocatedAmount: "400" },
          allocations: [{ source: { id: paid.id }, amount: "400", releaseReason: "Cheque bounced" }],
        });
        expect(await audits(refunded.id)).toEqual([`${kind}-refund.create`]);
        const [, audit] = await p.audits(paid.id);
        expect(audit).toMatchObject({
          action: "payment.reverse",
          before: { status: "POSTED", allocations: [{ target: { type: "PAYMENT", id: refunded.id }, amount: "400" }] },
          after: { status: "REVERSED", reason: "Cheque bounced", date: TODAY },
        });

        // Neither the advance nor the refund can be used again, and repeating a request changes nothing.
        const after = await p.state();
        await p.refused(() => m.reverse(paid.id), 409, "PAYMENT_NOT_POSTED");
        const again = payBack(id, [{ type: "PAYMENT", id: paid.id, amount: "1" }]);
        await refused(`${kind}-refunds`, again, 400, "ALLOCATION_NOT_AVAILABLE", "credits.0.id");
        const fromRefund = payBack(id, [{ type: "PAYMENT", id: refunded.id, amount: "1" }]);
        await refused(`${kind}-refunds`, fromRefund, 400, "ALLOCATION_NOT_AVAILABLE", "credits.0.id");
        const target = { type: "PAYMENT", id: refunded.id, amount: "1" };
        const spend = () => allocate({ type: "PAYMENT", id: paid.id }, [target], kind);
        await p.refused(spend, 400, "ALLOCATION_NOT_AVAILABLE", "source.id");
        const replay = data(await m.send(`${kind}-refunds`, request, p.admin, key), 201);
        expect([replay.id, replay.status]).toEqual([refunded.id, "POSTED"]);
        expect(await p.state()).toEqual(after);
      });

      it("is settled by later payments, which can fail as well, or by taking the refund back", async () => {
        const id = await party();
        const paid = await pay(id, "1000.10", cheque());
        const request = payBack(id, [{ type: "PAYMENT", id: paid.id, amount: "400.10" }]);
        const refunded = data(await m.send(`${kind}-refunds`, request), 201);
        const debt = (amount: string) => ({ allocations: [{ type: "PAYMENT", id: refunded.id, amount }] });
        const path = kind === "customer" ? RECEIPTS : "supplier-payments";
        const body = (amount: string) =>
          kind === "customer" ? m.receipt(id, amount, debt(amount)) : m.supplierPayment(id, amount, debt(amount));
        // Nothing is owed of a refund while its payment is in effect.
        await refused(path, body("1"), 409, "ALLOCATION_TOO_HIGH", "allocations.0.amount");
        data(await m.reverse(paid.id), 200);
        await refused(path, body("400.11"), 409, "ALLOCATION_TOO_HIGH", "allocations.0.amount");

        const first = await pay(id, "250.05", debt("250.05"));
        expect((await standing(id)).amounts).toEqual(["150.05", "150.05", "0"]);
        const advance = await pay(id, "200", {});
        const targets = [{ type: "PAYMENT", id: refunded.id, amount: "150.05" }];
        const [used] = data(await allocate({ type: "PAYMENT", id: advance.id }, targets, kind), 201);
        expect((await standing(id)).amounts).toEqual(["-49.95", "0", "49.95"]);
        await p.refused(() => release(used.id), 409, "REFUND_ALLOCATION");

        data(await m.reverse(first.id), 200);
        expect((await standing(id)).amounts).toEqual(["200.1", "250.05", "49.95"]);

        // Its money came back in another way, so what covered it is an advance again.
        await p.refused(() => m.reverse(refunded.id), 409, "REFUND_NOT_RETURNED");
        data(await m.reverse(refunded.id, p.admin, "Money came back", returned), 200);
        expect((await standing(id)).amounts).toEqual(["-200", "0", "200"]);
        const [, audit] = await p.audits(refunded.id);
        expect(audit).toMatchObject({ after: { reason: "Money came back", moneyReturned: true } });
      });

      it("ends in the same balance, whichever of two requests comes first", async () => {
        for (const reversalFirst of [true, false]) {
          const id = await party();
          const paid = await pay(id, "1000", cheque());
          const request = payBack(id, [{ type: "PAYMENT", id: paid.id, amount: "400" }]);
          const requests = [() => m.reverse(paid.id), () => m.send(`${kind}-refunds`, request)];
          const lock: [string, string[]] = ["SELECT 1 FROM payments WHERE id = $1 FOR UPDATE", [paid.id]];
          const responses = await heldUp(p.database.owner, lock, reversalFirst ? requests : requests.toReversed());
          expect(responses.map(({ status, body }) => body.code ?? status)).toEqual(
            reversalFirst ? [200, "ALLOCATION_NOT_AVAILABLE"] : [201, 200],
          );
          expect((await standing(id)).amounts).toEqual(reversalFirst ? ["0", "0", "0"] : ["400", "400", "0"]);
        }

        const id = await party();
        const paid = await pay(id, "1000", cheque());
        const credits = [{ type: "PAYMENT", id: paid.id, amount: "400" }];
        const refunded = data(await m.send(`${kind}-refunds`, payBack(id, credits)), 201);
        const responses = await overlapping(p.database.owner, p.shop.tenantId, [
          () => m.reverse(paid.id),
          () => m.reverse(paid.id),
          () => m.reverse(refunded.id, p.admin, "Money came back", returned),
          () => m.reverse(refunded.id, p.admin, "Money came back", returned),
        ]);
        expect(outcomes(responses)).toEqual(["200", "200", "409 PAYMENT_NOT_POSTED", "409 PAYMENT_NOT_POSTED"]);
        expect((await standing(id)).amounts).toEqual(["0", "0", "0"]);
      });

      it("takes a refund back while a credit is allocated to it, whichever comes first", async () => {
        for (const reversalFirst of [true, false]) {
          const id = await party();
          const paid = await pay(id, "1000", cheque());
          const credits = [{ type: "PAYMENT", id: paid.id, amount: "400" }];
          const refunded = data(await m.send(`${kind}-refunds`, payBack(id, credits)), 201);
          data(await m.reverse(paid.id), 200);
          // One credit covers a part already, and is about to cover the rest.
          const advance = await pay(id, "500");
          const source = { type: "PAYMENT", id: advance.id };
          const part = (amount: string) => [{ type: "PAYMENT", id: refunded.id, amount }];
          data(await allocate(source, part("150"), kind), 201);
          const requests = [
            () => m.reverse(refunded.id, p.admin, "Money came back", returned),
            () => allocate(source, part("250"), kind),
          ];
          const lock: [string, string[]] = ["SELECT 1 FROM payments WHERE id = $1 FOR UPDATE", [advance.id]];
          const responses = await heldUp(p.database.owner, lock, reversalFirst ? requests : requests.toReversed());
          expect(responses.map(({ status, body }) => body.code ?? status)).toEqual(
            reversalFirst ? [200, "ALLOCATION_NOT_AVAILABLE"] : [201, 200],
          );
          expect((await standing(id)).amounts).toEqual(["-500", "0", "500"]);
          expect(await payment(advance.id)).toMatchObject({ allocatedAmount: "0", unallocatedAmount: "500" });
          expect(await payment(refunded.id)).toMatchObject({ status: "REVERSED", allocatedAmount: "0" });
        }
      });

      it("settles the debt only once at the same moment", async () => {
        const id = await party();
        const paid = await pay(id, "1000", cheque());
        const credits = [{ type: "PAYMENT", id: paid.id, amount: "400" }];
        const refunded = data(await m.send(`${kind}-refunds`, payBack(id, credits)), 201);
        data(await m.reverse(paid.id), 200);
        const [one, two] = [await pay(id, "400"), await pay(id, "401")];
        const targets = [{ type: "PAYMENT", id: refunded.id, amount: "400" }];
        const responses = await overlapping(
          p.database.owner,
          p.shop.tenantId,
          [one, two].map((source) => () => allocate({ type: "PAYMENT", id: source.id }, targets, kind)),
        );
        expect(outcomes(responses)).toEqual(["201", "409 ALLOCATION_TOO_HIGH"]);
        const { amounts } = await standing(id);
        expect([amounts[0], amounts[1]]).toEqual(["-401", "0"]);
      });
    });

    it("makes invoices and the refund owed again, and leaves other credits of the refund alone", async () => {
      const [customerId, other] = [await m.customer(), await m.customer()];
      const sale = await m.sale(customerId);
      const paid = await m.received(customerId, "1000", { allocations: [invoice(sale.id, "118")] });
      const advance = await m.received(customerId, "50.25");
      const credits = [
        { type: "PAYMENT", id: paid.id, amount: "300" },
        { type: "PAYMENT", id: advance.id, amount: "50.25" },
      ];
      const request = { customerId, credits, paymentDate: TODAY, paymentMethodId: m.cash };
      const refunded = data(await m.send("customer-refunds", request), 201);
      data(await m.reverse(paid.id), 200);
      expect(await m.settled("sales", sale.id)).toEqual(["0", "0", "118", "UNPAID"]);
      expect(await payment(refunded.id)).toMatchObject({ allocatedAmount: "50.25", unallocatedAmount: "300" });
      expect((await payment(advance.id)).unallocatedAmount).toBe("0");
      const open = data(await p.admin.get(`/api/v1/outstanding/customers/${customerId}`), 200);
      expect([open.balance, open.dueAmount, open.creditAmount]).toEqual(["418", "418", "0"]);

      // Only the same customer can settle it, and a receipt is nothing to settle.
      const foreign = await m.received(other, "300");
      const send = (id: string) => () =>
        allocate({ type: "PAYMENT", id: foreign.id }, [{ type: "PAYMENT", id, amount: "1" }]);
      await p.refused(send(refunded.id), 400, "ALLOCATION_NOT_AVAILABLE", "targets.0.id");
      await p.refused(send(foreign.id), 400, "ALLOCATION_NOT_AVAILABLE", "targets.0.id");
    });

    it("needs a reason, and works when the year of the payment is closed", async () => {
      const customerId = await m.customer();
      const paymentDate = daysAgo(365);
      const request = m.receipt(customerId, "60", { paymentDate });
      const { id } = data(await m.send(RECEIPTS, request, p.owner), 201);
      expect((await p.admin.post(`${PAYMENTS}/${id}/reverse`, {})).status).toBe(400);
      const close =
        "UPDATE financial_years SET status = $1 WHERE tenant_id = $2 AND $3::date BETWEEN start_date AND end_date";
      await p.sql(close, ["CLOSED", p.shop.tenantId, paymentDate]);
      try {
        data(await m.reverse(id), 200);
      } finally {
        await p.sql(close, ["OPEN", p.shop.tenantId, paymentDate]);
      }
      // The reversal is dated today, so the current year must be open.
      const current = await m.received(customerId, "61");
      await p.sql(close, ["CLOSED", p.shop.tenantId, TODAY]);
      try {
        await p.refused(() => m.reverse(current.id), 409, "FINANCIAL_YEAR_CLOSED", "date");
      } finally {
        await p.sql(close, ["OPEN", p.shop.tenantId, TODAY]);
      }
      const entries = await p.sql(
        "SELECT entry_date::text, entry_type, debit, credit FROM customer_ledger_entries WHERE customer_id = $1 ORDER BY posting_seq",
        [customerId],
      );
      expect(entries).toEqual([
        { entry_date: paymentDate, entry_type: "RECEIPT", debit: "0.00", credit: "60.00" },
        { entry_date: TODAY, entry_type: "REVERSAL", debit: "60.00", credit: "0.00" },
        { entry_date: TODAY, entry_type: "RECEIPT", debit: "0.00", credit: "61.00" },
      ]);
    });
  });

  describe("requests at the same moment", () => {
    it("settles an invoice only once", async () => {
      const customerId = await m.customer();
      const sale = await m.sale(customerId);
      const send = (amount: string) => () =>
        m.send(RECEIPTS, m.receipt(customerId, amount, { allocations: [invoice(sale.id, "100")] }));
      const responses = await overlapping(p.database.owner, p.shop.tenantId, [send("100"), send("101"), send("102")]);
      expect(outcomes(responses)).toEqual(["201", "409 ALLOCATION_TOO_HIGH", "409 ALLOCATION_TOO_HIGH"]);
      expect(await m.settled("sales", sale.id)).toEqual(["100", "0", "18", "PARTIALLY_PAID"]);
    });

    it("spends an advance only once", async () => {
      const customerId = await m.customer();
      const sales = [await m.sale(customerId), await m.sale(customerId)];
      const { id } = await m.received(customerId, "118");
      const credits = [{ type: "PAYMENT", id, amount: "118" }];
      const refund = { customerId, credits, paymentDate: TODAY, paymentMethodId: m.cash };
      const responses = await overlapping(p.database.owner, p.shop.tenantId, [
        () => allocate({ type: "PAYMENT", id }, [invoice(sales[0]!.id, "118")]),
        () => allocate({ type: "PAYMENT", id }, [invoice(sales[1]!.id, "118")]),
        () => m.send("customer-refunds", refund),
      ]);
      expect(responses.filter(({ status }) => status === 201)).toHaveLength(1);
      expect(responses.filter(({ status }) => status === 409)).toHaveLength(2);
      expect((await payment(id)).unallocatedAmount).toBe("0");
    });

    it("reverses a payment once, and not while it is being used", async () => {
      const customerId = await m.customer();
      const sale = await m.sale(customerId);
      const { id } = await m.received(customerId, "118");
      const responses = await overlapping(p.database.owner, p.shop.tenantId, [
        () => m.reverse(id),
        () => m.reverse(id),
        () => allocate({ type: "PAYMENT", id }, [invoice(sale.id, "118")]),
      ]);
      const [reversals, allocation] = [responses.slice(0, 2), responses[2]!];
      expect(outcomes(reversals)).toEqual(["200", "409 PAYMENT_NOT_POSTED"]);
      // It came before the reversal, which then released it, or after it.
      expect([201, 400]).toContain(allocation.status);
      expect(await m.settled("sales", sale.id)).toEqual(["0", "0", "118", "UNPAID"]);
    });

    it("takes an allocation back once if it is released and its payment reversed at the same moment", async () => {
      const customerId = await m.customer();
      const sale = await m.sale(customerId);
      const { id, allocations } = await m.received(customerId, "118", { allocations: [invoice(sale.id, "118")] });
      const responses = await overlapping(p.database.owner, p.shop.tenantId, [
        () => release(allocations[0].id),
        () => m.reverse(id),
      ]);
      expect(responses[1]!.status).toBe(200);
      expect([200, 409]).toContain(responses[0]!.status);
      expect(await m.settled("sales", sale.id)).toEqual(["0", "0", "118", "UNPAID"]);
    });

    it("never pays an invoice that is cancelled at the same moment", async () => {
      const customerId = await m.customer();
      const sale = await m.sale(customerId);
      const request = m.receipt(customerId, "118", { allocations: [invoice(sale.id, "118")] });
      const responses = await overlapping(p.database.owner, p.shop.tenantId, [
        () => m.send(RECEIPTS, request),
        () => p.admin.post(`/api/v1/sales/${sale.id}/cancel`, { reason: "Wrong customer" }),
      ]);
      expect([
        ["201", "409 SALE_HAS_PAYMENTS"],
        ["200", "400 ALLOCATION_NOT_AVAILABLE"],
      ]).toContainEqual(outcomes(responses));
    });

    it("never settles twice what is returned at the same moment", async () => {
      const [customerId, supplierId] = [await m.customer(), await m.newSupplier()];
      for (const paidFirst of [true, false]) {
        const [sale, purchase] = [await m.sale(customerId), await p.confirmedBill({ supplierId })];
        const [credit, debit] = [await m.draftSalesReturn(sale, "1"), await p.draftReturn(purchase, "10")];
        const receipt = m.receipt(customerId, "118", { allocations: [invoice(sale.id, "118")] });
        const payout = m.supplierPayment(supplierId, "840", { allocations: [bill(purchase.id, "840")] });
        for (const { table, id, requests } of [
          {
            ...{ table: "sales", id: sale.id },
            requests: [
              () => m.send(RECEIPTS, receipt),
              () => p.admin.post(`/api/v1/sales-returns/${credit.id}/confirm`),
            ],
          },
          {
            ...{ table: "purchases", id: purchase.id },
            requests: [
              () => m.send("supplier-payments", payout),
              () => p.admin.post(`/api/v1/purchase-returns/${debit.id}/confirm`),
            ],
          },
        ]) {
          // Both wait for the document, in this order.
          const lock: [string, string[]] = [`SELECT 1 FROM ${table} WHERE id = $1 FOR UPDATE`, [id]];
          const responses = await heldUp(p.database.owner, lock, paidFirst ? requests : requests.toReversed());
          expect(responses.map(({ status, body }) => body.code ?? status)).toEqual(
            paidFirst ? [201, 200] : [200, "ALLOCATION_TOO_HIGH"],
          );
        }
        // Either the payment settles it and the return is credit, or the other way round.
        const settled = (total: string) => (paidFirst ? [total, "0", "0", "PAID"] : ["0", total, "0", "PAID"]);
        expect(await m.settled("sales", sale.id)).toEqual(settled("118"));
        expect(await m.settled("purchase-bills", purchase.id)).toEqual(settled("840"));
      }
    });
  });

  it("saves nothing if a step fails, and repeats a posting after a deadlock", async () => {
    const customerId = await m.customer();
    const sale = await m.sale(customerId);
    const request = m.receipt(customerId, "118", { allocations: [invoice(sale.id, "118")] });
    let undo = await p.failing("audit_logs", "P0001");
    try {
      const before = await p.state();
      expect((await m.send(RECEIPTS, request)).status).toBe(500);
      expect(await p.state()).toEqual(before);
    } finally {
      await undo();
    }
    undo = await p.failing("payment_allocations", "40P01", 1);
    try {
      data(await m.send(RECEIPTS, request), 201);
    } finally {
      await undo();
    }
    expect(await m.settled("sales", sale.id)).toEqual(["118", "0", "0", "PAID"]);
  });

  describe("access", () => {
    it("lets staff record receipts and nothing else", async () => {
      const [customerId, supplierId] = [await m.customer(), await m.newSupplier()];
      const { id } = data(await m.send(RECEIPTS, m.receipt(customerId, "15"), p.staff), 201);
      const source = { type: "PAYMENT", id };
      const credits = [{ ...source, amount: "1" }];
      const money = { paymentDate: TODAY, paymentMethodId: m.cash };
      const attempts = [
        () => p.staff.get(PAYMENTS),
        () => p.staff.get(`${PAYMENTS}/${id}`),
        () => m.reverse(id, p.staff),
        () => m.send("supplier-payments", m.supplierPayment(supplierId, "1"), p.staff),
        () => m.send("customer-refunds", { customerId, credits, ...money }, p.staff),
        () => m.send("supplier-refunds", { supplierId, credits, ...money }, p.staff),
        () => allocate(source, [invoice(randomUUID(), "1")], "customer", p.staff),
        () => release(randomUUID(), p.staff),
        () => p.staff.get("/api/v1/outstanding/suppliers"),
        () => p.staff.get(`/api/v1/outstanding/suppliers/${supplierId}`),
      ];
      const before = await p.state();
      for (const attempt of attempts) expect((await attempt()).status).toBe(403);
      expect(await p.state()).toEqual(before);
    });

    it("hides what is paid to suppliers from users who may not see costs", async () => {
      const [customerId, supplierId] = [await m.customer(), await m.newSupplier()];
      const purchase = await p.confirmedBill({ supplierId });
      const { id, allocations } = await m.paid(supplierId, "100", { allocations: [bill(purchase.id, "60")] });
      const receipt = await m.received(customerId, "33");
      const money = { paymentDate: TODAY, paymentMethodId: m.cash };
      const browser = await p.userWith(
        ...["payments:view", "payments:allocate", "payments:reverse", "supplier-payments:create", "refunds:create"],
      );
      const details = await payment(id, browser);
      for (const field of ["amount", "allocatedAmount", "unallocatedAmount"]) {
        expect(details).not.toHaveProperty(field);
      }
      expect(details.allocations[0]).not.toHaveProperty("amount");
      const listed = data(await browser.get(`${PAYMENTS}?supplierId=${supplierId}`), 200);
      expect(listed).toHaveLength(1);
      expect(listed[0]).not.toHaveProperty("amount");
      expect((await payment(receipt.id, browser)).amount).toBe("33");

      const source = { type: "PAYMENT", id };
      for (const attempt of [
        () => m.reverse(id, browser),
        () => release(allocations[0].id, browser),
        () => allocate(source, [bill(purchase.id, "1")], "supplier", browser),
        () => m.send("supplier-refunds", { supplierId, credits: [{ ...source, amount: "1" }], ...money }, browser),
        () => m.send("supplier-payments", m.supplierPayment(supplierId, "1"), browser),
      ]) {
        expect((await attempt()).status).toBe(403);
      }
    });

    it("asks for the permission of every ledger, list and reversal", async () => {
      const [customerId, supplierId] = [await m.customer(), await m.newSupplier()];
      await m.received(customerId, "5");
      const opening = await m.opening("customer", customerId, "DUE", "5");
      const reverse = (browser: typeof p.admin) =>
        browser.post(`/api/v1/opening-balances/${opening.id}/reverse`, { reason: "Wrong" });
      const [other, reports, creator] = [
        await p.userWith("products:view"),
        await p.userWith("reports:view-financial"),
        await p.userWith("opening-balances:create"),
      ];
      const paths = [
        ...[`customer-ledgers/${customerId}`, `supplier-ledgers/${supplierId}`, "outstanding/customers"],
        ...[`outstanding/customers/${customerId}`, "outstanding/suppliers", `outstanding/suppliers/${supplierId}`],
      ];
      for (const path of paths) {
        expect([path, (await other.get(`/api/v1/${path}`)).status]).toEqual([path, 403]);
        expect([path, (await p.admin.get(`/api/v1/${path}`)).status]).toEqual([path, 200]);
      }
      // Also needs to see costs.
      expect((await reports.get("/api/v1/outstanding/suppliers")).status).toBe(403);
      for (const browser of [other, creator]) expect((await reverse(browser)).status).toBe(403);
      data(await reverse(p.admin), 200);
    });

    it("shows and changes nothing of another business", async () => {
      const customerId = await m.customer();
      const sale = await m.sale(customerId);
      const { id, allocations } = await m.received(customerId, "118", { allocations: [invoice(sale.id, "100")] });
      const outsider = p.outsider;
      const theirs = await m.customer(p.otherShop);
      const [method] = data(await outsider.get("/api/v1/payment-methods"), 200);
      const receipt = (values: Row) => ({ ...m.receipt(theirs, "1", { paymentMethodId: method.id }), ...values });

      expect(data(await outsider.get(PAYMENTS), 200)).toEqual([]);
      expect(data(await outsider.get("/api/v1/outstanding/customers"), 200)).toEqual([]);
      const before = await p.state();
      const attempts: [() => PromiseLike<{ status: number; body: { code?: string } }>, number, string][] = [
        [() => outsider.get(`${PAYMENTS}/${id}`), 404, "PAYMENT_NOT_FOUND"],
        [() => m.reverse(id, outsider), 404, "PAYMENT_NOT_FOUND"],
        [() => release(allocations[0].id, outsider), 404, "ALLOCATION_NOT_FOUND"],
        [() => outsider.get(`/api/v1/outstanding/customers/${customerId}`), 404, "CUSTOMER_NOT_FOUND"],
        [() => outsider.get(`/api/v1/customer-ledgers/${customerId}`), 404, "CUSTOMER_NOT_FOUND"],
        [() => m.send(RECEIPTS, receipt({ customerId }), outsider), 400, "PARTY_NOT_AVAILABLE"],
        [() => m.send(RECEIPTS, receipt({ paymentMethodId: m.cash }), outsider), 400, "PAYMENT_METHOD_NOT_AVAILABLE"],
        [
          () => m.send(RECEIPTS, receipt({ allocations: [invoice(sale.id, "1")] }), outsider),
          ...([400, "ALLOCATION_NOT_AVAILABLE"] as const),
        ],
        [
          () => allocate({ type: "PAYMENT", id }, [invoice(sale.id, "1")], "customer", outsider),
          ...([400, "ALLOCATION_NOT_AVAILABLE"] as const),
        ],
      ];
      for (const [attempt, status, code] of attempts) {
        const response = await attempt();
        expect([response.status, response.body.code]).toEqual([status, code]);
      }
      expect(await p.state()).toEqual(before);
    });

    // After the test above, which needs a business without payments.
    it("keeps the keys of two businesses apart", async () => {
      const key = randomUUID();
      const ours = m.receipt(await m.customer(), "42");
      const first = data(await m.send(RECEIPTS, ours, p.admin, key), 201);
      const [method] = data(await p.outsider.get("/api/v1/payment-methods"), 200);
      const theirs = m.receipt(await m.customer(p.otherShop), "42", { paymentMethodId: method.id });
      const second = data(await m.send(RECEIPTS, theirs, p.outsider, key), 201);
      expect(second.id).not.toBe(first.id);
      expect(data(await m.send(RECEIPTS, ours, p.admin, key), 201).id).toBe(first.id);
      expect(data(await m.send(RECEIPTS, theirs, p.outsider, key), 201).id).toBe(second.id);
    });

    it("needs a session", async () => {
      const { Browser } = await import("../support/accounts.ts");
      const anonymous = new Browser(p.app);
      expect((await anonymous.get(PAYMENTS)).status).toBe(401);
      expect((await anonymous.post(`/api/v1/${RECEIPTS}`, {}).set(once())).status).toBe(401);
    });
  });

  it("lists payments with filters", async () => {
    const customerId = await m.customer();
    await p.sql("UPDATE customers SET name = 'Lotus 50% Clinic' WHERE id = $1", [customerId]);
    const old = await m.received(customerId, "1", { paymentDate: daysAgo(3) });
    const recent = await m.received(customerId, "2", { paymentMethodId: m.methods.UPI, referenceNumber: "REF-77" });
    data(await m.reverse(old.id), 200);
    const ids = async (query: string) => {
      const response = await p.admin.get(`${PAYMENTS}?${query}`);
      return data(response, 200).map(({ id }: { id: string }) => id);
    };
    expect(await ids(`customerId=${customerId}`)).toEqual([recent.id, old.id]);
    expect(await ids(`customerId=${customerId}&sortOrder=asc`)).toEqual([old.id, recent.id]);
    expect(await ids("search=lotus%2050%25")).toEqual([recent.id, old.id]);
    expect(await ids("search=ref-77")).toEqual([recent.id]);
    expect(await ids(`customerId=${customerId}&status=REVERSED`)).toEqual([old.id]);
    expect(await ids(`customerId=${customerId}&dateFrom=${daysAgo(1)}&dateTo=${TODAY}`)).toEqual([recent.id]);
    expect(await ids(`customerId=${customerId}&paymentMethodId=${m.methods.UPI}`)).toEqual([recent.id]);
    expect(await ids(`customerId=${customerId}&paymentType=CUSTOMER_REFUND`)).toEqual([]);
    const page = await p.admin.get(`${PAYMENTS}?customerId=${customerId}&page=2&pageSize=1`);
    expect(page.body.meta).toEqual({ page: 2, pageSize: 1, total: 2 });
  });
});
