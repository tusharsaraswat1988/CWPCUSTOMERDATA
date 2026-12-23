# CWP Detailers & Motors — Service Catalogue Taxonomy & Operational Workflows

**Primary Source of Truth:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)

This document summarizes the canonical 5-category service taxonomy and current Admin (`/admin`) and Staff (`/staff`) operational workflows.

---

## 1. Five Core Service Categories

| Category Code | Display Name | Model / Nature | Target Entity |
|---|---|---|---|
| `daily_car_cleaning` | Daily Car Cleaning (DCC) | Monthly Recurring Route | Vehicle (`5_seater` / `5_plus_seater`) |
| `car_washing` | Car Wash | On-Demand Single or Visit-Credit Pack | Vehicle (`5_seater` / `5_plus_seater`) |
| `solar_cleaning` | Solar Panel Cleaning | On-Demand Single or Solar AMC Contract | Rooftop Solar Array (`panel_count`) |
| `interior_detailing` | Interior Detailing | Instance / Detailing Job | Vehicle (`5_seater` / `5_plus_seater`) |
| `exterior_detailing` | Exterior Detailing | Instance / Detailing Job | Vehicle (`5_seater` / `5_plus_seater`) |

---

## 2. Active Admin & Staff Workflows (`/api/v1/*`)

### Admin Portal (`/admin` → `admin-react/src/`)
- **Customers & Assets (`/admin/customers`):** Server-side paginated CRM, Customer 360° drawer (vehicles, locations, solar sites, contracts), duplicate merge, and archive (`/api/v1/crm/*`).
- **Catalogue, Pricing & Contracts (`/admin/catalogue`, `/admin/pricing`, `/admin/contracts`):** Services/packages management, DCC anniversary contracts & renewals, and Solar AMC contracts & scheduled visits (`/api/v1/catalogue/*`, `/api/v1/contracts/*`).
- **Bookings, Routes & Operations (`/admin/bookings`, `/admin/routes`, `/admin/operations`):** Slot holds, operational calendar overrides, route sequencing, DCC daily job generation, special-job assignment/reassignment, and exception handling (`/api/v1/bookings/*`, `/api/v1/ops/*`).
- **Staff, Finance, Payroll & Reports (`/admin/staff`, `/admin/finance`, `/admin/payroll`, `/admin/reports`):** Staff directory/PIN reset/attendance/geofence, payment ledger/allocations/receivables, payroll runs, and 14 scoped CSV reports (`/api/v1/workforce/*`, `/api/v1/finance/*`, `/api/v1/payroll/*`, `/api/v1/reports/export`).

### Staff PWA (`/staff` → `staff-react/src/`)
The mobile-first Staff PWA uses **4 bottom navigation tabs** (`Today`, `Jobs`, `Attendance`, `Profile`) backed by `/api/v1/workforce/me/*` and offline IndexedDB queuing (`cwp_staff_react_offline_v1`):
1. **Today (`/staff/today`):** Attendance status, shift assignments, Today's Progress, Next Job, and Updates & Connection status.
2. **Jobs (`/staff/jobs`):** Segmented across `Daily` (DCC route stops + photo proof / Car Not Present + WhatsApp share), `Service` (special jobs: Accept → Start → Complete / Exception), and `Solar Visits` (Complete Visit / Report Issue with offline queue).
3. **Attendance (`/staff/attendance`):** Selfie + best-effort GPS Daily Check-In / Check-Out (idempotent via `public.idempotency_keys`) and Leave Requests.
4. **Profile (`/staff/profile`):** Permitted staff profile (zero salary/payroll per D-18), Pending Updates, Completed Work history, and Fuel Claims.

---

## 3. Deferred & Policy-Blocked Capabilities

- **Blocked by Unresolved Owner Policy (Fail-Closed):**
  - `D-01` / `D-02` / `D-19` / `D-20`: Solar Price Book slab/floor rates (`0` rows in `solar_pricing_tiers` → `400 SOLAR_TIERS_MISSING`).
  - `D-10`: Fuel reimbursement per-km rates (`409 FUEL_POLICY_NOT_CONFIGURED`).
  - `D-12`: GST / HSN / SAC / seller GSTIN configuration (`409 TAX_POLICY_INCOMPLETE`).
  - `D-13`: Delegated refund thresholds (`maxThreshold = 0` for non-superadmin).
- **Intentionally Deferred:** `D-11` Coupons, `CUST-P10` Customer Portal (`/portal`), and Phases 12–15 (automated comms, smart assistant, payment gateway).
