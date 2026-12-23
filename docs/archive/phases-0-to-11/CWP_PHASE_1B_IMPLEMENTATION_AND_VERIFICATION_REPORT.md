# CWP Phase 1B: Financial Ledger & Transaction Integrity — Implementation and Verification Report

**Verdict:** `PHASE 1B IMPLEMENTATION COMPLETE — READY FOR INDEPENDENT AUDIT`

---

## 1. Executive Summary

Phase 1B financial ledger, transaction atomicity, cron reliability, and Admin V2 compatibility remediations have been implemented on branch `feat/phase-1b-financial-integrity` (branched from Phase 1A commit `2fc70e3436100ebd8aa1b8e156500d586635a23c`, parent `306728666dd46929739b6e2e4cd4b58aa3c7b0d5`).

All changes are strictly code-only (`0` DDL/migrations, `0` production DB queries, `0` commits or pushes). Both the new isolated Phase 1B suite (`13/13` passed) and the Phase 1A security regression suite (`25/25` passed) pass with exit code `0`.

---

## 2. Implemented Changes by Work Package

### Package A & B: Financial Authority, Ledger Integrity & ₹300 Discrepancy
1. **`bookingsRepo.createBooking` (`db/repositories/bookingsRepo.js`):**
   - Explicitly writes `paid_amount = 0`, `due_amount = effTotalAmount`, `payment_status = 'unpaid'`, `historical_classification = 'verified'`, and `business_unit_id` (defaulting to active `VNS-HQ` / primary active BU if omitted) in `INSERT INTO public.bookings` — eliminating the `+₹1,600` missing-due path.
   - Resolves addon `unit_price` strictly from `public.addons` in the database (ignoring client-supplied `unitPrice`).
   - Removed `.catch(() => null)` around `bookingConsumablesRepo.provisionForBooking`.
2. **`bookingsRepo.updateBooking` (`db/repositories/bookingsRepo.js`):**
   - Removed direct `paymentStatus` mutation from `updateBooking` and `.catch(() => null)` around `syncAfterBookingUpdate`.
   - Automatically invokes `paymentsRepo.recalculateBookingPaymentSummary(id, runner)` whenever `totalAmount` is updated.
3. **`paymentsRepo.recalculateBookingPaymentSummary` (`db/repositories/paymentsRepo.js`):**
   - Preserves `historical_classification = 'legacy_unverified'` when `confirmedPaid === 0`, while still syncing `paid_amount = 0` and `due_amount = total_amount` so `total_amount = paid_amount + due_amount` holds even after cancellation/waiver.
4. **`bookingService.createBooking` & `cancelAndSettleCentralBooking` (`services/bookingService.js`):**
   - `createBooking`: Ignores client-supplied `servicePrice` and `paymentStatus`; resolves DCC booking totals from server-side catalog (`packages` / `services` + vehicle `seater_type`) and forces `paymentStatus = 'unpaid'`.
   - `cancelAndSettleCentralBooking`: Queries real `confirmedPaid` from `payment_allocations` joined to `payments` (`status = 'active'` AND `verification_status = 'confirmed'`).
     - `'waive'`: Sets `total_amount = confirmedPaid` (zeroing remaining due; `0` when unpaid) — eliminating the `-₹1,900` stale-due path.
     - `'prorata_paid'`, `'prorata_pending'`, `'payment_denied'`: Rejects `settledAmount < confirmedPaid` and delegates `paid_amount`, `due_amount`, and `payment_status` strictly to `recalculateBookingPaymentSummary` (never fabricating `payment_status = 'paid'` without confirmed allocations).
   - Removed `.catch(() => null)` on `auditLogs.logChange`.
5. **`server.js` (`createBooking` & `updateBooking`):**
   - `createBooking`: Uses catalog `svc.price_5_seater` / `svc.price_5_plus_seater`, uses `catalogAddon.price` (ignoring client `unitPrice`), and forces `paymentStatus: 'unpaid'`.
   - `updateBooking`: Rejects client attempts to directly set `paymentStatus` to `'paid'`/`'partial'`/`'overpaid'` or `'unpaid'` when confirmed allocations exist; rejects `totalAmount < paid_amount`; wraps `updateBooking`, `deallocateBookingOperationalState`, and `auditLogs.logChange` in `db.withTransaction` without `.catch(() => null)`.
6. **`paymentService.js` & `catalogRepo.deletePackage`:**
   - `paymentService.js`: Removed `.catch(() => null)` on all 5 `auditLogs.logChange` calls; added explicit active-allocation ceiling check in `allocatePayment`.
   - `catalogRepo.deletePackage`: Guards against deleting packages referenced by existing `bookings` (`409 PACKAGE_IN_USE`).

