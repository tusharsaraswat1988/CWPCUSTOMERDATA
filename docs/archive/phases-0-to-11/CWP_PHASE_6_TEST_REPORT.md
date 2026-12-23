# CWP Phase 6 — Test Report

**Test Date (IST):** `2026-12-16T02:54:08+05:30`  
**Environment:** Local Node.js (in-memory stores & mocked HTTP `req`/`res`; **no production/staging DB access**; `migrations/055_phase6_financial_gst_receivables.sql` unexecuted).

---

## 1. Test Scope Distinction

- **In-Memory / Mocked Engine & HTTP Handler Tests:** All 7 test groups in `tests/test_phase6_finance.js` exercise `financialLedgerService`, `gstInvoiceService`, `receivablesService`, `billingIntegrationService`, `reconciliationService`, `orgScopeService`, and `/api/v1/finance/*` against in-memory stores.
- **Real PostgreSQL DB Integration Tests:** Deferred until owner authorizes DDL execution (`049`–`055`) on a non-production database.

---

## 2. Phase 6 Suite Results (`node tests/test_phase6_finance.js`)

| # | Test Scenario | Outcome |
|---|---|---|
| 1 | Manual payment recording & duplicate UTR/idempotency detection | **PASS** |
| 2 | Partial/multiple allocations, allocation reversal, advance payments & overpayments | **PASS** |
| 3 | GST calculation (CGST+SGST, IGST, rounding), incomplete policy fail-closed guard, concurrent numbering & immutable snapshot | **PASS** |
| 4 | Credit notes, fail-closed `D-17` refund thresholds & refund processing/failure (`approved != paid`) | **PASS** |
| 5 | Receivables ageing buckets & write-off invariant | **PASS** |
| 6 | HTTP `/api/v1/finance/*` cross-BU isolation, `D-17` role isolation, bank details access & customer self-scope (`/my`) | **PASS** |
| 7 | Rollback on audit failure, contract billing integration & reconciliation (`legacy_unverified` surfaced read-only) | **PASS** |

**Summary:** **7 passed, 0 failed** (Exit `0`).

---

## 3. Phase 1–5 Regression & Syntax Verification

| Suite / Check | Result |
|---|---|
| `node tests/test_phase1b_financial_integrity.js` | **13 passed, 0 failed** (Exit `0`) |
| `node tests/test_phase1c_migration_safety.js` | **9 passed, 0 failed** (Exit `0`) |
| `node tests/test_phase2_d17_rbac.js` | **10 passed, 0 failed** (Exit `0`) |
| `node tests/test_phase2_platform_foundation.js` | **12 passed, 0 failed** (Exit `0`) |
| `node tests/test_phase3_catalogue_pricing_entitlements.js` | **6 passed, 0 failed** (Exit `0`) |
| `node tests/test_phase4_booking_calendar_slots.js` | **5 passed, 0 failed** (Exit `0`) |
| `node tests/test_phase5_contracts.js` | **11 passed, 0 failed** (Exit `0`) |
| `node --check` on Phase 6 JS files | **0 errors** (Exit `0`) |
