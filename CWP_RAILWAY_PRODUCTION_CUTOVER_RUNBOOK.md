# CWP Railway Production Cutover Runbook

**Document ID:** `CWP_RAILWAY_PRODUCTION_CUTOVER_RUNBOOK`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:48 +05:30`  
**Execution Status:** **BLOCKED** (Requires explicit owner cutover authorization; zero Railway changes made)

---

## 1. Pre-Cutover Gates (Must All Be `PASS`)

- [ ] Owner sign-off on [CWP_FINAL_OWNER_DECISION_PACK.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_FINAL_OWNER_DECISION_PACK.md) (`D-12`, `D-13`, `D-10`, `-₹300` discrepancy).
- [ ] Physical Android & iOS Staff PWA UAT completed ([CWP_STAFF_DEVICE_UAT_CHECKLIST.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_STAFF_DEVICE_UAT_CHECKLIST.md)).
- [ ] Clean destination Neon branch prepared (free of dev UAT test payments) with `049`–`057` + `backfill_49_bookings_vns_hq.sql` applied.
- [ ] Final read-only delta sync from `ep-gentle-flower-aoym4u09` verified ([CWP_PRODUCTION_DATA_SYNCHRONIZATION_PLAN.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_PRODUCTION_DATA_SYNCHRONIZATION_PLAN.md)).
- [ ] Git branch merged/deployed cleanly with `ADMIN_PASSWORD` and `ALLOWED_ORIGINS` set on Railway.

---

## 2. Cutover Execution Sequence

1. **Snapshot Source:** Create manual Neon snapshot on `ep-gentle-flower-aoym4u09` (`CWP DATA PRODUCTION`).
2. **Rotate Destination Credential:** Rotate `neondb_owner` password on new Neon destination (`ep-round-glitter-bias6ik4`).
3. **Update Railway Variables:** Set `DATABASE_URL` to the rotated new Neon pooled URL; confirm `NODE_ENV=production` and `ALLOWED_ORIGINS` are set.
4. **Deploy / Restart Railway:** Trigger Railway deployment (`Procfile: web: node migrations/migrate.js && node server.js`).
5. **Post-Deploy Verification:**
   - `GET https://<prod-domain>/health` -> `status: "ok"`, `databaseHealthy: true`, `provider: "neon_postgresql"`, `adminConfigured: true`.
   - Admin login -> Command Centre shows `12/12 Live PG` and real alerts.
   - Staff login on physical Android & iOS -> Today tab & attendance punch verified.
   - Finance -> `GET /api/v1/finance/receiving-accounts` & `reconcile` verified.

---

## 3. Rollback Plan

If any post-deploy check fails:
1. Revert Railway `DATABASE_URL` to the original `ep-gentle-flower-aoym4u09` connection string.
2. Redeploy previous stable Git commit on Railway.
3. Verify `/health` and Admin/Staff login on original production state.

---

## 4. Post-Release Monitoring (24–48 Hours)

- Monitor Railway logs for `500` errors, `PERSISTENCE_UNAVAILABLE`, `MIGRATION_CHECKSUM_MISMATCH`, or pool timeouts.
- After 48h stability, rotate old `ep-gentle-flower-aoym4u09` credentials and archive `.env.prod.txt`.