### Package C: Atomic Work Completion & Entitlement Deduction
1. **`services/bookingService.js`:** Removed `runOptionalInTx` (`SAVEPOINT`) wrappers around `reserveCredit`, `consumeReservedCredit`, and `auditLogs.logChange` in `createBooking` and `completeJob`.
2. **`server.js` (`completeSpecialJob`):** Wrapped `findByIdForUpdate`, `completeJob`, `consumeReservedCredit`, `findById`, and `auditLogs.logChange` in a single `db.withTransaction` with zero `.catch(() => null)` suppression.
3. **`services/offlineSyncService.js` (`processCompletionBatch`):**
   - Wrapped `item.jobId` completion (`findByIdForUpdate`, `completeJob`, `consumeReservedCredit`, `auditLogs.logChange`) in `db.withTransaction` when DB is configured.
   - Added retry idempotency for already `completed`/`verified` jobs owned by the staff member (`idempotent: true` without re-consuming credit).

### Package D: Cron & Background-Job Reliability
- **`server.js`:**
  - Replaced dead `dccService.markMissedJobs()` in `scheduleDCCMissed` with `runDccMissedSweep()` calling `repos.dccDailyJobs.sweepMissedForDate(todayIst)` (scoped to `job_date = $1::date AND status = 'auto_generated'`).
  - Replaced dead `repos.serviceJobs.autoVerifyCompleted(cutoff)` in `autoVerifyServiceJobs` with `runAutoVerifyExpiredJobs()` calling `repos.serviceJobs.autoVerifyExpiredJobs()`.
  - Exported `runDccMissedSweep` and `runAutoVerifyExpiredJobs` for deterministic testing.

### Package E: Admin V2 Compatibility
- **Active UI Ownership (Verified):** `/admin` -> `public/admin-v2/index.html` -> `public/admin-v2/js/v2-bookings.js`, `public/admin-v2/js/v2-payments.js`.
- **`public/admin-v2/js/v2-bookings.js`:** Only sends `paymentStatus` in `updateBooking` when changed; surfaces backend validation errors via `showEditErr(msg)` and `showToast(msg, 'error')` without closing the modal or mutating state.
- **`public/admin-v2/js/v2-payments.js`:** Wrapped `v2PayDetailBody` click handler actions (`reversePaymentAllocation`, `allocatePayment`, `verifyStaffPayment`, `correctOrReversePayment`) in `try / catch` with `toast(err.message, 'error')`.
- **`public/admin-v2/index.html`:** Bumped cache-busters to `v2-payments.js?v=1.0.1` and `v2-bookings.js?v=2.3.35`.

---

## 3. File-Level Change Matrix

| File | Type | Summary of Changes |
|---|---|---|
| `db/repositories/bookingsRepo.js` | Modified | Explicit `paid_amount`, `due_amount`, `unpaid`, `business_unit_id`, `historical_classification`; DB addon price lookup; `recalculateBookingPaymentSummary` on `totalAmount` update; removed `.catch(() => null)`. |
| `db/repositories/paymentsRepo.js` | Modified | `recalculateBookingPaymentSummary` syncs `due_amount` on `legacy_unverified` while preserving classification. |
| `db/repositories/catalogRepo.js` | Modified | `deletePackage` blocks deletion when referenced by `bookings` (`409`). |
| `services/paymentService.js` | Modified | Removed `.catch(() => null)` on `auditLogs.logChange`; added allocation ceiling check in `allocatePayment`. |
| `services/bookingService.js` | Modified | Server-side DCC pricing & `unpaid` default; removed `SAVEPOINT` (`runOptionalInTx`) on entitlement/audit ops; fixed `cancelAndSettleCentralBooking` waiver/prorata invariants; fixed local fallback `servicePrice` reference. |
| `services/offlineSyncService.js` | Modified | Transactional `item.jobId` completion + `consumeReservedCredit` + `auditLogs.logChange` + retry idempotency. |
| `server.js` | Modified | `createBooking` & `updateBooking` financial authority; transactional `completeSpecialJob`; wired `runDccMissedSweep` & `runAutoVerifyExpiredJobs`. |
| `public/admin-v2/js/v2-bookings.js` | Modified | Conditional `paymentStatus` send & error toast/inline error display on rejected `updateBooking`. |
| `public/admin-v2/js/v2-payments.js` | Modified | `try / catch` + error toast on `v2PayDetailBody` payment actions. |
| `public/admin-v2/index.html` | Modified | Cache-buster bump (`v2-payments.js?v=1.0.1`, `v2-bookings.js?v=2.3.35`). |
| `tests/test_phase1b_financial_integrity.js` | Added | 13 isolated Phase 1B tests (`DATABASE_URL=''`, `NODE_ENV='test'`). |
| `docs/security/CWP_PHASE_1B_IMPLEMENTATION_TIMELINE.md` | Added | Chronological work timeline. |

