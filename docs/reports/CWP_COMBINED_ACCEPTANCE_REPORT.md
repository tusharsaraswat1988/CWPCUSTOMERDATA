# CWP — Combined Acceptance Report (Post-Migration Scope Audit & Final Regression Closure)

**Date:** 24 December 2026  
**Feature Branch:** `feat/finance-canonical-billing-remediation` (`main` untouched at `279bd3c`)  
**Environment:** DB-DEV only (`ep-weathered-frost-bi6gwflo`, `schemaReady: true`, `60/60` migrations)

## 1. Deliverables
- Migration 089 Scope Audit: [CWP_MIGRATION_089_SCOPE_AUDIT.md](file:///d:/cwp%20customer%20data%20app/docs/reports/CWP_MIGRATION_089_SCOPE_AUDIT.md)
- Migration 090 Security Review: [CWP_PAYROLL_MIGRATION_090_SECURITY_REVIEW.md](file:///d:/cwp%20customer%20data%20app/docs/reports/CWP_PAYROLL_MIGRATION_090_SECURITY_REVIEW.md)
- Track A & Track B Reports: [CWP_D17_RBAC_IMPLEMENTATION_REPORT.md](file:///d:/cwp%20customer%20data%20app/docs/reports/CWP_D17_RBAC_IMPLEMENTATION_REPORT.md), [CWP_PAYROLL_ATTRIBUTION_MIGRATION_REPORT.md](file:///d:/cwp%20customer%20data%20app/docs/reports/CWP_PAYROLL_ATTRIBUTION_MIGRATION_REPORT.md)

## 2. Final Regression Results (Task 4)
| Suite | Exact Result | Notes |
|---|---|---|
| `node --env-file=.env tests/test_d17_rbac_and_payroll_attribution_migration.js` | **PASS (5/5)** | Track A RBAC + Track B Migration `090` (`23505`, finalize, void) |
| `node tests/test_p0_payroll_financial_integrity.js` (DB-DEV `TEST_DATABASE_URL`) | **PASS (7/7 checks)** | `FIN-01`, `FIN-04`, `FIN-06`, rollback, cross-BU isolation |
| `node tests/test_phase1c_migration_safety.js` | **PASS (11/11)** | Zero missing repo tables/functions/sequences |
| `node --env-file=.env tests/test_finance_canonical_billing_remediation.js` | **PASS (6/6)** | Canonical `billing_documents` + `schemaPreflight` |
| `node tests/test_b9_6_workflow_assurance.js` | **PASS (3/3)** | Finance, Payroll/Workforce isolation & DB-DEV read-only checks |
| `node tests/test_track_b1_pg_adapters.js` | **PASS (6/6)** | Entitlements, slots, contracts, refunds/invoices, payroll settlement |
| `db.readinessCheck()` on DB-DEV | **PASS (`schemaReady: true`)** | `60/60` migrations, `0` missing tables/columns, `0` checksum errors |
| `node tests/test_b5_b2_security_and_tx_remediation.js` | **8 PASS / 1 FAIL (Test 2)** | Test 9 (DB-DEV rolled-back TX) **PASS**. Test 2 (after supplying deterministic `idempotencyKey` and valid `bookingId`) exposed a **real P1 Cross-BU IDOR gap** in `routes/v1/financeRouter.js:940-960` / `services/creditAndRefundService.js:1168`: `POST /api/v1/finance/payments/:id/allocate` calls `allocatePaymentToDocuments` without calling `assertRecordBuAccess(scope, payment)` or passing `scope`, allowing `buAAdmin` to allocate a `BU_B` payment instead of returning `403`. (`financeRouter.js` left untouched per strict directive.) |

## 3. Strict Boundaries Confirmed
- Zero Production DB access/writes, zero Railway actions, zero `main` merges/pushes, zero Google Sheets modifications, zero additional migrations, and zero edits to `financeRouter.js`, `orgScopeService.js`, or preserved payroll/attendance files.

**STOPPED — Awaiting owner review.**
