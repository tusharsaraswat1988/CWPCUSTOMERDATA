# CWP — Release Backlog Prioritization

**Date (`Asia/Kolkata`):** `2026-12-17`  
**Baseline:** `main` @ `8906ff5`

---

## 1. Launch-Critical Gates (Must Complete Before Production Sign-Off)

| Priority | ID | Item | Status |
|---|---|---|---|
| **P0** | `P1-01` / `GAP-010` | Provision `DB-DEV` (`dev-release-verify`), apply `060`, pass `test_phase1_pg_integration.js` & `test_phase2_pg_integration.js`, and run full-stack E2E | **`BLOCKED`** (Owner Neon provisioning) |
| **P0** | `D-10`, `D-12`, `D-13` | Owner policy sign-off or explicit launch-deferral confirmation for Payroll fuel/proration (`D-10`), GST matrix (`D-12`), and non-superadmin refunds (`D-13`) | **`BLOCKED`** (Owner decision) |
| **P1** | `GAP-029` | Physical Android/iOS Staff PWA UAT (offline `special_start` -> `special_complete`, photo upload, dynamic SEE checklist, leave request) | **`OPEN`** (Device UAT) |

---

## 2. Post-Launch Improvements (Phase 3+ Backlog — Non-Blocking)

| Priority | Gap ID(s) | Scope |
|---|---|---|
| **P1** | `GAP-013`, `GAP-014`, `GAP-015` | Migrate `CataloguePage.jsx` & `PricingPackagesPage.jsx` off dual legacy `/api` writes to pure `service_versions` / `addon_versions` / `package_versions`. |
| **P1** | `GAP-018` (UI) | Add Contract Create (`POST /`), Activate (`/:id/activate`), and Reconcile (`/:id/reconcile`) UI forms to `ContractsPage.jsx`. |
| **P2** | `GAP-022` (`D-15`) | Live staff GPS tracking heartbeat (`06:00–21:00` IST) after owner privacy/retention approval. |
| **P2** | `GAP-026` | Register `/admin/manifest.json` and `/admin/sw.js` in `admin-react` for Admin Web Push. |
| **P2** | `GAP-027`, `GAP-028`, `GAP-030` | Customer `Default` city fallback cleanup, Command Centre widget #9 alignment, CRM polish. |
| **P3–P4** | `GAP-033`–`GAP-036`, `GAP-038`–`GAP-042` | DB jargon removal, raw UUID input replacement, `DataTable` prop alignment, legacy `public/admin-v2/` removal, voice alerts, server-side pagination. |
