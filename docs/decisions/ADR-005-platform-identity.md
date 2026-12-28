# ADR-005: Platform identity separate from tenant identity

## Status

**Approved** by the maintainer on 2026-12-28. The registry is implemented (R-A), sign-in is not. [Approval](#approval). See the [platform architecture](../architecture/platform-super-admin-architecture.md).

## Context

Shop ERP has one kind of identity: a row in `users` that works in a business through a membership and a role. Every role belongs to one business (`roles.tenant_id` is required). Operators of the platform need to manage businesses without being a member of any.

## Decision

- Platform administrators are a separate identity, in `platform_administrators`, with their own credentials, sessions and tokens.
- They have no row in `users`, `business_memberships` or `roles`.
- The first platform role is `PLATFORM_SUPER_ADMIN`, stored on the administrator. It is not part of the business role catalogue.
- A person who also works in a business has two accounts. The same email address may exist in both, with unrelated passwords.

## Alternatives considered

| Alternative | Assessment |
| --- | --- |
| A `PLATFORM_SUPER_ADMIN` row in `roles` | Belongs to one business, so it cannot describe platform rights. Rejected |
| `roles.tenant_id` made optional | Weakens the composite keys and RLS policy of every business role. Rejected |
| A flag or platform role on `users` | Less code. But one password and session store: a stolen or reset business password would give the whole platform. Rejected |
| A separate identity service | Contradicts the [modular monolith](ADR-001-modular-monolith.md). Rejected |

## Advantages

- No tenant permission can be inherited, and no business endpoint accepts the identity.
- Business authentication and data are unchanged.
- Sign-in rules can be stricter for platform accounts without affecting shops.

## Disadvantages

- A second set of sign-in, session and password code to maintain and test.
- A person with both accounts manages two passwords.

## Consequences

- Records that name their actor by membership (`audit_logs.user_id`) cannot name a platform administrator: see [ADR-009](ADR-009-platform-audit-logging.md).
- Password hashing and token helpers are reused; session handling is not shared through one table.

## Open questions

- None.

## Approval

Approval records the direction. It does not approve implementation: each task needs its own approval. The maintainer's requirements:

- Platform administrators have a separate identity system. They are not business user identities.
- Platform roles and permissions are separate from business roles.
- Existing business users, roles and memberships are not modified.
- A person may have both identities. Neither gets privileges from the other automatically.
- Platform authentication uses its own session and token context. Its detail, [ADR-006](ADR-006-platform-authentication.md), is still proposed.
