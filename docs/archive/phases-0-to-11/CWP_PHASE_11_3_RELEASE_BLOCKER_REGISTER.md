# CWP Phase 11.3 Release Blocker Register

**Document ID:** `CWP_PHASE_11_3_RELEASE_BLOCKER_REGISTER`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

## P0 — Cannot Safely Deploy
1. **Neon Account & Persistence Hold:** Neon account/project unconfirmed; `049`–`056` unexecuted; Phases 3–7 `/api/v1/*` routers still in-memory (Track B1 adapters not wired).
2. **Financial & Data Integrity Prerequisites:** `backfill_49_bookings_vns_hq.sql` and 2 drifted `bookings` rows (`-₹300`) unresolved.
3. **Physical Staff PWA Acceptance:** Real Android Chrome & iOS Safari HTTPS staging tests (`CWP_PHASE_11_2_DEVICE_TEST_EXECUTION_CHECKLIST.md`) not yet executed.

## P1 — Critical Functionality or Operational Risk
4. **`Procfile` / `npm start` Auto-Migrate:** `node migrations/migrate.js && node server.js` runs migrations automatically on every boot instead of explicit CLI DDL window.
5. **Owner Policy Blockers for Finance/Payroll/Staff:** `D-12` (GST rates/GSTINs), `D-13` (refund thresholds), `D-10` (fuel formula), `D-09` (training pay), `D-15` (live GPS telemetry), `OPS-P1C-PIN` (`display_pin`), `UX-SEC-01` (Vanilla `/staff` cookie staging check).
6. **Backup/PITR Restore Rehearsal:** Neon snapshot & restore untested due to DB hold.

## P2 — Important But Manageable
7. **`.env.example` Drift:** Missing `ALLOWED_ORIGINS`, `VAPID_*`, `ADMIN_SESSION_*`; lists unused `RAILWAY_PUBLIC_DOMAIN`.
8. **Legacy Subscriptions (`OBS-Q1-LEG`) & Public Copy (`UX-P1D-COPY`):** Pending owner sign-off.
9. **Commercial Policy Defaults (`D-01`–`D-08`, `D-11`, `D-19`, `D-20`):** Required before live Solar/DCC/Coupon policy seeding.

## P3 — Post-Release Improvement
10. **External APM / Client Sync Telemetry:** Centralized error alerting & Staff `sync_failed` server beacon.
11. **Future Workstreams (`CUST-P10`, Phases 12–15):** Customer Portal, Comms Platform, Owner Assistant, Payment Gateway.
