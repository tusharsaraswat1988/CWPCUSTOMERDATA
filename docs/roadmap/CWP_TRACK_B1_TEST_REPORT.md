# CWP Track B1 — Test Report

**Document ID:** `CWP_TRACK_B1_TEST_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Branch / HEAD:** `handoff/office-laptop-dec-2026` @ `3855f7eab9837dea5dad1d6f4ac11b257083c71a`

---

## 1. Executed Tests

| Command | Result | Honesty Note |
|---|---|---|
| `node tests/test_track_b1_pg_adapters.js` | **PASS (6 passed, 0 failed)** | Isolated in-process SQL mocks. Does **NOT** claim live PostgreSQL verification. |

### Covered Assertions
1. Zero silent fallback: `assertReady()` throws `PERSISTENCE_UNAVAILABLE` (HTTP `503`) when `to_regclass` reports missing schema tables.
2. Workstream B (`catalogueEntitlementsPgRepo`): append-only `entitlement_ledger`, idempotent event handling, row lock (`FOR UPDATE`), and `ROLLBACK` on overdraw.
3. Workstream C (`bookingCalendarPgRepo`): 15-min slot step validation, closure conflict rejection (`CALENDAR_CLOSED`), `company_missed`-only `carry_forward_obligations` creation (`customer_unavailable` rejected).
4. Workstream D (`contractsPgRepo`): transactional `contracts` + append-only `contract_events` insert.
5. Workstream E (`financeGstPgRepo`): refund request rejects `pending_verification` payment (`UNVERIFIED_PAYMENT_REJECTED`); `issueInvoice` defaults `billing_trigger` to `'advance'`.
6. Workstream F (`workforcePayrollPgRepo`): salary settlement rejects non-finalized payroll run (`PAYROLL_NOT_FINALIZED`) and records `payroll_audit_events`.

---

## 2. Not Run (Out of Scope / Unauthorized in Track B1)
- Live PostgreSQL DDL/DML execution of Migrations `049`–`056`.
- Live staging PostgreSQL integration tests (requires Track B2 DDL authorization).
- `tests/test_admin_security_basic_01_qa.js` (3 pending assertions remain a separate contract review).
