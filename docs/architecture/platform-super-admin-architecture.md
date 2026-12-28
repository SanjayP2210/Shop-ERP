# Platform Super Admin: Architecture

**Status: Proposed (2026-12-28). Nothing on this page under "Proposed" exists.** [Requirements](../requirements/platform-super-admin-requirements.md) | [Testing and CI](../platform-super-admin-testing.md) | [Security review](platform-super-admin-security-review.md) | [Security](platform-super-admin-security-design.md) | [Database](platform-super-admin-database-design.md) | [API](platform-super-admin-api-design.md) | [Screens](../frontend/platform-super-admin-ui-design.md) | [Roadmap](../platform-super-admin-implementation-roadmap.md)

## Current implementation

Inspected on `origin/main` at `9a242b8`.

### Authentication

| | |
| --- | --- |
| Exists | Sign-in by email or mobile with a password (Argon2id). HS256 access token of 15 minutes (`sub`, `sid`, `tid`). Rotating refresh token in an `HttpOnly` cookie, only its hash stored, reuse revokes the session. Session checked on every request. Password change. Rate limits on sign-in, refresh, sign-out and password change |
| Where | `backend/src/modules/auth/`, `prisma/schema/auth.prisma`, [Authentication](authentication.md) |
| Missing | Second factor, token audience and issuer, account lockout, password reset endpoint and delivery, creating users, stored sign-in events |
| Reuse | Password hashing and rules, token creation and hashing, refresh rotation logic, origin and CSRF guards, rate limit guard, one-time reset token |
| Change | Set and check issuer, audience and type on business tokens. Add an endpoint to accept an owner invitation, which only creates a credential |

### Authorization

| | |
| --- | --- |
| Exists | Permission codes in code, seeded per business. Roles `BUSINESS_OWNER`, `BUSINESS_ADMIN`, `STAFF`, all owned by a business. Global guards that close a route without a rule. Ownership permissions work only for owners. The frontend hides what the user may not do; the API decides |
| Where | `modules/access/` (catalogue, decorators, guards, seed), `frontend/src/lib/permissions.ts` |
| Missing | Any identity, role or permission outside a business |
| Reuse | The decorator and guard pattern |
| Change | Platform routes need their own guard and rules. The business guards must skip them without treating them as public |

### Multi-tenancy

| | |
| --- | --- |
| Exists | The tenant comes from the session and a verified membership. `TenantDatabase` sets `app.tenant_id` per transaction. Forced RLS and composite foreign keys. The API refuses to run as a privileged database role |
| Where | `database/`, the migrations, [Multi-tenancy](multi-tenancy-architecture.md), `backend/test/tenancy.test.ts` |
| Missing | A platform path across businesses. `businesses`, `users`, `business_memberships` and session tables have no RLS: services are their only barrier |
| Reuse | `withTenant` for provisioning one business |
| Change | A second database role ([ADR-011](../decisions/ADR-011-platform-tenant-data-isolation.md)) |

### Audit logging

| | |
| --- | --- |
| Exists | Append-only `audit_logs` per business, written in the transaction of the change. Read API and screen with `audit-logs:view`. Values withheld from users without cost rights unless the action is classified; secret-looking fields withheld from everyone |
| Where | `modules/audit/`, `modules/audit-logs/`, [scope](../audit-log-read-api-scope.md) |
| Missing | Events without a business, platform actors, stored sign-in events |
| Reuse | `changedValues`, the redaction rules, list and paging conventions, frontend comparison components |
| Change | New platform table; classify new `platform.*` actions ([ADR-009](../decisions/ADR-009-platform-audit-logging.md)) |

### Business management

| | |
| --- | --- |
| Exists | Profile, settings and deactivation of the selected business. Members: an owner or admin adds a registered user. Status `ACTIVE` or `INACTIVE` |
| Where | `modules/tenants/`, `modules/access/`, [Business management](business-management.md) |
| Missing | Creating businesses, users or owners; listing businesses; suspension |
| Reuse | Seed logic for roles, payment methods, accounts and expense categories; member rules; `AccessService.changeBusiness` locking |
| Change | Seeds work on every business and run as the schema owner: they need a single-business form. Status needs `SUSPENDED` ([ADR-012](../decisions/ADR-012-business-lifecycle-and-owner-provisioning.md)) |

### Operator commands and bootstrap

