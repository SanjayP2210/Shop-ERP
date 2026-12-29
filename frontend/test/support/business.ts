import { vi } from "vitest";
import { ok } from "./api";

export const profile = (values: object = {}) => ({
  id: "business-0",
  code: "SHOP",
  name: "First Shop",
  ownerName: null,
  gstin: "24AAAAA0000A1Z5",
  isCompositionTaxpayer: false,
  pan: null,
  drugLicenceNumbers: null,
  stateCode: "24",
  email: null,
  phone: "+91 98765 43210",
  address: "12 Station Road\nRajkot",
  status: "ACTIVE",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-02T10:00:00.000Z",
  ...values,
});

export const bankDetails = (values: object = {}) => ({
  accountHolder: "First Shop",
  bankName: "Example Bank",
  branch: null,
  accountNumber: "123456789012",
  accountNumberLast4: "9012",
  ifsc: "EXAM0123456",
  hasQrImage: false,
  updatedAt: "2026-12-02T10:00:00.000Z",
  ...values,
});

export const settings = (values: object = {}) => ({
  timezone: "Asia/Kolkata",
  currency: "INR",
  salesPricesIncludeTax: true,
  ...values,
});

export const paymentMethod = (values: object = {}) => ({
  id: "cash",
  name: "Cash",
  kind: "CASH",
  status: "ACTIVE",
  createdAt: "2026-12-01T10:00:00.000Z",
  createdById: null,
  updatedAt: "2026-12-02T10:00:00.000Z",
  updatedById: null,
  ...values,
});

/** Browsers read an image to find out whether it is complete, which jsdom cannot. */
export const readImagesAs = (read: () => Promise<{ width: number; height: number }>) =>
  vi.stubGlobal("createImageBitmap", async () => ({ ...(await read()), close: () => undefined }));

/** What the screens of the business profile, its settings and its payment methods read. */
export const businessRoutes = {
  "GET /business": () => ok(profile()),
  "GET /business/bank-details": () => ok(bankDetails()),
  "GET /business/settings": () => ok(settings()),
  "GET /payment-methods": () =>
    ok([
      paymentMethod(),
      paymentMethod({ id: "old", name: "Old wallet", kind: "OTHER", status: "INACTIVE" }),
      paymentMethod({ id: "neft", name: "NEFT", kind: "BANK_TRANSFER" }),
    ]),
};
