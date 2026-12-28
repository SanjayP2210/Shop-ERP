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
- **Before it** the platform may add an owner and invite. **After it** the platform API and database role are refused when they add a member, invite or change configuration.
- Activation revokes every other invitation and deactivates every membership except that of the person who redeemed. That owner may activate others, but a second owner prepared earlier has no way to a password yet ([NF-05](../architecture/platform-super-admin-security-review.md#risk-register)). Redemption and the platform's inserts lock the business row, so they cannot pass each other.
- Until then nobody can use the business.
- Creating a business creates, in one transaction: the business, roles and permissions, payment methods, accounts, expense categories, the owner's account and membership, the invitation and the audit records.
- At any time the platform may disable an owner's **membership** (never the account, never the last owner who can sign in) and enable only what it disabled.

### Invitations

- A table of their own: hashed, single-use, one live per business, revocable.
- Redeeming only **inserts** a password, and is refused for an activated business. Used and revoked marks cannot be cleared, and expiry is at most 24 hours ([database design](../architecture/platform-super-admin-database-design.md#redemption-and-first-activation)).
- The owner chooses the password. No endpoint accepts one for another account.
- Delivery by email, to the address on the account, is the intended way. It marks the email verified. 24 hours.
- A **manual link** is for isolated test environments with synthetic data only: 1 hour, startup fails if it is switched on anywhere else, and such a link is refused there. It is **forbidden for real businesses** and cannot be accepted as a production workaround ([rules](../architecture/platform-super-admin-security-design.md#manual-links-are-for-tests-only)).
- [Claim codes](../architecture/platform-super-admin-security-design.md#claim-codes-a-proposal-not-approved) are a proposal for owners without email, not part of this decision.
- Outside a test environment, no business can be created from the portal without an approved delivery method.

## Alternatives considered

| Alternative | Assessment |
| --- | --- |
| Reuse password reset tokens | One table for two powers: a fault could reset an existing password. Rejected |
| "No owner who can sign in" as the condition for adding one | A business whose owners were all disabled would open to the platform again. Rejected |
| A temporary password chosen by the administrator | The administrator knows it. Rejected |
| Extra suspension columns beside `status` | Every check needs a second condition. Rejected |

## Advantages

- After activation, owner management offers the platform role and API no way into a business. The business connection, the schema owner and the server operator are outside this rule.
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
| 2026-12-28 | Task 1.2: NF-01 and NF-02: locked redemption, one-way marks, sweep at activation, manual links for tests only |
| 2026-12-28 | Review 4, N-1 and N-5: only the redeemer stays a member at activation, no use before it, manual links also refused at redemption |
