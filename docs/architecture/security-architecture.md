# Security Architecture

Status labels are defined in [System Architecture](system-architecture.md#status-labels). Baseline rules are in [Development rules](../DEVELOPMENT_RULES.md#security-standards).

**Accepted:** backend-enforced authorization, tenant isolation, tenant never trusted from the client, protected secrets, OWASP practices. The authentication and session mechanism is Accepted and implemented (AD-15 to AD-21); [Authentication](authentication.md) describes what exists. **Everything else here is Proposed.**

## Authentication and sessions

| Item | Proposal |
| --- | --- |
| Sign-in | Email or mobile number, and password. MFA is Pending confirmation. Administrators of the platform have a [sign-in of their own](platform-super-admin-security-design.md#authentication) |
| Password hashing | Argon2id, at least 19 MiB memory, 2 iterations, parallelism 1; tune upward on real hardware |
| Password rules | Minimum length, block common passwords, no forced periodic change |
| Access token | Signed JWT, about 15 minutes, held in memory; identifies user, session and tenant |
| Refresh token | Random opaque value in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie scoped to the auth path; only its hash is stored |
| Session record | In PostgreSQL: user, tenant, expiry, revocation. Device metadata is not stored |

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as API
    participant D as PostgreSQL
    B->>A: Sign in
    A->>D: Verify password, create session
    A-->>B: Access token and refresh cookie
    B->>A: API calls with access token
    B->>A: Refresh with cookie
    A->>D: Check hash, rotate token
    A-->>B: New access token and cookie
    Note over A,D: Reuse of a rotated token revokes the session
```

- Each refresh rotates the token. A short grace window avoids signing users out when two tabs refresh at once.
- Sessions end after 7 days without use, and 30 days after sign-in in any case. Sign-out, password change and deactivation end them at once.
- The auth guard checks that the session and membership are still active, so revocation takes effect immediately.
- Password reset and invitation flows need single-use, expiring, hashed tokens. Delivery channel is Pending confirmation.

## Authorization and RBAC

- Permissions are named `resource:action` (for example `sales:cancel`). Roles are sets of permissions; code checks permissions, not role names.
- Every route requires authentication and a declared permission unless explicitly marked public.
- Guards check permissions; services check rules that depend on the record (state, amount limits).
- The roles and what each may do are decided: see the [permission matrix](../requirements/business-requirements.md#permission-matrix).
- Tenant isolation: [Multi-tenancy](multi-tenancy-architecture.md).

## Request hardening

| Area | Proposal |
| --- | --- |
| Input validation | DTO validation, unknown fields rejected, size limits, allow-listed sort and filter fields |
| Injection | Prisma parameterization; no unsafe raw queries |
| XSS | React escaping; no `dangerouslySetInnerHTML` with user data |
| Exports and uploads | Neutralize spreadsheet formulas in CSV; validate uploaded type and size, store outside the web root |
| Rate limiting | Strict limits per account and per IP on sign-in, refresh and reset; general limit elsewhere; counters in Redis. Configure trusted proxy so client IPs are correct |
| CORS | Not needed with a same-origin deployment. If origins differ, an explicit allow-list, never `*` with credentials |
| CSRF | Normal endpoints use the `Authorization` header and are not exposed. Cookie endpoints (refresh, sign-out) require a custom header and check `Origin`, besides `SameSite=Lax` |
| Headers | `helmet` on the API; on the SPA host: Content Security Policy, HSTS, `X-Content-Type-Options`, `frame-ancestors 'none'`, `Referrer-Policy` |
| Errors | No stack traces, SQL or internal details to clients; sign-in failures do not reveal whether an account exists |

## Secrets

- Environment variables validated at startup; the app refuses to start if one is missing or weak.
- No secrets in the repository, images, logs or the frontend bundle.
- Separate values per environment; signing keys must be rotatable.
- Separate database roles for the application and migrations. PostgreSQL and Redis are not publicly reachable; Redis requires authentication.

## Audit logging

Audit sign-in success and failure, permission and user changes, settings changes, and every confirm, cancel, reverse and stock adjustment. Storage rules are in [Database](database-architecture.md#audit-data).

The log can be read, but not changed, through the [audit log API](../audit-log-read-api-scope.md). It needs `audit-logs:view`, and withholds the values of every record that can hold a cost from users without `inventory:view-cost`. A new audited action is withheld from them until it is [classified](../audit-log-read-api-scope.md#classification).

## OWASP and delivery

- Review against the OWASP Top 10 and ASVS before production.
- CI runs dependency vulnerability and secret scanning (tools Pending).
- TLS everywhere; encrypted, access-controlled backups.
- Applicable data-protection obligations for customer data are Pending confirmation.
