# Supplier and Customer Management

What Task 6 implemented: the master data of suppliers and customers. The requirements are in [Supplier management](../requirements/module-requirements.md#supplier-management) and [Customer management](../requirements/module-requirements.md#customer-management).

| Module | Owns | Provides |
| --- | --- | --- |
| `suppliers` | `suppliers` | Endpoints for suppliers |
| `customers` | `customers`, `customer_shipping_addresses` | Endpoints for customers |
| `parties` | Nothing, and has no endpoints | The rules both have in common: fields, codes, search, duplicates |

## Endpoints

All under `/api/v1`. They work on the business selected in the session and accept no business ID.

| Endpoint | Permission | `data` |
| --- | --- | --- |
| `GET /suppliers` | `suppliers:view` | [Page of suppliers](#lists) |
| `GET /suppliers/:id` | `suppliers:view` | Supplier |
| `POST /suppliers` | `suppliers:create` | Supplier (`201`) |
| `PATCH /suppliers/:id` | `suppliers:update` | Supplier |
| `POST /suppliers/:id/activate`, `POST /suppliers/:id/deactivate` | `suppliers:deactivate` | Supplier |

`/customers` has the same six endpoints with `customers:*` permissions.

By default owners and admins have all of these permissions. Staff view both, and create and edit customers, as [decided](../requirements/business-requirements.md#permission-matrix). Task 6 added no permission.

**Activating needs the permission to deactivate.** For products and members it needs the one to edit. Here that would let staff, who may edit customers, undo a deactivation by an admin.

## Fields

| Field | Rule |
| --- | --- |
| `name` | Required, at most 200 characters |
| `supplierType` | Required: `COMPANY` or `INDIVIDUAL`. Distributors, manufacturers and wholesalers are companies |
| `customerType` | Required: `INDIVIDUAL`, `BUSINESS`, `HOSPITAL`, `CLINIC` or `DOCTOR`. Medical stores and other organizations are businesses. No type needs more fields than another |
| `stateCode` | Required: two-digit GST state code of the billing address. It decides the type of GST |
| `supplierCode`, `customerCode` | Unique in the business. Capital letters, digits and `. / _ -`, at most 50. [Assigned if left out](#codes) |
| `contactPerson` | At most 200 characters |
| `phone`, `alternatePhone` | 6 to 15 digits, of any country, optionally with `+`. Spaces, hyphens and brackets are accepted and removed, as for users |
| `email` | An email address |
| `gstin` | 2 digits and 13 digits or capital letters, as in the database. Unique among suppliers, and among customers |
| `billingAddress` | At most 1,000 characters, several lines |
| `city`, `postalCode`, `country` | Of the billing address. `postalCode` holds the PIN code. `country` is an ISO code such as `IN` |
| `shippingAddress` | Suppliers only, one text |
| `shippingAddresses` | Customers only, [a list](#shipping-addresses-of-customers) |
| `notes` | At most 2,000 characters. Not for patient or medical information |

- Fields that are not marked as required are optional. In `PATCH`, a field left out stays as it is, and `null` clears an optional one, except the code. `[]` clears the shipping addresses of a customer.
- Unknown fields are rejected, including `status`, `id` and any business ID. The status changes only through its own endpoints.
- Responses also have `id`, `status`, `createdAt`, `createdById`, `updatedAt` and `updatedById`.

### Codes

A party entered without a code gets the next free one: `SUP-0001` or `CUS-0001`, counted in each business. Codes in use are skipped. A code can be changed later.

### Shipping addresses of customers

```json
{ "shippingAddresses": [{ "id": "0197f6a0-...", "label": "Ward 3", "address": "2 Road", "stateCode": "24", "isDefault": true }] }
```

- `PATCH` with `shippingAddresses` replaces the whole list. An entry with `id` changes that address, one without is added, and an address that is missing is deactivated. Without the field, nothing changes.
- `label`, `address` and `stateCode` are required. At most 50 addresses, and at most one default.
- Only active addresses are returned, the default first. The list of customers leaves them out.

## Lists

`GET /suppliers?search=city&status=ACTIVE&sortBy=name&page=1&pageSize=50`

| Parameter | Values |
| --- | --- |
| `search` | Part of the name, code, contact person, GSTIN or either phone number, in any case. At most 200 characters. Blank finds everything |
| `status` | `ACTIVE` or `INACTIVE`. **Without it, both are returned** |
| `supplierType` or `customerType`, `stateCode` | One value |
| `sortBy` | `name` (default), `supplierCode` or `customerCode`, `createdAt`, `updatedAt` |
| `sortOrder` | `asc` (default) or `desc` |
| `page`, `pageSize` | 1 and 50 by default. At most 100 in a page |

`meta` has `page`, `pageSize` and `total`, as in every list. Unknown parameters are refused.

With 20,000 customers in one business, a page took below 1 ms and a search about 25 ms in the database. There is [no trigram index](product-management.md#search-performance).

## Rules

- **Duplicates.** A code or GSTIN in use is rejected, also if an inactive party has it. The unique constraints decide, so simultaneous requests cannot both pass. Other businesses may use the same ones.
- **Warnings.** The same name or phone number is allowed. After `POST` and `PATCH`, `meta.warnings` lists such matches as `{ "field": "phone", "message": "Another customer has this phone number" }`. The record is saved in either case.
- **Inactive parties** stay visible and can be corrected. They are never deleted; there is no endpoint for it. Activating an active party does nothing.
- **A supplier who is also a customer** has two separate records ([OQ-23](../requirements/open-questions.md#oq-23-one-party-as-both-supplier-and-customer)).

Besides the [errors of every business route](authentication.md#endpoints):

| Status and code | Meaning |
| --- | --- |
| `400 VALIDATION_FAILED` | `errors` names each invalid field |
| `404 SUPPLIER_NOT_FOUND`, `404 CUSTOMER_NOT_FOUND` | Not in this business. The same for a record of another business |
| `409 SUPPLIER_CODE_EXISTS`, `409 SUPPLIER_GSTIN_EXISTS` | Another supplier of the business, possibly inactive, has it |
| `409 CUSTOMER_CODE_EXISTS`, `409 CUSTOMER_GSTIN_EXISTS` | The same for customers |

## Tenant isolation

Both services use only `TenantDatabase`, which takes the business from the verified session, and filter by it explicitly. Row-Level Security and composite foreign keys apply as well. IDs of shipping addresses are accepted only if they belong to the customer that is changed.

## Audit trail

Each change writes its record in [the same transaction](business-management.md#audit-trail), so a failed request leaves none.

| Action | Entity type |
| --- | --- |
| `supplier.create`, `supplier.update`, `supplier.activate`, `supplier.deactivate` | `supplier` |
| `customer.create`, `customer.update`, `customer.activate`, `customer.deactivate` | `customer` |

Creation records all values. Later records hold only what changed, and the whole list of shipping addresses if any of them did. A change locks the record first, so `before` is what was really replaced. Requests that change nothing are not recorded.

## Migration

`20261225060000_party_address_and_notes` adds `city`, `postal_code`, `country` and `notes` to both tables. They are nullable, so existing rows stay valid. Apply it with `npm run db:migrate:deploy`.

## For the next tasks

- **Purchases and sales** must refuse an inactive party on a new document, but allow payments and returns for existing ones. The check belongs in an exported method of `SuppliersService` or `CustomersService` that receives the caller's transaction. It is added with its first use.
- Documents copy name, address, GSTIN and state when confirmed, so later changes here do not alter them.
- Opening balances and ledgers have their own tables. Nothing here stores an amount.

## To confirm

| Choice made | Alternative |
| --- | --- |
| Codes are assigned as `SUP-0001` and `CUS-0001` | Another format, or codes always entered by hand |
| Activating needs `suppliers:deactivate` or `customers:deactivate` | The permission to edit, as for products |
| No PAN field: neither the schema nor the requirements have one, and a regular GSTIN contains it | An optional column |

## Known limitations

- The first two digits of the GSTIN are not compared with `stateCode`, [as for the business](business-management.md#not-implemented). Its check digit is not verified either.
- `9876543210` and `+919876543210` are found by the same search, but the warning about duplicates treats them as different.
- Credit limits and terms ([OQ-19](../requirements/open-questions.md#oq-19-credit-terms-and-limits)), walk-in customers ([OQ-22](../requirements/open-questions.md#oq-22-walk-in-customers)), licence numbers ([OQ-27](../requirements/open-questions.md#oq-27-regulatory-requirements)) and importing existing parties ([OQ-26](../requirements/open-questions.md#oq-26-existing-data-and-opening-balances)) are open questions.
- There are no screens yet.
