# Audit Log Read API

**Status: IMPLEMENTED and merged (Task 11, PR #36). Not deployed. The [screen](frontend/admin-settings-reports.md#audit-log) is task F7. The [decisions](#9-decisions) are approved, except for the retention period, which an accountant must confirm.**

Two read-only endpoints in the module [audit-logs](../backend/src/modules/audit-logs). Sections 1 to 4 describe what stage 1 found in the code and migrations at `29b4540`.

## 1. What is stored

Table `audit_logs`, model `AuditLog` in [audit.prisma](../backend/prisma/schema/audit.prisma):

| Column | Type | Empty | Content |
| --- | --- | --- | --- |
| `id` | uuid | No | UUID version 7 |
| `tenant_id` | uuid | No | The business |
| `user_id` | uuid | Yes | Who acted. Empty only for `business.reactivate`, `business.update-bank-details`, `business.update-qr-image`, `business.remove-qr-image`, which an operator runs |
| `action` | varchar(100) | No | `<subject>.<verb>`, for example `sale.cancel` |
| `entity_type` | varchar(100) | No | `snake_case`, for example `purchase_return` |
| `entity_id` | uuid | No | No foreign key, because any record can be audited. A deleted draft no longer exists |
| `before`, `after` | jsonb | Yes | Usually only what changed, but `sales-return.update` holds the whole draft both times, and `member.*` always names the user. Decimals are text. A creation has only `after`, a deleted draft only `before` |
| `request_id` | varchar(100) | Yes | Created by the server, never taken from the client. Shared by all records of one request |
| `created_at` | timestamptz(3) | No | When it was recorded |

- **Foreign keys:** `tenant_id` to `businesses`, and `(tenant_id, user_id)` to `business_memberships`. So the user of a record is always a member, possibly an inactive one, of the same business.
- **Indexes:** `(tenant_id, entity_type, entity_id, created_at)` and `(tenant_id, created_at)`.
- **No column for:** the name of the user or record and the number of the document, which only some values contain. The IP address and the device are not stored at all.

## 2. What writes it

`AuditService.record(tx, entry)` in [audit.service.ts](../backend/src/modules/audit/audit.service.ts) writes in the transaction of the change. Business, user and request come from the verified request context, never from the caller. [Reactivation](architecture/business-management.md#reactivation) runs outside a request and writes its record itself.

There are 92 actions on 24 entity types:

| Module | Entity type | Actions |
| --- | --- | --- |
| `tenants` | `business` | `business.update`, `.update-settings`, `.deactivate`, `.reactivate` |
| `access` | `business_membership` | `member.add`, `.change-role`, `.activate`, `.deactivate` |
| `catalog` | `product_category`, `brand`, `unit` | `category.*`, `brand.*`, `unit.*`: `create`, `update`, `activate`, `deactivate` |
| `catalog` | `product` | `product.create`, `.update`, `.update-prices`, `.activate`, `.deactivate` |
| `suppliers`, `customers` | `supplier`, `customer` | `supplier.*`, `customer.*`: `create`, `update`, `activate`, `deactivate` |
| `inventory` | `product_batch` | `batch.create`, `.update` |
| `inventory` | `stock_adjustment` | `stock-adjustment.create`, `.update`, `.delete-draft`, `.confirm` |
| `inventory` | The document that moved the stock: `purchase`, `purchase_return`, `sale`, `sales_return`, `stock_adjustment` | `stock.post` |
| `purchases` | `purchase`, `purchase_return` | `purchase.*`, `purchase-return.*`: `create`, `update`, `delete-draft`, `confirm` |
| `sales` | `sale` | `sale.create`, `.update`, `.delete-draft`, `.confirm`, `.authorize-discount`, `.cancel` |
| `sales` | `sales_return` | `sales-return.create`, `.update`, `.delete-draft`, `.confirm`, `credit-note.create` |
| `sales` | `dispatch` | `dispatch.create`, `.cancel` |
| `payments` | `payment` | `customer-receipt.create`, `supplier-payment.create`, `customer-refund.create`, `supplier-refund.create`, `payment.reverse` |
| `payments` | The source of the money: `payment`, `sales_return`, `purchase_return`, `opening_balance` | `payment-allocation.create` |
| `payments` | `payment_allocation` | `payment-allocation.release` |
| `accounting` | `opening_balance` | `opening-balance.create`, `.reverse` |
| `settings` | `payment_method` | `payment-method.create`, `.update`, `.activate`, `.deactivate` |
| `cash-bank` | `financial_account` | `financial-account.create`, `.update`, `.activate`, `.deactivate` |
| `cash-bank` | `payment_method` | `financial-account.set-default` |
| `cash-bank` | `account_transfer`, `account_adjustment` | `account-transfer.*`, `account-adjustment.*`: `create`, `reverse` |
| `expenses` | `expense`, `expense_category` | `expense.create`, `.reverse`; `expense-category.create`, `.update`, `.activate`, `.deactivate` |

The code has no list of them: several services build the name from a prefix and a verb. The subject of the action and the entity type can differ (`category.create` on `product_category`), so a filter by entity type is not the same as one by action.

**Not in the audit log:**

- Sign-ins, failed sign-ins, password changes and resets. They go to the [application log](architecture/authentication.md), although the [security architecture](architecture/security-architecture.md#audit-logging) asks to audit sign-ins.
- What the seed creates: roles with their permissions, payment methods, the first accounts and expense categories. Also financial years, which are created with their first document.

An API that reads the log cannot show these. Recording them is not part of this task.

## 3. Access and tenant isolation

**Permission.** `audit-logs:view` ("View the audit log") exists in the [catalogue](../backend/src/modules/access/permission-catalogue.ts). By default the owner and admin have it, and staff do not, as the [permission matrix](requirements/business-requirements.md#permission-matrix) decided (OQ-03). Both endpoints need it. No permission or role was added.

**Isolation.** A record cannot be read from another business unless several layers fail at once:

| Layer | State |
| --- | --- |
| The business comes from the verified session | `TenantDatabase` takes no tenant from the caller, and no endpoint will accept one |
| Explicit `tenantId` filter in every query | In both queries, as everywhere |
| Row-Level Security | Enabled and forced on `audit_logs`, for reading and writing |
| Role of the database | `shop_erp_app` may only `SELECT` and `INSERT`. The application refuses to start as a superuser or schema owner |
| Tests | [tenancy.test.ts](../backend/test/tenancy.test.ts) proves that another business sees nothing, cannot insert, and that nobody can update, delete or truncate. [audit-logs.e2e-spec.ts](../backend/test/e2e/audit-logs.e2e-spec.ts) proves it for the endpoints |

`business_memberships` and `users` have no Row-Level Security. Joining them to show names would rely on the foreign key and the filter alone ([AL-12](#al-12-how-the-user-is-named)).

## 4. Sensitive data in the values

| Data | In the log | Finding |
| --- | --- | --- |
| Passwords, tokens, secrets | **No** | `auth` never writes audit records. Members are recorded with user ID, role and status only |
| Full bank account numbers | **No** | Only the last four digits exist (AD-68) |
| Costs, purchase prices, amounts of suppliers | **Yes** | See below. Hidden elsewhere without `inventory:view-cost` (AD-27, AD-59) |
| Customer and supplier contact details | **Yes** | Name, phone, email, address, GSTIN and notes, in `create` and `update` |
| Payment references, expense payees | **Yes** | UPI, bank and cheque references |
| Free text | **Yes** | Notes and reasons can contain anything that a user typed |

The writer removes nothing. It relies on each module to pass only what may be kept, and that holds today.

**Costs are the real risk.** The documents of [products](architecture/product-management.md#purchase-price) and [purchases](architecture/purchase-management.md#audit-trail) required a read endpoint to leave them out for users without `inventory:view-cost`. They are in more places than those documents named:

- `stock.post` holds the unit cost of every movement, **also for entity type `sale` and `sales_return`**. Hiding by entity type alone would miss it.
- `payment.reverse` does not say whether the party is a customer or a supplier. So a record cannot always tell whether its amounts are those of a supplier.
- `product.create` and `product.update-prices` hold the purchase price beside fields that everybody may see.

By default everybody with `audit-logs:view` also has `inventory:view-cost`, so this affects only a role that a business customized. There is no screen or endpoint for that yet, but the permissions are independent, and the API does not depend on the defaults. See [cost protection](#cost-protection).

## 5. API

Both endpoints need `audit-logs:view`, and work in the business of the session. There is none to add, change or delete a record, and reading writes nothing (AL-13).

### `GET /api/v1/audit-logs`

| Parameter | Rule |
| --- | --- |
| `page` | 1 to 100000, default 1 |
| `pageSize` | 1 to 100, default 50 |
| `from`, `to` | `YYYY-MM-DD` from 1900 to 2099, both included, each optional. [Days of the business](#days) |
| `userId` | UUID of who acted |
| `action` | Exact code such as `sale.cancel`, at most 100 characters |
| `entityType` | Exact code such as `purchase_return`, at most 100 characters |
| `entityId` | UUID, only together with `entityType` |

- Filters are combined with AND, for the records and for the total.
- A well-formed value that does not occur gives an empty list, as does a `from` after `to`.
- The newest come first, and the ID decides between equal times. There is no parameter for the order.
- Unknown parameters are refused, as everywhere. So nobody can ask for another business.
- The list carries **no** `before` and `after`.

`GET /api/v1/audit-logs?from=2026-12-01&to=2026-12-27&action=sale.cancel`

```json
{
  "success": true,
  "message": "Request completed successfully",
  "data": [
    {
      "id": "0193f3a2-6c1e-7b52-9d0f-3f1c8f2a7b10",
      "createdAt": "2026-12-27T09:14:03.512Z",
      "userId": "0193e0aa-1111-7000-8000-000000000001",
      "action": "sale.cancel",
      "entityType": "sale",
      "entityId": "0193f39e-2222-7000-8000-000000000002"
    }
  ],
  "meta": { "page": 1, "pageSize": 50, "total": 1, "totalPages": 1 }
}
```

`userId` is `null` if an operator acted. `totalPages` is 0 for an empty list. Other lists of the API do not have it.

**Not offered, because the data does not support it reliably:** free text, the number or name of a document, old or new values of a field, IP address and device.

### `GET /api/v1/audit-logs/:id`

The fields of the list, and:

| Field | Content |
| --- | --- |
| `requestId` | Text or `null`. Finds the request in the log of the server |
| `valuesWithheld` | `true` if `before` and `after` are left out, so that a screen can say so |
| `before`, `after` | The stored object, or `null` if the action has none. **Absent** if withheld |

```json
{
  "success": true,
  "message": "Request completed successfully",
  "data": {
    "id": "0193f3a2-6c1e-7b52-9d0f-3f1c8f2a7b10",
    "createdAt": "2026-12-27T09:14:03.512Z",
    "userId": "0193e0aa-1111-7000-8000-000000000001",
    "action": "sale.cancel",
    "entityType": "sale",
    "entityId": "0193f39e-2222-7000-8000-000000000002",
    "requestId": "5b0c7c0e-3333-4000-8000-000000000003",
    "valuesWithheld": false,
    "before": { "status": "CONFIRMED" },
    "after": { "status": "CANCELLED", "reason": "Entered twice" }
  },
  "meta": null
}
```

IDs inside the values, such as `productId`, are returned as they are stored. The business is not named, as in every other answer.

### Errors

| Status and code | When |
| --- | --- |
| `400 VALIDATION_FAILED` | A parameter is invalid or unknown |
| `400 ENTITY_TYPE_REQUIRED` | `entityId` without `entityType` |
| `400 BAD_REQUEST` | The ID in the path is not a UUID |
| `401 UNAUTHORIZED` | Not signed in |
| `403 BUSINESS_NOT_SELECTED`, `403 FORBIDDEN` | No business selected, or no `audit-logs:view` |
| `404 AUDIT_LOG_NOT_FOUND` | No such record. The same for one of another business |

### Days

`from` and `to` are days in the time zone in the settings of the business, whatever the server or device uses. A range goes from the start of `from` up to, but not including, the start of the day after `to`. In India, 27 December 2026 is `2026-12-26T18:30:00.000Z` up to `2026-12-27T18:30:00.000Z`.

`startOfDay` in [business-date.ts](../backend/src/common/business-date.ts) finds the start also where the clocks change at midnight. If a business changes its time zone, the new one applies to old records as well. `createdAt` is always UTC.

### Cost protection

Without `inventory:view-cost`, a user gets **no** values of a record that can hold a cost (AL-06). The service decides this before it answers, in [value-visibility.ts](../backend/src/modules/audit-logs/value-visibility.ts). Stored records never change.

1. **A list of what is safe**, by entity type **and** action. Everything else is withheld, also anything unknown.
2. **A search of the field names**, however deep. A listed record with a field such as `unitCost`, `purchasePrice` or `margin` is withheld as well. It does not look into JSON that is stored as text, as `purchase-return.*` stores its lines, so such an action must not be listed.

#### Classification

| Values | Entity type and actions |
| --- | --- |
| Shown | All actions in [section 2](#2-what-writes-it) of `business`, `business_membership`, `supplier`, `customer`, `product_category`, `brand`, `unit`, `product_batch`, `payment_method`, `expense_category`, `expense`, `dispatch` |
| Shown | `sale`: `sale.*`. `sales_return`: `sales-return.*`, `credit-note.create`, `payment-allocation.create` |
| Withheld | `stock.post` on **any** type, also `sale` and `sales_return` |
| Withheld | Everything of `product`, `purchase`, `purchase_return`, `stock_adjustment`, `payment`, `payment_allocation`, `opening_balance`, `financial_account`, `account_transfer`, `account_adjustment` |
| Withheld | Every other entity type or action |

This also withholds some harmless values, such as a new product name or a customer receipt. **Whoever adds an audited action** adds it to the list only if nothing in it can be a cost or an amount of a supplier. Forgetting it hides too much, never too little.

**Secrets.** No module writes any. If a field such as `password`, `token` or `accountNumber` ever got in, the values of that record would be withheld from everybody. The last four digits of a bank account are allowed (AD-68).

## 6. Performance

**Growth.** A sale that is saved, confirmed, dispatched and paid writes 5 records. The [target](requirements/business-requirements.md#non-functional-requirements) of 100,000 invoices means about 500,000 records, and lists within 2 seconds.

**Measured** on a temporary PostgreSQL 18 with all migrations and 600,000 invented records (482 MB with indexes), 500,000 of them of one business. The queries ran as `shop_erp_app` with Row-Level Security, with the data in memory, so a slower disk or server takes longer.

| Query for the business with 500,000 records | Time | How |
| --- | --- | --- |
| First page | 0.2 ms | Index |
| Number of all records | 89 ms | Index only |
| Number of records in 30 days | 6 ms | Index only |
| History of one record | 0.05 ms | Index |
| Page by user or entity type | 0.2 to 0.3 ms | Index, with a filter |
| Number of records of a user | 192 ms | Full scan |
| Page or number for a rare or unused action | 169 to 198 ms | **Full scan** |
| The same within 30 days | 9 ms | Index |
| Page 1,000 | 58 ms | Index |
| The very last page | 570 ms | **Full scan**, sorted on disk |
| Text search in the values, for comparison | 947 ms | Full scan |

**The finished endpoints**, measured in the same way over HTTP, with sign-in and permission checks:

| Request | Time |
| --- | --- |
| First page, no filter | 0.2 s |
| 27 days | 0.05 s |
| By user, or by user, action, type and date | 0.2 s |
| An action that never happened | 0.3 s |
| Page 1,000 | 0.2 s |
| The very last page (100 per page) | 0.7 s |

Each includes the total, which takes most of the time for the first page, by user and for page 1,000. These times are from before the total was counted first. Since then, a page that does not exist is not read, which made an empty answer about two to six times as fast in the review.

- **No index and no migration were added.** The slowest query stays well within the target.
- A full scan reads the records of all businesses, so its time grows with the whole installation. If that matters later, add `(tenant_id, user_id, created_at)` and `(tenant_id, action, created_at)`. Each makes every audited change a little slower.
- `entityId` needs `entityType` because the index starts with it. PostgreSQL 18 can skip that column, but earlier versions, which the schema allows, cannot.
- **Size of the answer.** A record of a document with 200 lines can hold an estimated 50 to 100 KB. A page of 100 of them would be up to 10 MB, so the list leaves the values out.

## 7. Structure of the code

The endpoints are in a module of their own, `audit-logs`, which only reads ([AL-10](#al-10-where-the-code-goes)). They could not be added to `audit`:

- Every module depends on `audit`, also `access`, which owns the permission decorators, and `tenants`, which knows the time zone. A controller in `audit` would need both, which closes a cycle. [The graph must stay acyclic](architecture/backend-architecture.md#dependencies).
- A small copy of the import structure showed the effect: it works if `access` is loaded first, and fails with a `ReferenceError` if `audit` is.

`audit-logs` uses `TenantDatabase`, the time zone from `tenants` and `mayViewCost` from `inventory`. No module depends on it.

## 8. Frontend

This task changed nothing in the frontend. The [screen](frontend/admin-settings-reports.md#audit-log) followed in task F7. What it had to deal with:

| Existing | Consequence |
| --- | --- |
| The menu item "Audit Logs" needs `audit-logs:view`, has no link and is marked as coming soon | It only needs a path |
| The admin overview says that the log cannot be shown, because the server has no way to read it, as does a comment in `navigation.ts` | That is no longer true. Replace the text with a link |
| Tests in `administration.test.tsx` and `permissions.test.tsx` expect both | They change together with the screen |
| What task F6 asked for: read-only, `audit-logs:view`, pages, filters by date, user, action and record, nothing secret | All covered |
| `getPage`, `useListParams`, `Pagination` and `DateRangeFilter` use `page`, `pageSize`, `total`, `sortBy`, `dateFrom` and `dateTo` | Pages fit. The dates are called `from` and `to` here, and the order is fixed, so neither `sortBy` nor `sortOrder` may be sent |
| `useUserName()` finds names in the list of members | Fits `userId`. It reads the first 100 members and needs `users:view` |

Differences that the screen has to deal with:

- **No readable name of a record.** It can show the type and link to the record. Deleted drafts lead nowhere, and allocations, batches and small master data, such as categories and payment methods, have no page of their own.
- **Labels.** The API sends codes such as `sale.cancel`. The screen needs labels, and should show the code for one it does not know.
- **Time zone.** The filter uses the time zone of the business, while `formatTimestamp` shows times in that of the device. They differ only for a device in another time zone.
- **Withheld values.** The screen should say so if `valuesWithheld` is `true`, instead of showing an empty record.

## 9. Decisions

Approved by the project maintainer on 2026-12-27, each as recommended. They keep these IDs. None of them needed a migration, a new role or a new permission. The tables below record what was considered.

| ID | Decision | Recommended | Status |
| --- | --- | --- | --- |
| [AL-01](#al-01-who-can-view-the-audit-log) | Who can view it | Owner and admin, `audit-logs:view` | ALREADY DECIDED |
| [AL-02](#al-02-which-events-are-visible) | Which events | All | APPROVED |
| [AL-03](#al-03-filters) | Filters | Date, user, action, entity type and ID | APPROVED |
| [AL-04](#al-04-pages) | Pages | Page numbers, 50 per page | APPROVED |
| [AL-05](#al-05-old-and-new-values) | Old and new values | Visible with `audit-logs:view` | APPROVED |
| [AL-06](#al-06-hiding-costs) | Hiding costs | Withhold all values of records that can hold costs | APPROVED |
| [AL-07](#al-07-personal-data) | Personal data | Show it as stored | APPROVED |
| [AL-08](#al-08-retention) | Retention | Keep everything for now | APPROVED for now. Period open, accountant |
| [AL-09](#al-09-endpoint-for-one-record) | Endpoint for one record | Yes | APPROVED |
| [AL-10](#al-10-where-the-code-goes) | Where the code goes | A read-only module `audit-logs` | APPROVED |
| [AL-11](#al-11-meaning-of-the-dates) | Meaning of the dates | Days of the business | APPROVED |
| [AL-12](#al-12-how-the-user-is-named) | How the user is named | By ID | APPROVED |
| [AL-13](#al-13-recording-who-reads-the-log) | Recording who reads the log | No | APPROVED |

### AL-01 Who can view the audit log

| | |
| --- | --- |
| Problem | The log shows what everybody did, and most of the business's data |
| Options | A: whoever has `audit-logs:view`, by default owner and admin. B: only the owner |
| Recommended | A |
| Reason | The permission matrix decided it (OQ-03), and the permission exists |
| Security | Staff cannot read it. An admin sees what the owner did |
| Backend, frontend | `@Permissions(["audit-logs:view"])`. The menu already checks it |
| Status | **ALREADY DECIDED** on 2026-12-24. No approval needed, unless B is wanted |

### AL-02 Which events are visible

| | |
| --- | --- |
| Problem | The log mixes work on documents with changes to members, settings and money |
| Options | A: all events. B: only those of modules that the user may view. C: hide some kinds, such as changes of members |
| Recommended | A |
| Reason | A log with silent gaps misleads whoever checks it. B needs a permission for each of 24 entity types, and makes no difference for owner and admin |
| Security | `audit-logs:view` lets a customized role read about modules that it cannot open. It has to be given with care. Costs stay hidden (AL-06) |
| Backend, frontend | No filter by permission. The description of the permission could say it more clearly |
| Status | **APPROVED** on 2026-12-27 |

### AL-03 Filters

| | |
| --- | --- |
| Problem | Which filters does the first version offer? |
| Options | A: date, user, action, entity type, and entity ID with its type. B: A and a text search. C: only date and user |
| Recommended | A |
| Reason | Every one is reliable with the stored data. A text search would miss most records and read the whole log |
| Security | None can reveal a cost: no filter looks into the values |
| Backend, frontend | One DTO. The screen has no search field |
| Status | **APPROVED** on 2026-12-27 |

### AL-04 Pages

| | |
| --- | --- |
| Problem | The log grows faster than any other list, and new records arrive while somebody reads |
| Options | A: page numbers with a total, 50 per page and at most 100, as in every list. B: a cursor without a total |
| Recommended | A. The screen should start with the last 30 days |
| Reason | Same convention and same components as everywhere, and fast enough at the target size. B is faster only on pages that nobody opens, and needs a new kind of list in the frontend |
| Security | None |
| Backend, frontend | `PageQueryDto`. While new records arrive, a record can appear again on the next page. A period that has ended avoids it |
| Status | **APPROVED** on 2026-12-27 |

### AL-05 Old and new values

| | |
| --- | --- |
| Problem | The values show exactly what changed, and are the most sensitive part |
| Options | A: whoever may view the log sees them, except costs. B: a separate permission. C: never show them |
| Recommended | A |
| Reason | Without them the log only says that something changed. Owner and admin can see the same data in the modules |
| Security | Depends on AL-06 and AL-07. B would be a new permission |
| Backend, frontend | Returned as stored, one record at a time. The screen shows them side by side |
| Status | **APPROVED** on 2026-12-27 |

### AL-06 Hiding costs

| | |
| --- | --- |
| Problem | That costs are hidden without `inventory:view-cost` is decided (AD-27, AD-59). How the log does it is open |
| Options | A: withhold **all** values of every record that can hold a cost or an amount of a supplier. B: remove single fields. C: refuse the whole log without `inventory:view-cost`, as for cash and bank accounts |
| Recommended | A, with a list of what is safe. Everything else, also a type added later, is withheld |
| Reason | B needs a rule for each action, cannot decide for `payment.reverse`, and leaks as soon as somebody adds a field. C is the simplest and also safe, but closes the log to a role that could use most of it |
| Security | Safe by default. The record itself stays visible, without its values |
| Backend, frontend | A small rule with tests. `valuesWithheld` tells the screen. Owner and admin notice nothing |
| Status | **APPROVED** on 2026-12-27 |

The result is the [classification](#classification).

### AL-07 Personal data

| | |
| --- | --- |
| Problem | The log keeps contact details of customers and suppliers, also old ones, and free text |
| Options | A: show them as stored. B: mask phone, email and address |
| Recommended | A |
| Reason | Owner and admin see the same details of every customer. A masked change of a phone number cannot be checked |
| Security | A customized role with `audit-logs:view` but without `customers:view` would see them. Old details cannot be removed from the log. [Data protection obligations](architecture/security-architecture.md#owasp-and-delivery) are not confirmed yet |
| Backend, frontend | None |
| Status | **APPROVED** on 2026-12-27 |

### AL-08 Retention

| | |
| --- | --- |
| Problem | The [retention period](architecture/database-architecture.md#audit-data) is pending. The database never deletes audit records |
| Options | A: keep everything, and decide once the legal period is known. B: delete or archive after a fixed period |
| Recommended | A |
| Reason | [OQ-27](requirements/open-questions.md#oq-27-regulatory-requirements) advises to assume at least eight years, so nothing can be due soon. About 0.8 KB for each record is affordable |
| Security | The application keeps no right to delete. B would need a separate role and process |
| Backend, frontend | None |
| Status | **APPROVED** on 2026-12-27 for this task: nothing is deleted or archived. **OPEN – ACCOUNTANT REVIEW REQUIRED** for the period. This is no approval to keep records forever |

### AL-09 Endpoint for one record

| | |
| --- | --- |
| Problem | Where are the old and new values returned? |
| Options | A: `GET /audit-logs/:id`. B: in the list. C: in the list, if a parameter asks for them |
| Recommended | A |
| Reason | A page with values could reach 10 MB. Hiding costs then happens in one place only |
| Security | The same permission, tenant filter and Row-Level Security. Another business's record gives the same `404` as an unknown one |
| Backend, frontend | One more route. The screen loads the values when a record is opened, which can also be linked |
| Status | **APPROVED** on 2026-12-27 |

### AL-10 Where the code goes

| | |
| --- | --- |
| Problem | A controller in `audit` closes a dependency cycle ([section 7](#7-structure-of-the-code)) |
| Options | A: a new module `audit-logs` that only reads, and depends on `access` and `tenants`. B: in `audit`, importing files of `access` past its interface. C: in the planned module `reporting` |
| Recommended | A |
| Reason | `audit` stays a small writer without dependencies. B breaks the rule for modules and does not solve the time zone. C does not exist yet |
| Security | None. It uses `TenantDatabase` like every business module |
| Backend, frontend | `audit-logs` reads a table of `audit`, which is recorded as an [exception to table ownership](architecture/backend-architecture.md#dependencies), as for AD-37. No effect on the frontend |
| Status | **APPROVED** on 2026-12-27 |

### AL-11 Meaning of the dates

| | |
| --- | --- |
| Problem | Records have an exact time in UTC, while users think in days. In India, 27 December starts at 18:30 UTC on the 26th |
| Options | A: `YYYY-MM-DD` in the time zone of the business. B: exact times, which the client calculates. C: days in UTC |
| Recommended | A |
| Reason | Same meaning as in every list, and the same result on every device. C would put early mornings on the wrong day |
| Security | None |
| Backend, frontend | The API reads the time zone from the settings. `DateRangeFilter` calls the dates `dateFrom` and `dateTo`, so the screen has to rename them ([section 8](#8-frontend)) |
| Status | **APPROVED** on 2026-12-27 |

### AL-12 How the user is named

| | |
| --- | --- |
| Problem | The log stores only the ID of the user |
| Options | A: return `userId`, as all other endpoints do. B: also return the name |
| Recommended | A |
| Reason | The frontend already turns IDs into names, and owner and admin may see the members. B reads two tables without Row-Level Security from a business module |
| Security | A reveals no name to a role without `users:view`. B would |
| Backend, frontend | None. A `null` means that an operator acted. Beyond 100 members, some names would be missing on every screen, not only here |
| Status | **APPROVED** on 2026-12-27 |

### AL-13 Recording who reads the log

| | |
| --- | --- |
| Problem | Should opening the audit log be recorded in it? |
| Options | A: no. B: yes |
| Recommended | A |
| Reason | The log is for changes, and no other view is recorded. B adds a record for every page |
| Security | Nobody can find out later who read it |
| Backend, frontend | None |
| Status | **APPROVED** on 2026-12-27 |

## 10. Known limitations

| Limitation | Handling |
| --- | --- |
| Notes and reasons can contain anything, also a cost that somebody typed | Shown with the values of listed actions. The documents show their current text to users without `inventory:view-cost` as well. The log also keeps text that was corrected and that of deleted drafts, which no document shows any more |
| Some values without a cost are withheld without `inventory:view-cost`, for example `product.update`, `product.activate`, `product.deactivate`, `customer-receipt.create`, `customer-refund.create` and `opening-balance.reverse` | The [classification](#classification) withholds their whole entity type. The page of the record shows its current state |
| The amounts of expenses are shown without `inventory:view-cost` | As in the module `expenses`, which asks only for `expenses:view` |
| `audit-logs:view` shows records of modules that the user may not open (AL-02), and contact details (AL-07) | Give it to a customized role with care |
| Sign-ins and password changes are not in the audit log | [Section 2](#2-what-writes-it) |
| Old details of a person cannot be removed from the log | Data protection obligations are [not confirmed yet](architecture/security-architecture.md#owasp-and-delivery) |
| While new records arrive, a record can appear again on the next page | Choose a period that has ended |
| Actions that are renamed keep the old name in old records | Names must stay as they are |
| Records written in the same millisecond have the same time | The ID gives a stable order, but does not prove which of them was written first |
| The total is counted for every page, which takes longer as the log grows | For filters by user or action, [Performance](#6-performance) names the indexes to add then. They help neither the total of the whole log nor pages far back. Only a period does, so the screen should start with the last 30 days |
| Many slow requests at once make other requests wait, and can make them fail | As for every list. The [general rate limit](architecture/security-architecture.md) is planned |

## 11. Tests

| File | Covers |
| --- | --- |
| [value-visibility.spec.ts](../backend/src/modules/audit-logs/value-visibility.spec.ts) | All 92 actions on their entity types, unknown events, nested costs, secrets |
| [audit-logs.service.spec.ts](../backend/src/modules/audit-logs/audit-logs.service.spec.ts) | The answer for one record, with and without its values, and that no empty page is read |
| [list-audit-logs.dto.spec.ts](../backend/src/modules/audit-logs/dto/list-audit-logs.dto.spec.ts) | Pages and filters |
| [business-date.spec.ts](../backend/src/common/business-date.spec.ts) | The start of a day, also where the clocks change |
| [audit-logs.e2e-spec.ts](../backend/test/e2e/audit-logs.e2e-spec.ts) | Access by role, isolation, filters, pages, days, costs of real sales, purchases and payments, and that reading writes nothing |
