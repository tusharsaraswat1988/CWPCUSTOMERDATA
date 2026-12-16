# CWP Phase 11.3 Controlled Deployment & Rollback Runbook

**Document ID:** `CWP_PHASE_11_3_DEPLOYMENT_AND_ROLLBACK_RUNBOOK`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Authorization Status:** **DO NOT EXECUTE DEPLOYMENT** — Runbook for future authorized release only.

---

## 1. Pre-Release & Artifact Verification
1. Confirm all P0 release blockers in `CWP_PHASE_11_3_RELEASE_BLOCKER_REGISTER.md` are closed.
2. Run `npm test`, `npm run build:admin`, `npm run build:staff`, `test_phase10_4_integration_contracts.js`, and `test_admin_security_basic_01_qa.js` (0 failures).
3. Verify `public/admin-react/` and `public/staff-react/` contain 0 `.map` files and 0 embedded secrets.
4. Confirm `ALLOWED_ORIGINS`, `ADMIN_PASSWORD`, `DATABASE_URL`, and `CLOUDINARY_*` are set in target Railway environment.

## 2. Deployment Procedure (After Owner Sign-Off)
5. Create pre-DDL Neon PITR snapshot and execute Track B2B-1A preflight + `049`–`056` on staging first, then production DDL window.
6. Deploy application build to Railway (`node server.js`; separate `migrate.js` from boot loop if `049`–`056` already applied).
7. Verify `GET /health` returns `{ status: 'ok', databaseHealthy: true, adminConfigured: true }`.
8. Execute smoke tests: Admin login (`/admin/react`), Staff login (`/staff/react`), `GET /api/v1/command-centre/overview`, and physical Android/iOS checklist.
9. Monitor structured logs (`X-Request-Id`) and `5xx` / `401` / `403` error rates for 30 minutes.

## 3. Rollback Triggers & Procedure
- **Triggers:** `/health` `databaseHealthy: false`, `5xx` spike, broken Admin/Staff login, or data-integrity anomaly.
- **Procedure:**
  1. Immediately redirect staff/admin users to Vanilla `/admin` and `/staff` if React bundle issue occurs.
  2. Roll back Railway deployment to previous healthy release.
  3. If schema/data corruption occurred, restore Neon PITR snapshot (requires owner authorization; never weaken security controls during rollback).
  4. Re-verify `GET /health` and login smoke tests post-rollback.
