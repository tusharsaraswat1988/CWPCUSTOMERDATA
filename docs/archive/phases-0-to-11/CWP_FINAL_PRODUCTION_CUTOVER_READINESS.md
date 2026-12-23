# CWP Final Production Cutover Readiness Assessment

**Document ID:** `CWP_FINAL_PRODUCTION_CUTOVER_READINESS`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:42 +05:30`

---

## 1. Distinction: Owner UAT vs Production Cutover

| Gate | Status | Basis |
|---|---|---|
| **Owner UAT (New Neon Dev DB)** | **PASS** | 94/94 clone verified, migrations `049`–`057` applied, all 5 Track B1 PG adapters live, 4 known defects resolved, Scenarios A–D passed, 12/12 Command Centre `Live PG`, active browser & restart persistence verified. |
| **Production Cutover (Railway + Prod Neon)** | **BLOCKED / OWNER_DECISION_REQUIRED** | Intentionally held pending owner sign-off on policies, physical Staff PWA UAT, final data sync, credential rotation, and authorized DDL window. |

---

## 2. Mandatory Pre-Cutover Checklist (Do Not Execute Without Owner Sign-Off)

1. **Owner Policy Sign-Off:** Resolve `D-12` (GST rates/SAC/GSTINs), `D-13` (refund thresholds), `D-10` (fuel rates/deferral), and `-₹300.00` booking discrepancy (`0f1fa1c3` & `1b38c473`).
2. **Physical Device UAT:** Complete [CWP_STAFF_DEVICE_UAT_CHECKLIST.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_STAFF_DEVICE_UAT_CHECKLIST.md) on physical Android Chrome and iOS Safari.
3. **Production Snapshot & Delta Sync:** Because the dev clone reflects `2026-12-16T10:44:09.567Z`, capture a fresh production backup and reconcile any post-cutoff production writes before cutover.
4. **Authorized Production DDL Window:** Execute `049`–`057` + `backfill_49_bookings_vns_hq.sql` + `admin_role_assignments` seed on production.
5. **Credential Rotation & Railway Cutover:** Rotate Neon DB credentials (source & destination) and `ADMIN_PASSWORD`, update Railway `DATABASE_URL` & `ALLOWED_ORIGINS`, and verify `/health` post-deploy.
