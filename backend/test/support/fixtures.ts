import type { Row, Session, TestDatabase } from "./database.ts";

const now = () => new Date();
export const DAY = "2026-06-15";

/** A business with one user, one product and one party of each kind. */
export interface Shop {
  tenantId: string;
  userId: string;
  roleId: string;
  yearId: string;
  categoryId: string;
  unitId: string;
  productId: string;
  supplierId: string;
  customerId: string;
  cashId: string;
  /** The cash account that payments of the fixtures use. */
  cashAccountId: string;
}

let counter = 0;
export const next = (prefix: string) => `${prefix}-${++counter}`;

export async function createShop(db: TestDatabase): Promise<Shop> {
  return db.run(null, async (s) => {
    const updated_at = now();
    const tenantId = await s.insert("businesses", {
      code: next("BIZ"), name: "Test Business", state_code: "24", timezone: "Asia/Kolkata", currency: "INR", updated_at,
    });
    await s.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const t = { tenant_id: tenantId, updated_at };
    const userId = await s.insert("users", { name: "Test User", email: `${next("user")}@example.test`, updated_at });
    const roleId = await s.insert("roles", { ...t, code: "owner", name: "Owner" });
    await s.insert("business_memberships", { ...t, user_id: userId, role_id: roleId });
    const yearId = await s.insert("financial_years", {
      ...t, name: "2026-27", start_date: "2026-04-01", end_date: "2027-03-31",
    });
    const categoryId = await s.insert("product_categories", { ...t, name: "Consumables" });
    const unitId = await s.insert("units", { ...t, name: "Piece", symbol: "pc" });
    const shop = { tenantId, userId, roleId, yearId, categoryId, unitId };
    return {
      ...shop,
      productId: await insertProduct(s, shop, { product_code: "P-1" }),
      supplierId: await s.insert("suppliers", {
        ...t, supplier_code: "S-1", supplier_type: "COMPANY", name: "Test Supplier", state_code: "24",
      }),
      customerId: await insertCustomer(s, tenantId, "C-1"),
      cashId: await s.insert("payment_methods", { ...t, name: "Cash", kind: "CASH" }),
      cashAccountId: await s.insert("financial_accounts", { ...t, name: "Drawer", kind: "CASH" }),
    };
  });
}

export const insertProduct = (
  s: Session, shop: Pick<Shop, "tenantId" | "categoryId" | "unitId">, values: Row = {},
) => s.insert("products", {
  tenant_id: shop.tenantId, product_code: next("P"), name: "Test Product", category_id: shop.categoryId,
  unit_id: shop.unitId, gst_rate: "5", purchase_price: "80", selling_price: "125", updated_at: now(), ...values,
});

export const insertCustomer = (s: Session, tenantId: string, code = next("C")) =>
  s.insert("customers", {
    tenant_id: tenantId, customer_code: code, customer_type: "HOSPITAL", name: "Test Customer", state_code: "24",
    updated_at: now(),
  });

// 10 x 125.00, 10% discount, 5% GST in the same state: the example in business-rules.md.
const LINE_TAX = { taxable_amount: "1125.00", cgst_amount: "28.13", sgst_amount: "28.13" };
const LINE = {
  quantity: "10", unit_price: "125", gross_amount: "1250.00", line_discount_amount: "125.00", gst_rate: "5",
  ...LINE_TAX, line_total: "1181.26",
};
const TOTALS = { ...LINE_TAX, total_tax: "56.26", round_off: "-0.26", grand_total: "1181.00" };
export const TOTAL = "1181.00";

export interface Document {
  id: string;
  itemId: string;
}

const product = { product_name: "Test Product", product_code: "P-1", unit_symbol: "pc" };

