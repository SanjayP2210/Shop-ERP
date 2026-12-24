# Business Management

What Task 4 implemented: the profile, settings and status of a business, and its members. Signing in, selecting a business, roles and permissions are in [Authentication](authentication.md).

| Module | Owns | Provides |
| --- | --- | --- |
| `tenants` | `businesses` | Profile, settings and deactivation of the selected business |
| `access` | Users, memberships, roles | Members of the selected business |
| `audit` | `audit_logs` | `AuditService.record`, for every module |

## Endpoints

All under `/api/v1/business`. **"The business" is always the one selected in the session.** No endpoint takes a business ID, so there is none to manipulate. To work in another business, call [`select-business`](authentication.md#businesses-and-tenant-context). `GET /auth/me` lists the businesses of a user.

| Endpoint | Permission | Body | `data` |
| --- | --- | --- | --- |
| `GET /` | `business:view` | | Profile |
| `PATCH /` | `business:update` | Any of `name`, `gstin`, `stateCode`, `email`, `phone`, `address` | Profile |
| `GET /settings` | `settings:view` | | `timezone`, `currency` |
| `PATCH /settings` | `settings:update` | `timezone` | `timezone`, `currency` |
| `POST /deactivate` | `business:deactivate` | | `null` |
| `GET /members?page=1&pageSize=50` | `users:view` | | Members by name, with `page`, `pageSize` (at most 100) and `total` in `meta` |
| `GET /members/:id` | `users:view` | | Member |
| `POST /members` | `users:create` | `emailOrPhone`, `role` | Member (`201`) |
| `PATCH /members/:id` | `users:update` | `role` | Member |
| `POST /members/:id/activate` | `users:update` | | Member |
| `POST /members/:id/deactivate` | `users:deactivate` | | Member |

By default owners and admins have these permissions, except that only owners have `business:deactivate`. Staff have none of them.

- In `PATCH /`, a field left out stays as it is, and `null` clears it. The name cannot be cleared.
- `role` is the code of an active role of the business, for example `STAFF`. `:id` is the ID of the membership, not of the user.
- **Profile** has `id`, `code`, `name`, `gstin`, `stateCode`, `email`, `phone`, `address`, `status`, `createdAt` and `updatedAt`.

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
| `404 USER_NOT_FOUND` | No active user has this email or number |
| `409 MEMBER_EXISTS` | Already a member. If deactivated, activate the membership instead |
| `409 LAST_OWNER` | The business would have no active owner left |
| `429 TOO_MANY_REQUESTS` | `POST /members`: more than 10 attempts by a user in 15 minutes |

## Rules for members

- **Owners.** Giving someone the owner role, or changing, activating or deactivating an owner, also needs `ownership:manage-owners`, which [works only for owners](authentication.md#roles-and-permissions-data).
- **Handing over ownership.** An owner makes another member an owner, who may then change the first one's role. No single request does both, and `ownership:transfer` is not used yet.
- **Last owner.** At least one active owner always remains. Changes of members lock the business row, so two owners cannot remove each other at the same time.
- **Effect.** A change applies to the member's next request. Deactivating ends access to this business only; the account and other memberships stay.
- **History.** Memberships are never deleted, because records refer to them as the acting user.

## Business status

A business is `ACTIVE` or `INACTIVE`. An inactive one cannot be selected, and all its routes return `403 BUSINESS_NOT_SELECTED` at once, for owners too. Its data stays.

**The API cannot reactivate a business**, because nobody can work in it any more. An operator sets `businesses.status` back to `ACTIVE` in the database. A user interface should ask for confirmation before deactivating.

## Tenant isolation

`businesses` and `business_memberships` have no [Row-Level Security](multi-tenancy-architecture.md#data-ownership), because they are read before the tenant is known. For them the services are the only barrier:

- `TenantsService` and `MembersService` take the tenant from the verified request context. No method accepts one.
- Every query on memberships filters by it, including those by ID.
- Changes, and everything that reads roles, run in `DatabaseService.withTenant`, so Row-Level Security applies to `roles` and `audit_logs`.

## Audit trail

`AuditService.record(tx, entry)` writes to `audit_logs` in the transaction of the change, so neither exists without the other. Business, user and request ID come from the request context. `before` and `after` hold only what changed. A request that changes nothing is not recorded.

| Action | Entity type |
| --- | --- |
| `business.update`, `business.update-settings`, `business.deactivate` | `business` |
| `member.add`, `member.change-role`, `member.activate`, `member.deactivate` | `business_membership` |

There is no endpoint to read the trail yet.

## Not implemented

| What | Needs |
| --- | --- |
| Inviting people without an account, and creating users | A way to deliver a first password or invitation (email or SMS) |
| Creating and reactivating businesses, `SUSPENDED` status | Platform administration, which is not designed |
| Financial years, document numbering, payment methods | The `settings` module, [OQ-08](../requirements/open-questions.md#oq-08-document-numbering) and [OQ-09](../requirements/open-questions.md#oq-09-financial-year-and-backdating) |
| Changing the currency | A rule for existing amounts. It is read-only |
| Ownership-level settings | [Which settings these are](../requirements/open-questions.md#oq-03-staff-permissions) |
| Legal name, contact person, city, country and postal code | Approved requirements. The schema has one address field and the state code |

Two limits to know:

- Adding a member takes effect without that person's consent, and shows their name, email and number to the business. An invitation should replace this before unrelated businesses share an installation.
- The first two digits of `gstin` are not compared with `stateCode`, because special registrations may differ. The accountant should confirm ([OQ-05](../requirements/open-questions.md#oq-05-gst-registration-and-tax-treatment)).
