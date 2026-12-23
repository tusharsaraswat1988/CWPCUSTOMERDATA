# CWP WS-B10.8 — Category D Documentation Governance Review

**Date (`Asia/Kolkata`):** 2026-12-23  
**Note:** Per WS-B10.8 boundaries, **zero** Category D files were archived, modified, or deleted in this workstream.

---

## 1. Individual Owner-Review Recommendations (8 Remaining Category D Files)

*(Note: `AGENTS.md` and `docs/services-catalog-and-workflow.md` were already updated to current architecture in WS-B10.7.)*

| # | File Path | Active Code/Tooling Refs | Current Architecture Accuracy | Recommended Action | Rationale |
|---|---|---|---|---|---|
| 1 | `docs/templates/CWP_CUSTOMER_IMPORT_GUIDE.md` | None | **Obsolete** (references `subscriptions`, `subscription_vehicles`, 3 categories) | **Move to archive** (`docs/archive/`) — *or Update if CSV bulk import is modernized* | Accompanies `CWP_CUSTOMER_IMPORT_TEMPLATE.csv`; would mislead developers into writing to retired `subscriptions` tables. |
| 2 | `docs/design-system/01-product-and-user-context.md` | None | **Obsolete** (`CWP Aura Design System`, `Vanilla ES6+ JavaScript, Native CSS`) | **Move to archive** | Replaced by `admin-react/src/styles/tokens.css` & `staff-react/src/styles/tokens.css`. |
| 3 | `docs/design-system/02-applicable-design-standards.md` | None | **Obsolete** (Aura M3/WCAG wrapper) | **Move to archive** | Standards are now governed by `.agents/skills/material-design-3/` & Tailwind v4 tokens. |
| 4 | `docs/design-system/03-design-system-specification.md` | None | **Obsolete** (Aura Vanilla CSS tokens) | **Move to archive** | Contradicts React 19 + Tailwind v4 component architecture. |
| 5 | `docs/design-system/04-tokens-and-foundations.json` | None | **Obsolete** (Legacy Aura DTCG JSON) | **Move to archive** | Not imported by Vite/Tailwind v4 builds. |
| 6 | `docs/design-system/05-component-specifications.md` | None | **Obsolete** (Aura Vanilla DOM components) | **Move to archive** | Replaced by `admin-react/src/components/ui/` and `staff-react/src/components/ui.jsx`. |
| 7 | `docs/design-system/06-responsive-and-accessibility-contract.md` | None | **Obsolete** (Aura Vanilla contract) | **Move to archive** | Replaced by WS-B10.1 / WS-B10.3 responsive & accessibility verification baselines. |
| 8 | `docs/design-system/07-validation-checklist-and-governance.md` | None | **Obsolete** (Aura DTCG governance) | **Move to archive** | Superseded by active React portal governance. |
