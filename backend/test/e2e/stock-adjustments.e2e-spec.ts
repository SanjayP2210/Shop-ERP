import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import type { Browser } from "../support/accounts.ts";
import type { Row } from "../support/database.ts";
import { overlapping } from "../support/overlap.ts";
import {
  ADJUSTMENTS,
  INVENTORY,
  Purchasing,
  outcomes,
  TODAY,
  YEAR,
  data,
  daysAgo,
  inDays,
  refusal,
} from "../support/purchasing.ts";

describe("stock adjustments", () => {
  let p: Purchasing;

  beforeAll(async () => {
    p = await Purchasing.start();
  });
  afterAll(() => p?.stop());

  /** A product with 10 pieces that cost 80.00 each. */
  const stocked = async (values: Row = {}) => {
    const productId = await p.product(values);
    await p.confirmedAdjustment({ ...opening(productId), quantity: "10" });
    return productId;
  };
  const opening = (productId: string) => ({ productId, adjustmentType: "OPENING_STOCK", reason: null, unitCost: "80" });
  const batchOf = async (productId: string, batchNumber = "B-1", browser = p.admin): Promise<string> =>
    data(await browser.post(`${INVENTORY}/batches`, { productId, batchNumber }), 201).id;
  const body = (productId: string, values: Row = {}) => ({
    adjustmentDate: TODAY,
    productId,
    quantity: "-1",
    reason: "DAMAGED",
    ...values,
  });
  const create = (productId: string, values: Row = {}, browser = p.admin) =>
    browser.post(ADJUSTMENTS, body(productId, values));
  const patch = (id: string, change: Row, browser = p.admin) => browser.patch(`${ADJUSTMENTS}/${id}`, change);
  const confirm = (id: string, browser = p.admin) => browser.post(`${ADJUSTMENTS}/${id}/confirm`);

  describe("a new draft", () => {
    it("changes no stock, and is audited", async () => {
      const productId = await stocked();
      const response = await create(productId, { quantity: "-2", notes: "Box fell" });
      expect(response.body.message).toBe("Stock adjustment created");
      const draft = data(response, 201);
      expect(draft).toEqual({
        id: expect.any(String),
        adjustmentNumber: null,
        adjustmentType: "ADJUSTMENT",
        adjustmentDate: TODAY,
        product: { id: productId, productCode: expect.any(String), name: "Test Product", unit: { symbol: "pc" } },
        batch: null,
        quantity: "-2",
        countedQuantity: null,
        unitCost: null,
        reason: "DAMAGED",
        notes: "Box fell",
        status: "DRAFT",
        confirmedAt: null,
        confirmedById: null,
        createdAt: expect.any(String),
        createdById: p.adminAccount.id,
        updatedAt: expect.any(String),
        updatedById: p.adminAccount.id,
      });
      expect(data(await p.admin.get(`${ADJUSTMENTS}/${draft.id}`), 200)).toEqual(draft);
      expect(await p.stock(productId)).toBe("10.000");
      expect(await p.movements(productId)).toHaveLength(1);
      expect(await p.audits(draft.id)).toMatchObject([
        {
          action: "stock-adjustment.create",
          entity_type: "stock_adjustment",
          user_id: p.adminAccount.id,
          request_id: response.headers["x-request-id"],
          after: { productId, quantity: "-2", reason: "DAMAGED", notes: "Box fell", adjustmentDate: TODAY },
        },
      ]);
    });

    it("works out the change from what was counted", async () => {
      const productId = await stocked();
      const count = async (countedQuantity: string) =>
        data(await create(productId, { quantity: undefined, countedQuantity, reason: "COUNT_DIFFERENCE" }), 201);
      expect(await count("7")).toMatchObject({ quantity: "-3", countedQuantity: "7" });
      expect(await count("0")).toMatchObject({ quantity: "-10", countedQuantity: "0" });
      expect(await count("12")).toMatchObject({ quantity: "2", countedQuantity: "12" });
    });

    it.each<[string, Row, string]>([
      ["no date", { adjustmentDate: undefined }, "adjustmentDate"],
      ["a date that does not exist", { adjustmentDate: "2026-02-30" }, "adjustmentDate"],
      ["no product", { productId: undefined }, "productId"],
      ["a quantity as a number", { quantity: -1 }, "quantity"],
      ["a quantity with four decimals", { quantity: "0.0001" }, "quantity"],
      ["a quantity of null", { quantity: null }, "quantity"],
      ["a negative count", { countedQuantity: "-1" }, "countedQuantity"],
      ["a negative cost", { unitCost: "-1" }, "unitCost"],
      ["an unknown reason", { reason: "BORED" }, "reason"],
      ["an unknown type", { adjustmentType: "SALE" }, "adjustmentType"],
      ["a status", { status: "CONFIRMED" }, "status"],
      ["a business", { tenantId: randomUUID() }, "tenantId"],
    ])("is refused with %s", async (_what, values, field) => {
      expect(refusal(await create(randomUUID(), values))).toEqual({
        status: 400,
        code: "VALIDATION_FAILED",
        fields: [field],
      });
    });

    it("is refused with values that do not fit each other or the product", async () => {
      const [productId, tracked, other] = [
        await stocked(),
        await p.product({ track_batches: true }),
        await p.product({ track_batches: true }),
      ];
      const [batchId, otherBatch] = [await batchOf(tracked), await batchOf(other)];
      const cases: [string, Row, string, string][] = [
        [randomUUID(), {}, "PRODUCT_NOT_AVAILABLE", "productId"],
        [p.otherShop.productId, {}, "PRODUCT_NOT_AVAILABLE", "productId"],
        [productId, { quantity: undefined }, "QUANTITY_REQUIRED", "quantity"],
        [productId, { quantity: "1", countedQuantity: "1" }, "QUANTITY_REQUIRED", "quantity"],
        [productId, { quantity: "0" }, "NO_STOCK_CHANGE", "quantity"],
        [productId, { quantity: "-0" }, "NO_STOCK_CHANGE", "quantity"],
        [productId, { quantity: undefined, countedQuantity: "10" }, "NO_STOCK_CHANGE", "quantity"],
        [productId, { quantity: "0.5" }, "QUANTITY_TOO_PRECISE", "quantity"],
        [productId, { reason: null }, "REASON_REQUIRED", "reason"],
        [productId, { reason: "OTHER" }, "NOTES_REQUIRED", "notes"],
        [productId, { unitCost: "80" }, "UNIT_COST_NOT_ALLOWED", "unitCost"],
        [productId, { batchId }, "BATCH_NOT_TRACKED", "batchId"],
        [tracked, {}, "BATCH_REQUIRED", "batchId"],
        [tracked, { batchId: otherBatch }, "BATCH_NOT_AVAILABLE", "batchId"],
        [productId, { ...opening(productId), quantity: "-1" }, "UNIT_COST_NOT_ALLOWED", "unitCost"],
        [productId, { ...opening(productId), unitCost: null, quantity: "-1" }, "INVALID_QUANTITY", "quantity"],
        [productId, { ...opening(productId), unitCost: null, quantity: "1" }, "UNIT_COST_REQUIRED", "unitCost"],
        [productId, { ...opening(productId), quantity: "1", reason: "OTHER" }, "REASON_NOT_ALLOWED", "reason"],
        [productId, { adjustmentDate: inDays(1) }, "DATE_IN_FUTURE", "adjustmentDate"],
      ];
      const before = await p.state();
      for (const [id, values, code, field] of cases) {
        expect(refusal(await create(id, values))).toEqual({ status: 400, code, fields: [field] });
      }
      expect(await p.state()).toEqual(before);
    });
  });

  describe("changing a draft", () => {
    it("changes only the given fields, and audits the difference", async () => {
      const productId = await stocked();
      const { id } = data(await create(productId, { quantity: "-2", notes: "Box fell" }), 201);
      const changed = data(await patch(id, { reason: "LOST", notes: null }), 200);
      expect(changed).toMatchObject({ quantity: "-2", reason: "LOST", notes: null });
      expect((await p.audits(id)).at(-1)).toMatchObject({
        action: "stock-adjustment.update",
        before: { reason: "DAMAGED", notes: "Box fell" },
        after: { reason: "LOST", notes: null },
      });
      const before = await p.state();
      expect(data(await patch(id, { reason: "LOST" }), 200)).toEqual(changed);
      expect(await p.state()).toEqual(before);
    });

    it("may switch between a change and a count, and to another product", async () => {
      const [productId, tracked] = [await stocked(), await p.product({ track_batches: true })];
      const batchId = await batchOf(tracked);
      const { id } = data(await create(productId, { quantity: "-2" }), 201);
      expect(data(await patch(id, { countedQuantity: "9" }), 200)).toMatchObject({
        quantity: "-1",
        countedQuantity: "9",
      });
      expect(data(await patch(id, { quantity: "-4" }), 200)).toMatchObject({ quantity: "-4", countedQuantity: null });
      await p.refused(() => patch(id, { productId: tracked }), 400, "BATCH_REQUIRED", "batchId");
      const moved = { productId: tracked, batchId, quantity: "3", unitCost: "5" };
      expect(data(await patch(id, moved), 200)).toMatchObject({ product: { id: tracked }, batch: { id: batchId } });
      // The batch does not follow to a product without batch tracking.
      expect(data(await patch(id, { productId }), 200)).toMatchObject({ product: { id: productId }, batch: null });
    });

    it("may delete it, which the audit log keeps", async () => {
      const { id } = data(await create(await stocked()), 201);
      expect(data(await p.admin.delete(`${ADJUSTMENTS}/${id}`), 200)).toBeNull();
      expect((await p.admin.get(`${ADJUSTMENTS}/${id}`)).status).toBe(404);
      expect((await p.audits(id)).at(-1)).toMatchObject({ action: "stock-adjustment.delete-draft", after: null });
    });
  });

  describe("confirming", () => {
    it("takes stock out at the average cost", async () => {
      const productId = await stocked();
      await p.confirmedBill({ items: [p.line({ productId, unitPrice: "100" })] });
      const { id } = data(await create(productId, { quantity: "-4" }), 201);
      const response = await confirm(id);
      expect(response.body.message).toBe("Stock adjustment confirmed");
      const confirmed = data(response, 200);
      expect(confirmed).toMatchObject({
        adjustmentNumber: expect.stringMatching(new RegExp(`^ADJ/${YEAR}/\\d{5}$`)),
        status: "CONFIRMED",
        unitCost: "90",
        confirmedById: p.adminAccount.id,
      });
      expect(await p.stock(productId)).toBe("16.000");
      expect((await p.movements(productId)).at(-1)).toMatchObject({
        movement_type: "ADJUSTMENT",
        quantity: "-4.000",
        unit_cost: "90.0000",
        average_cost: "90.0000",
        reason: "DAMAGED",
        stock_adjustment_id: id,
      });
      expect(await p.audits(id)).toMatchObject([
        { action: "stock-adjustment.create" },
        { action: "stock.post", after: { movements: [{ quantity: "-4", newQuantity: "16", unitCost: "90" }] } },
        { action: "stock-adjustment.confirm", after: { adjustmentNumber: confirmed.adjustmentNumber, unitCost: "90" } },
      ]);
    });

    it("brings stock in at the given cost, or at the average", async () => {
      const productId = await stocked();
      await p.confirmedAdjustment({ productId, quantity: "10", unitCost: "100" });
      expect((await p.movements(productId)).at(-1)).toMatchObject({ unit_cost: "100.0000", average_cost: "90.0000" });
      expect(await p.confirmedAdjustment({ productId, quantity: "5" })).toMatchObject({ unitCost: "90" });
      expect((await p.movements(productId)).at(-1)).toMatchObject({ unit_cost: "90.0000", average_cost: "90.0000" });
      expect(await p.stock(productId)).toBe("25.000");
    });

    it("needs a cost for a product that never had one", async () => {
      const productId = await p.product();
      const { id } = data(await create(productId, { quantity: "5", reason: "COUNT_DIFFERENCE" }), 201);
      await p.refused(() => confirm(id), 400, "UNIT_COST_REQUIRED", "unitCost");
      data(await patch(id, { unitCost: "12.3456" }), 200);
      expect(data(await confirm(id), 200)).toMatchObject({ unitCost: "12.3456" });
    });

    it("cannot make the stock negative, of the product or of one batch", async () => {
      const productId = await stocked();
      const { id } = data(await create(productId, { quantity: "-11" }), 201);
      await p.refused(() => confirm(id), 409, "INSUFFICIENT_STOCK", "quantity");
      const tracked = await p.product({ track_batches: true });
      const [one, two] = [await batchOf(tracked), await batchOf(tracked, "B-2")];
      for (const batchId of [one, two]) {
        await p.confirmedAdjustment({ ...opening(tracked), batchId, quantity: "10" });
      }
      const draft = data(await create(tracked, { batchId: one, quantity: "-11" }), 201);
      await p.refused(() => confirm(draft.id), 409, "INSUFFICIENT_STOCK", "quantity");
      await p.confirmedAdjustment({ productId: tracked, batchId: one, quantity: "-10" });
      expect([await p.stock(tracked, one), await p.stock(tracked, two)]).toEqual(["0.000", "10.000"]);
    });

    it("takes the last pieces only once, when two adjustments overlap", async () => {
      const productId = await stocked();
      const drafts = [
        data(await create(productId, { quantity: "-6" }), 201),
        data(await create(productId, { quantity: "-6" }), 201),
      ];
      const results = await overlapping(
        p.database.owner,
        p.shop.tenantId,
        drafts.map(
          ({ id }) =>
            () =>
              confirm(id),
        ),
      );
      expect(outcomes(results)).toEqual(["200", "409 INSUFFICIENT_STOCK"]);
      expect(await p.stock(productId)).toBe("4.000");
    });

    it("refuses a count if the stock has moved since", async () => {
      const productId = await stocked();
      const { id } = data(await create(productId, { quantity: undefined, countedQuantity: "8" }), 201);
      await p.confirmedAdjustment({ productId, quantity: "-1" });
      await p.refused(() => confirm(id), 409, "STOCK_CHANGED_SINCE_COUNT", "countedQuantity");
      // Saving again compares the count with the stock of now.
      expect(data(await patch(id, { notes: "Counted again" }), 200)).toMatchObject({
        quantity: "-1",
        countedQuantity: "8",
      });
      expect(data(await confirm(id), 200).status).toBe("CONFIRMED");
      expect(await p.stock(productId)).toBe("8.000");
    });

    it("enters opening stock once, and only before any other stock", async () => {
      const productId = await p.product();
      const first = data(await create(productId, { ...opening(productId), quantity: "10" }), 201);
      const second = data(await create(productId, { ...opening(productId), quantity: "10" }), 201);
      const results = await overlapping(p.database.owner, p.shop.tenantId, [
        () => confirm(first.id),
        () => confirm(second.id),
      ]);
      expect(outcomes(results)).toEqual(["200", "409 STOCK_ALREADY_MOVED"]);
      expect((await p.movements(productId)).map(({ movement_type }) => movement_type)).toEqual(["OPENING_STOCK"]);
      const purchased = await p.product();
      const late = data(await create(purchased, { ...opening(purchased), quantity: "10" }), 201);
      await p.confirmedBill({ items: [p.line({ productId: purchased })] });
      await p.refused(() => confirm(late.id), 409, "STOCK_ALREADY_MOVED");
    });

    it("happens once, however often it is asked for", async () => {
      const productId = await stocked();
      const { id } = data(await create(productId), 201);
      const twice = await overlapping(p.database.owner, p.shop.tenantId, [() => confirm(id), () => confirm(id)]);
      expect(outcomes(twice)).toEqual(["200", "409 STOCK_ADJUSTMENT_NOT_DRAFT"]);
      const send = () => create(productId).set("Idempotency-Key", "adjust-1");
      const next = data(await send(), 201);
      expect(data(await send(), 201)).toEqual(next);
      const again = () => confirm(next.id).set("Idempotency-Key", "adjust-2");
      expect(data(await again(), 200)).toEqual(data(await again(), 200));
      expect(await p.stock(productId)).toBe("8.000");
    });

    it("leaves nothing behind if saving fails", async () => {
      const { id } = data(await create(await stocked()), 201);
      const before = await p.state();
      const restore = await p.failing("document_sequences", "P0001");
      expect((await confirm(id)).status).toBe(500);
      await restore();
      expect(await p.state()).toEqual(before);
    });

    it("cannot be undone by changing or deleting the adjustment", async () => {
      const { id } = await p.confirmedAdjustment({ productId: await stocked(), quantity: "-1" });
      const expected = [409, "STOCK_ADJUSTMENT_NOT_DRAFT"] as const;
      await p.refused(() => patch(id, { notes: "Changed" }), ...expected);
      await p.refused(() => p.admin.delete(`${ADJUSTMENTS}/${id}`), ...expected);
    });

    it("writes off what is left of an inactive product", async () => {
      const productId = await stocked();
      await p.sql("UPDATE products SET status = 'INACTIVE' WHERE id = $1", [productId]);
      await p.confirmedAdjustment({ productId, quantity: "-10", reason: "EXPIRED" });
      expect(await p.stock(productId)).toBe("0.000");
    });

    it("more than seven days back needs the owner", async () => {
      const { id } = data(await create(await stocked(), { adjustmentDate: daysAgo(8) }), 201);
      await p.refused(() => confirm(id), 403, "BACKDATING_NOT_ALLOWED", "adjustmentDate");
      expect(data(await confirm(id, p.owner), 200).adjustmentDate).toBe(daysAgo(8));
    });
  });

  it("lists the adjustments of the business, with filters and pages", async () => {
    const productId = await p.product({ product_code: "ADJ_100%", name: "Listed" });
    const first = await p.confirmedAdjustment({ ...opening(productId), quantity: "10", adjustmentDate: daysAgo(3) });
    const second = data(await create(productId), 201);
    const ids = async (query: string) => {
      const rows = data(await p.admin.get(`${ADJUSTMENTS}?${query}`), 200) as { id: string }[];
      return rows.map(({ id }) => id);
    };
    const mine = `productId=${productId}`;
    expect((await p.admin.get(`${ADJUSTMENTS}?${mine}&pageSize=1`)).body.meta).toEqual({
      page: 1,
      pageSize: 1,
      total: 2,
    });
    expect(await ids(mine)).toEqual([second.id, first.id]);
    expect(await ids(`${mine}&sortBy=adjustmentDate&sortOrder=asc`)).toEqual([first.id, second.id]);
    expect(await ids(`${mine}&status=CONFIRMED`)).toEqual([first.id]);
    expect(await ids(`${mine}&adjustmentType=ADJUSTMENT&reason=DAMAGED`)).toEqual([second.id]);
    expect(await ids(`${mine}&dateFrom=${daysAgo(2)}`)).toEqual([second.id]);
    expect(await ids(`search=${encodeURIComponent("adj_100%")}`)).toEqual([second.id, first.id]);
    expect(await ids(`search=${encodeURIComponent(first.adjustmentNumber)}`)).toEqual([first.id]);
  });

  describe("access", () => {
    it("ends at the business", async () => {
      const productId = await stocked();
      const { id } = data(await create(productId), 201);
      const missing = [404, "STOCK_ADJUSTMENT_NOT_FOUND"] as const;
      await p.refused(() => p.outsider.get(`${ADJUSTMENTS}/${id}`), ...missing);
      await p.refused(() => patch(id, { notes: "Mine now" }, p.outsider), ...missing);
      await p.refused(() => confirm(id, p.outsider), ...missing);
      await p.refused(() => p.outsider.delete(`${ADJUSTMENTS}/${id}`), ...missing);
      await p.refused(() => create(productId, {}, p.outsider), 400, "PRODUCT_NOT_AVAILABLE", "productId");
      expect((await p.outsider.get(ADJUSTMENTS)).body.meta.total).toBe(0);
    });

    it("needs inventory:view to read and inventory:adjust for everything else", async () => {
      const productId = await stocked();
      const { id } = data(await create(productId), 201);
      const [viewer, adjuster] = [
        await p.userWith("inventory:view", "purchases:confirm"),
        await p.userWith("inventory:adjust"),
      ];
      const reads = [(b: Browser) => b.get(ADJUSTMENTS), (b: Browser) => b.get(`${ADJUSTMENTS}/${id}`)];
      const writes = [
        (b: Browser) => create(productId, {}, b),
        (b: Browser) => patch(id, { notes: "x" }, b),
        (b: Browser) => confirm(id, b),
        (b: Browser) => b.delete(`${ADJUSTMENTS}/${id}`),
      ];
      for (const read of reads)
        expect([(await read(viewer)).status, (await read(adjuster)).status]).toEqual([200, 403]);
      for (const write of writes)
        expect([(await write(viewer)).status, (await write(p.staff)).status]).toEqual([403, 403]);
      const allowed = [];
      for (const write of writes) allowed.push((await write(adjuster)).status);
      expect(allowed).toEqual([201, 200, 200, 409]);
    });

    it("shows no cost to users without the permission, in any answer", async () => {
      const productId = await p.product();
      const keeper = await p.userWith("inventory:view", "inventory:adjust");
      const values = { ...opening(productId), unitCost: "71.0423", quantity: "3" };
      const responses = [await create(productId, values, keeper)];
      const { id } = data(responses[0]!, 201);
      responses.push(await patch(id, { notes: "Checked" }, keeper), await confirm(id, keeper));
      responses.push(
        await keeper.get(`${ADJUSTMENTS}/${id}`),
        await keeper.get(`${ADJUSTMENTS}?productId=${productId}`),
      );
      for (const response of responses) {
        expect(response.status).toBeLessThan(300);
        expect(JSON.stringify(response.body)).not.toMatch(/71\.04|[Cc]ost"/);
      }
      expect(data(await p.admin.get(`${ADJUSTMENTS}/${id}`), 200).unitCost).toBe("71.0423");
    });
  });

  it("leaves balances and costs that a replay of the ledger confirms", () => p.reconcile());
});
