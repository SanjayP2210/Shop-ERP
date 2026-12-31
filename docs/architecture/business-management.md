# Business Management

What Task 4 implemented: the profile, settings and status of a business, and its members. Signing in, selecting a business, roles and permissions are in [Authentication](authentication.md).

| Module | Owns | Provides |
| --- | --- | --- |
| `tenants` | `businesses`, `business_bank_details`, `business_qr_images` | Profile, settings and deactivation of the selected business, and the command that reactivates one |
| `access` | Users, memberships, roles | Members of the selected business |
| `audit` | `audit_logs` | `AuditService.record`, for every module |

## Endpoints

All under `/api/v1/business`. **"The business" is always the one selected in the session.** No endpoint takes a business ID, so there is none to manipulate. To work in another business, call [`select-business`](authentication.md#businesses-and-tenant-context). `GET /auth/me` lists the businesses of a user.

| Endpoint | Permission | Body | `data` |
| --- | --- | --- | --- |
| `GET /` | `business:view` | | Profile |
| `PATCH /` | `business:update` | Any of `name`, `ownerName`, `gstin`, `isCompositionTaxpayer`, `pan`, `drugLicenceNumbers`, `stateCode`, `email`, `phone`, `address` | Profile |
| `/bank-details` and `/bank-details/qr-image` | `business:view`, `business:update` | [Bank details and QR code](../modules/business-profile-and-invoice.md#bank-details-and-qr-code) | |
| `GET /settings` | `settings:view` | | `timezone`, `currency`, `salesPricesIncludeTax` |
| `PATCH /settings` | `settings:update` | `timezone`, [`salesPricesIncludeTax`](../modules/sales-dispatch-management.md#prices-and-tax), each optional | `timezone`, `currency`, `salesPricesIncludeTax` |
| `POST /deactivate` | `business:deactivate` | None. Any field is rejected | `null` |
| `GET /members?page=1&pageSize=50` | `users:view` | | Members by name, with `page`, `pageSize` (at most 100) and `total` in `meta` |
| `GET /members/:id` | `users:view` | | Member |
| `POST /members` | `users:create` | `emailOrPhone`, `role` | Member (`201`) |
| `PATCH /members/:id` | `users:update` | `role` | Member |
| `POST /members/:id/activate` | `users:update` | | Member |
| `POST /members/:id/deactivate` | `users:deactivate` | | Member |

By default owners and admins have these permissions, except that only owners have `business:deactivate`. Staff have none of them.

- In `PATCH /`, a field left out stays as it is, and `null` clears it. The name cannot be cleared. Control characters are rejected, except line breaks and tabs in the address.
- `role` is the code of an active role of the business, for example `STAFF`. `:id` is the ID of the membership, not of the user.
- **Profile** has `id`, `code`, `name`, `ownerName`, `gstin`, `isCompositionTaxpayer`, `pan`, `drugLicenceNumbers`, `stateCode`, `email`, `phone`, `address`, `status`, `createdAt` and `updatedAt`.

A **member**:

```json
{
  "id": "0197f6a0-0000-7000-8000-000000000003",
  "status": "ACTIVE",
  "role": { "code": "STAFF", "name": "Staff" },
  "user": {
    "id": "0197f6a0-0000-7000-8000-000000000001",
    "name": "Demo Staff",
    "email": "staff@example.test",
    "phone": null,
    "status": "ACTIVE"
  },
  "createdAt": "2026-12-24T10:00:00.000Z",
  "updatedAt": "2026-12-24T10:00:00.000Z"
}
```

Besides the [errors of every business route](authentication.md#endpoints):

| Status and code | Meaning |
| --- | --- |
| `400 ROLE_NOT_AVAILABLE` | The business has no active role with this code |
| `403 OWN_MEMBERSHIP` | Nobody changes their own role or status |
| `404 MEMBER_NOT_FOUND` | No such member in this business. The same for a member of another business |
| `404 USER_NOT_FOUND` | No active user has this email or number, or the user [belongs only to other businesses](#adding-members) |
| `409 MEMBER_EXISTS` | Already a member. If deactivated, activate the membership instead |
| `409 LAST_OWNER` | The business would have no active owner left. A backstop that the rules below should make unreachable |
| `429 TOO_MANY_REQUESTS` | `POST /members`: more than 10 attempts by a user in 15 minutes |

## Rules for members

- **Owners.** Giving someone the owner role, or changing, activating or deactivating an owner, also needs `ownership:manage-owners`, which [works only for owners](authentication.md#roles-and-permissions-data).
- **Handing over ownership.** An owner makes another member an owner, who may then change the first one's role. No single request does both, and `ownership:transfer` is not used yet.
- **Last owner.** At least one active owner always remains: only an owner can change an owner, and nobody their own membership.
- **Simultaneous changes.** Changes of a business and its members go through `AccessService.changeBusiness`, which locks the business row and then verifies the acting user's membership, role and business again. Of two owners who remove each other, the second gets `403`. A change that waited for the deactivation of the business is refused too.
- **Effect.** A change applies to the member's next request. Deactivating ends access to this business only; the account and other memberships stay.
- **History.** Memberships are never deleted, because records refer to them as the acting user.

### Adding members

An owner or admin adds a registered user directly, without an invitation. This was approved for the first release with a single business (AD-23). The audit log records who added whom.

**Only users without a membership in another business can be added.** Anybody else gets the same answer as an unknown person, also after leaving the other business. So a business never learns who has an account elsewhere, or their name and contact details. What remains visible is whether an account *without* any business exists, limited to 10 attempts by a user in 15 minutes.

Sharing a user between unrelated businesses needs an invitation that the person accepts. It can be added without changing what exists: a table of invitations with a hashed, expiring token, and acceptance by the signed-in user, which then creates the membership. An operator can still create a second membership in the database.

## Business status

A business is `ACTIVE` or `INACTIVE`. An inactive one cannot be selected, and all its routes return `403 BUSINESS_NOT_SELECTED` at once, for owners too. Its data stays.

A user interface should ask for confirmation before deactivating.

### Reactivation

An operator with access to the server reactivates a business that its owner closed, at the owner's request. A business that the platform suspended is refused: only the platform lifts that. No endpoint does it, so no user of the application can, whatever their role:

```bash
npm run business:reactivate -- <business code> "<who asked for it, and why>"
```

- Everybody has the access they had before, at once. Open sessions continue.
- The reason is required. It is saved in the audit log, whose user stays empty because no user of the application acted. **The operator must check that the request really comes from an owner.**
- An unknown code fails. An active business stays as it is, without an audit record.
- Do not change `businesses.status` with SQL: that leaves no audit record.

It uses `DATABASE_URL`, the restricted role of the application, so Row-Level Security applies and the role gains no right it did not have. It sets the tenant of the business that the operator named, never of a request.

**Why this way** (AD-24):

| Option | Assessment |
| --- | --- |
| Operator command | **Chosen.** No new endpoint and no exception to the rule that an inactive business has no tenant context. The owner depends on the operator |
| Endpoint for the owner | More convenient. But it needs access to an inactive business by a `businessId` in the request, and an owner could undo a deactivation made by the operator. Consider it once `SUSPENDED` separates the two |
| Platform administration (Super Admin) | The right place in the long run. Not designed, and too large for this |
| Manual SQL | No audit record, and easy to get wrong |

**Impact:** the schema, permissions and endpoints do not change. Platform administration can call the same function, `reactivateBusiness`, later.

## Tenant isolation

`businesses` and `business_memberships` have no [Row-Level Security](multi-tenancy-architecture.md#data-ownership), because they are read before the tenant is known. For them the services are the only barrier:

- `TenantsService` and `MembersService` take the tenant from the verified request context. No method accepts one.
- Every query on memberships filters by it, including those by ID.
- Changes, and everything that reads roles, run in `DatabaseService.withTenant`, so Row-Level Security applies to `roles` and `audit_logs`.

## Audit trail

`AuditService.record(tx, entry)` writes to `audit_logs` in the transaction of the change, so neither exists without the other. Business, user and request ID come from the request context; only [reactivation](#reactivation) has none and writes its record itself. `before` and `after` hold only what changed. A request that changes nothing is not recorded.

| Action | Entity type |
| --- | --- |
| `business.update`, `business.update-settings`, `business.update-bank-details`, `business.update-qr-image`, `business.remove-qr-image`, `business.deactivate`, `business.reactivate` | `business` |
| `member.add`, `member.change-role`, `member.activate`, `member.deactivate` | `business_membership` |

The application's database role can only add and read records, and only those of the current business. It is read through the [audit log API](../audit-log-read-api-scope.md), which needs `audit-logs:view`.

## Not implemented

| What | Needs |
| --- | --- |
| Inviting people without an account, and creating users | A way to deliver a first password or invitation (email or SMS) |
| Creating businesses, reactivating them through the API, `SUSPENDED` status | Platform administration, which is not designed |
| Endpoints for financial years and document numbering | An addition to the `settings` module. It [creates the current year and numbers documents](purchase-management.md#dates-and-financial-years) already |
| Changing the currency | A rule for existing amounts. It is read-only |
| Ownership-level settings | [Which settings these are](../requirements/open-questions.md#oq-03-staff-permissions) |
| Legal name, contact person, city, country and postal code | Approved requirements. The schema has one address field and the state code |

One limit to know: the first two digits of `gstin` are not compared with `stateCode`, because special registrations may differ. The accountant should confirm ([OQ-05](../requirements/open-questions.md#oq-05-gst-registration-and-tax-treatment)).
