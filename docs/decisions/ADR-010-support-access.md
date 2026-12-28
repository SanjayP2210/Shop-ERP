# ADR-010: Controlled business support access

## Status

**Proposed** (2026-12-28). Not implemented, and not part of the first platform release. [Revisions](#revisions).

## Context

Operators sometimes need to see a business's records to help it. The records include personal data of customers and suppliers, prices, costs and money.

## Decision

- No platform permission alone shows business records.
- Access needs a **grant**: one administrator, one business, a written reason, chosen areas, and a duration.
- **An owner of the business approves it** in the Business Portal (recommended, [OD-02](../architecture/platform-super-admin-architecture.md#open-decisions)). Without approval there is no access. There is no emergency self-approval.
- Read-only. Default 60 minutes, at most 4 hours, never extended: a new request is needed.
- Separate endpoints under `/platform/support/grants/{grantId}`, one for each record type that is allowed. Business endpoints never accept a platform token.
- The grant is read from the database on every request. Expiry and revocation take effect on the next request.
- Every request is recorded before data is returned. If it cannot be recorded, nothing is returned.
- Cost and margin are a separate area that is never pre-selected. No export or download.
- The owner or the administrator can revoke at any time.
- The platform database role can create a grant only as pending, and cannot set it to approved.
- No emergency override.

## Alternatives considered

| Alternative | Assessment |
| --- | --- |
| Platform administrators may read everything | Contradicts the requirement and makes one account the key to every business. Rejected |
| Self-approval with a reason | Fast, but the business has no say. A record after the fact does not prevent misuse |
| Approval by a second administrator | Needs two administrators, and the business still has no say. Useful as an addition for high-risk areas |
| Impersonation of a business user | Records actions under someone else's name and inherits their write rights. Rejected |
| A temporary membership | Gives business permissions, appears as a staff member, and may be left behind. Rejected |

## Advantages

- The owner of the data decides.
- Writes are prevented in three ways: no write route, a read-only transaction, and actor columns that require a membership.

## Disadvantages

- No help while the owner cannot respond.
- Each readable record type needs its own support endpoint.

## Consequences

- A business gains the permission `ownership:approve-support-access`, which works only for owners.
- Until this exists, support is given by the user sharing what they see. Direct database access by an operator is outside the application and must be governed separately.

## Open questions

- Is a break-glass procedure legally or commercially required, for example to investigate a security incident? Terms of service and data protection advice are needed.

## Revisions

| Date | Change |
| --- | --- |
| 2026-12-28 | First version, then changes from the first security review |
| 2026-12-28 | Task 1.1: the database stops the platform from approving a grant |
