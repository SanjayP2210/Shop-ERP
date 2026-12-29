import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import type { Row } from "../support/database.ts";
import { overlapping } from "../support/overlap.ts";
import { Purchasing, TODAY, data, outcomes } from "../support/purchasing.ts";

const SALES = "/api/v1/sales";
const COUNTER = `${SALES}/counter`;
const CUSTOMERS = "/api/v1/customers";

describe("counter sales and entered GST rates", () => {
  let p: Purchasing;

  beforeAll(async () => {
    p = await Purchasing.start();
    await p.sql("UPDATE businesses SET gstin = '24ABCDE1234F1Z5'");
  });
  afterAll(() => p?.stop());

  /** Sells for 118.00 including 18% GST. */
  const stocked = async (values: Row = {}) => {
    const productId = await p.product({ gst_rate: "18", selling_price: "118", hsn_code: "9018", ...values });
    const opening = { adjustmentType: "OPENING_STOCK", reason: null, unitCost: "80", quantity: "10" };
    await p.confirmedAdjustment({ productId, ...opening });
    return productId;
  };
  const request = (productId: string, customer: Row, values: Row = {}) => ({
    customer,
    invoiceDate: TODAY,
    items: [{ productId, quantity: "2" }],
    ...values,
  });
  const customers = (name: string) =>
    p.sql("SELECT * FROM customers WHERE lower(name) = lower($1) ORDER BY created_at", [name]);
  let phones = 9000000000;
  const phone = () => String(++phones);

  describe("a counter sale", () => {
    it("adds a debtor without a GSTIN, and posts stock, tax and ledger like any sale", async () => {
      const productId = await stocked();
      const customer = { name: "Ravi Patel", phone: `+91 ${phone()}`, billingAddress: "12 Station Road" };
      const response = await p.staff.post(COUNTER, request(productId, customer));
      const draft = data(response, 201);
      expect(response.body.meta.warnings).toEqual([]);
      expect(draft).toMatchObject({
        status: "DRAFT",
        customerName: "Ravi Patel",
        customerGstin: null,
        billingAddress: "12 Station Road",
        placeOfSupply: "24",
        supplyType: "INTRA_STATE",
        taxableAmount: "200",
        cgstAmount: "18",
        sgstAmount: "18",
        igstAmount: "0",
        grandTotal: "236",
      });
      const [saved] = await customers("Ravi Patel");
      expect(saved).toMatchObject({ id: draft.customerId, tenant_id: p.shop.tenantId, gstin: null, status: "ACTIVE" });
      expect((await p.audits(draft.customerId)).map(({ action }) => action)).toEqual(["customer.create"]);

      const sale = data(await p.staff.post(`${SALES}/${draft.id}/confirm`, {}), 200);
      expect(sale).toMatchObject({ status: "CONFIRMED", outstandingAmount: "236" });
      expect(await p.stock(productId)).toBe("8.000");
      const ledger = data(await p.staff.get(`/api/v1/customer-ledgers/${draft.customerId}`), 200);
      expect(ledger).toMatchObject({ closingBalance: "236", entries: [{ type: "SALE", debit: "236" }] });

      // An ordinary debtor from now on.
      const next = { customerId: draft.customerId, invoiceDate: TODAY, items: [{ productId, quantity: "1" }] };
      expect(data(await p.staff.post(SALES, next), 201).customerId).toBe(draft.customerId);
    });

    it("finds the debtor of an earlier sale instead of adding another", async () => {
      const productId = await stocked();
      const number = phone();
      const first = data(await p.staff.post(COUNTER, request(productId, { name: "Meena Shah", phone: number })), 201);
      const again = await p.staff.post(
        COUNTER,
        request(productId, { name: " MEENA shah", phone: number, billingAddress: "New" }),
      );
      expect(data(again, 201).customerId).toBe(first.customerId);
      const fields = again.body.meta.warnings.map(({ field }: { field: string }) => field);
      expect(fields).toEqual(["customer.name", "customer.billingAddress"]);
      expect(await customers("Meena Shah")).toHaveLength(1);
      expect((await customers("Meena Shah"))[0]!.billing_address).toBeNull();
    });

    it("finds a debtor by the same number in another form, and by the address without a number", async () => {
      const productId = await stocked();
      const sell = async (customer: Row) => {
        const response = await p.staff.post(COUNTER, request(productId, customer));
        return { id: data(response, 201).customerId as string, warnings: response.body.meta.warnings as Row[] };
      };
      const number = phone();
      const first = await sell({ name: "Leela Nair", phone: `+91 ${number}`, billingAddress: "7 Lake View" });
      for (const spelling of [number, `0${number}`, `91${number}`]) {
        expect((await sell({ name: "Leela Nair", phone: spelling })).id).toBe(first.id);
      }
      expect((await sell({ name: "leela nair", billingAddress: "7 lake view" })).id).toBe(first.id);
      expect(await customers("Leela Nair")).toHaveLength(1);

      // Two people of one name at one address. Without a number nobody can tell which of them it is.
      const father = await sell({ name: "Kiran Rao", phone: phone(), billingAddress: "5 Lane" });
      const son = await sell({ name: "Kiran Rao", phone: phone(), billingAddress: "5 Lane" });
      expect(son.id).not.toBe(father.id);
      const unknown = await sell({ name: "Kiran Rao", billingAddress: "5 Lane" });
      expect([father.id, son.id]).not.toContain(unknown.id);
      expect(unknown.warnings).toEqual([{ field: "name", message: "Another debtor has this name" }]);
      // From now on it is the one without a number.
      expect((await sell({ name: "Kiran Rao", billingAddress: "5 Lane" })).id).toBe(unknown.id);
    });

    it("does not take two people for one", async () => {
      const productId = await stocked();
      const number = phone();
      const sell = async (customer: Row) => {
        const response = await p.staff.post(COUNTER, request(productId, customer));
        return { id: data(response, 201).customerId as string, warnings: response.body.meta.warnings as Row[] };
      };
      const father = await sell({ name: "Jay Mehta", phone: number });
      const son = await sell({ name: "Om Mehta", phone: number });
      expect(son.id).not.toBe(father.id);
      expect(son.warnings).toEqual([{ field: "phone", message: "Another debtor has this phone number" }]);
      // Without a phone number, a name alone says little.
      const [one, two] = [await sell({ name: "Amit" }), await sell({ name: "Amit" })];
      expect(two.id).not.toBe(one.id);
      const [home, same] = [
        await sell({ name: "Amit", billingAddress: "1 Lane" }),
        await sell({ name: "amit", billingAddress: "1 lane" }),
      ];
      expect(same.id).toBe(home.id);
    });

    it("adds a debtor once when two sales are entered at once", async () => {
      const productId = await stocked();
      const customer = { name: "Twice Entered", phone: phone() };
      const send = () => p.staff.post(COUNTER, request(productId, customer));
      const responses = await overlapping(p.database.owner, p.shop.tenantId, [send, send]);
      expect(outcomes(responses)).toEqual(["201", "201"]);
      expect(await customers("Twice Entered")).toHaveLength(1);

      const key = randomUUID();
      const other = request(productId, { name: "Sent Twice" });
      const sent = [1, 2].map(() => p.staff.post(COUNTER, other).set("Idempotency-Key", key));
      const [first, second] = [data(await sent[0]!, 201), data(await sent[1]!, 201)];
      expect(second.id).toBe(first.id);
      expect(await customers("Sent Twice")).toHaveLength(1);
    });

    it("adds nobody if the sale cannot be saved", async () => {
      const productId = await stocked();
      const customer = { name: "Nobody", phone: phone() };
      const wrong = request(productId, customer, { items: [{ productId, quantity: "0.5" }] });
      await p.refused(() => p.staff.post(COUNTER, wrong), 400, "QUANTITY_TOO_PRECISE", "items.0.quantity");
      const foreign = request(await p.product({}, p.otherShop), customer);
      await p.refused(() => p.staff.post(COUNTER, foreign), 400, "PRODUCT_NOT_AVAILABLE", "items.0.productId");
      expect(await customers("Nobody")).toEqual([]);
    });

    it("refuses an inactive debtor, wrong details and users without permission", async () => {
      const productId = await stocked();
      const customer = { name: "Gone Away", phone: phone() };
      const { customerId } = data(await p.staff.post(COUNTER, request(productId, customer)), 201);
      data(await p.admin.post(`${CUSTOMERS}/${customerId}/deactivate`), 200);
      await p.refused(
        () => p.staff.post(COUNTER, request(productId, customer)),
        409,
        "CUSTOMER_INACTIVE",
        "customer.name",
      );

      for (const [wrong, field] of [
        [{ name: " " }, "customer.name"],
        [{ phone: phone() }, "customer.name"],
        [{ name: "A", phone: "12" }, "customer.phone"],
        [{ name: "A", tenantId: p.otherShop.tenantId }, "customer.tenantId"],
        [undefined, "customer"],
      ] as const) {
        const { status, body } = await p.staff.post(COUNTER, request(productId, wrong as Row));
        expect([status, body.code]).toEqual([400, "VALIDATION_FAILED"]);
        expect(body.errors.map((error: Row) => error.field)).toContain(field);
      }
      for (const code of ["sales:create", "customers:create"]) {
        const browser = await p.userWith(code);
        await p.refused(() => browser.post(COUNTER, request(productId, { name: "A" })), 403, "FORBIDDEN");
      }
    });

    it("keeps debtors of other businesses apart", async () => {
      const productId = await p.product({}, p.otherShop);
      const customer = { name: "Shared Name", phone: phone() };
      const mine = data(await p.staff.post(COUNTER, request(await stocked(), customer)), 201);
      const theirs = data(await p.outsider.post(COUNTER, request(productId, customer)), 201);
      expect(theirs.customerId).not.toBe(mine.customerId);
      expect((await p.outsider.get(`${CUSTOMERS}/${mine.customerId}`)).status).toBe(404);
    });
  });

  describe("a GST rate that was entered for a line", () => {
    const draft = async (items: Row[], values: Row = {}, browser = p.admin) =>
      data(await browser.post(SALES, { customerId: p.shop.customerId, invoiceDate: TODAY, items, ...values }), 201);

    it("is used for the tax, in the state and beyond it", async () => {
      const productId = await stocked();
      const items = [{ productId, quantity: "1", unitPrice: "105", gstRate: "5" }];
      const intra = await draft(items);
      expect(intra).toMatchObject({
        taxableAmount: "100",
        cgstAmount: "2.5",
        sgstAmount: "2.5",
        igstAmount: "0",
        grandTotal: "105",
      });
      expect(intra.items[0]).toMatchObject({ gstRate: "5", listGstRate: "18" });

      const customerId = data(await p.admin.post(CUSTOMERS, { name: "Mumbai Clinic", stateCode: "27" }), 201).id;
      const inter = await draft(items, { customerId });
      expect(inter).toMatchObject({ taxableAmount: "100", cgstAmount: "0", igstAmount: "5", grandTotal: "105" });
    });

    it("reaches the confirmed invoice, the ledger and a return unchanged", async () => {
      const productId = await stocked();
      const { id, updatedAt } = await draft([{ productId, quantity: "3", unitPrice: "33.33", gstRate: "12" }]);
      const sale = data(await p.admin.post(`${SALES}/${id}/confirm`, { updatedAt }), 200);
      // 99.99 with 12%: 10.713 of tax, each half rounded.
      expect(sale).toMatchObject({
        cgstAmount: "5.36",
        sgstAmount: "5.36",
        taxableAmount: "89.27",
        grandTotal: "100",
        roundOff: "0.01",
      });
      const item = { saleItemId: sale.items[0].id, quantity: "3", disposition: "SELLABLE" };
      const back = { saleId: id, returnDate: TODAY, reason: "Wrong size", items: [item] };
      const credit = data(await p.admin.post("/api/v1/sales-returns", back), 201);
      expect(credit).toMatchObject({ taxableAmount: "89.27", totalTax: "10.72", grandTotal: "100" });
    });

    it("stays when staff change or confirm the draft, but staff cannot enter one", async () => {
      const productId = await stocked();
      const line = { productId, quantity: "1", unitPrice: "118", gstRate: "12" };
      const { id } = await draft([line]);
      const more = [{ ...line, quantity: "2" }];
      expect(data(await p.staff.patch(`${SALES}/${id}`, { items: more }), 200).items[0].gstRate).toBe("12");
      const lower = [{ ...line, gstRate: "5" }];
      await p.refused(
        () => p.staff.patch(`${SALES}/${id}`, { items: lower }),
        403,
        "GST_RATE_NOT_ALLOWED",
        "items.0.gstRate",
      );
      expect(data(await p.staff.post(`${SALES}/${id}/confirm`, {}), 200).items[0].gstRate).toBe("12");
      // The rate of the product is no change.
      const usual = await draft([{ ...line, gstRate: "18.00" }], {}, p.staff);
      expect(usual.items[0]).toMatchObject({ gstRate: "18", listGstRate: "18" });
    });

    it("is no longer that of the product, whose later changes only outdate other lines", async () => {
      const productId = await stocked();
      const entered = await draft([{ productId, quantity: "1", gstRate: "12" }]);
      const usual = await draft([{ productId, quantity: "1" }]);
      data(await p.admin.patch(`/api/v1/products/${productId}`, { gstRate: "28" }), 200);
      const confirm = (id: string) => p.admin.post(`${SALES}/${id}/confirm`, {});
      await p.refused(() => confirm(usual.id), 409, "SALE_OUTDATED");
      expect(data(await confirm(entered.id), 200).items[0]).toMatchObject({ gstRate: "12", listGstRate: "28" });
    });

    it("neither looks like a discount nor hides one, because each price is compared without its own GST", async () => {
      const confirm = (id: string, browser = p.staff) => browser.post(`${SALES}/${id}/confirm`, {});
      // 118 with 18% and 105 with 5% are both 100 without GST.
      const same = [{ productId: await stocked(), quantity: "1", unitPrice: "105", gstRate: "5" }];
      const level = await draft(same);
      expect(level.effectiveDiscountPercent).toBe("0");
      data(await confirm(level.id), 200);

      // 105 with 5% is 100 without GST, and 105 with 18% only 88.98. That is more than staff may give.
      const productId = await stocked({ gst_rate: "5", selling_price: "105" });
      const line = { productId, quantity: "1", unitPrice: "105", gstRate: "18" };
      const lowered = await draft([line]);
      expect(lowered.effectiveDiscountPercent).toBe("11.017");
      await p.refused(() => confirm(lowered.id), 403, "DISCOUNT_NOT_AUTHORIZED");
      // Five percent less with GST is 15 percent less without it, also when staff change the price of the draft.
      const items = [{ ...line, unitPrice: "99.75" }];
      const cheaper = data(await p.staff.patch(`${SALES}/${lowered.id}`, { items }), 200);
      expect(cheaper.effectiveDiscountPercent).toBe("15.4662");
      await p.refused(() => confirm(lowered.id), 403, "DISCOUNT_NOT_AUTHORIZED");
      const authorized = p.admin.post(`${SALES}/${lowered.id}/confirm`, { updatedAt: cheaper.updatedAt });
      expect(data(await authorized, 200).discountAuthorizedById).toBe(p.adminAccount.id);
    });

    it("counts for the MRP, and must be a rate", async () => {
      const productId = await stocked({ mrp: "120" });
      data(await p.admin.patch("/api/v1/business/settings", { salesPricesIncludeTax: false }), 200);
      try {
        const line = { productId, quantity: "1", unitPrice: "100" };
        const send = (gstRate: string) => () =>
          p.admin.post(SALES, { customerId: p.shop.customerId, invoiceDate: TODAY, items: [{ ...line, gstRate }] });
        expect(data(await send("20")(), 201).grandTotal).toBe("120");
        await p.refused(send("28"), 400, "PRICE_ABOVE_MRP", "items.0.unitPrice");
        for (const rate of ["-1", "101", "5%", "5.00001", ""]) {
          await p.refused(send(rate), 400, "VALIDATION_FAILED", "items.0.gstRate");
        }
      } finally {
        data(await p.admin.patch("/api/v1/business/settings", { salesPricesIncludeTax: true }), 200);
      }
    });
  });
});