export async function draftPurchase(s: Session, shop: Shop, values: Row = {}): Promise<Document> {
  const t = { tenant_id: shop.tenantId, updated_at: now() };
  const id = await s.insert("purchases", {
    ...t, supplier_invoice_number: next("INV"), invoice_date: DAY, purchase_date: DAY, supplier_id: shop.supplierId,
    supplier_name: "Test Supplier", supplier_state_code: "24", supply_type: "INTRA_STATE", subtotal: "1250.00",
    discount_amount: "125.00", ...TOTALS, created_by_id: shop.userId, ...values,
  });
  const itemId = await s.insert("purchase_items", {
    ...t, purchase_id: id, line_number: 1, product_id: shop.productId, ...product, ...LINE,
  });
  return { id, itemId };
}

export async function draftSale(s: Session, shop: Shop, header: Row = {}, line: Row = {}): Promise<Document> {
  const t = { tenant_id: shop.tenantId, updated_at: now() };
  const id = await s.insert("sales", {
    ...t, invoice_date: DAY, customer_id: shop.customerId, seller_name: "Test Business", seller_state_code: "24",
    customer_name: "Test Customer", place_of_supply: "24", supply_type: "INTRA_STATE", subtotal: "1250.00",
    discount_amount: "125.00", ...TOTALS, created_by_id: shop.userId, ...header,
  });
  const itemId = await s.insert("sale_items", {
    ...t, sale_id: id, line_number: 1, product_id: shop.productId, ...product, ...LINE,
    dispatchable_quantity: line.quantity ?? LINE.quantity, ...line,
  });
  return { id, itemId };
}

/** Return of the whole original line. */
export async function draftSalesReturn(s: Session, shop: Shop, sale: Document, values: Row = {}): Promise<Document> {
  const t = { tenant_id: shop.tenantId, updated_at: now() };
  const id = await s.insert("sales_returns", {
    ...t, return_date: DAY, sale_id: sale.id, customer_id: shop.customerId, reason: "Wrong size",
    supply_type: "INTRA_STATE", ...TOTALS, created_by_id: shop.userId, ...values,
  });
  const itemId = await s.insert("sales_return_items", {
    ...t, sale_id: sale.id, sales_return_id: id, sale_item_id: sale.itemId, is_sellable: true,
    disposition: "SELLABLE", quantity: "10",
    ...LINE_TAX, line_total: "1181.26",
  });
  return { id, itemId };
}

/** Return of the whole original line, confirmed. All of it is credit unless `applied_amount` says otherwise. */
export async function confirmedPurchaseReturn(
  s: Session, shop: Shop, purchase: Document, values: Row = {},
): Promise<Document> {
  const t = { tenant_id: shop.tenantId, updated_at: now() };
  const id = await s.insert("purchase_returns", {
    ...t, return_date: DAY, purchase_id: purchase.id, supplier_id: shop.supplierId, reason: "Damaged",
    supply_type: "INTRA_STATE", ...TOTALS, created_by_id: shop.userId,
  });
  const itemId = await s.insert("purchase_return_items", {
    ...t, purchase_id: purchase.id, purchase_return_id: id, purchase_item_id: purchase.itemId, quantity: "10",
    ...LINE_TAX, line_total: "1181.26",
  });
  await s.update("purchase_returns", id, { ...confirmed(shop), return_number: next("PRN"), ...values });
  return { id, itemId };
}

const confirmed = (shop: Shop) => ({
  status: "CONFIRMED", financial_year_id: shop.yearId, confirmed_at: now(), confirmed_by_id: shop.userId,
});

export const confirmPurchase = (s: Session, shop: Shop, id: string, values: Row = {}) =>
  s.update("purchases", id, {
    ...confirmed(shop), purchase_number: next("PUR"), outstanding_amount: TOTAL, ...values,
  });

export const confirmSale = (s: Session, shop: Shop, id: string, values: Row = {}) =>
  s.update("sales", id, { ...confirmed(shop), invoice_number: next("SAL"), outstanding_amount: TOTAL, ...values });

export const confirmSalesReturn = (s: Session, shop: Shop, id: string, values: Row = {}) =>
  s.update("sales_returns", id, { ...confirmed(shop), return_number: next("CN"), ...values });

