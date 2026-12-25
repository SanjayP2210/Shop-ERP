# ADR-004: Financial Data Precision

## Status

| Part | Status |
| --- | --- |
| No floating-point arithmetic for money; precise representation | **Accepted** ([CLAUDE.md](../../CLAUDE.md#financial-correctness)) |
| `NUMERIC` with decimal arithmetic, and the scales below | **Accepted** (AD-11, 2026-12-24) |
| Line and tax rounding, and the round-off of purchases | **Accepted** (AD-34, 2026-12-25) |
| Round-off of sales | **Accepted** (AD-40, 2026-12-25) |
| Currency | **Pending confirmation** |

## Context

Totals, tax, discounts, allocations and balances must be exact and reproducible. JavaScript numbers cannot represent many decimal values exactly.

## Decision

| Value | Database type |
| --- | --- |
| Money amounts | `NUMERIC(18,2)` |
| Unit prices and costs | `NUMERIC(18,4)` |
| Quantities | `NUMERIC(18,3)` |
| Percentages and rates | `NUMERIC(7,4)` |

- Every decimal column declares its precision explicitly; Prisma's default is not used.
- Backend arithmetic uses `Prisma.Decimal`. Values never pass through `number`.
- The API carries decimal strings, validated for format and scale. Excess decimal places are rejected, not silently rounded.
- Rounding is explicit, done by one shared helper before storage; PostgreSQL would otherwise round silently to the column scale.
- Division and apportioning (discounts across lines, split allocations) distribute the remainder so parts sum exactly to the whole.
- The server's calculation is authoritative; the frontend only previews.

## Alternatives considered

| Alternative | Assessment |
| --- | --- |
| Integer minor units (`BIGINT` paise) | Exact and fast, but needs conversion everywhere, `BigInt` JSON handling, and separate scaling for rates and quantities |
| PostgreSQL `money` | Locale-dependent and inflexible |
| Floating point | Rejected: inexact |

## Advantages

- Exact, readable values in the database and reports.
- Handles fractional rates and quantities uniformly.

## Disadvantages

- Developers must use decimal methods instead of operators.
- Slower than integers, which is negligible at this scale.

## Consequences

- Money tests cover rounding boundaries and apportioning.
- Changing a scale later requires a migration, so confirm scales before the first financial table.

## Open questions

- Are sales totals rounded to whole rupees? Yes (AD-40, 2026-12-25).
- GST calculation and rounding rules, to be confirmed with an accountant.
- Is INR the only currency?
- The weighted average cost (AD-33) is kept with 4 decimals, the scale of unit costs.
