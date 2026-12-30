import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import type { Browser } from "../support/accounts.ts";
import type { Row } from "../support/database.ts";
import { png } from "../support/images.ts";
import { Purchasing, TODAY, data } from "../support/purchasing.ts";

const BUSINESS = "/api/v1/business";
const BANK = `${BUSINESS}/bank-details`;
const QR = `${BANK}/qr-image`;
const SALES = "/api/v1/sales";
const [FIRST_QR, SECOND_QR] = [png({ shade: 1 }), png({ shade: 2 })];

const PROFILE = {
  name: "Old Name",
  gstin: "24ABCDE1234F1Z5",
  pan: "ABCDE1234F",
  drugLicenceNumbers: "GJ-RAJ-20B-000001,GJ-RAJ-21B-000002",
  phone: "+91 98765 43210",
  email: "old@example.test",
  address: "1 Old Road",
};
const ACCOUNT = {
  accountHolder: "Old Holder",
  bankName: "Old Bank",
  branch: "Old Branch",
  accountNumber: "123456789012",
  ifsc: "DEMO0123456",
};
const MISSING_HSN = "The GST rules also ask for the HSN code of Test Product on this invoice";
const NOTHING = { accountHolder: null, bankName: null, branch: null, accountNumber: null, ifsc: null };
/** The seller as a sale names it. */
const seller = (profile: typeof PROFILE) => ({
  sellerName: profile.name,
  sellerGstin: profile.gstin,
  sellerPan: profile.pan,
  sellerDrugLicenceNumbers: profile.drugLicenceNumbers,
  sellerPhone: profile.phone,
  sellerEmail: profile.email,
  sellerAddress: profile.address,
});

