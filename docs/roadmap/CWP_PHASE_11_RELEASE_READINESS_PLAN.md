# CWP Original Phase 11 — Legacy Retirement & Production Release Readiness Plan

**Document ID:** `CWP_PHASE_11_RELEASE_READINESS_PLAN`  
**Date:** 2026-12-16 (Asia/Kolkata `+05:30`)  
**Scope:** Release-readiness plan and retirement criteria for Original Source of Truth Phase 11. **This is a planning document only — zero migrations, backfills, deletions, or deployments are executed here.**

---

## 1. Mandatory Outstanding Blockers (Verified Active)

Production transition and legacy retirement **cannot proceed** until every blocker below is explicitly resolved and signed off:

| # | Blocker | Verified Current State | Required Resolution / Gate |
|---|---|---|---|
| **B-01** | **Unexecuted Migrations `049`–`056` & Dependency Chain** | `migrations/049_reconcile_baseline_columns.sql` through `056_phase7_workforce_attendance_payroll.sql` exist locally only; `050`–`056` depend sequentially on `049` -> `050` -> `051` -> `052` -> `053` -> `054` -> `055` -> `056`. Also `052`–`056` lack wired PostgreSQL repository implementations in `db/repositories/` & `services/*`. | 1. Wire PG repos for Phases 3–7.<br>2. Neon snapshot + Staging replay (`001`–`056`).<br>3. Explicit written owner DDL authorization before production execution. |
| **B-02** | **Production Schema Reconciliation** | `CWP_DDL_EXECUTION_RUNBOOK.md` notes `049` reconciles `service_jobs.scheduled_time` & `customers.source_row_index` for fresh-DB parity, while `050` reconciles dormant `cities`/`zones` columns. Fresh live schema comparison must precede DDL execution. | Run `schemaPreflight` against staging & fresh prod read-only check immediately before DDL window. |
| **B-03** | **Approved But Unexecuted Historical BU Backfill** | `49/49` rows in `public.bookings` have `business_unit_id IS NULL`. Owner approved mapping all `49` to `VNS-HQ` (`migrations/proposals/backfill_49_bookings_vns_hq.sql`), **not executed**. | Execute `backfill_49_bookings_vns_hq.sql` inside authorized DDL/DML window after `049` and Neon snapshot. |
| **B-04** | **Two Financial Discrepancies Requiring Separate Authorization** | `bookings` rows `0f1fa1c3-5ce5-42bc-be42-ca6397527580` (`due_amount: 1900 -> 0`) and `1b38c473-e517-4db9-a7a0-460a1f315234` (`due_amount: 0 -> 1600`), net `-₹300.00` (`migrations/proposals/reconcile_two_financial_discrepancies.sql`). | Explicit owner financial sign-off (Decision 2 in `CWP_PRODUCTION_RECONCILIATION_OWNER_DECISIONS.md`) before `chk_bookings_balance_eq` constraint validation. |
| **B-05** | **Staff PIN Legacy Column Decision (`OPS-P1C-PIN`)** | `staff_auth.display_pin` still exists in schema and is nulled on write by `db/repositories/staffAuthRepo.js:30,36`. Production has `4/4` `scrypt:` `pin_hash` rows. | Staging verification of all 4 staff login/reset flows + `OPS-P1C-PIN` sign-off -> deploy code removing `display_pin` reads/writes -> then run `drop_staff_auth_display_pin.sql`. |
| **B-06** | **Legacy `subscriptions` Table Decision (`OBS-Q1-LEG`)** | `19` active `subscriptions` rows exist in production (all 19 customers already have canonical `bookings`; `44/44` `route_stops` link via `booking_id`). Code callers remain in `dccService.js`, `adminService.js`, `bookingService.js`, `dccDailyJobsRepo.js`, `routesRepo.js`, `staffPortalService.js`, and `047`. | Owner choice: Option 1 (Archive `'stopped'` + rename) / Option 2 (Read-only retention) / Option 3 (Drop after JS & `047` cleanup). Note: `dccService.js` dead `repos.subscriptions` calls must be removed before deployment. |
| **B-07** | **Staff PWA Physical-Device Verification** | Phase 9 `staff-react/` verified in headless Desktop Chrome (`5/5`), **not** on physical Android Chrome or iOS Safari hardware. Live GPS ping SSE remains in Vanilla `/staff`. | Complete `CWP_STAFF_PWA_ACCEPTANCE_CHECKLIST.md` Sections A, B, C, D on staging. |
| **B-08** | **Pending Phase 1D Public Copy (`UX-P1D-COPY`) & Vanilla Staff Cookie Switch (`UX-SEC-01`)** | `public/home.html:720` and `public/js/home.js:1142,1172` still contain unapproved GST/booking wording; `public/js/staff-portal.js:30,59-76,198-201` still stores `cwp_staff_token` in `localStorage`/`sessionStorage` and sends Bearer headers. | Obtain `UX-P1D-COPY` owner sign-off; either complete `UX-SEC-01` 6-point staging cookie switch on `staff-portal.js` or retire `/staff` in favor of `/staff/react`. |
| **B-09** | **Test & Hygiene Debt** | `npm test` fails at `tests/test_leads_convert_catalog_qa.js:16` (`v2-leads.js?v=2.2.3` regex vs `v=2.2.7` in `index.html`); `local_data.json` / `appState` runtime fallback still exists in `server.js`; `ALLOWED_ORIGINS` (`OPS-P1A-CORS`) must be set in Railway env. | Update stale regex test; fail closed on Neon unavailability in prod; verify `ALLOWED_ORIGINS` in staging & prod env. |

---

## 2. Phase 11 Release-Readiness Workstreams (Do Not Execute Now)

