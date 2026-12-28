# ADR-012: Business lifecycle and owner provisioning

## Status

**Proposed** (2026-12-28). Not implemented. Would replace the operator command of AD-24 as the usual way to reactivate. [Revisions](#revisions).

## Context

A business is `ACTIVE` or `INACTIVE`. An owner can deactivate it; `business:reactivate` undoes that. Nothing creates a business or a user. Password reset exists without delivery or endpoint. Email and messaging are [out of scope](../requirements/business-requirements.md#out-of-scope) until approved.

## Decision

### Status

- `SUSPENDED` is set and lifted only by the platform; `INACTIVE` stays the owner's own closure. `businesses.status` gets its own enum type, because `RecordStatus` is used by many tables.
- Every existing check asks for `ACTIVE`, so a suspended business is refused without changing those checks.

### First activation

- A new business awaits its owner until someone sets a password through its invitation. That moment, `first_activated_at`, is permanent.
- **Before it** the platform may add an owner and invite. **After it** the platform can never add a member, invite or change configuration, whatever happens to the owners.
- Creating a business creates, in one transaction: the business, roles and permissions, payment methods, accounts, expense categories, the owner's account and membership, the invitation and the audit records.
- At any time the platform may disable an owner's **membership** (never the account, never the last owner who can sign in) and enable only what it disabled.

### Invitations

- A table of their own: hashed, single-use, one live per business, revocable.
- Redeeming only **inserts** a password. It can never change one.
- The owner chooses the password. No endpoint accepts one for another account.
- Delivery by email, to the address on the account, is the intended way. It marks the email verified. 24 hours.
- A **manual link** is a temporary alternative: switched off unless configured, 1 hour, shown once to the administrator, never logged, marked as manual, and the email stays unverified. Its risk is described in the [security design](../architecture/platform-super-admin-security-design.md#what-an-invitation-cannot-protect-against).
- Without either, no business can be created from the portal.

## Alternatives considered

| Alternative | Assessment |
| --- | --- |
| Reuse password reset tokens | One table for two powers: a fault could reset an existing password. Rejected |
| "No owner who can sign in" as the condition for adding one | A business whose owners were all disabled would open to the platform again. Rejected |
| A temporary password chosen by the administrator | The administrator knows it. Rejected |
| Extra suspension columns beside `status` | Every check needs a second condition. Rejected |

## Advantages

- After activation, the platform has no way into a business through owner management.
- No shared, permanent or reusable credential.

## Disadvantages

- A business whose owners all lose access cannot be recovered from the portal ([OD-07](../architecture/platform-super-admin-architecture.md#open-decisions)).
- A forgotten password cannot be reset until email exists.

## Consequences

- `reactivateBusiness` must lift `INACTIVE` only. As written it would also lift a suspension.
- The seed functions become reusable for one business.

## Open questions

- Delivery ([OD-03](../architecture/platform-super-admin-architecture.md#open-decisions)). Closing or deleting a business and exporting its data are not designed.

## Revisions

| Date | Change |
| --- | --- |
| 2026-12-28 | First version: setup links in `password_reset_tokens` |
| 2026-12-28 | Security review: owner rules tightened around an activated owner |
| 2026-12-28 | Task 1.1: permanent first activation, separate invitations, email verification, manual links off by default |
