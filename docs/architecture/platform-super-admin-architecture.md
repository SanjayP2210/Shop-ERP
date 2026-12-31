# Platform Super Admin: Architecture

**Status: ADR-005, 009, 011 and 012 [approved](#decided) (2026-12-28); the rest is proposed. Of the "Proposed architecture" only the database foundation (R-A) exists.** [Requirements](../requirements/platform-super-admin-requirements.md) | [Testing and CI](../platform-super-admin-testing.md) | [Security review](platform-super-admin-security-review.md) | [Security](platform-super-admin-security-design.md) | [Database](platform-super-admin-database-design.md) | [API](platform-super-admin-api-design.md) | [Screens](../frontend/platform-super-admin-ui-design.md) | [Roadmap](../platform-super-admin-implementation-roadmap.md)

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
| Reuse | The pattern of `withTenant` for one business. Not the function itself on the business connection, which would pass no platform guard ([NF-04](platform-super-admin-security-review.md#risk-register)) |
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

React 19, Vite, Tailwind CSS with shadcn/ui components, NestJS, Prisma, PostgreSQL and Docker are in use. **Redis and BullMQ are decided (AD-06) but not present**: there is no queue and no worker. [GitHub Actions](../ci-cd/github-actions-ci.md) checks every pull request and deploys nothing. Staging is one VM running Caddy, one API instance and PostgreSQL.

## Proposed architecture

The diagram shows one application. Whether the platform runs in it or as its own process is [open](#deferred-od-16).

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

- One modular monolith, one database. Whether it runs as one process or two is [OD-16](#deferred-od-16).
- A `platform` module with its own controllers, guards, sessions and database connection. It reuses the pure helpers of `auth` through that module's exports.
- Platform identity, tokens and permissions are separate ([ADR-005](../decisions/ADR-005-platform-identity.md), [006](../decisions/ADR-006-platform-authentication.md), [007](../decisions/ADR-007-platform-authorization.md)).
- The platform manages the registry and identities. It has no database right on business records.
- Creating a business is one platform transaction that sets the new tenant for the tenant-owned configuration rows.
- Once an owner has activated a business, owner management is designed to give the platform role and API no way into it ([ADR-012](../decisions/ADR-012-business-lifecycle-and-owner-provisioning.md)).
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

Each needs the maintainer's approval before the task that depends on it. Recommendations are not decisions. OD-04, 05, 08 and 18 are [decided](#decided), and OD-03 in part.

| ID | Question | Recommendation | Needed by |
| --- | --- | --- | --- |
| OD-01 | Own host name for the Platform Portal, or a path on the business host? | Own host name | R-B |
| OD-02 | Who approves support access? | An owner of the business; no emergency override | R-I |
| OD-03 | Invitations go by email ([decided](#decided)). Which email provider and delivery architecture? Messaging is [out of scope](../requirements/business-requirements.md#out-of-scope) today | Approve both before production ([trade-offs](#trade-offs-of-the-larger-decisions)). Manual links are for tests only | R-E |
| OD-06 | Second factor: TOTP now, security keys later? | TOTP, mandatory | R-B |
| OD-07 | How is an activated business recovered when all owners are locked out? | Not from the portal in the MVP; a written, two-person server procedure | Production |
| OD-09 | Session lifetimes | 10 minute token, 30 minutes idle, 8 hours | R-B |
| OD-10 | Is support access needed in the first release? | No: Phase 2 | Planning |
| OD-11 | What does an owner see about the operator who acted? | "Platform operator", reason and time | R-E |
| OD-12 | Restrict the platform host to known IP addresses? | Yes, where addresses are fixed | R-L1 |
| OD-13 | May the platform deactivate a business, besides suspending it? | No: suspension covers it | R-E |
| OD-14 | Who may run recovery on the server, and who is told? | A named person, with a second one informed | R-C |
| OD-15 | Do sensitive administrator operations need a second person's approval? | Notify all administrators now; require approval once there are three | R-G |
| OD-16 | One API process with two database connections, or a separate platform process? | **Deferred** by the maintainer on 2026-12-28: neither is selected. R-A creates and tests the role and grants, and opens no runtime connection ([wording](#deferred-od-16)) | R-B. Does not block R-A |
| OD-17 | Are claim-code invitations accepted for owners without email? | Not for the MVP; revisit if real owners lack email | R-E |
| OD-19 | How are the reactivation time of a business and the membership time stored ([controls 2 and 3](platform-super-admin-security-design.md#controls))? Their behaviour is decided | A separate value for the reactivation, which leaves OD-18 as worded, and one value on the membership. Validate in PostgreSQL first | R-E |

### Decided

Approved by the maintainer on 2026-12-28, and OD-03 on 2026-12-31.

| ID | Status | Decision |
| --- | --- | --- |
| OD-03 | **Decided in part** | Invitations reach owners by email. The provider and the delivery architecture stay open. This does not decide password reset by email |
| OD-04 | **Resolved** | One status enum: `ACTIVE`, `INACTIVE`, `SUSPENDED` ([ADR-012](../decisions/ADR-012-business-lifecycle-and-owner-provisioning.md#approval)) |
| OD-05 | **Resolved** | Separate database roles, credentials and connections ([ADR-011](../decisions/ADR-011-platform-tenant-data-isolation.md#approval)) |
| OD-08 | **Approved with conditions** | Append-only and protected; nothing deleted automatically in R-A. The retention period and IP address collection are deferred to review ([ADR-009](../decisions/ADR-009-platform-audit-logging.md#approval)) |
| OD-18 | **Approved** | A business-level `sessions_valid_after` time, set atomically with a suspension, permanently invalidates sessions created before it, for that business only. Reactivation does not reset it ([rules](platform-super-admin-security-design.md#ending-business-access-of-existing-sessions)). Built in R-E, with a migration |
| NF-06 scope | **Approved** | The same applies when an owner closes the business, and per membership when a member is disabled. A session opened during a suspension does not work after reactivation. Always for that business only ([controls](platform-super-admin-security-design.md#controls)). Storage: OD-19 |

The maintainer also approved ADR-005, 009, 011 and 012. ADR-006, 007, 008 and 010 are still proposed.

### Deferred: OD-16

R-A may create and validate the separate platform PostgreSQL role and grants. It must not establish a production or runtime platform database connection inside the NestJS application. The platform connection is limited to controlled tests and database validation.

The runtime architecture stays open: **(A)** a separate platform service or process, or **(B)** a separate platform connection in the existing NestJS process. Neither is selected. Where this design draws one application or names the `platform` module's connection, it shows option B as an illustration, not a decision.

### Trade-offs of the larger decisions

| Decision | One choice | The other |
| --- | --- | --- |
| OD-16 Process | One process: least to run and deploy. A code-execution fault in a public business route also exposes the platform connection, signing key and MFA key | Separate service: contains that fault. One more service, health check, secret file and memory on a 4 GB VM. Phase 2 support access would still need the business role |
| OD-03 Email | Own SMTP through a provider, sent after commit from the API: simple, but needs outbound access for a service that has none today | A separate sender with a queue: keeps the API closed, needs a worker that does not exist, and must not store tokens in plain text |
| OD-17 Claim codes | Serve owners without email, no credential held by the administrator | A new public page and binding step to secure, open to social engineering |
| OD-14 Recovery | One named server operator: fast | Two people: slower, but no silent takeover |
| OD-15 Two-person rule | None: works with one or two administrators, so one stolen session is enough to add or disable others | Required: stops that, and can block all changes when a second person is away |
| OD-07 Lockout of all owners | No procedure: nothing to abuse, the business may be stuck | Server procedure with identity evidence and two people: recoverable, and a way in that must be governed |


## Risks

| Risk | Mitigation | Remains |
| --- | --- | --- |
| A platform account is taken over | Second factor, short sessions, step-up, audit, separate host | Phishing of TOTP codes |
| Administrator takes an owner account through a link | Manual links refused outside test environments; email sends the link to the owner | The administrator chooses the address |
| Administrator takes a colleague's new or reset account through its link | Audit records who issued it | Spoilt attribution until email exists |
| Compromised API process | Restricted database roles, container limits | It can do what each connection it holds can. Whether that includes the platform's is OD-16 |
| Direct database or server access | Outside the application: limit who has it | Not prevented by this design |
| A missed guard on a new route | Fail-closed guards and route inventory tests | Those tests come with R-B; [CI](../platform-super-admin-testing.md#ci-today) then runs them |
| Provisioning on the existing staging VM breaks its checks | Update `staging.sh` with the migration, rehearse a restore | Manual role creation step |