### 2.1 Legacy Dependency Proof (Pre-Retirement Audit)
Before deleting any legacy file or route (`/admin` Vanilla V2, `/staff` Vanilla, `public/js/app.js`, `public/css/style.css`, `Index.html`, `sw.js`, `v2-hybrid-packages.js`, `v2-playground.js`, `subscriptions` SQL references, `local_data.json` fallback):
- Produce automated reference scan (`0` `<script>`/`<link>`/`fetch` callers) and server access-log proof over a minimum staging/canary observation window showing zero active production traffic to retired routes/actions.
- Confirm `sw.js` at `/` is cleanly superseded or unregistered without breaking `/staff/react/sw.js` (`/staff/react` scope) or `/admin/sw.js` (push notifications).

### 2.2 Feature Parity & Regression Evidence
- **Admin Parity:** All 14 modules in `CWP_REACT_ADMIN_MIGRATION_BACKLOG.md` migrated out of `VanillaBridgePage` onto PostgreSQL-backed `/api/v1/*` and verified with Playwright E2E across all D-17 roles (`superadmin`, `business_unit_admin`, `city_manager`, `finance_admin`, `supervisor`).
- **Staff Parity:** All daily workflows + live GPS telemetry (if retained) verified on `/staff/react` across physical Android Chrome and iOS Safari.
- **Full Suite Green:** `npm test`, `tests/test_phase1a..9*`, `tests/e2e_brd/run_e2e.js`, and `npm run test:e2e` passing against a disposable/staging PostgreSQL database (no mocked-only substitutes for DB integration).

### 2.3 Data Reconciliation & Financial Sign-Off
- Execute `049`–`056` on a **clone/branch of production Neon DB** in staging first (`migrate.js` with advisory lock `742190, 1001`).
- Run `reconciliationService.runFullReconciliation()` + `contractService.reconcileContractEntitlements()` against migrated staging data and confirm:
  - `bookings` with `business_unit_id IS NULL` = `0`
  - `bookings` with `total_amount <> paid_amount + due_amount` = `0`
  - `staff_auth` without `scrypt:` `pin_hash` = `0`
  - `schemaPreflight` reports `missingTables: []`, `missingColumns: []`.

### 2.4 Controlled UAT
- **Participants:** Owner (`superadmin`), Finance Admin, Varanasi City Manager / Supervisor, and 2–4 field cleaners on physical Android/iOS phones.
- **Duration & Scope:** Minimum 3–5 operational days on staging/parallel pilot covering morning DCC route execution, car wash + add-on completion, Solar AMC quote -> contract -> visit, manual payment recording/allocation/refund, attendance punch + payroll calculation, and `Noida` vs `Varanasi` isolation test.

### 2.5 Backup, Restore & Rollback Rehearsal
- **Pre-Deploy Neon Snapshot:** Create explicit Neon branch/restore point and verify `protected: true` retention; record point-in-time recovery timestamp.
- **Restore Rehearsal:** Restore the snapshot to a disposable Neon branch and verify row counts, `meta.schema_migrations` checksums, and `/health` pass before touching production.
- **Code & UI Rollback Strategy:**
  - Keep `/admin` (Vanilla V2) and `/staff` (Vanilla) mounted behind coexistence feature flags during initial rollout so traffic can fall back to `/admin` or `/staff` without DB rollback, **provided** Phase 1A/1B security/financial invariants remain intact (never re-enable `display_pin`, `"Mark Leave" -> deactivate`, or ledger bypasses).
  - Document exact rollback steps for Railway service revision + Neon restore point in case of non-backward-compatible DDL (`051` `display_pin` drop / `subscriptions` archival).

### 2.6 Staged Deployment Sequence
1. **Stage 1 (Staging Neon Branch + Railway Staging):** Deploy code + run `049`–`056` + approved backfills (`VNS-HQ`, `-₹300` reconciliation) + run full E2E & physical Staff PWA UAT.
2. **Stage 2 (Production DB Maintenance Window — Authorized Separately):** Take Neon snapshot -> run `049` + `050`–`056` + approved data reconciliations -> run post-DDL verification queries -> deploy app code (React + Vanilla coexistence active).
3. **Stage 3 (Canary Role Cutover):** Route internal Admin & Staff users to `/admin/react` and `/staff/react` with `/admin` and `/staff` retained read-ready as emergency fallback.
4. **Stage 4 (Legacy Retirement — Separate Final Approval):** Only after zero-regression monitoring window passes, remove `VanillaBridgePage`, `public/js/app.js`, `public/css/style.css`, `v2-hybrid-packages.*`, `v2-playground.*`, and retire legacy routes/scripts per `OBS-Q1-LEG` and `OPS-P1C-PIN`.

### 2.7 Post-Deployment Monitoring
- Monitor structured JSON logs (`lib/logger.js` + `X-Request-Id`), HTTP `401`/`403`/`500` rates, `job_execution_logs` (`dcc_missed_sweep`, `auto_verify_expired_jobs`), `domain_outbox_events` backlog, SSE connection health, and `syncCompletions` conflict rates for 7 days post-cutover.

---

## 3. Legacy Retirement Exit Criteria (All Must Be TRUE)

1. `0` unmigrated production dependencies on `subscriptions`, `subscription_vehicles`, `display_pin`, `local_data.json`, or `public/js/app.js`.
2. `100%` of Admin daily workflows verified on `/admin/react` against PostgreSQL-backed `/api/v1/*`.
3. `100%` of Staff daily workflows verified on `/staff/react` on physical Android Chrome & iOS Safari.
4. Production financial ledger reconciles (`0` invariant exceptions; all owner-authorized corrections audited).
5. Backup restore and rollback rehearsed successfully.
6. Explicit written owner sign-off to retire legacy portals and routes.
