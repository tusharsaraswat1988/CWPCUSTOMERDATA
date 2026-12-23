# CWP WS-B10.7 — Remaining Category D Document Review

**Date (`Asia/Kolkata`):** 2026-12-23  
**Policy:** Preserved all 8 remaining Category D files untouched (no archival/deletion without owner sign-off).

---

## 1. Individual Document Assessment

| Document | Active Code / Tooling Refs | Accurate vs. Current Architecture? | Useful Info? | Conflicts with Current Architecture | Recommendation |
|---|---|---|---|---|---|
| `docs/templates/CWP_CUSTOMER_IMPORT_GUIDE.md` | **None** (accompanies `CWP_CUSTOMER_IMPORT_TEMPLATE.csv`) | **No** | Documents CSV column formatting & validation rules | References retired `subscriptions` / `subscription_vehicles` schema and 3 categories instead of canonical `contracts` / `packages` / 5 categories | **ARCHIVE** (or update if CSV import is modernized) |
| `docs/design-system/01-product-and-user-context.md` | **None** | **No** | Captures product personas & design goals | Specifies `CWP Aura Design System` for `"Vanilla ES6+ JavaScript, Native CSS"` instead of React 19 + Tailwind v4 | **ARCHIVE** (pending owner confirmation) |
| `docs/design-system/02-applicable-design-standards.md` | **None** | **Partially** (M3 & WCAG principles) | Useful M3/WCAG reference | References legacy Aura Design System standards | **ARCHIVE** (pending owner confirmation) |
| `docs/design-system/03-design-system-specification.md` | **None** | **No** | Captures M3 elevation/surface concepts | Describes Aura Vanilla CSS pipeline instead of `admin-react/src/styles/tokens.css` & `staff-react/src/styles/tokens.css` | **ARCHIVE** (pending owner confirmation) |
| `docs/design-system/04-tokens-and-foundations.json` | **None** | **No** | DTCG JSON token reference | Legacy Aura token JSON; active portals use Tailwind v4 CSS tokens | **ARCHIVE** (pending owner confirmation) |
| `docs/design-system/05-component-specifications.md` | **None** | **No** | Useful UI behavior notes | Specifies Vanilla JS/CSS Aura components rather than `admin-react/src/components/ui/` & `staff-react/src/components/ui.jsx` | **ARCHIVE** (pending owner confirmation) |
| `docs/design-system/06-responsive-and-accessibility-contract.md` | **None** | **Partially** (a11y/breakpoint targets) | Useful responsive/a11y contract | Branded as Aura Vanilla Design System | **ARCHIVE** (pending owner confirmation) |
| `docs/design-system/07-validation-checklist-and-governance.md` | **None** | **No** | Governance checklist structure | References Aura DTCG JSON governance | **ARCHIVE** (pending owner confirmation) |
