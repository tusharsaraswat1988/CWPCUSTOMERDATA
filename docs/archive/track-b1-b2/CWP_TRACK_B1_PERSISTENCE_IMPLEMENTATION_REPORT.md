# CWP Track B1 — PostgreSQL Persistence Implementation Report

**Document ID:** `CWP_TRACK_B1_PERSISTENCE_IMPLEMENTATION_REPORT`  
**Workstream:** Track B1 — PostgreSQL Persistence Integration Engineering (Phases 3–7)  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Repository:** `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git`  
**Branch / HEAD:** `handoff/office-laptop-dec-2026` @ `3855f7eab9837dea5dad1d6f4ac11b257083c71a`

---

## 1. Executive Summary

Track B1 delivered **five new PostgreSQL repository adapters** covering all Phase 3–7 target schemas (`migrations/052–056`), exported cleanly from `db/repositories/index.js`, and verified locally with isolated query-mock tests (**6/6 passed**).

**No database connections, DDL, or DML were executed.** Migrations `049`–`056` remain strictly unexecuted pending owner DDL authorization.

---

## 2. Exact In-Memory Store Inventory (15 Factories + Idempotency)

| Workstream | Service File | Factory | Target Migration | PG Adapter Created |
|---|---|---|---|---|
| **B** | `services/catalogueService.js` | `createInMemoryCatalogueStore` | `052` | `db/repositories/catalogueEntitlementsPgRepo.js` |
| **B** | `services/entitlementService.js` | `createInMemoryEntitlementStore` | `052` | `db/repositories/catalogueEntitlementsPgRepo.js` *(+ existing `entitlementsRepo.js`)* |
| **C** | `services/operationalCalendarService.js` | `createInMemoryCalendarStore` | `053` | `db/repositories/bookingCalendarPgRepo.js` |
| **C** | `services/slotCapacityService.js` | `createInMemorySlotStore` | `053` | `db/repositories/bookingCalendarPgRepo.js` |
| **C** | `services/unifiedBookingService.js` | `createInMemoryBookingStore` | `053` | `db/repositories/bookingCalendarPgRepo.js` |
| **D** | `services/dccRecurrenceService.js` | `createInMemoryDccStore` | `053`–`054` | `db/repositories/bookingCalendarPgRepo.js` + `contractsPgRepo.js` |
| **D** | `services/contractService.js` | `createInMemoryContractStore` | `054` | `db/repositories/contractsPgRepo.js` |
| **E** | `services/financialLedgerService.js` | `createInMemoryLedgerStore` | `055` | `db/repositories/financeGstPgRepo.js` |
| **E** | `services/gstInvoiceService.js` | `createInMemoryInvoiceStore` | `055` | `db/repositories/financeGstPgRepo.js` |
| **E** | `services/receivablesService.js` | `createInMemoryReceivablesStore` | `055` | `db/repositories/financeGstPgRepo.js` |
| **F** | `services/workforceMasterService.js` | `createInMemoryWorkforceStore` | `056` | `db/repositories/workforcePayrollPgRepo.js` |
| **F** | `services/attendanceShiftService.js` | `createInMemoryAttendanceStore` | `056` | `db/repositories/workforcePayrollPgRepo.js` |
| **F** | `services/staffOperationsService.js` | `createInMemoryOperationsStore` | `056` | `db/repositories/workforcePayrollPgRepo.js` |
| **F** | `services/compensationService.js` | `createInMemoryCompensationStore` | `056` | `db/repositories/workforcePayrollPgRepo.js` |
| **F** | `services/payrollEngineService.js` | `createInMemoryPayrollStore` | `056` | `db/repositories/workforcePayrollPgRepo.js` |
| *Cross* | `services/idempotencyService.js` | `createInMemoryIdempotencyStore` | `050` | `public.idempotency_keys` (existing seam) |

---

## 3. Architectural Guarantees Enforced

- **No silent fallback:** Every adapter runs `checkReadiness()` via `to_regclass('public.<table>')` and throws explicit `PERSISTENCE_UNAVAILABLE` (HTTP `503`) if required schema tables are absent.
- **Parameterized SQL & explicit transactions:** All writes use `$1, $2, ...` placeholders inside `BEGIN` / `COMMIT` / `ROLLBACK`.
- **Append-only ledgers:** `entitlement_ledger`, `financial_ledger_entries`, `contract_events`, `payroll_audit_events` are strictly INSERT-only.
- **Domain integrity preserved:**
  - `entitlement_accounts` uses `FOR UPDATE` locking and rejects overdraw.
  - `slot_reservations` enforces 15-min step alignment, closure checks, capacity locking, and idempotency.
  - Only `company_missed` work occurrences may create `carry_forward_obligations` (`customer_unavailable` never does).
  - `refund_requests` strictly rejects `pending_verification` / unverified payments; `issueInvoice` defaults `billing_trigger` to `'advance'`; zero hardcoded GST rates.
  - `salary_settlements` rejects non-finalized payroll runs; zero invented fuel, proration, or incentive formulas.

---

## 4. Remaining Dependencies & Next Authorized Task

- **Live `/api/v1/*` route wiring:** Routers continue using existing in-memory defaults until Track B2 executes Migrations `049`–`056` against an authorized staging PostgreSQL database and cuts over router DI factories to these adapters.
- **Pending Owner Decisions:** Fuel allowance (`D-10`), joining-date proration & incentives (`D-09`), GST tax rates (`D-12`), and refund approval threshold (`D-17`).
- **Pending Security Review:** 3 assertions in `tests/test_admin_security_basic_01_qa.js` (unchanged).
- **Exact Next Authorized Task:** Owner DDL authorization and staging execution of **Migrations `049`–`056`** (Track B2), followed by wiring the 5 new PG adapters into `/api/v1/*` routers and running live PostgreSQL integration tests.
