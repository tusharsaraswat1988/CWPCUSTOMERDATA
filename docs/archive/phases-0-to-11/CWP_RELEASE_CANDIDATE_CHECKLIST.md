# CWP — Release Candidate Checklist

**Date (`Asia/Kolkata`):** `2026-12-17`  
**Release Candidate Verdict:** **`CANDIDATE CODE READY / FULL-STACK ACCEPTANCE `BLOCKED` ON `DB-DEV` & OWNER DECISIONS`**

---

## 1. Verification Status by Layer

| Layer | Status | Evidence |
|---|---|---|
| **Code Verified** | **`FIXED`** | All Phase 1 + Phase 2 Wave 1/2 + `P2-DEF-001`–`P2-DEF-006` + `060_admin_notification_reads.sql` implemented. |
| **Mock Tested (`MOCK PG / PENDING DB-DEV`)** | **`VERIFIED` (Mocked)** | `22 / 22` Node QA & contract suites PASS (`NODE_FAILED: 0`). |
| **Browser Verified (`MOCKED API / UI CONTRACT`)** | **`VERIFIED` (Mocked UI)** | `test_phase10_stage10_3_browser_e2e.js` (**7/7 PASS**), `test_phase1_browser_workflows_e2e.js` (**8/8 PASS**), `test_phase2_browser_workflows_e2e.js` (**8/8 PASS**), 0 page errors. **NOT full-stack PG acceptance.** |
| **Builds & Typecheck** | **`VERIFIED`** | `npm run build:admin` PASS, `npm run build:staff` PASS, `npm run typecheck:staff` PASS. |
| **Real PostgreSQL Verified (`DB-DEV`)** | **`BLOCKED`** | Pending `P1-01` (`DB-DEV` branch clone from `DB-B`). |
| **Physical Device Tested (Staff PWA)** | **`OPEN`** | Physical Android/iOS camera, GPS, and offline-to-online sync UAT pending. |
| **Owner Policy Decisions** | **`BLOCKED`** | `D-10` (Payroll fuel/proration), `D-12` (GST matrix), `D-13` (Refund threshold), `D-15` (Live GPS tracking). |

---

## 2. Pre-Release Gate Checklist

- [x] `P2-DEF-001`–`P2-DEF-006` fixed and verified in unit/contract/browser suites.
- [x] Migration `059` checksum restored (`ac7ce51`) and `060_admin_notification_reads.sql` authored idempotently.
- [x] `D-10`, `D-12`, `D-13`, `D-15` confirmed fail-closed.
- [ ] Provision `DB-DEV` (`P1-01`), apply `059`/`060`, and pass `test_phase1_pg_integration.js` + `test_phase2_pg_integration.js`.
- [ ] Execute full-stack browser E2E against live `server.js` + `DB-DEV` (Customer → Catalogue → Quote → Booking → Slot → Assignment → Staff Job → Completion → Entitlement → Finance → Payment → Payroll).
- [ ] Complete physical Android/iOS Staff PWA UAT (offline `special_start` + `special_complete` + photo upload + leave request).
- [ ] Obtain owner sign-off on `D-10`, `D-12`, `D-13`, `D-15` (or explicit launch deferral).
