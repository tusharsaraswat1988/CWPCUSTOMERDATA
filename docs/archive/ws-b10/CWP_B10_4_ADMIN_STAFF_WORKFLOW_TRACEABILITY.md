# CWP WS-B10.4 — Admin + Staff Workflow Traceability Matrix

**Date (`Asia/Kolkata`):** 2026-12-23  
**Sources:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2, WS-B10.1, WS-B10.2, WS-B10.3, `admin-react/src/`, `staff-react/src/`, `routes/v1/*`, `services/*`.

---

## 1. End-to-End Traceability Matrix

| Domain / Workflow | Source Plan (SOT v1.2) | Admin Action & Route | Backend / Canonical API | Staff Experience & Route | Final State & Verification |
|---|---|---|---|---|---|
| **A. Customer & Booking** | Central customer/asset/booking source of truth | Search/Profile Drawer (`/admin/customers`), Create/Assign Booking (`/admin/bookings`) | `/api/v1/crm/customers`, `/api/v1/bookings` | Assigned jobs appear on `/staff/today` & `/staff/jobs` via `/api/v1/workforce/me/roster` | Consistent customer/vehicle/scope (`[TEST] Aarav Sharma (Anchor 1)`, `UP16TS0001`). **PASS** |
| **B. Daily Car Cleaning (DCC)** | Recurring DCC planning, completion, car-not-present & exceptions | Route assignment, daily job generation & override (`/admin/operations`, `/admin/routes`) | `/api/v1/ops/dcc/*`, `/api/v1/workforce/me/dcc-completions`, `/me/sync-completions` | Today progress, Next Job, Complete Stop / Car Not Present, Completed Work (`/staff/today`, `/jobs`, `/profile`) | Fixed `20 Dec 2001` → `20 Dec 2026` history date bug (`staffPortalService.js`) & `OperationsPage` staff dropdown (`fullName`). **PASS** |
| **C. Attendance** | Selfie + GPS attendance, geofence, duplicate guard & leave requests | Attendance tab, override & geofence config (`/admin/staff`) | `/api/v1/workforce/me/attendance`, `/checkin`, `/checkout`, `/leave-requests` | Daily Check-In / Check-Out + Request Leave (`/staff/attendance`) | Idempotent online/offline punch (`public.idempotency_keys`), `409 DUPLICATE_ATTENDANCE` guard. **PASS** |
| **D. Solar AMC Operations** | Solar quotes, contracts, visit scheduling, completion & entitlement ledger | Solar Quotes, Contracts & Visits (`/admin/contracts?tab=solar_ops`) | `/api/v1/contracts/solar/*`, `/api/v1/workforce/me/solar-visits/*` | Solar Visits tab, Complete Visit & Report Issue + offline cache (`/staff/jobs`) | 4 matching `Visit #2` (`2026-12-28`, `12` panels) verified across Admin & Staff. **PASS** |
| **E. Finance & Payroll Boundaries** | D-17 RBAC, D-18 Staff payroll isolation, Fuel Claims (`D-10`), Invoices/Refunds (`D-12`/`D-13`) | Finance Ledger/Invoices (`/admin/finance`), Payroll (`/admin/payroll`), Fuel Claims (`/admin/staff`) | `/api/v1/finance/*`, `/api/v1/payroll/*` | Fuel Claims self-service (`/staff/profile`); zero salary/payroll exposure | Cleaner `403` on `/payroll/runs`, `/finance/*`; Admin & Staff Fuel Claim date aligned (`22 Dec 2026`). **PASS** |
| **F. Reports & Operational Visibility** | 14 scoped operational/financial reports & Command Centre KPIs | Command Centre (`/admin/dashboard`), Reports & CSV Export (`/admin/reports`) | `/api/v1/command-centre/overview`, `/api/v1/reports/export` | Staff completions feed Admin operational & report totals | All 14 live report exports verified (`test_b9_7_gap_closure.js` D) with BU/City/D-18 isolation. **PASS** |

## 2. Intentionally Deferred Capabilities (Not Implemented)

- **D-11 Coupons & Promo Stacking:** Deferred by owner decision.
- **D-12 GST / Taxable Invoicing, D-13 Refunds, D-19/D-20 Solar Pricing Tiers, D-10 Staff Fuel Claim Submission:** Fail-closed pending owner policy/rate-card configuration.
- **Customer Portal (`/portal`) & Phases 12–15 (Automated Comms, Smart Assistant, Payment Gateway):** Deferred post-cutover.
