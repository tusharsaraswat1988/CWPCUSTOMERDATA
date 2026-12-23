# CWP Database Work Hold and Resumption Plan

**Document ID:** `CWP_DATABASE_WORK_HOLD_AND_RESUMPTION_PLAN`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Branch / HEAD:** `handoff/office-laptop-dec-2026` @ `3855f7eab9837dea5dad1d6f4ac11b257083c71a`  
**Status:** **FORMALLY ON HOLD**

---

## 1. Executive Summary

By explicit owner directive (`2026-12-16`), all Neon account identification, PostgreSQL staging provisioning, DDL/DML migration execution, and production database cutover activities are **formally placed ON HOLD** because the authoritative Neon account, associated email, and connection URL are currently unclear.

All completed database-preparation artifacts—including Track B1 PostgreSQL repository adapters (`db/repositories/*PgRepo.js`), Migrations `049`–`056`, Track B2B-1A read-only preflight harness (`scripts/track-b2/staging-preflight/`), and Track B2B-1B data migration plans—are **preserved intact** for future resumption.

---

## 2. Activities Formally Placed ON HOLD

1. **Neon Account & Project Identification:** Identifying the Neon account email, organization, and project owning `cwp_customer_db`.
2. **Neon Credentials & Connection URL Discovery:** Discovering `NEON_API_KEY`, `CWP_STAGING_DATABASE_URL`, or production connection strings.
3. **Staging Branch Provisioning:** Creating `staging/track-b2` from `br-icy-resonance-aoscu22e` (Track B2B-1 / Track B2B-2A).
4. **Preflight Execution Against Live Neon:** Running `scripts/track-b2/staging-preflight/` against a live staging branch (Track B2B-1A remains `PREFLIGHT HARNESS READY` with 9/9 mocked safety tests passing).
5. **DDL Migration Execution (`049`–`056`):** Executing `049_phase1c_schema_compatibility.sql` through `056_phase7_workforce_payroll.sql` on staging or production.
6. **Production Data Migration & Backfills:** Executing `backfill_49_bookings_vns_hq.sql`, resolving the 2 drifted `bookings` rows (`-₹300`), and reconciling the 19 legacy `subscriptions` rows.
7. **Live PostgreSQL Router Cutover:** Wiring `db/repositories/*PgRepo.js` adapters into `/api/v1/{catalogue,bookings,contracts,finance,workforce,payroll}/*` and verifying against live PostgreSQL.
8. **Production Database Cutover:** Promoting schema/data changes to production.

---

## 3. Strictly Prohibited Actions During Hold

- Do **not** inspect parent-directory `.env` or `.env.prod.txt` for credentials.
- Do **not** search for, read, or expose database secrets.
- Do **not** connect to any Neon database or execute DDL/DML.
- Do **not** use Railway production credentials or deploy to Railway.
- Do **not** create staging branches or modify migration files to bypass database blockers.

---

## 4. Preserved Assets Ready for Future Resumption

| Asset | Location | Current Verification State |
|---|---|---|
| Migrations `049`–`056` | `migrations/049_*.sql` – `migrations/056_*.sql` | Authoritative SQL preserved; **NOT EXECUTED** |
| Track B1 PG Adapters (5) | `db/repositories/{catalogueEntitlements,bookingCalendar,contracts,financeGst,workforcePayroll}PgRepo.js` | **6/6 PASS** (isolated mock tests) |
| Track B2B-1A Preflight Harness | `scripts/track-b2/staging-preflight/` | **9/9 PASS** (mocked safety tests) |
| Track B2A & B2B-1B Runbooks | `docs/roadmap/CWP_TRACK_B2A_*.md`, `CWP_DATABASE_*.md`, `CWP_PRODUCTION_*.md` | Preserved intact |

---

## 5. Resumption Checklist (When Owner Lifts Hold)

1. Owner confirms authoritative Neon account, email, and project (`cwp_customer_db`) and provisions `staging/track-b2` in Neon Console.
2. Owner populates isolated workspace `.env` with `CWP_STAGING_DATABASE_URL`, `NEON_API_KEY`, and `CWP_VERIFIED_STAGING_BRANCH_ID`.
3. Execute Track B2B-1A read-only preflight harness (`scripts/track-b2/staging-preflight/`) and verify exit code `0`.
4. Execute Track B2A staging DDL runbook (`049`–`056`) + `backfill_49_bookings_vns_hq.sql` + owner-approved financial/PIN/legacy actions.
5. Wire Track B1 PG adapters into Phases 3–7 services and run full integration + Playwright E2E against live staging PostgreSQL.
6. Complete physical Android Chrome & iOS Safari Staff PWA acceptance (`CWP_STAFF_PWA_ACCEPTANCE_CHECKLIST.md`) before production cutover.