export async function confirmedSale(s: Session, shop: Shop, header: Row = {}): Promise<Document> {
  const sale = await draftSale(s, shop, header);
  await confirmSale(s, shop, sale.id);
  return sale;
}

export const cancelled = (shop: Shop) => ({
  status: "CANCELLED", cancelled_at: now(), cancelled_by_id: shop.userId, cancellation_reason: "Entered in error",
});

const ENTRY_TYPES: Record<string, [type: string, side: "debit" | "credit"]> = {
  CUSTOMER_RECEIPT: ["RECEIPT", "credit"], CUSTOMER_REFUND: ["REFUND", "debit"],
  SUPPLIER_PAYMENT: ["PAYMENT", "debit"], SUPPLIER_REFUND: ["REFUND", "credit"],
};

/** Without its entries in the account and the ledger, which the database misses at commit. */
export const insertUnpostedPayment = (s: Session, shop: Shop, values: Row = {}) =>
  s.insert("payments", {
    tenant_id: shop.tenantId, payment_number: next("PAY"), financial_year_id: shop.yearId,
    payment_type: "CUSTOMER_RECEIPT", payment_date: DAY, customer_id: shop.customerId, amount: "700.00",
    payment_method_id: shop.cashId, financial_account_id: shop.cashAccountId, created_by_id: shop.userId, updated_at: now(), ...values,
  });

/** The entry of a payment in its cash account. */
export async function postToAccount(s: Session, shop: Shop, payment_id: string): Promise<void> {
  await s.query(`INSERT INTO account_entries (id, tenant_id, financial_account_id, entry_date, entry_type, money_in,
      money_out, document_number, payment_id, created_by_id)
    SELECT gen_random_uuid(), tenant_id, financial_account_id, payment_date, payment_type::text::"AccountEntryType",
      CASE WHEN payment_type IN ('CUSTOMER_RECEIPT', 'SUPPLIER_REFUND') THEN amount ELSE 0 END,
      CASE WHEN payment_type IN ('CUSTOMER_RECEIPT', 'SUPPLIER_REFUND') THEN 0 ELSE amount END,
      payment_number, id, $2 FROM payments WHERE id = $1`, [payment_id, shop.userId]);
}

/** The opposite of the account entries of a document, dated today. */
export const reverseInAccount = (s: Session, source: string, id: string, values = "(now() AT TIME ZONE 'Asia/Kolkata')::date, NULL::boolean") =>
  s.query(`INSERT INTO account_entries (id, tenant_id, financial_account_id, entry_type, money_in, money_out,
      document_number, reverses_entry_id, created_by_id, entry_date, money_moved)
    SELECT gen_random_uuid(), tenant_id, financial_account_id, 'REVERSAL', money_out, money_in, document_number, id,
      created_by_id, ${values} FROM account_entries WHERE ${source} = $1`, [id]);

export async function insertPayment(s: Session, shop: Shop, values: Row = {}): Promise<string> {
  const id = await insertUnpostedPayment(s, shop, values);
  await postToAccount(s, shop, id);
  const { payment_type = "CUSTOMER_RECEIPT", customer_id = shop.customerId, supplier_id, amount = "700.00" } = values;
  const [entry_type, side] = ENTRY_TYPES[payment_type as string]!;
  const party = supplier_id ? { supplier_id } : { customer_id };
  await s.insert(supplier_id ? "supplier_ledger_entries" : "customer_ledger_entries", {
    tenant_id: shop.tenantId, ...party, entry_date: DAY, entry_type, [side]: amount, payment_id: id,
    created_by_id: shop.userId,
  });
  return id;
}

/** Without the totals of its source and target, which the database compares at commit. */
export const insertUntotalledAllocation = (s: Session, shop: Shop, values: Row) =>
  s.insert("payment_allocations", {
    tenant_id: shop.tenantId, amount: "100.00", allocation_date: DAY, created_by_id: shop.userId, ...values,
  });

