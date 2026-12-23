# CWP WS-B10.4 — Cross-Application Consistency Audit

**Date (`Asia/Kolkata`):** 2026-12-23  
**Scope:** Terminology, status labels, `Asia/Kolkata` date/time formatting, org scope visibility, cache invalidation, and responsive behavior across `admin-react/` and `staff-react/`.

---

## 1. Consistency Findings & Resolutions

| Area | Finding | Resolution / Status |
|---|---|---|
| **Date/Time Utility Sharing** | `staff-react/src/lib/dateTime.js` re-exports directly from `admin-react/src/lib/dateTime.js` (`Asia/Kolkata`). | **Consistent by architecture** |
| **Staff Completed Work History Date (`20 Dec 2001` bug)** | `services/staffPortalService.js` (`436`, `492`) called `String(dj.job_date).slice(0, 10)` on a PostgreSQL `Date` object, producing `"Sun Dec 20"` which parsed as `20 Dec 2001` on `/staff/profile`. | **FIXED** (`toIstYmd()` helper); verified `20 Dec 2026` in Chromium. |
| **Fuel Claim Date Offset (`2026-12-21` vs `22 Dec 2026`)** | `admin-react/src/modules/WorkforceRosterTrainingTab.jsx:393` sliced raw UTC `claim_date` (`2026-12-21`), while `staff-react` formatted in IST (`22 Dec 2026`), and Admin omitted `fc.notes`. | **FIXED** (`formatIstDateDisplay(fc.claim_date, { compact: true })` + `fc.notes`); verified `22 Dec 2026` on both Admin and Staff. |
| **Admin Operations Staff Dropdown (`undefined ()` / `Staff (...)`)** | `admin-react/src/modules/OperationsPage.jsx` read `s.name` / `s.staff_code`, whereas `/api/v1/workforce/staff` returns `fullName` + `staffCode`. | **FIXED** (`s.fullName \|\| s.full_name \|\| s.staff_name \|\| s.staffName \|\| s.name`); verified `[TEST] Cleaner Ramesh (TST-CLN-01)` in Chromium. |
| **Contracts KPI Counters vs Solar Tab (`0` KPIs)** | On `/admin/contracts`, top KPIs (`Active Contracts: 0`, `Active Solar Plans: 0`) reflect legacy `bookings` contracts tab rather than `v1_contracts` (`SolarContractsVisitsTab`). | **Documented non-blocking gap** (data in `Solar Contracts & Visits` tab is accurate). |
| **Payroll vs Staff Fuel Policy Copy** | `/admin/payroll` Overview shows `Fuel Allowance Policy: Pending Setup` while `/admin/staff` Fuel Claims displays seeded `₹5.00/km` calculation on an existing test claim. | **Documented non-blocking gap** (`D-10` policy remains fail-closed for new claims). |
| **Operations Button Date (`2026-12-01`)** | `Generate Daily Jobs ({startDate})` reflects the filter `startDate` (`2026-12-01`) rather than Operational Date (`2026-12-23`). | **Documented minor UX note** (intentional binding to selected `startDate` filter). |
