# ADR-007: Platform authorization and permission model

## Status

**Proposed** (2026-12-28). Not implemented.

## Context

Business routes declare `@Permissions`, `@AnyPermission`, `@Roles`, `@AuthenticatedOnly` or `@Public`; a route without any is refused. Business permissions are a catalogue in code, written to the database by a seed, because each business may change its roles (AD-20).

## Decision

- A separate catalogue in code, `PLATFORM_PERMISSIONS`, with codes that start with `platform:`. The list is in the [security design](../architecture/platform-super-admin-security-design.md#permission-catalogue).
- One platform role in the first release. Its permissions are mapped in code. **No permission tables** until a second role is approved.
- Platform routes are under `/api/v1/platform`, and declare `@PlatformPermissions(...)`. They are never marked `@Public()`, except sign-in, refresh, sign-out and setup.
- A platform guard refuses any platform route without a declared permission. The business guards do not evaluate platform routes, and the platform guard does not evaluate business routes.
- Platform endpoints may take a business ID. This does not change AD-22, which is about business endpoints.
- Sensitive actions require a fresh TOTP code (step-up).

## Alternatives considered

| Alternative | Assessment |
| --- | --- |
| Add `platform:*` codes to the business catalogue | The seed would give them to owners, who receive every code. Rejected |
| Platform permission tables now | Unused with one role. Can be added without changing the routes, which check permissions and not roles |
| Check the role name only | Every route would change when a second role appears. Rejected |

## Advantages

- The two catalogues cannot mix, and business roles cannot hold platform rights.
- A second platform role needs a mapping, not new route checks.

## Disadvantages

- Changing platform rights needs a release until the tables exist.

## Consequences

- A test lists every route under `/platform` and fails if one has no platform rule, and lists every other route and fails if one has a platform rule.

## Open questions

- Which further platform roles will be needed, for example a support agent without rights over administrators?
