# CWP Clean Production Target Rehearsal — Final Report (Phase J)

**Document ID:** `CWP_CLEAN_PRODUCTION_TARGET_REHEARSAL_FINAL_REPORT`  
**Rehearsal ID:** `CWP-REHEARSAL-20261216-01`  
**Completed At (UTC):** `2026-12-16T12:30:00Z`  
**Rehearsal Verdict:** **`REHEARSAL_PASS_WITH_KNOWN_LIMITATIONS`**  
**Production Cutover Authorization:** **`NOT_AUTHORIZED`**

---

## 1. Executive Summary

An end-to-end isolated cutover rehearsal was executed from a live read-only snapshot of Original Production (`ep-gentle-flower-aoym4u09`) onto a brand-new disposable Neon project (`solitary-lab-67784995`, host `ep-delicate-lab-bilnie07.c-5.ap-southeast-1.aws.neon.tech`, database `cwp_rehearsal_staging`).

- **Fresh Production Clone:** `94/94` base tables, `1,319` columns, `1,250` constraints, `310` indexes, `44` functions, `8` triggers, `6` sequences, `1` view, `48` migrations (`001`–`048`), and `0` MD5 mismatches across all `94` tables.
- **Migrations `049`–`057`:** Applied sequentially via `migrations/migrate.js` (`allowHistoricalDrift: true`), reaching `57` migrations and `138` base tables (`128` `public`, `9` `neon_auth`, `1` `meta`) with `0` invalid indexes and `0` unintended historical data changes.
- **Approved Data Replay:** VNS-HQ backfill (`49` bookings), Case A (`OWNER-WAIVER-0f1fa1c3`, ₹1,900 write-off), and Case B (`VNS/RCPT/26-27/0001`, ₹1,600 confirmed cash) applied atomically in a single transaction and proven idempotent on retry.
- **UAT Exclusion:** `0` UAT customers, `0` WF04 staff, `0` UAT payments, `0` UAT invoices, `0` contracts, `0` payroll runs, `0` solar inspections.
- **Financial Reconciliation:** `49` bookings, `₹67,800.00` total, `₹1,600.00` paid, `₹66,200.00` due, `₹0.00` variance — verified in both direct SQL and `GET /api/v1/finance/reconcile`.
- **Build & Regression:** `vite build` (`admin` + `staff`), `npm test` (`132/132` E2E BRD + 17 suites), all `8` targeted suites, and `3` live Playwright browser suites (`9/9`, `6/6`, `7/7`) all passed.

---

## 2. Known Limitations & Operational Findings

1. **Migration Runner `allowHistoricalDrift` & `neondb` Guard:** Default `node migrations/migrate.js` fails on `001_brd_schema.sql` due to historical SHA-256 checksum drift in `meta.schema_migrations`, and `lib/startupSafety.js` blocks local-machine migrations targeting `neondb`. Production cutover must use `runMigration({ allowHistoricalDrift: true })` from an authorized Railway/production context (or explicit cutover runner).
2. **Physical Device UAT (`GATE-05`):** Real Android Chrome and iOS Safari physical device testing remains `PENDING_DEVICE_UAT`.
3. **Production Cutover Gates (`GATE-04`, `GATE-07`, `GATE-08`, `GATE-09`, `GATE-12`, `GATE-15`):** Owner policy sign-offs, credential rotation, and explicit written cutover authorization remain required before any production cutover.

---

## 3. Deliverable Index

1. [CWP_CLEAN_TARGET_REHEARSAL_PREFLIGHT.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_CLEAN_TARGET_REHEARSAL_PREFLIGHT.md)
2. [CWP_FRESH_PRODUCTION_CLONE_VERIFICATION.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_FRESH_PRODUCTION_CLONE_VERIFICATION.md)
3. [CWP_MIGRATION_049_057_FRESH_TARGET_REHEARSAL.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_MIGRATION_049_057_FRESH_TARGET_REHEARSAL.md)
4. [CWP_APPROVED_DATA_REPLAY_REPORT.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_APPROVED_DATA_REPLAY_REPORT.md)
5. [CWP_REHEARSAL_DATA_PURITY_VERIFICATION.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_REHEARSAL_DATA_PURITY_VERIFICATION.md)
6. [CWP_REHEARSAL_FINANCIAL_RECONCILIATION.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_REHEARSAL_FINANCIAL_RECONCILIATION.md)
7. [CWP_CLEAN_TARGET_APPLICATION_ACCEPTANCE.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_CLEAN_TARGET_APPLICATION_ACCEPTANCE.md)
8. [CWP_REHEARSAL_FINAL_REGRESSION_REPORT.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_REHEARSAL_FINAL_REGRESSION_REPORT.md)
9. [CWP_REHEARSAL_FAILURE_AND_ROLLBACK_REPORT.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_REHEARSAL_FAILURE_AND_ROLLBACK_REPORT.md)
10. [CWP_CLEAN_PRODUCTION_TARGET_REHEARSAL_FINAL_REPORT.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_CLEAN_PRODUCTION_TARGET_REHEARSAL_FINAL_REPORT.md)