describe("what an invoice keeps of the business", () => {
  let p: Purchasing;
  let productId: string;

  beforeAll(async () => {
    p = await Purchasing.start();
    productId = await p.product({ gst_rate: "18", selling_price: "118" });
    await p.confirmedAdjustment({
      ...{ productId, adjustmentType: "OPENING_STOCK", reason: null, unitCost: "80", quantity: "100" },
    });
  });
  afterAll(() => p?.stop());
  beforeEach(async () => {
    data(await p.admin.patch(BUSINESS, PROFILE), 200);
    data(await p.admin.patch(BANK, ACCOUNT), 200);
    data(await upload(FIRST_QR), 200);
  });

  const upload = (image: Buffer) =>
    p.admin.http
      .put(QR)
      .set("Authorization", `Bearer ${p.admin.accessToken}`)
      .set("Content-Type", "image/png")
      .send(image);
  const draft = async (values: Row = {}) =>
    data(
      await p.staff.post(SALES, {
        ...{ customerId: p.shop.customerId, invoiceDate: TODAY, items: [{ productId, quantity: "1" }] },
        ...values,
      }),
      201,
    );
  const confirm = async (id: string) => data(await p.staff.post(`${SALES}/${id}/confirm`, {}), 200);
  const invoice = async () => confirm((await draft()).id);
  const bankOf = async (id: string, browser: Browser = p.staff) =>
    data(await browser.get(`${SALES}/${id}/bank-details`), 200);
  const qr = (image: Buffer) => ({ type: "image/png", content: image.toString("base64") });

  it("is that of its confirmation, whatever changes later", async () => {
    const old = await invoice();
    expect(old).toMatchObject(seller(PROFILE));
    expect(await bankOf(old.id)).toEqual({ ...ACCOUNT, qrImage: qr(FIRST_QR) });
    // The sale itself does not carry the account.
    expect(JSON.stringify(old)).not.toContain(ACCOUNT.accountNumber);

    const profile = {
      ...{ name: "New Name", gstin: "24ZZZZZ9999Z1Z5", pan: "ZZZZZ9999Z", drugLicenceNumbers: "NEW-1" },
      ...{ phone: "0281 222222", email: "new@example.test", address: "2 New Road" },
    };
    const account = { ...ACCOUNT, bankName: "New Bank", accountNumber: "999988887777" };
    data(await p.admin.patch(BUSINESS, profile), 200);
    data(await p.admin.patch(BANK, account), 200);
    data(await upload(SECOND_QR), 200);
    await p.sql("UPDATE customers SET name = 'Renamed', billing_address = 'Elsewhere' WHERE id = $1", [
      p.shop.customerId,
    ]);

    try {
      // Every value, also the amounts, the number and the dates.
      expect(data(await p.staff.get(`${SALES}/${old.id}`), 200)).toEqual(old);
      expect(await bankOf(old.id)).toEqual({ ...ACCOUNT, qrImage: qr(FIRST_QR) });
      const next = await invoice();
      expect(next).toMatchObject({ ...seller(profile), customerName: "Renamed" });
      expect(await bankOf(next.id)).toEqual({ ...account, qrImage: qr(SECOND_QR) });
    } finally {
      await p.sql("UPDATE customers SET name = 'Test Customer', billing_address = NULL WHERE id = $1", [
        p.shop.customerId,
      ]);
    }
  });

  it("survives that everything is removed, and stays after a cancellation", async () => {
    const old = await invoice();
    data(await p.admin.patch(BANK, NOTHING), 200);
    data(await p.admin.delete(QR), 200);
    data(await p.admin.post(`${SALES}/${old.id}/cancel`, { reason: "Wrong customer" }), 200);
    expect(await bankOf(old.id)).toEqual({ ...ACCOUNT, qrImage: qr(FIRST_QR) });
    // A new invoice then has none, and not an empty one.
    expect(await bankOf((await invoice()).id)).toBeNull();
  });

  it("is the same for a sale at the counter", async () => {
    const customer = { name: "Walk-in", phone: "9876500001", billingAddress: "1 Lane" };
    const request = { customer, invoiceDate: TODAY, items: [{ productId, quantity: "1" }] };
    const { id } = data(await p.admin.post(`${SALES}/counter`, request), 201);
    expect(await confirm(id)).toMatchObject({ ...seller(PROFILE), documentType: "TAX_INVOICE" });
    expect(await bankOf(id)).toEqual({ ...ACCOUNT, qrImage: qr(FIRST_QR) });
    data(await p.admin.patch(BUSINESS, { gstin: null }), 200);
    const next = data(await p.admin.post(`${SALES}/counter`, request), 201);
    await p.refused(() => p.staff.post(`${SALES}/${next.id}/confirm`, {}), 409, "GST_WITHOUT_GSTIN");
  });

  it("is taken at confirmation, and not when the draft was saved", async () => {
    const { id } = await draft();
    expect(await bankOf(id)).toBeNull();
    data(await p.admin.patch(BUSINESS, { phone: "0281 333333" }), 200);
    data(await p.admin.patch(BANK, { bankName: "Later Bank" }), 200);
    expect(await confirm(id)).toMatchObject({ sellerPhone: "0281 333333" });
    expect(await bankOf(id)).toMatchObject({ bankName: "Later Bank" });
  });

  it("can be empty, as on every sale from before", async () => {
    const { id } = await draft();
    const cleared = { pan: null, drugLicenceNumbers: null, phone: null, email: null, address: null };
    data(await p.admin.patch(BUSINESS, cleared), 200);
    data(await p.admin.patch(BANK, NOTHING), 200);
    data(await p.admin.delete(QR), 200);
    expect(await confirm(id)).toMatchObject({ sellerPan: null, sellerDrugLicenceNumbers: null, sellerPhone: null });
    expect(await bankOf(id)).toBeNull();
  });

  it("is read by users who may see the sale, and by no other business", async () => {
    const { id } = await invoice();
    const path = `${SALES}/${id}/bank-details`;
    expect((await p.outsider.get(path)).body.code).toBe("SALE_NOT_FOUND");
    expect((await (await p.userWith("business:view", "customers:view")).get(path)).status).toBe(403);
    expect((await p.staff.http.get(path)).status).toBe(401);
    expect((await p.staff.get(`${SALES}/${randomUUID()}/bank-details`)).status).toBe(404);
    expect((await p.staff.get(`${SALES}/1/bank-details`)).status).toBe(400);
    // Staff print invoices, and still do not see the bank details in the profile.
    expect((await p.staff.get(BANK)).status).toBe(403);
    // Lists of sales do not carry them either.
    expect(JSON.stringify((await p.staff.get(SALES)).body)).not.toContain(ACCOUNT.accountNumber);
  });

  describe("its title", () => {
    const CUSTOMER = { gstin: null, billing_address: null };
    let exemptId: string;
    const setCustomer = ({ gstin, billing_address }: Record<keyof typeof CUSTOMER, string | null>) =>
      p.sql("UPDATE customers SET gstin = $2, billing_address = $3 WHERE id = $1", [
        ...[p.shop.customerId, gstin, billing_address],
      ]);
    const invoiceOf = async (...productIds: string[]) =>
      confirm((await draft({ items: productIds.map((id) => ({ productId: id, quantity: "1" })) })).id);

    beforeAll(async () => {
      exemptId = await p.product({ gst_rate: "0", gst_treatment: "EXEMPT", selling_price: "100", hsn_code: "3006" });
      await p.confirmedAdjustment({
        ...{ productId: exemptId, adjustmentType: "OPENING_STOCK", reason: null, unitCost: "80", quantity: "100" },
      });
    });
    beforeEach(() => setCustomer(CUSTOMER));
    afterAll(async () => {
      await setCustomer(CUSTOMER);
      data(await p.admin.patch(BUSINESS, { isCompositionTaxpayer: false }), 200);
    });

    it("follows the registration of both sides and the goods", async () => {
      expect((await draft()).documentType).toBeNull();
      expect((await invoiceOf(productId)).documentType).toBe("TAX_INVOICE");
      expect((await invoiceOf(exemptId)).documentType).toBe("BILL_OF_SUPPLY");
      expect((await invoiceOf(productId, exemptId)).documentType).toBe("INVOICE_CUM_BILL_OF_SUPPLY");
      await setCustomer({ gstin: "24BBBBB0000B1Z5", billing_address: "2 Road" });
      expect((await invoiceOf(productId, exemptId)).documentType).toBe("TAX_INVOICE");
      data(await p.admin.patch(BUSINESS, { gstin: null }), 200);
      expect((await invoiceOf(exemptId)).documentType).toBe("INVOICE");
    });

    it("follows the GST rate of the line, whatever the product has", async () => {
      const items = [{ productId, quantity: "1", gstRate: "0", gstTreatment: "EXEMPT" }];
      const request = { customerId: p.shop.customerId, invoiceDate: TODAY, items };
      const { id } = data(await p.admin.post(SALES, request), 201);
      expect(await confirm(id)).toMatchObject({ documentType: "BILL_OF_SUPPLY", totalTax: "0" });
    });

    /** Goods without GST, and what is recorded about the reason. */
    const free = async (gst_treatment: string | null) => {
      const id = await p.product({ gst_rate: "0", gst_treatment, selling_price: "100", hsn_code: "3006" });
      const opening = { adjustmentType: "OPENING_STOCK", reason: null, unitCost: "80", quantity: "100" };
      await p.confirmedAdjustment({ productId: id, ...opening });
      return id;
    };

    it.each(["NIL_RATED", "EXEMPT", "NON_GST"])("is the same for a counter sale of goods that are %s", async (kind) => {
      const freeId = await free(kind);
      const customer = { name: "Walk-in", phone: "9876500001", billingAddress: "1 Lane" };
      const sell = async (...ids: string[]) => {
        const items = ids.map((id) => ({ productId: id, quantity: "1" }));
        return confirm(data(await p.staff.post(`${SALES}/counter`, { customer, invoiceDate: TODAY, items }), 201).id);
      };
      const only = await sell(freeId);
      expect(only).toMatchObject({ documentType: "BILL_OF_SUPPLY", totalTax: "0", isCounterSale: true });
      expect(only.items[0]).toMatchObject({ gstRate: "0", gstTreatment: kind });
      const mixed = await sell(freeId, productId);
      expect(mixed).toMatchObject({ documentType: "INVOICE_CUM_BILL_OF_SUPPLY", totalTax: "18", grandTotal: "218" });
      expect(mixed.items.map((item: Row) => item.gstTreatment)).toEqual([kind, "TAXABLE"]);
      // The invoice stays as it was when the product is classified in another way.
      data(await p.admin.patch(`/api/v1/products/${freeId}`, { gstRate: "5" }), 200);
      expect(data(await p.staff.get(`${SALES}/${only.id}`), 200)).toEqual(only);
    });

    it("is not guessed from a rate of 0: somebody has to say why there is no GST", async () => {
      const unknown = await free(null);
      const items = [{ productId: unknown, quantity: "1" }];
      const waiting = await draft({ items });
      const message = expect.stringContaining("Say why Test Product has no GST");
      expect(data(await p.staff.get(`${SALES}/${waiting.id}`), 200).gstWarnings).toEqual([message]);
      await p.refused(() => p.staff.post(`${SALES}/${waiting.id}/confirm`, {}), 409, "GST_TREATMENT_REQUIRED");

      // On the line, by somebody who may change GST rates.
      const said = [{ ...items[0], gstTreatment: "NIL_RATED" }];
      const change = (browser: Browser, values: Row) => () => browser.patch(`${SALES}/${waiting.id}`, values);
      await p.refused(change(p.staff, { items: said }), 403, "GST_RATE_NOT_ALLOWED", "items.0.gstRate");
      const taxable = [{ ...items[0], gstTreatment: "TAXABLE" }];
      await p.refused(change(p.admin, { items: taxable }), 400, "GST_TREATMENT_MISMATCH", "items.0.gstTreatment");
      const wrong = [{ productId, quantity: "1", gstTreatment: "EXEMPT" }];
      await p.refused(change(p.admin, { items: wrong }), 400, "GST_TREATMENT_MISMATCH", "items.0.gstTreatment");
      expect(data(await change(p.admin, { items: said })(), 200).items[0].gstTreatment).toBe("NIL_RATED");
      // Staff who change the draft later keep it.
      const more = data(await change(p.staff, { items: [{ ...said[0], quantity: "2" }] })(), 200);
      expect(more).toMatchObject({ items: [{ gstTreatment: "NIL_RATED" }] });
      expect(await confirm(waiting.id)).toMatchObject({ documentType: "BILL_OF_SUPPLY" });

      // Or in the product, for every bill from then on.
      const next = await draft({ items });
      data(await p.admin.patch(`/api/v1/products/${unknown}`, { gstTreatment: "NON_GST" }), 200);
      const confirmed = await confirm(next.id);
      expect(confirmed).toMatchObject({ documentType: "BILL_OF_SUPPLY", items: [{ gstTreatment: "NON_GST" }] });
    });

    const lineOf = (productId: string, values: Row = {}) => ({ items: [{ productId, quantity: "1", ...values }] });
    const reclassify = async (id: string, values: Row) =>
      data(await p.admin.patch(`/api/v1/products/${id}`, values), 200);

    it("lets a draft of goods at 0% be saved again once the product got a rate", async () => {
      const goods = await free("NIL_RATED");
      const waiting = await draft(lineOf(goods));
      await reclassify(goods, { gstRate: "12" });
      await p.refused(() => p.staff.post(`${SALES}/${waiting.id}/confirm`, {}), 409, "SALE_OUTDATED");
      // Staff cannot keep the 0% that nobody entered on the line.
      const kept = lineOf(goods, { gstRate: "0", gstTreatment: "NIL_RATED" });
      await p.refused(
        () => p.staff.patch(`${SALES}/${waiting.id}`, kept),
        403,
        "GST_RATE_NOT_ALLOWED",
        "items.0.gstRate",
      );
      const saved = data(await p.staff.patch(`${SALES}/${waiting.id}`, {}), 200);
      expect(saved.items[0]).toMatchObject({ gstRate: "12", gstTreatment: "TAXABLE" });
      expect(await confirm(waiting.id)).toMatchObject({ documentType: "TAX_INVOICE" });
    });

    it("forgets a reason that was withdrawn from the product", async () => {
      const goods = await free("EXEMPT");
      const waiting = await draft(lineOf(goods));
      await reclassify(goods, { gstTreatment: null });
      await p.refused(() => p.staff.post(`${SALES}/${waiting.id}/confirm`, {}), 409, "GST_TREATMENT_REQUIRED");
    });

    it("does not need the reason if the business cannot charge GST anyway", async () => {
      const unknown = await free(null);
      data(await p.admin.patch(BUSINESS, { gstin: null }), 200);
      const sale = await invoiceOf(unknown);
      expect(sale).toMatchObject({ documentType: "INVOICE", items: [{ gstTreatment: null }] });
    });

    it("needs a GSTIN for a sale with GST, also if the draft was saved with one", async () => {
      const waiting = await draft();
      expect(data(await p.staff.get(`${SALES}/${waiting.id}`), 200).gstWarnings).toEqual([MISSING_HSN]);
      data(await p.admin.patch(BUSINESS, { gstin: null }), 200);
      const message = expect.stringContaining("without a GSTIN may not charge GST");
      expect(data(await p.staff.get(`${SALES}/${waiting.id}`), 200).gstWarnings).toEqual([message]);
      const saved = await p.staff.patch(`${SALES}/${waiting.id}`, {});
      expect(saved.body.meta.warnings).toEqual([{ field: "items", message }]);
      await p.refused(() => p.staff.post(`${SALES}/${waiting.id}/confirm`, {}), 409, "GST_WITHOUT_GSTIN");
      data(await p.admin.patch(BUSINESS, { gstin: PROFILE.gstin }), 200);
      const confirmed = await confirm(waiting.id);
      expect(confirmed).toMatchObject({ documentType: "TAX_INVOICE", sellerGstin: PROFILE.gstin });
      expect(confirmed).not.toHaveProperty("gstWarnings");
    });

    it("comes with warnings about the customer and products of today, not of the draft", async () => {
      const waiting = await draft();
      const warnings = async () => {
        // Saving it unchanged leaves the draft as it is, and says the same.
        const saved = await p.staff.patch(`${SALES}/${waiting.id}`, {});
        const messages = saved.body.meta.warnings.map((warning: Row) => warning.message);
        expect(data(await p.staff.get(`${SALES}/${waiting.id}`), 200).gstWarnings).toEqual(messages);
        return messages;
      };
      expect(await warnings()).toEqual([MISSING_HSN]);
      try {
        await setCustomer({ gstin: "24BBBBB0000B1Z5", billing_address: null });
        await p.sql("UPDATE products SET hsn_code = '9018' WHERE id = $1", [productId]);
        expect(await warnings()).toEqual([
          "The GST rules also ask for the billing address of the debtor on this invoice",
        ]);
        await setCustomer({ gstin: "24BBBBB0000B1Z5", billing_address: "2 Road" });
        expect(await warnings()).toEqual([]);
      } finally {
        await p.sql("UPDATE products SET hsn_code = NULL WHERE id = $1", [productId]);
      }
    });

    it("stays when the registration changes, and composition may not charge GST", async () => {
      const old = await invoiceOf(productId);
      const waiting = await draft();
      data(await p.admin.patch(BUSINESS, { isCompositionTaxpayer: true }), 200);
      try {
        expect(data(await p.staff.get(`${SALES}/${old.id}`), 200).documentType).toBe("TAX_INVOICE");
        await p.refused(() => p.staff.post(`${SALES}/${waiting.id}/confirm`, {}), 409, "COMPOSITION_WITH_GST");
        const saved = await p.staff.patch(`${SALES}/${waiting.id}`, { notes: "x" });
        expect(saved.body.meta.warnings).toContainEqual({
          field: "items",
          message: expect.stringContaining("may not charge GST"),
        });
        expect(await invoiceOf(exemptId)).toMatchObject({
          ...{ documentType: "BILL_OF_SUPPLY", sellerIsCompositionTaxpayer: true, totalTax: "0" },
        });
      } finally {
        data(await p.admin.patch(BUSINESS, { isCompositionTaxpayer: false }), 200);
      }
    });

    it("comes with a warning about details that the rules ask for", async () => {
      data(await p.admin.patch(BUSINESS, { address: null }), 200);
      await setCustomer({ gstin: "24BBBBB0000B1Z5", billing_address: null });
      const items = [{ productId, quantity: "1" }];
      const { body } = await p.staff.post(SALES, { customerId: p.shop.customerId, invoiceDate: TODAY, items });
      expect(body.meta.warnings).toEqual([
        {
          field: "items",
          message:
            "The GST rules also ask for the address of the business, the billing address of the debtor and the HSN code of Test Product on this invoice",
        },
      ]);
      // It is a warning only.
      expect((await confirm(body.data.id)).status).toBe("CONFIRMED");
    });

    it("is changed by nobody without the permission, and only to yes or no", async () => {
      expect((await p.staff.patch(BUSINESS, { isCompositionTaxpayer: true })).status).toBe(403);
      for (const value of [null, "true"]) {
        expect((await p.admin.patch(BUSINESS, { isCompositionTaxpayer: value })).status).toBe(400);
      }
    });
  });

  it("splits the GST by the state of the customer, and adds up", async () => {
    const local = await invoice();
    expect(local).toMatchObject({
      ...{ supplyType: "INTRA_STATE", taxableAmount: "100", cgstAmount: "9", sgstAmount: "9", igstAmount: "0" },
      ...{ totalTax: "18", grandTotal: "118" },
    });
    await p.sql("UPDATE customers SET state_code = '27' WHERE id = $1", [p.shop.customerId]);
    try {
      expect(await invoice()).toMatchObject({
        ...{ supplyType: "INTER_STATE", taxableAmount: "100", cgstAmount: "0", sgstAmount: "0", igstAmount: "18" },
        ...{ totalTax: "18", grandTotal: "118" },
      });
    } finally {
      await p.sql("UPDATE customers SET state_code = '24' WHERE id = $1", [p.shop.customerId]);
    }
  });
});
