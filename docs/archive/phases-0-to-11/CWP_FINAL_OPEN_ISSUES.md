# CWP — Final Open Issues & Blockers Register

**Date (`Asia/Kolkata`):** `2026-12-17`  
**Scope:** Exact remaining distance between current codebase and full production sign-off.

---

## 1. Release Blockers (`BLOCKED`)

| ID | Category | Blocker | Required Action |
|---|---|---|---|
| `P1-01` / `GAP-010` | **Database** | `DB-DEV` Neon branch not provisioned | Owner clones `DB-B` (`058`) to isolated `DB-DEV`, runs `npm run migrate` (`059`–`060`), and runs `test_phase1_pg_integration.js` + `test_phase2_pg_integration.js`. |
| `D-10` / `GAP-019` | **Owner Policy** | Payroll fuel allowance, proration & incentive formulas unapproved | Owner approves `D-10` rules or confirms launch without automated fuel/proration. |
| `D-12` / `GAP-009` | **Owner Policy** | GST tax matrix & SAC/HSN codes unconfigured | Owner approves `D-12` or confirms non-tax receipt mode only at launch. |
| `D-13` / `GAP-009` | **Owner Policy** | Non-superadmin refund approval thresholds unapproved | Owner approves `D-13` thresholds or keeps `superadmin`-only refunds. |
| `D-15` / `GAP-022` | **Owner Policy** | Live staff GPS tracking privacy & retention policy unapproved | Owner approves `D-15` (`06:00–21:00` IST) before Phase 3 implementation. |

---

## 2. Physical Device & Full-Stack Verification Pending (`OPEN`)

| ID | Scope | Status |
|---|---|---|
| `GAP-029` | Physical Android/iOS Staff PWA UAT (offline `special_start` -> `special_complete`, camera photo compression, dynamic SEE checklist, leave request) | **`OPEN` (Device UAT)** |
| `FULL-E2E` | Full-stack Playwright E2E against live `server.js` + `DB-DEV` (no mocks) | **`BLOCKED` (`P1-01`)** |

---

## 3. Remaining Functional & UX Backlog (`OPEN` — Phase 3+)

| Gap ID(s) | Summary |
|---|---|
| `GAP-013`, `GAP-014`, `GAP-015` | Versioned Catalogue, Add-on & Solar Tier UI migration off dual legacy `/api` writes. |
| `GAP-018` (UI) | `ContractsPage.jsx` UI forms for Contract Create (`POST /`), Activate (`/:id/activate`), and Reconcile (`/:id/reconcile`). |
| `GAP-026` | Wire `/admin/manifest.json` & `/admin/sw.js` in `admin-react` for Admin Web Push. |
| `GAP-027`, `GAP-028`, `GAP-030` | Customer `Default` city fallback cleanup, Dashboard widget #9 alignment, CRM polish. |
| `GAP-033`–`GAP-036`, `GAP-038`–`GAP-042` | DB jargon cleanup, raw UUID inputs, `DataTable` prop alignment, legacy `public/admin-v2/` removal, voice alerts, server-side pagination. |
