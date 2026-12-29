import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import type { Row } from "../support/database.ts";
import { Money, OPENINGS } from "../support/money.ts";
import { INVENTORY, type Purchasing, TODAY, data, daysAgo, inDays, refusal } from "../support/purchasing.ts";

const DEBTORS = "/api/v1/customer-ledgers";
const CREDITORS = "/api/v1/supplier-ledgers";

// The ledgers of all debtors or creditors, and what the stock lists say about parties and prices.
describe("ledger lists, stock details and party names", () => {
  let p: Purchasing;
  let m: Money;
  let customerId: string;
  let otherId: string;
  let supplierId: string;
  let sale: Row & { id: string; items: { id: string }[] };
  let bill: Row & { id: string; items: { id: string }[] };

  beforeAll(async () => {
    m = await Money.start();
    p = m.p;
    [customerId, otherId, supplierId] = [
      await m.customer(),
      await m.customer(),
      await p.supplier({ name: "Ledger Supplier", gstin: "24AAAAA0000A1Z5" }),
    ];
    const opening = { partyKind: "customer", partyId: customerId, kind: "DUE", amount: "500", balanceDate: daysAgo(6) };
    data(await p.admin.post(OPENINGS, opening), 201);
    sale = await m.sale(customerId, "2", { invoiceDate: daysAgo(3) });
    await m.received(customerId, "100", { allocations: [{ type: "SALE", id: sale.id, amount: "100" }] });
    await m.salesReturn(sale, "1");
    await m.sale(otherId);
    bill = await p.confirmedBill({ supplierId });
    await m.paid(supplierId, "300", { allocations: [{ type: "PURCHASE", id: bill.id, amount: "300" }] });
    await p.confirmedReturn(bill, "2");
  });
  afterAll(() => p?.stop());

  const list = async (path: string, query = "", browser = p.admin) => {
    const response = await browser.get(`${path}?${query}`);
    return { rows: data(response, 200) as Row[], total: response.body.meta.total as number };
  };
  const brief = ({ type, debit, credit, balance }: Row) => [type, debit, credit, balance];

  it("list the entries of one debtor with the balance after each", async () => {
    const { rows, total } = await list(DEBTORS, `partyId=${customerId}&sortOrder=asc`);
    expect(total).toBe(4);
    expect(rows.map(brief)).toEqual([
      ["OPENING_BALANCE", "500", "0", "500"],
      ["SALE", "236", "0", "736"],
      ["RECEIPT", "0", "100", "636"],
      ["SALES_RETURN", "0", "118", "518"],
    ]);
    expect(rows[1]).toMatchObject({
      party: { id: customerId, name: "Test Customer" },
      date: daysAgo(3),
      document: { type: "SALE", id: sale.id, number: sale.invoiceNumber },
    });
    expect(rows[0]!.document).toMatchObject({ type: "OPENING_BALANCE", number: null });
  });

  it("list the entries of a creditor in the same way", async () => {
    const { rows } = await list(CREDITORS, `partyId=${supplierId}&sortOrder=asc`);
    expect(rows.map(brief)).toEqual([
      ["PURCHASE", "0", "840", "840"],
      ["PAYMENT", "300", "0", "540"],
      ["PURCHASE_RETURN", "168", "0", "372"],
    ]);
    expect(rows[0]!.document).toEqual({ type: "PURCHASE", id: bill.id, number: bill.purchaseNumber });
  });

  it("list everybody, the latest first, each with a balance of their own", async () => {
    const { rows, total } = await list(DEBTORS);
    expect(total).toBe(5);
    const dates = rows.map(({ date }) => date as string);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(rows.find((row) => (row.party as Row).id === otherId)).toMatchObject({ balance: "118" });
  });

  it("filter without changing any balance", async () => {
    const mine = `partyId=${customerId}`;
    const types = async (query: string) => (await list(DEBTORS, `${mine}&sortOrder=asc&${query}`)).rows.map(brief);
    expect(await types("type=RECEIPT")).toEqual([["RECEIPT", "0", "100", "636"]]);
    expect(await types(`dateFrom=${daysAgo(3)}&dateTo=${daysAgo(3)}`)).toEqual([["SALE", "236", "0", "736"]]);
    // The credit note says for which invoice it is, so it is found with it.
    const invoice = encodeURIComponent((sale.invoiceNumber as string).toLowerCase());
    expect(await types(`search=${invoice}`)).toEqual([
      ["SALE", "236", "0", "736"],
      ["SALES_RETURN", "0", "118", "518"],
    ]);
    expect(await types(`search=${invoice}&type=SALE`)).toEqual([["SALE", "236", "0", "736"]]);
    expect(await types("search=%25")).toEqual([]);
    expect(await types("type=PURCHASE")).toEqual([]);
    const paged = await list(DEBTORS, `${mine}&sortOrder=asc&page=2&pageSize=3`);
    expect([paged.total, paged.rows.map(brief)]).toEqual([4, [["SALES_RETURN", "0", "118", "518"]]]);
    // The invoice number of the supplier is in the description.
    const search = `search=${bill.supplierInvoiceNumber as string}&type=PURCHASE`;
    expect((await list(CREDITORS, search)).rows[0]!.document).toMatchObject({ id: bill.id });
  });

  it("agree with the statement and the outstanding amounts of every party", async () => {
    for (const [path, kind] of [
      [DEBTORS, "customers"],
      [CREDITORS, "suppliers"],
    ] as const) {
      const { rows } = await list(path, "pageSize=100");
      const latest = new Map<string, unknown>();
      for (const { party, balance } of rows)
        if (!latest.has((party as Row).id as string)) latest.set((party as Row).id as string, balance);
      expect(latest.size).toBeGreaterThan(0);
      for (const [id, balance] of latest) {
        expect(data(await p.admin.get(`${path}/${id}`), 200).closingBalance).toBe(balance);
        expect(data(await p.admin.get(`/api/v1/outstanding/${kind}/${id}`), 200).balance).toBe(balance);
      }
    }
  });

  it("name the bill of a correction, and the original document of a reversal", async () => {
    const id = await p.supplier({ gstin: "24BBBBB0000B1Z5" });
    const wrong = await p.confirmedBill({ supplierId: id });
    const { supplierInvoiceNumber, revision, items } = wrong;
    const item = { productId: items[0].productId, quantity: "5", unitPrice: "80", gstRate: "5" };
    const request = { supplierInvoiceNumber, revision, reason: "Count", items: [item] };
    data(await p.admin.post(`/api/v1/purchase-bills/${wrong.id}/amend`, request), 200);
    const { rows } = await list(CREDITORS, `partyId=${id}&sortOrder=asc`);
    expect(rows.map(brief)).toEqual([
      ["PURCHASE", "0", "840", "840"],
      ["PURCHASE_CORRECTION", "420", "0", "420"],
    ]);
    const bill = { type: "PURCHASE", id: wrong.id, number: wrong.purchaseNumber };
    expect(rows.map(({ document }) => document)).toEqual([bill, bill]);

    const buyer = data(await p.admin.post("/api/v1/customers", { name: "Cancelled Buyer" }), 201).id as string;
    const sale = { customerId: buyer, invoiceDate: TODAY, items: [{ productId: items[0].productId, quantity: "1" }] };
    const draft = data(await p.admin.post("/api/v1/sales", sale), 201);
    const sold = data(await p.admin.post(`/api/v1/sales/${draft.id}/confirm`, { updatedAt: draft.updatedAt }), 200);
    data(await p.admin.post(`/api/v1/sales/${draft.id}/cancel`, { reason: "Wrong buyer" }), 200);
    const reversed = (await list(DEBTORS, `partyId=${buyer}&sortOrder=asc`)).rows;
    expect(reversed.map(({ type }) => type)).toEqual(["SALE", "REVERSAL"]);
    expect(reversed[1]!.document).toEqual({ type: "SALE", id: draft.id, number: sold.invoiceNumber });
  });

  it("need their permission, hide amounts of creditors, and end at the business", async () => {
    const hidden = (await list(CREDITORS, `partyId=${supplierId}`, p.staff)).rows;
    expect(hidden).toHaveLength(3);
    for (const row of hidden) for (const name of ["debit", "credit", "balance"]) expect(row).not.toHaveProperty(name);
    expect((await list(DEBTORS, "", p.outsider)).rows).toEqual([]);
    expect((await list(CREDITORS, "", p.outsider)).rows).toEqual([]);
    expect(refusal(await p.outsider.get(`${DEBTORS}?partyId=${customerId}`))).toMatchObject({
      status: 404,
      code: "CUSTOMER_NOT_FOUND",
    });
    expect(refusal(await p.admin.get(`${CREDITORS}?partyId=${randomUUID()}`))).toMatchObject({
      code: "SUPPLIER_NOT_FOUND",
    });
    const [debtorsOnly, creditorsOnly] = [
      await p.userWith("customer-ledgers:view"),
      await p.userWith("supplier-ledgers:view"),
    ];
    expect([(await debtorsOnly.get(DEBTORS)).status, (await debtorsOnly.get(CREDITORS)).status]).toEqual([200, 403]);
    expect([(await creditorsOnly.get(DEBTORS)).status, (await creditorsOnly.get(CREDITORS)).status]).toEqual([
      403, 200,
    ]);
    for (const query of ["type=OTHER", "partyId=1", "sortOrder=up", `tenantId=${p.otherShop.tenantId}`]) {
      expect((await p.admin.get(`${DEBTORS}?${query}`)).status).toBe(400);
    }
  });

  describe("the history of a product", () => {
    const history = async (productId: unknown, browser = p.admin) =>
      data(await browser.get(`${INVENTORY}/products/${productId as string}/movements`), 200) as Row[];

    it("names the party and the document of purchases, sales, returns and reversals", async () => {
      const sold = await history((sale.items[0] as Row).productId);
      const party = { kind: "customer", name: "Test Customer" };
      expect(sold.map((row) => [row.movementType, row.party, (row.source as Row).type])).toEqual([
        ["SALES_RETURN", party, "sales_return"],
        ["SALE", party, "sale"],
        ["OPENING_STOCK", null, "stock_adjustment"],
      ]);
      expect(sold[1]!.source).toMatchObject({ id: sale.id, number: sale.invoiceNumber });

      const cancelled = await m.sale(otherId);
      data(await p.admin.post(`/api/v1/sales/${cancelled.id}/cancel`, { reason: "Wrong" }), 200);
      const [reversal] = await history(cancelled.items[0].productId);
      expect(reversal).toMatchObject({ movementType: "REVERSAL", party, source: { type: "sale", id: cancelled.id } });

      const productId = await p.product();
      const bought = await p.confirmedBill({
        supplierId,
        items: [{ productId, quantity: "3", unitPrice: "1", gstRate: "5" }],
      });
      await p.confirmedReturn(bought, "1");
      const names = (await history(productId)).map((row) => (row.party as Row).name);
      expect(names).toEqual(["Ledger Supplier", "Ledger Supplier"]);
    });

    it("keeps names from users who see neither the parties nor their documents", async () => {
      const productId = (sale.items[0] as Row).productId;
      const stockOnly = await p.userWith("inventory:view");
      for (const row of await history(productId, stockOnly)) expect(row.party).toBeNull();
      const salesToo = await p.userWith("inventory:view", "sales:view");
      expect((await history(productId, salesToo))[1]!.party).toMatchObject({ kind: "customer" });
    });
  });

  describe("the details of a stock item", () => {
    const details = async (productId: string, query = "", browser = p.admin) =>
      data(await browser.get(`${INVENTORY}/products/${productId}/details?${query}`), 200) as Row & { lots: Row[] };

    it("are those of each batch, the first to expire first", async () => {
      const brand = data(await p.admin.post("/api/v1/brands", { name: "Acme Surgical" }), 201);
      const productId = await p.product({
        track_batches: true,
        brand_id: brand.id,
        hsn_code: "9018",
        gst_rate: "12",
        mrp: "200",
      });
      const line = { productId, quantity: "5", gstRate: "12" };
      const buy = (batchNumber: string, expiryDate: string, unitPrice: string, more: Row = {}) =>
        p.confirmedBill({ items: [{ ...line, batchNumber, expiryDate, unitPrice, ...more }] });
      await buy("LATE", inDays(300), "90");
      const early = await buy("EARLY", inDays(60), "80", { mrp: "150" });
      await buy("LATE", inDays(300), "95");

      const found = await details(productId);
      expect(found).toMatchObject({
        manufacturer: "Acme Surgical",
        hsnCode: "9018",
        gstRate: "12",
        unit: "pc",
        totalLots: 2,
      });
      expect(found.lots).toEqual([
        {
          batchId: early.items[0].batchId,
          batchNumber: "EARLY",
          expiryDate: inDays(60),
          quantity: "5",
          mrp: "150",
          purchaseRate: "80",
        },
        {
          batchId: expect.any(String),
          batchNumber: "LATE",
          expiryDate: inDays(300),
          quantity: "10",
          mrp: "200",
          purchaseRate: "95",
        },
      ]);
      const one = await details(productId, `batchId=${early.items[0].batchId}`);
      expect(one.lots.map((lot) => lot.batchNumber)).toEqual(["EARLY"]);
      expect(await details(productId, "", p.staff)).toMatchObject({ lots: [{ mrp: "150" }, { mrp: "200" }] });
      expect(JSON.stringify(await details(productId, "", p.staff))).not.toMatch(/purchaseRate|cost/i);
    });

    it("have no expiry date without batches, and no purchase rate that is not known", async () => {
      const productId = await p.product();
      expect((await details(productId)).lots).toEqual([
        { batchId: null, batchNumber: null, expiryDate: null, quantity: "0", mrp: null, purchaseRate: null },
      ]);
      const bought = await p.confirmedBill({ items: [{ productId, quantity: "1", unitPrice: "70", gstRate: "5" }] });
      expect((await details(productId)).lots[0]!.purchaseRate).toBe("70");
      // A corrected price replaces the wrong one.
      const { supplierInvoiceNumber, revision } = bought;
      const items = [{ productId, quantity: "1", unitPrice: "7", gstRate: "5" }];
      const request = { supplierInvoiceNumber, revision, items, reason: "Typing error" };
      data(await p.admin.post(`/api/v1/purchase-bills/${bought.id}/amend`, request), 200);
      expect((await details(productId)).lots[0]!.purchaseRate).toBe("7");
    });

    it("have the price of the latest goods, also after an older bill was corrected", async () => {
      const productId = await p.product();
      const item = (unitPrice: string) => [{ productId, quantity: "1", unitPrice, gstRate: "5" }];
      const old = { purchaseDate: daysAgo(3), invoiceDate: daysAgo(3) };
      const older = await p.confirmedBill({ ...old, items: item("80") });
      const sameDay = await p.confirmedBill({ items: item("90") });
      await p.confirmedBill({ items: item("100") });
      const rate = async () => (await details(productId)).lots[0]!.purchaseRate;
      expect(await rate()).toBe("100");

      // Their cost is posted later, but the goods did not arrive later.
      const correct = async ({ id, supplierInvoiceNumber, revision }: Row, unitPrice: string) => {
        const request = { supplierInvoiceNumber, revision, items: item(unitPrice), reason: "Wrong price" };
        data(await p.admin.post(`/api/v1/purchase-bills/${id as string}/amend`, request), 200);
      };
      await correct(older, "85");
      await correct(sameDay, "95");
      expect(await rate()).toBe("100");
    });

    it("need the permission for stock, and end at the business", async () => {
      const path = (id: string) => `${INVENTORY}/products/${id}/details`;
      const { productId } = p.shop;
      expect((await (await p.userWith("products:view")).get(path(productId))).status).toBe(403);
      expect((await p.outsider.get(path(productId))).status).toBe(404);
      const batchId = randomUUID();
      expect((await p.admin.get(`${path(productId)}?batchId=${batchId}`)).body.code).toBe("BATCH_NOT_FOUND");
    });
  });
});