---

## 4. Financial Invariant & Transaction-Boundary Verification

- **Invariant `total_amount = paid_amount + due_amount`:**
  - Enforced on creation (`bookingsRepo.createBooking` sets `paid_amount = 0, due_amount = total_amount`).
  - Enforced on update (`bookingsRepo.updateBooking` invokes `recalculateBookingPaymentSummary` on `totalAmount` change).
  - Enforced on cancellation/waiver (`cancelAndSettleCentralBooking` sets `total_amount >= confirmedPaid` and invokes `recalculateBookingPaymentSummary`).
  - Enforced on payment allocation, reversal, and payment reversal (`paymentService` invokes `recalculateBookingPaymentSummary`).
- **Transaction Boundaries:**
  - `completeJob`, `completeSpecialJob`, `offlineSyncService.processCompletionBatch`, `cancelAndSettleCentralBooking`, `updateBooking`, and all `paymentService` methods execute job/booking mutations, entitlement mutations, and audit writes inside single `db.withTransaction` boundaries with zero `SAVEPOINT` or `.catch(() => null)` suppression.

---

## 5. Test Matrix & Exact Outcomes

| Command | Scope | Result | Exit Code |
|---|---|---|---|
| `node --check <9 modified .js files>` | Syntax validation | `ALL_SYNTAX_OK` | `0` |
| `node tests/test_phase1b_financial_integrity.js` | Isolated Phase 1B suite (13 tests covering A, B, C, D, E) | `13 passed, 0 failed` | `0` |
| `node tests/test_phase1a_security.js` | Isolated Phase 1A regression suite (25 tests) | `25 passed, 0 failed` | `0` |
| `git diff --name-only HEAD -- migrations/*.sql` | AC-DEP-01 zero-migration check | `0` files | `0` |

*Note:* All tests ran in isolated test mode (`DATABASE_URL=''`, `NODE_ENV='test'`, `isProductionDb === false`) with mocked DB/repository fixtures. Live PostgreSQL trigger/constraint behavior and live browser rendering of Admin V2 remain to be verified during staging validation.

---

## 6. Remaining Risks & Limitations

1. **Historical Production Rows:** Per scope restrictions, the 2 existing production rows with the `₹300` discrepancy (`0f1fa1c3-...` and `1b38c473-...`) were NOT modified; they require separate owner-authorized historical reconciliation (`OPS-P1B-HIST`).
2. **Staging/Browser Verification:** Live Neon PostgreSQL integration tests (triggers, `FOR UPDATE` row locks) and live Playwright/browser verification of Admin V2 modals were not run against a live DB/server in this isolated code-only phase.

---

## 7. Git Branch & Changed-File Inventory

- **Branch:** `feat/phase-1b-financial-integrity`
- **Base Commit:** `2fc70e3436100ebd8aa1b8e156500d586635a23c` (Phase 1A, untouched)
- **Modified Tracked (`10`):** `db/repositories/bookingsRepo.js`, `db/repositories/catalogRepo.js`, `db/repositories/paymentsRepo.js`, `public/admin-v2/index.html`, `public/admin-v2/js/v2-bookings.js`, `public/admin-v2/js/v2-payments.js`, `server.js`, `services/bookingService.js`, `services/offlineSyncService.js`, `services/paymentService.js`.
- **New Phase 1B Files (`3`):** `tests/test_phase1b_financial_integrity.js`, `docs/security/CWP_PHASE_1B_IMPLEMENTATION_TIMELINE.md`, `docs/security/CWP_PHASE_1B_IMPLEMENTATION_AND_VERIFICATION_REPORT.md`.
- **Preserved Untracked:** All Phase 0, architecture, roadmap, and Phase 1A controlled-commit docs remain untouched.
- **Commits/Pushes:** `0` commits, `0` pushes.

---

## 8. Exact Next Step

Proceed to independent acceptance audit of branch `feat/phase-1b-financial-integrity` (and, upon separate authorization, isolated staging DB + browser verification).
