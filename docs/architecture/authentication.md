# Authentication and Authorization

What Tasks 3 and 3.1 implemented. The threat model and the parts not built yet are in [Security architecture](security-architecture.md), settings in [Backend environment](backend-environment.md).

| Question | Module | Answer |
| --- | --- | --- |
| Who is it? | `auth` | Passwords, sessions, tokens, `JwtAuthGuard` |
| What may they do? | `access` | Memberships, roles, permissions, `RolesGuard`, `PermissionsGuard` |

The profile and members of a business are in [Business management](business-management.md). There is no way to create users or businesses through the API yet. The [frontend](../../frontend/README.md#sign-in-and-permissions) has the screens for sign-in and for choosing a business. The [backend README](../../backend/README.md#first-user) shows how to create a user for local development.

## Tokens and sessions

| | Access token | Refresh token |
| --- | --- | --- |
| Form | JWT, HS256 | 256 random bits |
| Lifetime | 15 minutes | Works once, within 7 days and while the session lasts |
| Client keeps it in | Memory | `HttpOnly`, `SameSite=Lax` cookie `shop_erp_refresh`, limited to `/api/v1/auth`, `Secure` in production |
| Server stores | Nothing | SHA-256 hash in `refresh_tokens` |
| Contains | User (`sub`), session (`sid`), selected business (`tid`) | Nothing |

A row in `sessions` represents one sign-in. **Every authenticated request checks that the session is open and the user is active**, so signing out, changing the password or disabling a user takes effect immediately, not when the access token expires.

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant D as PostgreSQL
    C->>A: POST /auth/login
    A->>D: Verify password, open session, store token hash
    A-->>C: Access token, refresh cookie 1
    C->>A: API calls with the access token
    A->>D: Session open? Membership active? Permissions?
    C->>A: POST /auth/refresh with cookie 1
    A->>D: Mark token 1 used, store token 2
    A-->>C: New access token, refresh cookie 2
```

**Rotation.** Each refresh token works once. Using one again has two outcomes:

| When | Result | Reason |
| --- | --- | --- |
| Within 10 seconds of its exchange | `409 REFRESH_CONFLICT`, session continues | Two tabs refreshed at the same time. The browser already has, or is about to receive, the next cookie |
| Later | `401 SESSION_ENDED`, session revoked | The token was copied, and it is unknown whose copy is the thief's |

A used token never returns new tokens. Of several simultaneous requests, exactly one succeeds.

**Expiry.** The server ends a session at whichever comes first, and then neither token works:

| Limit | Default | Column of `sessions` | Setting |
| --- | --- | --- | --- |
| Inactivity | 7 days after sign-in or the last refresh | `idle_expires_at`, moved forward by each refresh | `JWT_REFRESH_EXPIRES_IN` |
| Absolute | 30 days after sign-in | `expires_at`, never changed | `SESSION_ABSOLUTE_EXPIRES_IN` |

Refreshing counts as activity, single API calls do not. A client in use refreshes at least every 15 minutes, so this makes no practical difference and saves a write on every request. The cookie expires together with the session. Sessions that ended this way more than a day ago are deleted at the user's next sign-in.

**Revocation.** Signing out ends the session at once. Changing the password ends all the user's other sessions, and resetting it ends all of them.

**Changing the signing secret** ends no session: access tokens become invalid and clients refresh.

### Rules for clients

- Call the API on the same origin. The sign-in, refresh and sign-out endpoints reject other origins, and CORS never allows credentials.
- In development, proxy `/api` through Vite with `{ target: "http://localhost:3000", changeOrigin: false }`. The short form with only a URL changes the `Host` header, and the origin check then refuses sign-in.
- Send `X-CSRF-Protection: 1` with `refresh` and `logout`. Sending it with every request is fine.
- The browser stores and sends the cookie by itself: the default `credentials: "same-origin"` of `fetch` is enough, and scripts cannot read the cookie. Keep the access token in memory and send it as `Authorization: Bearer`.
- After a page reload, call `refresh` to get an access token.
- On `401`, refresh once and repeat the request. If the refresh also returns `401`, go to sign-in.
- On `409 REFRESH_CONFLICT`, wait briefly and refresh again.
- After a refresh, compare `activeBusinessId` with the business on screen before repeating a request. Tabs share a session, so another tab may have switched the business.

## Passwords

- Argon2id through `@node-rs/argon2`: 19 MiB, 2 iterations, parallelism 1, and a random salt per password. The package ships prebuilt binaries, so it needs no compiler.
- The hash is in `user_credentials`, not in `users`, so loading a user never loads it. A user without a row there cannot sign in.
- New passwords have 12 to 128 characters. Common ones, and ones containing the user's email name or mobile number, are refused. There are no composition rules and no forced change.

**Reset.** `PasswordResetService` can issue and redeem tokens: single use, 30 minutes, stored as a hash, one per user. **No endpoint uses it, because there is no channel to deliver the token.** When email or SMS is available, add:

1. `POST /auth/forgot-password`: call `issue`, and send the token only to the address on the account. Always give the same answer, before sending, so that neither the content nor the time reveals whether the account exists. Use `RateLimitGuard`.
2. `POST /auth/reset-password`: call `redeem`, which also ends every session of the user. Use `RateLimitGuard`.

## Authorization

Guards run on every route in this order:

1. `JwtAuthGuard` verifies the access token and session. It then loads the membership in the selected business, and fills the request context.
2. `RolesGuard` and `PermissionsGuard` compare that with what the route declares.

Roles and permissions are read from the database on each request and never taken from the token or the client, so a change applies to the next request.

| Decorator | Admits |
| --- | --- |
| `@Permissions(["sales:cancel"])` | Users whose role in the selected business has **every** listed permission. The normal choice |
| `@AnyPermission(["products:update", "products:update-prices"])` | Users with **at least one** of the listed permissions. For a route where the request decides which is needed; the service checks that |
| `@Roles(["BUSINESS_OWNER"])` | Users with **one of** the listed roles. Avoid it: ownership, too, has permissions |
| `@AuthenticatedOnly()` | Any signed-in user, even without a selected business |
| `@Public()` | Everyone |

**A route without any of these is closed** to everybody, and the attempt is logged as an error. A decorator on a handler replaces the same decorator on its controller. Different decorators on one route, such as `@Roles` and `@Permissions`, must all be satisfied.

```ts
@Controller("sales")
export class SalesController {
  @Permissions(["sales:cancel"])
  @Post(":id/cancel")
  cancel(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) { ... }
}
```

### Roles and permissions data

The initial role codes are `BUSINESS_OWNER`, `BUSINESS_ADMIN` and `STAFF`. Each business has its own role rows, so a permission set can differ between businesses. What each role may do is in the [permission matrix](../requirements/business-requirements.md#permission-matrix).

[permission-catalogue.ts](../../backend/src/modules/access/permission-catalogue.ts) lists every permission and the default roles. `@Permissions` and `@AnyPermission` accept only codes from it, so a typing error does not compile. **The catalogue grants nothing by itself:** requests are decided by the rows in `role_permissions`, and a permission without a row is denied, even to the owner.

**Ownership.** `ownership:transfer`, `ownership:manage-owners`, `ownership:manage-settings`, `ownership:backdate` and `business:deactivate` work only for `BUSINESS_OWNER`. `AccessService` ignores them on every other role, even if a row assigns them. The [member endpoints](business-management.md#rules-for-members) also require `ownership:manage-owners` whenever the owner role or an owner is involved, because `users:update` alone would let an admin make owners.

**Seed.** `npm run db:seed` writes the catalogue to the database, using `MIGRATION_DATABASE_URL` because the application can only read `permissions`. Run it after the migrations of each release, and after creating a business. It runs in one transaction and only adds what is missing:

| | Behaviour |
| --- | --- |
| Permissions | Missing codes are created. Existing and custom ones, and their descriptions, stay as they are |
| Roles | The three default roles are created in every business that lacks them. Their names and status, and other roles, are not touched |
| Owner | Always gets every permission of the catalogue |
| Admin and staff | A role without any permission gets its defaults. Any other gets only permissions that are new in this run, so what a business added or removed stays that way |

Two consequences:

- To take everything away from a role, deactivate it. If it is only emptied, the next seed fills it again.
- Changing the defaults of an *existing* permission affects only roles created later. Existing roles need a migration that adds the missing rows, as `staff_sales_confirmation` does for `sales:update` and `sales:confirm`. It must skip roles without any permission, because the seed fills only empty ones.

To add a permission, add it to the catalogue and to the staff defaults if staff should have it. Owner and admin get it automatically, so also add it to `OWNERSHIP_PERMISSIONS` if it is reserved for the owner.

## Businesses and tenant context

A user may belong to several businesses, with a different role in each.

- With exactly one active membership, sign-in selects it. Otherwise `activeBusinessId` is `null` until the client calls `select-business`.
- Selecting verifies the membership, stores the business in the session and returns an access token for it. The database also refuses a session whose user is not a member of its business.
- The membership is verified again on every request. If the membership, business or role is deactivated, business routes return `403 BUSINESS_NOT_SELECTED`, and the user stays signed in to choose another.
- A tenant ID in a header, query, path or body is never used as the tenant.
- An access token for the previous business works until it expires, so requests in progress during a switch finish where they started.

### Database access in business modules

Inject `TenantDatabase`. It takes the tenant from the request context, so the caller cannot choose or forget it:

```ts
@Injectable()
export class ProductsService {
  constructor(private readonly database: TenantDatabase) {}

  find(id: string) {
    return this.database.run((tx, { tenantId }) => tx.product.findFirst({ where: { tenantId, id } }));
  }
}
```

- `run` is one transaction through [`withTenant`](backend-foundation.md#tenant-context), so Row-Level Security applies. The setting ends with the transaction and never stays on a pooled connection.
- `scope.userId` is the value for `createdById` and similar columns.
- `tx` has no `user`, `session`, `business` or other identity models, which have no Row-Level Security.
- `DatabaseService`, with its unrestricted client, is available only to modules that import `DatabaseModule`: `auth`, `access`, `tenants` and `health`. ESLint rejects it in business modules.

`AccessService` is the one place that opens a tenant transaction before the request has a tenant, because roles are protected by Row-Level Security. It does so only for businesses where it has just found an active membership of the user.

## Request protection

| Risk | Protection |
| --- | --- |
| Password guessing | Sign-in and password change: 10 attempts per account in 15 minutes. These, refresh and sign-out: 60 requests per address and minute, for each endpoint. Then `429` with `Retry-After` |
| Finding accounts | One answer, after the same hashing work, for a wrong password, an unknown user, a disabled user and one without a password |
| Requests from other sites (CSRF) | `refresh` and `logout`, which the browser authenticates with the cookie: the `X-CSRF-Protection` header, an `Origin` check and `SameSite=Lax`. Forms cannot send the header, and CORS allows it to no origin. Sign-in: the `Origin` check. All other endpoints need the access token, which browsers never add by themselves |
| Signing in with an old password during its change | The two transactions lock the credential, so no session of the old password survives |
| Secrets in logs | Sign-ins, failures, token reuse and password changes are logged with user and request ID, without identifiers, passwords or tokens |
| Plaintext in the database | `CHECK` constraints accept only an Argon2id hash or a SHA-256 value |

Limits:

- Attempts are counted in memory, so they reset on restart and are per instance. Use the shared store planned with Redis before running several instances.
- Anyone can block sign-in to an account for up to 15 minutes by using up its attempts. Sessions that are already open continue.
- Security events go to the application log. The [audit trail](business-management.md#audit-trail) holds changes inside a business.
- There is no multi-factor authentication.

## Endpoints

All under `/api/v1/auth`. Bodies and responses are JSON in the [standard envelope](backend-foundation.md#requests-and-responses); the tables show `data`. Every endpoint can also return `400 VALIDATION_FAILED` for invalid input.

| Endpoint | Authentication | Body | `data` |
| --- | --- | --- | --- |
| `POST /login` | None | `identifier`, `password` | Grant, and sets the cookie |
| `POST /refresh` | Refresh cookie and `X-CSRF-Protection: 1` | | Grant, and replaces the cookie |
| `POST /logout` | `X-CSRF-Protection: 1`. Refresh cookie, optional | | `null`, and clears the cookie |
| `POST /logout-all` | Access token | | `null`, and clears the cookie |
| `GET /me` | Access token | | Profile |
| `POST /select-business` | Access token | `businessId` | Grant |
| `POST /change-password` | Access token | `currentPassword`, `newPassword` | `null` |

None needs a role or permission. `identifier` is an email address in any case, or a mobile number as stored, with or without spaces, hyphens and parentheses. `logout` succeeds even without a session. `change-password` keeps the current session and ends the others.

**Profile** has `user`, `memberships` (active ones only) and `activeBusinessId`. **Grant** is a profile with an access token:

```json
{
  "accessToken": "<jwt>",
  "tokenType": "Bearer",
  "expiresIn": 900,
  "user": {
    "id": "0197f6a0-0000-7000-8000-000000000001",
    "name": "Demo Owner",
    "email": "owner@example.test",
    "phone": null,
    "status": "ACTIVE"
  },
  "memberships": [
    {
      "businessId": "0197f6a0-0000-7000-8000-000000000002",
      "businessName": "Demo Shop",
      "status": "ACTIVE",
      "role": { "code": "BUSINESS_OWNER", "name": "Owner" },
      "permissions": ["sales:cancel"]
    }
  ],
  "activeBusinessId": "0197f6a0-0000-7000-8000-000000000002"
}
```

| Status and code | Returned by | Meaning |
| --- | --- | --- |
| `401 INVALID_CREDENTIALS` | `login` | Sign-in failed, for any reason |
| `401 SESSION_ENDED` | `refresh` | Sign in again. The cookie is cleared |
| `401 UNAUTHORIZED` | Protected routes | Access token missing, invalid or expired, or its session ended |
| `403 BUSINESS_ACCESS_DENIED` | `select-business` | No active membership, or no such business |
| `403 BUSINESS_NOT_SELECTED` | Business routes | Select a business first |
| `403 FORBIDDEN` | Business routes | Role or permission missing |
| `403 ORIGIN_NOT_ALLOWED` | `login`, `refresh`, `logout` | Sent by a page on another origin |
| `403 CSRF_HEADER_REQUIRED` | `refresh`, `logout` | `X-CSRF-Protection: 1` is missing |
| `409 REFRESH_CONFLICT` | `refresh` | Another request has just refreshed. Try again |
| `429 TOO_MANY_REQUESTS` | `login`, `refresh`, `logout`, `change-password` | Wait for `Retry-After` seconds |
