# CWP WS-B10.6 — Documentation Governance & Category D Review

**Date (`Asia/Kolkata`):** 2026-12-23  
**Primary Source of Truth:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2  
**Post-B10.5 Baseline:** `627` historical docs archived in `docs/archive/`, `88` obsolete docs deleted, `10` Category D documents retained for owner review.

---

## 1. Source-of-Truth Alignment Check

- `README.md` prominently identifies `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2 as the primary authority and links active operational docs (`POLICY_PRODUCTION_OFFLINE_DEV_FIRST.md`, `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md`, `CWP_B9_4_*`, `docs/archive/README.md`).
- **Minor stale line in `README.md:38,53`:** Still mentions `?staff=STAFF_ID` query routing and "3 service categories" in the overview bullet list.

## 2. Review of the 10 Category D Documents

| Document | Actively Referenced? | Describes Current Architecture? | Obsolete Instructions / Conflicts Found | Recommendation |
|---|---|---|---|---|
| **1. `AGENTS.md`** | **Yes** (loaded as workspace agent rules) | **Partially** (DB-DEV safety rules are active & critical) | Top "Active UI Ownership Protocol" references retired `public/admin-v2/`, `public/js/app.js`, and `POST /api` `updateCustomer` instead of `admin-react/` & `staff-react/`. | **UPDATE** (preserve DB-DEV safety rules; update UI Ownership table to `admin-react/` & `staff-react/`). |
| **2. `docs/services-catalog-and-workflow.md`** | **No** (0 code/test refs) | **Partially** (5-category taxonomy is current) | Section 4 describes an obsolete 3-tab Hindi Staff UI (`दैनिक सफाई`, `अन्य काम`, `सेटिंग्स`); actual `staff-react/` has 4 English tabs (`Today`, `Jobs`, `Attendance`, `Profile`). | **UPDATE** (remove/replace Section 4 with `staff-react/` 4-tab flow) or **ARCHIVE**. |
| **3. `docs/templates/CWP_CUSTOMER_IMPORT_GUIDE.md`** | **No** (accompanies `CWP_CUSTOMER_IMPORT_TEMPLATE.csv`) | **No** | References legacy `subscriptions` / `subscription_vehicles` schema and 3 categories instead of canonical `contracts` / `packages` / 5 categories. | **ARCHIVE** (unless CSV import is updated to canonical schema). |
| **4–10. `docs/design-system/*`** (`01-product-and-user-context.md`, `02-applicable-design-standards.md`, `03-design-system-specification.md`, `05-component-specifications.md`, `06-responsive-and-accessibility-contract.md`, `07-validation-checklist-and-governance.md`, plus `04-tokens-and-foundations.json` — note `docs/design-system/README.md` is not present on disk) | **No** (0 code/test refs) | **No** | Specifies the legacy **CWP Aura Design System** for **"Vanilla ES6+ JavaScript, Native CSS"**; active portals use React 19 + Tailwind v4 (`admin-react/src/styles/tokens.css`, `staff-react/src/styles/tokens.css`). | **ARCHIVE** (move `docs/design-system/` to `docs/archive/` once owner confirms Tailwind/React tokens are canonical). |