const settleDocument = (table: string, column: string) => `
  UPDATE ${table} SET ${column} = ${column} + $2, outstanding_amount = outstanding_amount - $2,
    payment_status = (CASE WHEN outstanding_amount = $2 THEN 'PAID' WHEN paid_amount + credited_amount + $2 = 0
      THEN 'UNPAID' ELSE 'PARTIALLY_PAID' END)::"PaymentStatus" WHERE id = $1`;

/** Adds to the totals of what an allocation names. A negative amount takes it off again. */
export async function addToTotals(s: Session, allocation: Row, amount: string): Promise<void> {
  const credited = allocation.source_sales_return_id ?? allocation.source_purchase_return_id;
  const column = credited ? "credited_amount" : "paid_amount";
  const allocated = (table: string) => `UPDATE ${table} SET allocated_amount = allocated_amount + $2 WHERE id = $1`;
  const statements: [unknown, string][] = [
    [allocation.source_payment_id, allocated("payments")],
    [allocation.target_refund_id, allocated("payments")],
    [allocation.source_sales_return_id, allocated("sales_returns")],
    [allocation.source_purchase_return_id, allocated("purchase_returns")],
    [allocation.source_opening_balance_id, allocated("opening_balances")],
    [allocation.target_opening_balance_id, allocated("opening_balances")],
    [allocation.target_sale_id, settleDocument("sales", column)],
    [allocation.target_purchase_id, settleDocument("purchases", column)],
  ];
  for (const [id, sql] of statements) if (id) await s.query(sql.replaceAll("$2", "$2::numeric"), [id, amount]);
}

export async function insertAllocation(s: Session, shop: Shop, values: Row): Promise<string> {
  const id = await insertUntotalledAllocation(s, shop, values);
  await addToTotals(s, values, (values.amount as string | undefined) ?? "100.00");
  return id;
}

/** Opening stock: adjustment, movement and balance, as the inventory service writes them. */
export async function openStock(
  s: Session, shop: Shop, quantity: string, productId = shop.productId, batchId: string | null = null,
): Promise<{ adjustmentId: string; movementId: string }> {
  const common = {
    tenant_id: shop.tenantId, product_id: productId, batch_id: batchId, quantity, unit_cost: "80",
    created_by_id: shop.userId,
  };
  const adjustmentId = await s.insert("stock_adjustments", {
    ...common, adjustment_type: "OPENING_STOCK", adjustment_date: DAY, updated_at: now(),
  });
  await s.update("stock_adjustments", adjustmentId, { ...confirmed(shop), adjustment_number: next("ADJ") });
  const movementId = await s.insert("stock_movements", {
    ...common, movement_type: "OPENING_STOCK", previous_quantity: "0", new_quantity: quantity, average_cost: "80",
    movement_date: DAY, stock_adjustment_id: adjustmentId,
  });
  await s.insert("inventory", {
    tenant_id: shop.tenantId, product_id: productId, batch_id: batchId, quantity, updated_at: now(),
  });
  return { adjustmentId, movementId };
}

/** Locks the balance, then writes the movement and the new balance. */
export async function issueStock(s: Session, shop: Shop, saleItemId: string, quantity: number): Promise<void> {
  const [row] = await s.query<{ id: string; quantity: string }>(
    "SELECT id, quantity FROM inventory WHERE product_id = $1 AND batch_id IS NULL FOR UPDATE", [shop.productId],
  );
  if (!row) throw new Error("no stock row");
  const previous = Number(row.quantity); // Whole numbers in tests only.
  await s.insert("stock_movements", {
    tenant_id: shop.tenantId, product_id: shop.productId, movement_type: "SALE", quantity: -quantity,
    previous_quantity: previous, new_quantity: previous - quantity, unit_cost: "80", average_cost: "80",
    movement_date: DAY, sale_item_id: saleItemId, created_by_id: shop.userId,
  });
  await s.update("inventory", row.id, { quantity: previous - quantity, updated_at: now() });
}
