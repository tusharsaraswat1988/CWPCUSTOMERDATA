# CWP Phase 7 — Payroll & Salary Settlement Specification (Objectives E & F)

**Owner Module:** [`services/payrollEngineService.js`](file:///d:/cwp%20customer%20data%20app/services/payrollEngineService.js)  
**Router:** [`routes/v1/payrollRouter.js`](file:///d:/cwp%20customer%20data%20app/routes/v1/payrollRouter.js)

## 1. Payroll State Machine
`draft` → `calculated` → `pending_approval` → `approved` → `finalized` → `partially_settled` → `settled` (or `reversed` with mandatory reason when `totalSettled === 0`).

## 2. Reproducibility & Uniqueness Invariants
- `calculatePayroll` computes `sourceHash` (SHA-256) over deterministic sorted attendance, verified work snapshots, advances, incentives, deductions, and reimbursements.
- Enforces the two ADR-13 / Roadmap component-scoped uniqueness rules:
  1. `(workOccurrenceId, staffId, earningComponentCode)` unique among active items (`DUPLICATE_PAYROLL_OCC_COMPONENT`).
  2. `(workOccurrenceId, staffId)` unique for `per_job_fee` / `per_car_fee` (`DUPLICATE_PAYROLL_BASE_PIECE_RATE`), allowing multi-component earnings (`per_job_fee` + `incentive_bonus`) on the same occurrence.
- Finalized runs are immutable (`PAYROLL_IMMUTABLE`); concurrent operations on the same `payrollRunId` are guarded by `inFlightRuns` mutex (`409 CONCURRENT_PAYROLL_LOCK`).

## 3. Salary Settlement & Phase 6 Ledger Integration
- Approval (`approved`) NEVER marks salary as paid (`totalSettled === 0`).
- `recordSettlement` supports `bank_transfer`, `upi`, `cash`, `other` with `payoutAccountId`, `referenceUtr`, `recordedBy`, `verificationStatus`, `evidenceRef`, `notes`, and `idempotencyKey`.
- Partial settlements update `totalSettled` and transition `finalized` → `partially_settled` → `settled`, rejecting over-settlement (`OVERSETTLEMENT_DENIED`).
- Posts a `salary_settlement` debit entry to Phase 6 `financialLedgerService` (`ledgerCategory: 'salary_settlement'`) and emits `payroll.salary.settled` to `outboxService`, strictly separate from customer refund workflows.
