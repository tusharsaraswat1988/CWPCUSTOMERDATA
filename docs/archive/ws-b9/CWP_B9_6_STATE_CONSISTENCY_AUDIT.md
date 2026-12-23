# CWP WS-B9.6 — State Consistency and Failure Handling Audit

**Timestamp (`Asia/Kolkata`):** 2026-12-22 17:52 IST  
**Scope:** React Query cache invalidation, IST date-time consistency, due/paid derivation, duplicate mutation guards, and failure states.

---

## 1. Cache Invalidation & Cross-Module Consistency

| Module / Mutation | State Before WS-B9.6 | State After WS-B9.6 |
|---|---|---|
| `FinancePage.jsx` (`recordPaymentMutation`) | Invalidated `payments`, `bootstrap`, `customer-bookings` only; subledger, receivables, reconcile, and audit-logs tabs could show stale data. | Invalidates `admin-finance-payments`, `admin-finance-bootstrap`, `admin-finance-customer-bookings`, `admin-finance-subledger`, `admin-finance-receivables`, `admin-finance-reconcile`, `admin-finance-audit-logs`. |
| `FinancePage.jsx` (`verifyMutation`) | Did not invalidate `subledger`, `receivables`, `reconcile`, `invoices`, `customer-bookings`, `audit-logs`. | Invalidates all 9 affected finance query keys. |
| `FinancePage.jsx` (`allocateMutation` & `reverseAllocationMutation`) | Missing invalidations for `subledger`, `receivables`, `reconcile`, `customer-bookings`, `audit-logs`, and `invoices` (on reverse). | Invalidates all affected finance query keys consistently. |
| `BookingsPage.jsx` | Invalidates `bookings`, `special-jobs`, `booking-entitlements`, `booking-slots`, `unassigned-dcc-vehicles` appropriately per mutation. | Verified intact. |
| `OperationsPage.jsx` | Invalidates `dcc-reports`, `special-jobs`, `route-temp-assignments` appropriately per mutation. | Verified intact. |
| `Staff` `syncEngine.jsx` | Invalidates `staff-data`, `staff-attendance`, `staff-today-v1` when `syncedCount > 0`. | Verified intact. |

---

## 2. Due / Paid Status & IST Consistency

- **Derived Invoice Status (`routes/v1/financeRouter.js:302-316`):** Uses canonical `toIstDateStr()` (`Asia/Kolkata`) to derive `paid` (`outstanding_balance <= 0 && allocated_amount > 0`), `overdue` / `partially_paid_overdue` (`due_date < todayIst`), `partially_paid`, or `unpaid`.
- **Unverified Payments Separation (`FinancePage.jsx:58-88`):** `summarizePaymentsByVerification` separates `confirmed`/`verified`/`approved` from `pending_verification` and `rejected`, preventing unverified payments from reducing confirmed receivables.
- **Live DB-DEV Check (`tests/test_b9_6_workflow_assurance.js`):** Confirmed `0` invoices with `outstanding_balance < -0.01`.
- **Canonical Date-Time (`admin-react/src/lib/dateTime.js`, `staff-react/src/lib/dateTime.js`, `services/operationalCalendarService.js`):** All audited modules use canonical IST formatting without introducing parallel date/time libraries.
