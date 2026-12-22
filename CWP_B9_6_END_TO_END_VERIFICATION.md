# CWP WS-B9.6 — End-to-End Functional Verification

**Timestamp (`Asia/Kolkata`):** 2026-12-22 17:50 IST  
**Database Target:** Neon DB-DEV (`ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech`)  
**Safety Compliance:** Zero artificial financial transactions persisted to DB-DEV; zero DDL/migrations/resets; zero Production access.

---

## Journey 1: Customer to Operations
- **Path Traced:** Admin login -> `CustomersPage` (`GET/POST /api/v1/crm/customers`) -> Vehicle & Location lookup -> `BookingsPage` (`GET /api/v1/bookings/slots`, `POST /api/v1/bookings` / `legacy-create`) -> `OperationsPage` / `RoutesPage` (`GET /api/v1/bookings/special-jobs`, `GET /api/v1/ops/dcc/reports`).
- **Evidence:**
  - `tests/test_b9_3_integrated_rc.js` (Scenario 1 & 2) — **PASS**: Verified CRM customer/vehicle retrieval, catalogue/slot availability, ops routes, DCC contracts, and renewal runs against DB-DEV.
  - `tests/test_b9_5_closure.js` (Test 2) — **PASS**: Verified CRM server-side pagination, search, sorting, and BU/City isolation.
- **Verdict:** **PASS**

## Journey 2: Operations to Staff
- **Path Traced:** Admin assigns job (`POST /api/v1/bookings/special-jobs/:id/assign` or route assignment) -> Staff logs in (`POST /api/v1/auth/staff/login`) -> Staff loads authorized work (`GET /api/v1/workforce/me/today`, `GET /api/v1/workforce/me/roster`) -> Staff starts/completes job (`POST /api/v1/bookings/special-jobs/:id/start`, `POST /api/v1/workforce/me/sync-completions`, `POST /api/v1/workforce/me/dcc-completions`) -> Admin sees updated status in `OperationsPage`.
- **Evidence:**
  - `tests/test_b9_3_integrated_rc.js` (Scenario 4 & 6) — **PASS**: Verified `TST-CLN-01` PIN login, `/me/roster`, `/me/attendance`, `/me/history`, and Playwright Admin+Staff smoke.
  - `routes/v1/workforceRouter.js` + `services/offlineSyncService.js` — Verified `job.assigned_staff_id === staff.id` ownership check and capability enforcement.
- **Verdict:** **PASS**

## Journey 3: Offline Staff Execution
- **Path Traced:** Staff loads authorized roster (`useStaffRoster.js` -> `saveAuthorizedRoster` in IndexedDB `cwp_staff_react_offline_v1`) -> Connectivity drops -> Work queued via `executeOrQueue` into `syncQueue` -> Reload/restart preserves `syncQueue` -> Connectivity returns -> `flushQueue()` replays `otherItems` first, then `batchItems` to `POST /api/v1/workforce/me/sync-completions` with `clientMutationId` -> Duplicate retries return `idempotent: true` -> 401 pauses queue with `"Session expired. Sign in again to sync."`.
- **Evidence:**
  - `tests/test_b8_2_isolation_and_offline.js` (Tests 1, 3, 4) — **PASS**: Verified `OfflineSyncService` idempotency & server-conflict protection, IndexedDB persistence across reload, and transient 503 recovery sync.
- **Verdict:** **PASS WITH LIMITATION** (Solar visit completions in `StaffSolarVisitsPanel.jsx` are online-only).

## Journey 4: Payment and Receivables
- **Path Traced:** Admin records manual payment (`POST /api/v1/finance/payments` with `idempotencyKey` and `referenceNo`) -> Payment enters `pending_verification` -> Admin confirms or rejects (`POST /api/v1/finance/payments/:id/verify`) -> Confirmed payment appends `credit` to `financial_ledger_entries` -> Admin allocates to invoice/booking (`POST /api/v1/finance/payments/:id/allocate`) -> `invoices.outstanding_balance` and `bookings.due_amount` update -> `GET /api/v1/finance/receivables` and `GET /api/v1/finance/customers/:id/dues` reflect consistent canonical balances.
- **Defects Found & Fixed in WS-B9.6:**
  1. `FinancePage.jsx` sent `{ decision: 'reject' }` while `financeRouter.js` only checked `body.status === 'rejected'`, causing rejected payments to be confirmed! **Fixed.**
  2. `FinancePage.jsx` sent `referenceNumber` instead of `referenceNo` and lacked `idempotencyKey` on payment recording. **Fixed.**
  3. `FinancePage.jsx` missed React Query invalidations for subledger, receivables, reconcile, and invoices after verify/allocate/reverse. **Fixed.**
- **Evidence:**
  - `tests/test_b9_6_workflow_assurance.js` (Tests 1 & 3) — **PASS** (verified reject decision sets `rejected` with zero ledger credit, and live DB-DEV `invoices.outstanding_balance >= 0` & `/api/v1/finance/receivables` consistency).
  - `tests/test_b9_3_integrated_rc.js` (Scenario 5) — **PASS**.
- **Verdict:** **PASS**

## Journey 5: Reports and Exports
- **Path Traced:** Admin opens `/admin/reports` (`ReportsPage.jsx`) -> Selects authorized report -> Applies BU/City/Date filters -> Runs canonical `/api/v1/*` query -> Exports CSV via `sanitizeCsvCell` (formula prefix `=`, `+`, `-`, `@`, `\t`, `\r` neutralized with `'`) and `buildSafeCsvFilename`.
- **Defects Found & Fixed in WS-B9.6:**
  - `finance_payments` report column accessed `r.reference_number` instead of `r.reference_no || r.reference_number`. **Fixed.**
- **Evidence:**
  - `tests/test_b9_5_closure.js` (Test 4) — **PASS**: Verified D-17/D-18 report authorization, CSRF, and CSV formula sanitization.
- **Verdict:** **PASS WITH LIMITATION** (Client-side CSV export is capped to `200`–`500` rows per fetch; explicitly disclosed via `rowLimitNote`).
