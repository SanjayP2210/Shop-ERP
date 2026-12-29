const times = { createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-02T10:00:00.000Z" };

export const category = { id: "cat-1", name: "Gloves", description: null, status: "ACTIVE", ...times };
export const unit = { id: "unit-1", name: "Box", symbol: "box", decimalPlaces: 0, status: "ACTIVE", ...times };
export const brand = { id: "brand-1", name: "Sample Brand", status: "ACTIVE", ...times };

export const product = {
  id: "product-1",
  productCode: "GLV-1",
  barcode: null,
  name: "Latex gloves",
  description: null,
  category: { id: "cat-1", name: "Gloves", status: "ACTIVE" },
  brand: null,
  unit: { id: "unit-1", name: "Box", symbol: "box", decimalPlaces: 0, status: "ACTIVE" },
  hsnCode: null,
  gstRate: "12",
  gstTreatment: "TAXABLE" as string | null,
  sellingPrice: "289",
  mrp: "320",
  minimumStockLevel: null,
  trackBatches: true,
  status: "ACTIVE",
  purchasePrice: "210.5",
  ...times,
};

/** As the API sends it to users who may not see costs. */
export const productWithoutCost = Object.fromEntries(
  Object.entries(product).filter(([field]) => field !== "purchasePrice"),
);

const party = {
  contactPerson: null,
  phone: "9800000001",
  alternatePhone: null,
  email: null,
  gstin: null,
  pan: null,
  drugLicenceNumbers: null,
  foodLicenceNumber: null,
  tradeType: null as string | null,
  stateCode: "24",
  billingAddress: null,
  city: "Ahmedabad",
  postalCode: null,
  country: null,
  notes: null,
  status: "ACTIVE",
  ...times,
};
export const supplier = {
  ...party,
  id: "supplier-1",
  supplierCode: "SUP-0001",
  supplierType: "COMPANY",
  name: "Sample Distributors",
  shippingAddress: null,
};
export const customer = {
  ...party,
  id: "customer-1",
  customerCode: "CUS-0001",
  customerType: "HOSPITAL",
  name: "Example Hospital",
  shippingAddresses: [
    { id: "address-1", label: "Main store", address: "1 Example Road", stateCode: "24", isDefault: true },
    { id: "address-2", label: "Ward 3", address: "2 Example Road", stateCode: "24", isDefault: false },
  ],
};
