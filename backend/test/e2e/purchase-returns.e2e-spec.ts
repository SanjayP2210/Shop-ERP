import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import type { Browser } from "../support/accounts.ts";
import type { Row } from "../support/database.ts";
import { overlapping } from "../support/overlap.ts";
import { Purchasing, outcomes, RETURNS, TODAY, YEAR, data, daysAgo, inDays, refusal } from "../support/purchasing.ts";

const KEY = "Idempotency-Key";
type Bill = Awaited<ReturnType<Purchasing["confirmedBill"]>>;

describe("purchase returns", () => {
  let p: Purchasing;

  beforeAll(async () => {
    p = await Purchasing.start();
  });
  afterAll(() => p?.stop());

  /** A confirmed bill for 10 x 80.00 of a new product, with 5% GST: 840.00. */
  const purchase = async (line: Row = {}, values: Row = {}) => {
    const productId = await p.product("batchNumber" in line ? { track_batches: true } : {});
    const bill: Bill = await p.confirmedBill({ items: [p.line({ productId, ...line })], ...values });
    return { productId, bill, itemId: bill.items[0].id as string };
  };
  const body = (bill: Bill, quantity = "3", values: Row = {}) => ({
    purchaseId: bill.id,
    returnDate: TODAY,
    reason: "Damaged in transit",
    items: [{ purchaseItemId: bill.items[0].id, quantity }],
    ...values,
  });
  const patch = (id: string, change: Row, browser = p.admin) => browser.patch(`${RETURNS}/${id}`, change);
  const confirm = (id: string, browser = p.admin) => browser.post(`${RETURNS}/${id}/confirm`);
  const purchaseRow = async (id: string) => (await p.sql("SELECT * FROM purchases WHERE id = $1", [id]))[0]!;

  describe("a new draft", () => {
    it("credits the price, discount and tax of the purchase line, and changes no stock", async () => {
      const { productId, bill, itemId } = await purchase({ batchNumber: "B-1", discountAmount: "100" });
      const before = [await p.movements(productId), await purchaseRow(bill.id)];
      const response = await p.admin.post(
        RETURNS,
        body(bill, "3", { roundOff: "0.5", supplierCreditNoteNumber: " CN-9 " }),
      );
      expect(response.body.message).toBe("Purchase return created");
      const draft = data(response, 201);
      expect(draft).toMatchObject({
        returnNumber: null,
        status: "DRAFT",
        purchase: { id: bill.id, purchaseNumber: bill.purchaseNumber, supplierName: "Test Supplier" },
        supplierId: p.shop.supplierId,
        returnDate: TODAY,
        reason: "Damaged in transit",
        supplierCreditNoteNumber: "CN-9",
        supplyType: "INTRA_STATE",
        taxableAmount: "210",
        cgstAmount: "5.25",
        sgstAmount: "5.25",
        igstAmount: "0",
        totalTax: "10.5",
        roundOff: "0.5",
        grandTotal: "221",
        items: [{ purchaseItemId: itemId, productId, batchNumber: "B-1", quantity: "3", lineTotal: "220.5" }],
      });
      expect(data(await p.admin.get(`${RETURNS}/${draft.id}`), 200)).toEqual(draft);
      expect([await p.movements(productId), await purchaseRow(bill.id)]).toEqual(before);
      expect(await p.audits(draft.id)).toMatchObject([
        {
          action: "purchase-return.create",
          entity_type: "purchase_return",
          user_id: p.adminAccount.id,
          request_id: response.headers["x-request-id"],
          after: { purchaseId: bill.id, reason: "Damaged in transit", roundOff: "0.5" },
        },
      ]);
    });

    it.each<[string, Row, string]>([
      ["no purchase", { purchaseId: undefined }, "purchaseId"],
      ["no date", { returnDate: undefined }, "returnDate"],
      ["a date that does not exist", { returnDate: "2026-02-30" }, "returnDate"],
      ["a blank reason", { reason: " " }, "reason"],
      ["a reason of 501 characters", { reason: "x".repeat(501) }, "reason"],
      ["no lines", { items: [] }, "items"],
      ["a quantity of 0", { items: [{ purchaseItemId: randomUUID(), quantity: "0" }] }, "items.0.quantity"],
      ["a negative quantity", { items: [{ purchaseItemId: randomUUID(), quantity: "-1" }] }, "items.0.quantity"],
      ["a price", { items: [{ purchaseItemId: randomUUID(), quantity: "1", unitPrice: "1" }] }, "items.0.unitPrice"],
      ["a total", { grandTotal: "1" }, "grandTotal"],
      ["a business", { tenantId: randomUUID() }, "tenantId"],
    ])("is refused with %s", async (_what, values, field) => {
      const request = { purchaseId: randomUUID(), returnDate: TODAY, reason: "x", items: [], ...values };
      if (!("items" in values)) request.items = [{ purchaseItemId: randomUUID(), quantity: "1" }] as never;
      expect(refusal(await p.admin.post(RETURNS, request))).toEqual({
        status: 400,
        code: "VALIDATION_FAILED",
        fields: [field],
      });
    });

    it("is refused with what does not fit the purchase", async () => {
      const { bill, itemId } = await purchase({}, { purchaseDate: daysAgo(2) });
      const other = await purchase();
      const draft = await p.draftBill();
      const item = (quantity: string, purchaseItemId = itemId) => ({ purchaseItemId, quantity });
      const cases: [Row, number, string, string][] = [
        [{ purchaseId: randomUUID() }, 400, "PURCHASE_BILL_NOT_AVAILABLE", "purchaseId"],
        [{ purchaseId: draft.id }, 400, "PURCHASE_BILL_NOT_AVAILABLE", "purchaseId"],
        [{ items: [item("1"), item("1", other.itemId)] }, 400, "PURCHASE_ITEM_NOT_FOUND", "items.1.purchaseItemId"],
        [{ items: [item("1"), item("1")] }, 400, "DUPLICATE_ITEM", "items.1.purchaseItemId"],
        [{ items: [item("1.5")] }, 400, "QUANTITY_TOO_PRECISE", "items.0.quantity"],
        [{ items: [item("11")] }, 409, "RETURN_QUANTITY_EXCEEDED", "items.0.quantity"],
        [{ returnDate: daysAgo(3) }, 400, "RETURN_BEFORE_PURCHASE", "returnDate"],
        [{ returnDate: inDays(1) }, 400, "DATE_IN_FUTURE", "returnDate"],
        [{ roundOff: "-1.01" }, 400, "ROUND_OFF_TOO_HIGH", "roundOff"],
      ];
      const before = await p.state();
      for (const [values, status, code, field] of cases) {
        expect(refusal(await p.admin.post(RETURNS, body(bill, "1", values)))).toEqual({
          status,
          code,
          fields: [field],
        });
      }
      expect(await p.state()).toEqual(before);
    });

    it("answers for a purchase of another business as for one that does not exist", async () => {
      const { bill } = await purchase();
      await p.refused(() => p.outsider.post(RETURNS, body(bill)), 400, "PURCHASE_BILL_NOT_AVAILABLE", "purchaseId");
    });
  });

  describe("changing a draft", () => {
    it("changes only the given fields, calculates again and audits the difference", async () => {
      const { bill, itemId } = await purchase();
      const draft = await p.draftReturn(bill, "3");
      const changed = data(await patch(draft.id, { items: [{ purchaseItemId: itemId, quantity: "4" }] }), 200);
      expect(changed).toMatchObject({ reason: draft.reason, grandTotal: "336", items: [{ quantity: "4" }] });
      expect((await p.audits(draft.id)).at(-1)).toMatchObject({
        action: "purchase-return.update",
        before: { items: JSON.stringify([{ purchaseItemId: itemId, quantity: "3" }]) },
        after: { items: JSON.stringify([{ purchaseItemId: itemId, quantity: "4" }]) },
      });
      const before = await p.state();
      expect(data(await patch(draft.id, { reason: draft.reason }), 200)).toEqual(changed);
      expect(await p.state()).toEqual(before);
    });

    it("does not move it to another purchase, or beyond what was purchased", async () => {
      const [{ bill, itemId }, other] = [await purchase(), await purchase()];
      const { id } = await p.draftReturn(bill, "3");
      expect(refusal(await patch(id, { purchaseId: other.bill.id }))).toMatchObject({
        status: 400,
        fields: ["purchaseId"],
      });
      await p.refused(
        () => patch(id, { items: [{ purchaseItemId: itemId, quantity: "10.5" }] }),
        400,
        "QUANTITY_TOO_PRECISE",
        "items.0.quantity",
      );
      await p.refused(
        () => patch(id, { items: [{ purchaseItemId: itemId, quantity: "11" }] }),
        409,
        "RETURN_QUANTITY_EXCEEDED",
        "items.0.quantity",
      );
    });

    it("may delete it, which the audit log keeps", async () => {
      const { id } = await p.draftReturn((await purchase()).bill, "3");
      expect(data(await p.admin.delete(`${RETURNS}/${id}`), 200)).toBeNull();
      expect((await p.admin.get(`${RETURNS}/${id}`)).status).toBe(404);
      expect((await p.audits(id)).at(-1)).toMatchObject({ action: "purchase-return.delete-draft", after: null });
    });
  });

  describe("confirming", () => {
    it("takes the goods out of the batch they came in, and credits the purchase", async () => {
      const { productId, bill, itemId } = await purchase({ batchNumber: "B-1" });
      await p.confirmedBill({ items: [p.line({ productId, batchNumber: "B-2", unitPrice: "100" })] });
      const { id } = await p.draftReturn(bill, "3");
      const response = await confirm(id);
      expect(response.body.message).toBe("Purchase return confirmed");
      const confirmed = data(response, 200);
      expect(confirmed).toMatchObject({
        returnNumber: expect.stringMatching(new RegExp(`^PRT/${YEAR}/\\d{5}$`)),
        status: "CONFIRMED",
        grandTotal: "252",
        appliedAmount: "252",
        confirmedById: p.adminAccount.id,
      });
      const { batchId } = bill.items[0];
      expect(await p.stock(productId, batchId)).toBe("7.000");
      expect((await p.movements(productId)).at(-1)).toMatchObject({
        movement_type: "PURCHASE_RETURN",
        batch_id: batchId,
        quantity: "-3.000",
        previous_quantity: "10.000",
        new_quantity: "7.000",
        // At the average cost, which a return does not change. The supplier credits the price paid.
        unit_cost: "90.0000",
        average_cost: "90.0000",
        reason: "Damaged in transit",
        purchase_return_item_id: confirmed.items[0].id,
      });
      expect(await p.sql("SELECT returned_quantity FROM purchase_items WHERE id = $1", [itemId])).toEqual([
        { returned_quantity: "3.000" },
      ]);
      expect(await purchaseRow(bill.id)).toMatchObject({
        credited_amount: "252.00",
        outstanding_amount: "588.00",
        payment_status: "PARTIALLY_PAID",
        grand_total: "840.00",
      });
      expect(await p.sql("SELECT * FROM supplier_ledger_entries WHERE purchase_return_id = $1", [id])).toMatchObject([
        { entry_type: "PURCHASE_RETURN", debit: "252.00", credit: "0.00", supplier_id: p.shop.supplierId },
      ]);
      expect(await p.audits(id)).toMatchObject([
        { action: "purchase-return.create" },
        { action: "stock.post", after: { movements: [{ quantity: "-3", newQuantity: "7" }] } },
        { action: "purchase-return.confirm", after: { returnNumber: confirmed.returnNumber, appliedAmount: "252" } },
      ]);
    });

    it("credits exactly the purchase when everything goes back in parts", async () => {
      const { productId, bill } = await purchase({ quantity: "3", unitPrice: "33.33", gstRate: "18" });
      const parts = [];
      for (let i = 0; i < 3; i++) parts.push(await p.confirmedReturn(bill, "1"));
      const paise = parts.reduce((total, { grandTotal }) => total + Math.round(Number(grandTotal) * 100), 0);
      expect(paise).toBe(Math.round(Number(bill.grandTotal) * 100));
      expect(await purchaseRow(bill.id)).toMatchObject({ outstanding_amount: "0.00", payment_status: "PAID" });
      expect(await p.stock(productId)).toBe("0.000");
      await p.refused(
        () => p.admin.post(RETURNS, body(bill, "1")),
        409,
        "RETURN_QUANTITY_EXCEEDED",
        "items.0.quantity",
      );
    });

    it("lowers what is owed first, and leaves the rest as a credit with the supplier", async () => {
      const { bill } = await purchase();
      const payment = {
        ...{ supplierId: p.shop.supplierId, paymentDate: TODAY, amount: "800", paymentMethodId: p.shop.cashId },
        financialAccountId: p.shop.cashAccountId,
        // The drawer of these tests is empty.
        confirmNegativeBalance: true,
        allocations: [{ type: "PURCHASE", id: bill.id, amount: "800" }],
      };
      data(await p.admin.post("/api/v1/supplier-payments", payment).set("Idempotency-Key", randomUUID()), 201);
      expect(await p.confirmedReturn(bill, "3")).toMatchObject({ grandTotal: "252", appliedAmount: "40" });
      expect(await purchaseRow(bill.id)).toMatchObject({
        paid_amount: "800.00",
        credited_amount: "40.00",
        outstanding_amount: "0.00",
        payment_status: "PAID",
      });
    });

    it("cannot make the stock negative, even if the quantity was purchased", async () => {
      const { productId, bill } = await purchase();
      const { id } = await p.draftReturn(bill, "5");
      await p.confirmedAdjustment({ productId, quantity: "-6" });
      await p.refused(() => confirm(id), 409, "INSUFFICIENT_STOCK", "items.0.quantity");
      // Stock of another batch does not help.
      const tracked = await purchase({ batchNumber: "B-1" });
      const batchId = tracked.bill.items[0].batchId as string;
      const back = await p.draftReturn(tracked.bill, "5");
      await p.confirmedAdjustment({ productId: tracked.productId, batchId, quantity: "-6" });
      await p.confirmedBill({ items: [p.line({ productId: tracked.productId, batchNumber: "B-2" })] });
      await p.refused(() => confirm(back.id), 409, "INSUFFICIENT_STOCK", "items.0.quantity");
    });

    it("cannot return more than was purchased with two drafts, one after the other or at once", async () => {
      const { productId, bill } = await purchase();
      const [a, b, c] = [
        await p.draftReturn(bill, "6"),
        await p.draftReturn(bill, "6"),
        await p.draftReturn(bill, "6"),
      ];
      const results = await overlapping(p.database.owner, p.shop.tenantId, [() => confirm(a.id), () => confirm(b.id)]);
      expect(outcomes(results)).toEqual(["200", "409 RETURN_QUANTITY_EXCEEDED"]);
      await p.refused(() => confirm(c.id), 409, "RETURN_QUANTITY_EXCEEDED", "items.0.quantity");
      expect(await p.stock(productId)).toBe("4.000");
    });

    it("happens once, however often it is asked for", async () => {
      const { productId, bill } = await purchase();
      const { id } = await p.draftReturn(bill, "2");
      const twice = await overlapping(p.database.owner, p.shop.tenantId, [() => confirm(id), () => confirm(id)]);
      expect(outcomes(twice)).toEqual(["200", "409 PURCHASE_RETURN_NOT_DRAFT"]);
      const next = await p.draftReturn(bill, "2");
      const send = () => confirm(next.id).set(KEY, "return-1");
      const [first, second] = await overlapping(p.database.owner, p.shop.tenantId, [send, send]);
      expect(data(second!, 200)).toEqual(data(first!, 200));
      expect(await p.stock(productId)).toBe("6.000");
      const create = () => p.admin.post(RETURNS, body(bill, "1")).set(KEY, "return-2");
      expect(data(await create(), 201).id).toBe(data(await create(), 201).id);
    });

    it.each(["stock_movements", "supplier_ledger_entries", "document_sequences"])(
      "leaves nothing behind if saving to %s fails",
      async (table) => {
        const { bill } = await purchase();
        const { id } = await p.draftReturn(bill, "2");
        const before = await p.state();
        const restore = await p.failing(table, "P0001");
        expect((await confirm(id)).status).toBe(500);
        await restore();
        expect(await p.state()).toEqual(before);
        expect(data(await confirm(id), 200).status).toBe("CONFIRMED");
      },
    );

    it("cannot be undone by changing or deleting the return", async () => {
      const { id } = await p.confirmedReturn((await purchase()).bill, "1");
      const expected = [409, "PURCHASE_RETURN_NOT_DRAFT"] as const;
      await p.refused(() => patch(id, { notes: "Changed" }), ...expected);
      await p.refused(() => p.admin.delete(`${RETURNS}/${id}`), ...expected);
      await p.refused(() => confirm(id), ...expected);
    });

    it("accepts goods of a supplier and product that are no longer used", async () => {
      const supplierId = await p.supplier({ gstin: "24ABCDE1234F6Z0" });
      const { productId, bill } = await purchase({}, { supplierId });
      await p.sql("UPDATE products SET status = 'INACTIVE' WHERE id = $1", [productId]);
      await p.sql("UPDATE suppliers SET status = 'INACTIVE' WHERE id = $1", [supplierId]);
      expect(await p.confirmedReturn(bill, "10")).toMatchObject({ status: "CONFIRMED", grandTotal: "840" });
    });

    it("more than seven days back needs the owner", async () => {
      const { id: draftId } = await p.draftBill({ purchaseDate: daysAgo(9) });
      const bill = data(await p.owner.post(`/api/v1/purchase-bills/${draftId}/confirm`), 200);
      const { id } = await p.draftReturn(bill, "1", { returnDate: daysAgo(8) });
      await p.refused(() => confirm(id), 403, "BACKDATING_NOT_ALLOWED", "returnDate");
      expect(data(await confirm(id, p.owner), 200).returnDate).toBe(daysAgo(8));
    });
  });

  it("lists the returns of the business, with filters and pages", async () => {
    const { bill } = await purchase({}, { purchaseDate: daysAgo(4) });
    const confirmed = await p.confirmedReturn(bill, "1", {
      returnDate: daysAgo(3),
      supplierCreditNoteNumber: "SCN_77",
    });
    const draft = await p.draftReturn(bill, "1");
    const ids = async (query: string) => {
      const rows = data(await p.admin.get(`${RETURNS}?${query}`), 200) as { id: string }[];
      return rows.map(({ id }) => id);
    };
    const mine = `purchaseId=${bill.id}`;
    const response = await p.admin.get(`${RETURNS}?${mine}`);
    expect(response.body.meta).toEqual({ page: 1, pageSize: 50, total: 2 });
    expect(response.body.data[1]).toMatchObject({ id: confirmed.id, grandTotal: "84", purchase: { id: bill.id } });
    expect(response.body.data[0]).not.toHaveProperty("items");
    expect(await ids(`${mine}&sortBy=returnDate&sortOrder=asc`)).toEqual([confirmed.id, draft.id]);
    expect(await ids(`${mine}&status=DRAFT`)).toEqual([draft.id]);
    expect(await ids(`${mine}&dateTo=${daysAgo(3)}`)).toEqual([confirmed.id]);
    expect(await ids("search=scn_77")).toEqual([confirmed.id]);
    expect(await ids(`search=${encodeURIComponent(confirmed.returnNumber)}`)).toEqual([confirmed.id]);
    expect(await ids(`supplierId=${randomUUID()}`)).toEqual([]);
  });

  describe("access", () => {
    it("ends at the business", async () => {
      const { id } = await p.draftReturn((await purchase()).bill, "1");
      const missing = [404, "PURCHASE_RETURN_NOT_FOUND"] as const;
      await p.refused(() => p.outsider.get(`${RETURNS}/${id}`), ...missing);
      await p.refused(() => patch(id, { notes: "Mine now" }, p.outsider), ...missing);
      await p.refused(() => confirm(id, p.outsider), ...missing);
      await p.refused(() => p.outsider.delete(`${RETURNS}/${id}`), ...missing);
      expect((await p.outsider.get(RETURNS)).body.meta.total).toBe(0);
    });

    it("needs one permission for each action, and no other one will do", async () => {
      const { bill } = await purchase();
      const { id } = await p.draftReturn(bill, "1");
      const actions: [string, (browser: Browser) => PromiseLike<{ status: number }>, number][] = [
        ["purchase-returns:view", (browser) => browser.get(RETURNS), 200],
        ["purchase-returns:view", (browser) => browser.get(`${RETURNS}/${id}`), 200],
        ["purchase-returns:create", (browser) => browser.post(RETURNS, body(bill, "1")), 201],
        ["purchase-returns:update", (browser) => patch(id, { notes: "x" }, browser), 200],
        ["purchase-returns:confirm", (browser) => confirm(id, browser), 200],
        ["purchase-returns:delete-draft", (browser) => browser.delete(`${RETURNS}/${id}`), 409],
      ];
      const all = [...new Set(actions.map(([permission]) => permission))];
      for (const [permission, send, expected] of actions) {
        const others = await p.userWith(...all.filter((code) => code !== permission), "purchases:confirm");
        expect([permission, (await send(others)).status]).toEqual([permission, 403]);
        expect([permission, (await send(await p.userWith(permission))).status]).toEqual([permission, expected]);
      }
      expect((await p.staff.get(RETURNS)).status).toBe(403);
    });

    it("shows no cost to users without the permission, in any answer", async () => {
      const { bill } = await purchase({ unitPrice: "71.0423" });
      const permissions = ["view", "create", "update", "confirm"].map((action) => `purchase-returns:${action}`);
      const keeper = await p.userWith(...permissions);
      const responses = [await keeper.post(RETURNS, body(bill, "3"))];
      const { id } = data(responses[0]!, 201);
      responses.push(await patch(id, { notes: "Checked" }, keeper), await confirm(id, keeper));
      responses.push(await keeper.get(`${RETURNS}/${id}`), await keeper.get(`${RETURNS}?purchaseId=${bill.id}`));
      for (const response of responses) {
        expect(response.status).toBeLessThan(300);
        expect(JSON.stringify(response.body)).not.toMatch(
          /71\.04|213\.13|223\.7|[Aa]mount":|"(totalTax|grandTotal|lineTotal|roundOff)"/,
        );
      }
      expect(data(responses[3]!, 200)).toMatchObject({ status: "CONFIRMED", items: [{ quantity: "3" }] });
    });
  });

  it("leaves balances and costs that a replay of the ledger confirms", () => p.reconcile());
});
