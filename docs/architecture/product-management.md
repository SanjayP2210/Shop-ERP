# Product Management

The screens no longer show `barcode` and `minimumStockLevel` of a product. The API still has both ([why](../modules/business-owner-requirements.md#products)).

What Task 5 implemented: the products of a business, with their categories, brands and units. Signing in, selecting a business, roles and permissions are in [Authentication](authentication.md).

| Module | Owns | Uses |
| --- | --- | --- |
| `catalog` | `product_categories`, `brands`, `units`, `products` | [`AuditService`](business-management.md#audit-trail), `TenantDatabase` |

## Endpoints

All act on the [business selected in the session](business-management.md#endpoints).

Categories, brands and units have the same routes, under `/api/v1/product-categories`, `/api/v1/brands` and `/api/v1/units`. They also share their permissions, because the approved catalogue has one set for all three.

| Endpoint | Permission | `data` |
| --- | --- | --- |
| `GET /` | `categories:view` | [List](#lists) |
| `GET /:id` | `categories:view` | Record |
| `POST /` | `categories:create` | Record (`201`) |
| `PATCH /:id` | `categories:update` | Record |
| `POST /:id/activate` | `categories:update` | Record |
| `POST /:id/deactivate` | `categories:deactivate` | Record |

Under `/api/v1/products`:

| Endpoint | Permission | `data` |
| --- | --- | --- |
| `GET /` | `products:view` | [List](#lists) |
| `GET /:id` | `products:view` | Product |
| `POST /` | `products:create` | Product (`201`) |
| `PATCH /:id` | `products:update-prices` for `purchasePrice`, `sellingPrice`, `mrp`, `gstRate` and `gstTreatment`; `products:update` for all other fields | Product |
| `POST /:id/activate` | `products:update` | Product |
| `POST /:id/deactivate` | `products:deactivate` | Product |

- A `PATCH` with both kinds of fields needs both permissions. An empty one needs `products:update`.
- Sending a price field needs the price permission even if the value is the same. Otherwise the answer would confirm a guess of the purchase price.
- By default owners and admins have all these permissions. Staff have only `products:view` and `categories:view`.

## Fields

`PATCH` leaves a field that is left out as it is. Surrounding spaces are removed from names, codes, symbols, barcodes and descriptions. Control characters are refused, except line breaks and tabs in descriptions.

**Category**

| Field | Rule | Required on create | `null` clears it |
| --- | --- | --- | --- |
| `name` | 1 to 100 characters, one line | Yes | No |
| `description` | 1 to 2000 characters | No | Yes |

**Brand**

| Field | Rule | Required on create | `null` clears it |
| --- | --- | --- | --- |
| `name` | 1 to 100 characters, one line | Yes | No |

**Unit**

| Field | Rule | Required on create | `null` clears it |
| --- | --- | --- | --- |
| `name` | 1 to 50 characters, one line | Yes | No |
| `symbol` | 1 to 20 characters, one line | Yes | No |
| `decimalPlaces` | Whole number 0 to 3: the decimals a quantity may have. Default `0` | No | No |

**Product**

| Field | Rule | Required on create | `null` clears it |
| --- | --- | --- | --- |
| `productCode` | 1 to 50 characters, one line | Yes | No |
| `name` | 1 to 200 characters, one line | Yes | No |
| `categoryId` | ID of a category | Yes | No |
| `unitId` | ID of a unit | Yes | No |
| `brandId` | ID of a brand | No | Yes |
| `barcode` | 1 to 50 characters, one line | No | Yes |
| `description` | 1 to 2000 characters | No | Yes |
| `hsnCode` | 2, 4, 6 or 8 digits | No | Yes |
| `gstRate` | [Decimal string](#prices-and-tax) | Yes | No |
| `gstTreatment` | [Text](#prices-and-tax) | No | Yes |
| `purchasePrice` | [Decimal string](#prices-and-tax) | Yes | No |
| `sellingPrice` | [Decimal string](#prices-and-tax) | Yes | No |
| `mrp` | [Decimal string](#prices-and-tax) | No | Yes |
| `minimumStockLevel` | Decimal string, 0 or more, at most 15 digits before the point and 3 after | No | Yes |
| `trackBatches` | Boolean. Default `false` | No | No |

Decimals are sent as JSON strings; JSON numbers are refused. They are returned without trailing zeros.

Every record also has `id`, `status` (`ACTIVE` or `INACTIVE`), `createdAt`, `createdById`, `updatedAt` and `updatedById`. New records are active.

## Example product

A product is returned with its category, brand (or `null`) and unit, while requests send their IDs.

```json
{
  "id": "0197f6a0-0000-7000-8000-000000000010",
  "productCode": "GLV-M",
  "barcode": "8900000000017",
  "name": "Examination gloves, medium",
  "description": null,
  "category": { "id": "0197f6a0-0000-7000-8000-000000000011", "name": "Gloves", "status": "ACTIVE" },
  "brand": { "id": "0197f6a0-0000-7000-8000-000000000012", "name": "Demo Brand", "status": "ACTIVE" },
  "unit": {
    "id": "0197f6a0-0000-7000-8000-000000000013",
    "name": "Box",
    "symbol": "box",
    "decimalPlaces": 0,
    "status": "ACTIVE"
  },
  "hsnCode": "4015",
  "gstRate": "12",
  "purchasePrice": "180.5",
  "sellingPrice": "240",
  "mrp": "299",
  "minimumStockLevel": "10",
  "trackBatches": false,
  "status": "ACTIVE",
  "createdAt": "2026-12-25T10:00:00.000Z",
  "createdById": "0197f6a0-0000-7000-8000-000000000001",
  "updatedAt": "2026-12-25T10:00:00.000Z",
  "updatedById": "0197f6a0-0000-7000-8000-000000000001"
}
```

## Lists

| Parameter | Value |
| --- | --- |
| `page` | 1 to 100000. Default 1 |
| `pageSize` | 1 to 100. Default 50 |
| `search` | At most 200 characters on one line. Blank finds everything |
| `status` | `ACTIVE` or `INACTIVE`. Both if left out |
| `sortBy` | `name` (default), `createdAt`, `updatedAt`; products also `productCode` |
| `sortOrder` | `asc` (default) or `desc` |
| `categoryId`, `brandId` | Products only |

- `search` finds part of the text, in any case. `%`, `_` and `\` are ordinary characters.

| List | `search` looks at |
| --- | --- |
| Categories, brands | Name |
| Units | Name and symbol |
| Products | Name, product code and barcode |

- `meta` has `page`, `pageSize` and `total`.
- Unknown parameters are refused.
- A form that offers records to choose must pass `status=ACTIVE`.

## Rules

- **Unique values.** Category, brand and unit names, unit symbols and product codes are unique in a business, ignoring case and surrounding spaces. A barcode is unique exactly as written. Inactive records keep their values ([BR-01](../requirements/business-rules.md#identity-and-uniqueness)).
- **Choosing.** A product can be given only an active category, brand and unit, when it is created and when one of them is changed.
- **Keeping.** What a product already has stays, also after it becomes inactive. It does not prevent editing or activating the product.
- **History.** Nothing is deleted, only deactivated.
- **Stock history.** Once a product has stock movements, its unit and batch tracking are fixed. So are the name, symbol and decimals of a unit that such a product uses. Activating and deactivating stay possible.

## Prices and tax

| Value | Rule |
| --- | --- |
| `purchasePrice`, `sellingPrice`, `mrp` | 0 or more, at most 14 digits before the point and 4 after ([ADR-004](../decisions/ADR-004-financial-data-precision.md)) |
| `mrp` | Not below `sellingPrice`, both compared as entered |
| `gstRate` | 0 to 100, at most 4 decimals. There is no list of allowed rates |
| `gstTreatment` | Why the rate is 0: `NIL_RATED`, `EXEMPT` or `NON_GST`. Null if nobody has said it, and `TAXABLE` with a rate. Products from before the field have none until their rate or classification is saved, and their rate decides. [Rules](../modules/business-profile-and-invoice.md#gst-classification) |
| `hsnCode` | Optional |

No tax is calculated.

## Purchase price

The purchase price reveals the margin, so only users with `inventory:view-cost` see it.

- For others the field is absent, not `null`, from every response, including the one to a product they just created. These responses are read without the column.
- Changes read it for every user, only to compare the values and to audit them.
- Nobody can sort or filter by it.
- Hiding it never changes the stored value.
- A role with `products:update-prices` but without this permission can test one guess per product: the response shows whether anything changed. A wrong guess overwrites the price and is audited. No default role has this combination.
- **The audit log contains it.** The [audit log API](../audit-log-read-api-scope.md#cost-protection) withholds the values of product records from users without `inventory:view-cost`.

## Errors

Besides `VALIDATION_FAILED` and the [errors of every business route](authentication.md#endpoints):

| Status and code | Meaning |
| --- | --- |
| `400 BAD_REQUEST` | The ID in the path is not a UUID |
| `404 CATEGORY_NOT_FOUND`, `BRAND_NOT_FOUND`, `UNIT_NOT_FOUND`, `PRODUCT_NOT_FOUND` | No such record in this business. The same for a record of another business |
| `409 CATEGORY_NAME_EXISTS`, `BRAND_NAME_EXISTS`, `UNIT_NAME_EXISTS` | Another record, possibly inactive, has this name |
| `409 UNIT_SYMBOL_EXISTS` | Another unit has this symbol |
| `409 PRODUCT_CODE_EXISTS`, `PRODUCT_BARCODE_EXISTS` | Another product has this code or barcode |
| `400 CATEGORY_NOT_AVAILABLE`, `BRAND_NOT_AVAILABLE`, `UNIT_NOT_AVAILABLE` | The business has no such active record |
| `400 MRP_BELOW_SELLING_PRICE` | The MRP is lower than the selling price |
| `409 PRODUCT_HAS_STOCK_MOVEMENTS` | The unit and batch tracking can no longer be changed |
| `409 UNIT_HAS_STOCK_MOVEMENTS` | A product with stock movements uses the unit |

## Audit trail

Records are written as described in [Business management](business-management.md#audit-trail).

| Action | Entity type |
| --- | --- |
| `category.create`, `category.update`, `category.activate`, `category.deactivate` | `product_category` |
| `brand.create`, `brand.update`, `brand.activate`, `brand.deactivate` | `brand` |
| `unit.create`, `unit.update`, `unit.activate`, `unit.deactivate` | `unit` |
| `product.create`, `product.update`, `product.update-prices`, `product.activate`, `product.deactivate` | `product` |

- Creation records all values. Later records hold only what changed.
- Price and tax rate changes have their own action, so that they can be found. A request that also changes other fields writes two records.

## Tenant isolation

- Every query runs through [`TenantDatabase`](backend-foundation.md#tenant-context), filters by the tenant and is covered by Row-Level Security.
- Composite foreign keys keep a product's category, brand and unit in its own business.
- No endpoint takes a business ID. Create and update refuse unknown fields, and lists unknown parameters. Activate and deactivate read no body.
- A record of another business gets the same answer as an unknown one.

## Simultaneous changes

- A record is locked while it changes, so the audit log has the right old values.
- The category, brand and unit given to a product are locked until it is saved, so none can be deactivated in between.
- Of two requests that use the same code, name, symbol or barcode, the unique index lets one through.

## Migration

`20261225000000_case_insensitive_uniqueness` replaces five unique indexes with indexes on `lower(btrim(...))`, to ignore case and surrounding spaces. It changes no data. It fails if a business already has two values that now count as equal.

**Before applying it to a database with data,** look for such values. Run this as a database administrator (a superuser). Row-Level Security is forced, so even the owner of the tables sees no rows without a tenant, and would wrongly find no conflicts.

```sql
SELECT b.code AS business, v.source, lower(btrim(v.value)) AS value, array_agg(v.id ORDER BY v.id) AS ids
FROM (
  SELECT tenant_id, id, 'product_categories.name' AS source, name AS value FROM product_categories
  UNION ALL SELECT tenant_id, id, 'brands.name', name FROM brands
  UNION ALL SELECT tenant_id, id, 'units.name', name FROM units
  UNION ALL SELECT tenant_id, id, 'units.symbol', symbol FROM units
  UNION ALL SELECT tenant_id, id, 'products.product_code', product_code FROM products
) v
JOIN businesses b ON b.id = v.tenant_id
GROUP BY b.code, v.source, lower(btrim(v.value))
HAVING count(*) > 1
ORDER BY 1, 2, 3;
```

1. If it returns rows, the business decides which record to rename. Never delete or rename automatically.
2. Run `npm run db:migrate:deploy`.
3. If it fails because of a conflict, no index or data has changed. Resolve the conflict, run `npx prisma migrate resolve --rolled-back 20261225000000_case_insensitive_uniqueness` and deploy again.

Reads and writes of these tables wait while the indexes are replaced. With 30,000 products that took at most 0.3 seconds.

## For the inventory module

- Before it posts a movement, it locks the product `FOR NO KEY UPDATE` and then its unit `FOR SHARE`, at their place in the [fixed order of locks](transaction-architecture.md#isolation-and-locking). Only after that does it read the unit's decimals and `trackBatches` ([how](inventory-management.md#simultaneous-changes)).
- The foreign key of the movement already conflicts with a change of the product. It does not cover the unit.
- `catalog` reads `stock_movements` only to learn whether any exist.

## Not implemented

| What | Needs |
| --- | --- |
| Stock on a product and filtering by stock level in the product list. [Stock status](inventory-management.md#stock-status) offers both | A screen that needs them |
| Requiring an HSN code of GST-registered businesses | [OQ-05](../requirements/open-questions.md#oq-05-gst-registration-and-tax-treatment) |
| Whether selling prices include GST, and comparing the tax-inclusive price with MRP ([BR-14](../requirements/business-rules.md#pricing-discounts-and-gst)) | [OQ-06](../requirements/open-questions.md#oq-06-gst-inclusive-or-exclusive-pricing) |
| Refusing inactive products on sales | The `sales` module. Purchases already do |
| Updating the purchase price after a purchase | A decision on whether a bill should change it |
| Importing products | An import feature |

## Search performance

Measured on a development machine with 10,000 products in each of three businesses: a search request took about 70 ms in the median and at most 221 ms. That includes the access checks, the page and the total.

There is no trigram index. PostgreSQL cannot use one for `ILIKE` under Row-Level Security, because the operator is not leakproof.
