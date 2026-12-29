import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { QR_IMAGE_MAX_BYTES } from "../../src/modules/tenants/qr-image.ts";
import { Browser, createAccount, joinBusiness } from "../support/accounts.ts";
import { ApplicationDatabase, createApplication } from "../support/application.ts";
import { databaseUrl } from "../support/database.ts";
import { type Shop, createShop } from "../support/fixtures.ts";
import { JPEG, png } from "../support/images.ts";
import { runSeed } from "../support/seed.ts";

const BUSINESS = "/api/v1/business";
const BANK = `${BUSINESS}/bank-details`;
const QR = `${BANK}/qr-image`;
const PNG = png();
const VALUES = {
  accountHolder: "Demo Shop",
  bankName: "Demo Bank",
  branch: "Rajkot",
  accountNumber: "123456789012",
  ifsc: "DEMO0123456",
};

describe("owner, licences and bank details of a business", () => {
  let database: ApplicationDatabase;
  let app: NestExpressApplication;
  let a: Shop;
  let b: Shop;
  let admin: Browser;
  const sql = async (text: string, values: unknown[] = []) => (await database.owner.pool.query(text, values)).rows;
  const signIn = async (shop: Shop, role: string, permissions: string[] = []) => {
    const account = await createAccount(database.owner);
    await joinBusiness(database.owner, account.id, shop.tenantId, role, permissions);
    const browser = new Browser(app);
    expect((await browser.login(account.email)).status).toBe(200);
    return browser;
  };
  const upload = (browser: Browser, image: Buffer, type = "image/png") =>
    browser.http.put(QR).set("Authorization", `Bearer ${browser.accessToken}`).set("Content-Type", type).send(image);
  const audits = () => sql("SELECT * FROM audit_logs WHERE tenant_id = $1 ORDER BY created_at, id", [a.tenantId]);

  beforeAll(async () => {
    database = await ApplicationDatabase.create();
    app = await createApplication({ DATABASE_URL: database.url, TRUST_PROXY_HOPS: "1" });
  });
  afterAll(async () => {
    await app?.close();
    await database?.drop();
  });
  beforeEach(async () => {
    [a, b] = [await createShop(database.owner), await createShop(database.owner)];
    await runSeed(databaseUrl(database.owner.name));
    admin = await signIn(a, "BUSINESS_ADMIN");
  });

  it("are part of the profile", async () => {
    const values = { ownerName: "Asha Rao", pan: "ABCDE1234F", drugLicenceNumbers: "20B-1, 21B-1" };
    const { status, body } = await admin.patch(BUSINESS, values);
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ ...values, drugLicenceNumbers: "20B-1,21B-1", name: "Test Business" });
    expect((await admin.patch(BUSINESS, { pan: "abcde1234f" })).body.errors[0].field).toBe("pan");
    expect((await admin.patch(BUSINESS, { accountNumber: "1" })).status).toBe(400);
  });

  it("start empty, and are saved field by field", async () => {
    const empty = (await admin.get(BANK)).body.data;
    expect(empty).toEqual({
      ...{
        accountHolder: null,
        bankName: null,
        branch: null,
        accountNumber: null,
        accountNumberLast4: null,
        ifsc: null,
      },
      ...{ hasQrImage: false, updatedAt: null },
    });
    const saved = await admin.patch(BANK, VALUES);
    expect([saved.status, saved.body.data]).toEqual([
      200,
      { ...VALUES, accountNumberLast4: "9012", hasQrImage: false, updatedAt: expect.any(String) },
    ]);
    expect((await admin.patch(BANK, { branch: null })).body.data).toMatchObject({ ...VALUES, branch: null });
    for (const [field, value] of [
      ["accountNumber", "12345"],
      ["accountNumber", "1234 5678"],
      ["ifsc", "DEMO1123456"],
      ["ifsc", "demo0123456"],
    ]) {
      const { status, body } = await admin.patch(BANK, { [field!]: value });
      expect([status, body.errors[0].field]).toEqual([400, field]);
    }
  });

  it("show the whole account number only to users who may change it, and never in the audit log", async () => {
    await admin.patch(BANK, VALUES);
    const viewer = await signIn(a, "VIEWER", ["business:view"]);
    const { data } = (await viewer.get(BANK)).body;
    expect(data.accountNumberLast4).toBe("9012");
    expect(data).not.toHaveProperty("accountNumber");
    const [audit] = await audits();
    expect(audit).toMatchObject({
      action: "business.update-bank-details",
      entity_id: a.tenantId,
      after: { accountNumberLast4: "9012", ifsc: VALUES.ifsc },
    });
    expect(JSON.stringify(await audits())).not.toContain(VALUES.accountNumber);
  });

  it("get a new version with each real change, and none without one", async () => {
    const versions = () =>
      sql(
        `SELECT bank_name, i.type AS qr_image_type, replaced_at FROM business_bank_details b
         LEFT JOIN business_qr_images i ON i.id = b.qr_image_id WHERE b.tenant_id = $1 ORDER BY b.id`,
        [a.tenantId],
      );
    await admin.patch(BANK, VALUES);
    await upload(admin, PNG);
    await admin.patch(BANK, { bankName: VALUES.bankName });
    await upload(admin, PNG);
    expect((await admin.delete(QR)).status).toBe(200);
    expect((await admin.delete(QR)).status).toBe(200);
    expect(await versions()).toEqual([
      { bank_name: "Demo Bank", qr_image_type: null, replaced_at: expect.any(Date) },
      { bank_name: "Demo Bank", qr_image_type: "image/png", replaced_at: expect.any(Date) },
      { bank_name: "Demo Bank", qr_image_type: null, replaced_at: null },
    ]);
    expect(await audits()).toHaveLength(3);
  });

  it("share the image of a QR code between their versions", async () => {
    await upload(admin, PNG);
    for (const branch of ["One", "Two", "Three"]) expect((await admin.patch(BANK, { branch })).status).toBe(200);
    await upload(admin, png({ shade: 9 }));
    // Back to the first one.
    expect((await upload(admin, PNG)).status).toBe(200);
    expect((await admin.get(QR)).body.data.content).toBe(PNG.toString("base64"));
    const count = async (table: string) =>
      (await sql(`SELECT count(*)::int AS n FROM ${table} WHERE tenant_id = $1`, [a.tenantId]))[0]?.n;
    expect([await count("business_bank_details"), await count("business_qr_images")]).toEqual([6, 2]);
  });

  it("are changed one after the other", async () => {
    const answers = await Promise.all([
      admin.patch(BANK, { bankName: "One" }),
      admin.patch(BANK, { branch: "Two" }),
      upload(admin, PNG),
    ]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect((await admin.get(BANK)).body.data).toMatchObject({ bankName: "One", branch: "Two", hasQrImage: true });
  });

  it("need the permissions of the profile", async () => {
    const [viewer, staff] = [await signIn(a, "VIEWER", ["business:view"]), await signIn(a, "STAFF")];
    const statuses = async (browser: Browser) => [
      (await browser.get(BANK)).status,
      (await browser.patch(BANK, VALUES)).status,
      (await upload(browser, PNG)).status,
      (await browser.get(QR)).status,
      (await browser.delete(QR)).status,
    ];
    expect(await statuses(staff)).toEqual([403, 403, 403, 403, 403]);
    expect(await statuses(viewer)).toEqual([200, 403, 403, 404, 403]);
    expect(await statuses(new Browser(app))).toEqual([401, 401, 401, 401, 401]);
    expect(await sql("SELECT id FROM business_bank_details WHERE tenant_id = $1", [a.tenantId])).toEqual([]);
  });

  it("keep a QR code, whose type is that of its content", async () => {
    const saved = await upload(admin, PNG, "image/jpeg");
    expect([saved.status, saved.body.data.hasQrImage]).toEqual([200, true]);
    expect((await admin.get(QR)).body.data).toEqual({ type: "image/png", content: PNG.toString("base64") });
    expect((await admin.delete(QR)).body.data.hasQrImage).toBe(false);
    expect((await admin.get(QR)).body.code).toBe("QR_IMAGE_NOT_FOUND");
    expect((await upload(admin, JPEG)).status).toBe(200);
    expect((await admin.get(QR)).body.data.type).toBe("image/jpeg");
    expect((await audits()).map(({ action }) => action)).toEqual([
      "business.update-qr-image",
      "business.remove-qr-image",
      "business.update-qr-image",
    ]);
    expect(JSON.stringify(await audits())).not.toContain(PNG.toString("base64"));
  });

  it("refuse anything but a small image", async () => {
    const svg = Buffer.from("<svg><script>alert(1)</script></svg>");
    for (const [body, type] of [
      [svg, "image/png"],
      [svg, "image/svg+xml"],
      [Buffer.alloc(0), "image/png"],
      [PNG, "text/plain"],
      [PNG.subarray(0, PNG.length / 2), "image/png"],
      [JPEG.subarray(0, JPEG.length / 2), "image/jpeg"],
      [png({ width: 4001, height: 1 }), "image/png"],
    ] as const) {
      const response = await upload(admin, body, type);
      expect([type, response.status, response.body.code]).toEqual([type, 400, "IMAGE_NOT_VALID"]);
    }
    expect((await admin.put(QR, { content: PNG.toString("base64") })).status).toBe(400);
    const large = Buffer.concat([PNG, Buffer.alloc(QR_IMAGE_MAX_BYTES)]);
    expect((await upload(admin, large)).status).toBe(413);
    // No other route reads an image, so not even its size matters there.
    const profile = admin.http.patch(BUSINESS).set("Authorization", `Bearer ${admin.accessToken}`);
    expect((await profile.set("Content-Type", "image/png").send(large)).status).not.toBe(413);
    // Nor does this one, for a user who may not upload.
    const viewer = await signIn(a, "VIEWER", ["business:view"]);
    expect((await upload(viewer, large)).status).toBe(403);
    expect(await audits()).toEqual([]);
  });

  it("belong to one business", async () => {
    await admin.patch(BANK, VALUES);
    await upload(admin, PNG);
    const other = await signIn(b, "BUSINESS_OWNER");
    expect((await other.get(BANK)).body.data).toMatchObject({ accountNumber: null, hasQrImage: false });
    expect((await other.get(QR)).status).toBe(404);
    await other.patch(BANK, { bankName: "Other Bank" });
    expect((await admin.get(BANK)).body.data.bankName).toBe("Demo Bank");
    // Row-Level Security holds without the filter of the application, and without any business.
    const visible = (tenantId: string | null) =>
      database.owner.run(tenantId, (s) => s.query("SELECT bank_name FROM business_bank_details"));
    expect(await visible(b.tenantId)).toEqual([{ bank_name: "Other Bank" }]);
    expect(await visible(null)).toEqual([]);
  });
});