| | |
| --- | --- |
| Exists | `npm run business:reactivate`, `npm run db:seed`, `deploy/staging/staging.sh`, and SQL in the [runbook](../deployment/staging-runbook.md#first-business-and-owner) for the first business and owner |
| Missing | Any platform bootstrap or recovery command |
| Reuse | The script style and the audited reason |
| Change | The `api` image has no `scripts/` or `tsx`: commands run from the `migrate` image, which is given no `DATABASE_URL` today |

### Infrastructure

React 19, Vite, Tailwind CSS with shadcn/ui components, NestJS, Prisma, PostgreSQL and Docker are in use. **Redis, BullMQ and GitHub Actions are decided (AD-06, CI/CD) but not present**: there is no queue, no worker and no workflow file. Staging is one VM running Caddy, one API instance and PostgreSQL.

## Proposed architecture

```mermaid
flowchart LR
    subgraph hosts[Caddy]
      BH[Business host]
      PH[Platform host]
    end
    BH --> BP[Business Portal]
    PH --> PP[Platform Portal]
    BP -->|/api/v1| BG
    PP -->|/api/v1/platform| PG
    subgraph API[One NestJS application]
      BG[Business guards] --> BM[Business modules]
      PG[Platform guards] --> PM[platform module]
    end
    BM -->|role shop_erp_app, RLS| DB[(PostgreSQL)]
    PM -->|role shop_erp_platform| DB
```

- One modular monolith, one database. No new service.
- A `platform` module with its own controllers, guards, sessions and database connection. It reuses the pure helpers of `auth` through that module's exports.
- Platform identity, tokens and permissions are separate ([ADR-005](../decisions/ADR-005-platform-identity.md), [006](../decisions/ADR-006-platform-authentication.md), [007](../decisions/ADR-007-platform-authorization.md)).
- The platform manages the registry and identities. It has no database right on business records.
- Creating a business is one platform transaction that sets the new tenant for the tenant-owned configuration rows.
- Once an owner has activated a business, owner management gives the platform no way into it ([ADR-012](../decisions/ADR-012-business-lifecycle-and-owner-provisioning.md)).
- Support access, in Phase 2, is the only way to business records, and reads them with the tenant role inside a read-only transaction ([ADR-010](../decisions/ADR-010-support-access.md)).
- The portal is a second Vite entry in `frontend/`, sharing components, with its own routes, session and navigation.

### Module boundaries

| Module | Owns | Uses |
| --- | --- | --- |
| `platform` (new) | Platform identity, sessions, platform audit, owner invitations, later support grants | `auth` helpers, `tenants` (lifecycle, provisioning), `access` (users, memberships, role seed), `settings`, `cash-bank`, `expenses` (their defaults), `audit` |
| `tenants` (changed) | `businesses`, including suspension and creation | |

Owners of tables stay as they are. **The existing services cannot serve a platform caller as written**, so their modules gain variants that take the business, actor and transaction explicitly:

| Today | Why it does not fit | Needed |
| --- | --- | --- |
| `AuditService.record` | Takes business and user from the request and requires both | A method with an explicit business and no user |
| `AccessService.changeBusiness` | Requires the caller's membership in an `ACTIVE` business | A business row lock without a membership check |
| Seeds of roles and defaults | Cover every business, as schema owner | A form for one business |

`TenantDatabase` also requires a user: the support guard of Phase 2 supplies the administrator's ID as that user.

### What the platform design costs

| Advantage | Disadvantage |
| --- | --- |
| A business flaw does not easily become a platform flaw, and the reverse | More code and tests than a flag on `users` |
| The platform connection cannot read business records directly | A second role and connection to provision, also on the existing staging VM |
| Nothing changes for shop users except the token audience | A second host name and frontend entry |

## Existing accounts

No existing user, role or membership is changed. A platform administrator is a new record in a new table, also when it uses the email address of a business owner.

## Open decisions

Each needs the maintainer's approval before the task that depends on it. Recommendations are not decisions.

| ID | Question | Recommendation | Needed by |
| --- | --- | --- | --- |
| OD-01 | Own host name for the Platform Portal, or a path on the business host? | Own host name | R-B |
| OD-02 | Who approves support access? | An owner of the business; no emergency override | R-I |
| OD-03 | How do invitations reach owners? Email needs approval, because messaging is [out of scope](../requirements/business-requirements.md#out-of-scope), and a provider and sending domain | Approve email before production. Allow manual links only in staging with synthetic data | R-E |
| OD-04 | `SUSPENDED` as a status value, or separate columns? | Status value with its own enum | R-A |
| OD-05 | Separate database roles for the platform? | Yes | R-A |
| OD-06 | Second factor: TOTP now, security keys later? | TOTP, mandatory | R-B |
| OD-07 | How is an activated business recovered when no owner can sign in? | Not from the portal in the MVP; a reviewed manual procedure | Production |
| OD-08 | Retention of platform audit records, storing IP addresses, and tamper evidence beyond backups | Keep all until a period is set; store IPs after legal advice | R-A |
| OD-09 | Session lifetimes | 10 minute token, 30 minutes idle, 8 hours | R-B |
| OD-10 | Is support access needed in the first release? | No: Phase 2 | Planning |
| OD-11 | What does an owner see about the operator who acted? | "Platform operator", reason and time | R-E |
| OD-12 | Restrict the platform host to known IP addresses? | Yes, where addresses are fixed | R-L1 |
| OD-13 | May the platform deactivate a business, besides suspending it? | No: suspension covers it | R-E |
| OD-14 | Who may run recovery on the server, and who is told? | A named person, with a second one informed | R-C |
| OD-15 | Is a two-person rule wanted for administrator changes? | Not with fewer than three administrators | R-G |

## Risks

| Risk | Mitigation | Remains |
| --- | --- | --- |
| A platform account is taken over | Second factor, short sessions, step-up, audit, separate host | Phishing of TOTP codes |
| Administrator takes an owner account through a manual link | Off by default; only before first activation, when there is no data; audit in both logs | They could set the password and pass it on (OD-03) |
| Administrator takes a colleague's new or reset account through its link | Audit records who issued it | Spoilt attribution until email exists |
| Compromised API process | Restricted database roles, container limits | It holds both connections and can do what either can |
| Direct database or server access | Outside the application: limit who has it | Not prevented by this design |
| A missed guard on a new route | Fail-closed guards and route inventory tests | There is [no CI](../platform-super-admin-testing.md#ci-today) yet |
| Provisioning on the existing staging VM breaks its checks | Update `staging.sh` with the migration, rehearse a restore | Manual role creation step |
