# Design system

## Tokens

All in `frontend/src/index.css`. Components use token names, never a colour of their own.

| Token | Value | Use |
| --- | --- | --- |
| `primary` | `#087f70` | Main action, current page, focus |
| `foreground`, `sidebar` | `#172b3a` | Text and the menu |
| `background` | `#f7f9fa` | Page |
| `card` | `#ffffff` | Everything on a page |
| `border` | `#dce5e8` | Lines |
| `success`, `warning`, `destructive`, `info` | green, amber, red, blue | Meaning only, each with a `-muted` background |

- Font: Inter. Page title 24 px, section heading 16 px, body 14 px, supporting text 13 px.
- Buttons, fields and selects are 40 px high (`--control-height`). Radius 10 px. Shadows are light.
- Animations are short, and off for users who ask for reduced motion.

## Components

| Component | Use |
| --- | --- |
| `PageHeader` | Breadcrumbs, icon, title, favourite star, actions |
| `ResourceList` | Search, filters, "More filters", table, pages |
| `SummaryFilters` | Counts above a list. A click shows exactly those records |
| `RowLink` | The name in a row. The whole row opens it; keyboards and screen readers get the link |
| `Panel` | A titled surface with a table or list |
| `StatCard` | One figure. Clickable only if it opens something |
| `FormPage` | Fields, an optional side column, and save buttons that stay in sight |
| `StatusBadge` | A dot and words, never colour alone |

## Status colours

Green: paid, dispatched, in stock, active. Blue: confirmed or recorded. Amber: unpaid, partly done, low, near expiry. Red: cancelled, reversed, expired, out of stock. Grey: draft, not started.

## Page patterns

- **List:** header with the main action, summary where it helps, then one card with search, filters, table and pages.
- **Record:** header with status and actions, then cards.
- **Form:** logical sections, required fields marked, errors at the field, a question before unsaved changes are lost.
