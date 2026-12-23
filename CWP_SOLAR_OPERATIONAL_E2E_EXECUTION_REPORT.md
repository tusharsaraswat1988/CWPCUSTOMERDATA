# CWP Solar Operational E2E Execution Report

**Date:** 2026-12-23  
**Database:** DB-DEV (`ep-weathered-frost-bi6gwflo`)

## 1. Deterministic E2E Fixture

- **Customer:** `Dedicated Solar E2E Test Customer` (`6750ce4b-2793-44ed-a9b5-a911aba87568`, phone `9999900100`)
- **Service Location:** `Solar E2E Park` (`Rooftop Plot 100, Solar E2E Park, Noida`)
- **Solar Installation:** `10e9ef4d-7c5b-421c-bd41-4b010e21fea3` (`100` panels, `50` kW)
- **Plan:** `12-Month Annual Solar AMC` (4 quarterly visits, 15% discount)
- **Assigned Staff:** `[TEST] Cleaner Suresh` (`07ec4430-16a3-4bf2-ab94-c9d7220a5216`, `can_solar = true`)

## 2. Step-by-Step Execution Evidence

| Step | Action | Verification Method | Observed Result |
|---|---|---|---|
| **A** | Customer & 100-panel Solar Installation | DB-DEV + Browser (`/admin/customers`) | Customer `CWP-SOLAR-E2E-100`, `100 Panels`, `50.00 kW` visible in Customer Profile → Assets |
| **B** | Quote → Save → Accept → Contract | DB-DEV (`pricingService` + `solarContractLifecycleService`) | One-Time `₹5,000`, AMC Base `₹20,000`, 15% Discount `₹3,000`, Contract Total `₹17,000` (pre-GST); Quote `SQ-ACCEPT-MY04AGL3` accepted; Contract `SOL-MY04AGYR-Q0SP` created |
| **C** | Contract Activation & Entitlements | DB-DEV | 1 `solar_visit` entitlement (`37ffe6d9-...`, `purchased_qty=4`, `remaining_qty=4`), 4 quarterly `work_occurrences` (`2026-12-23`, `2027-03-23`, `2027-06-21`, `2027-09-19`) |
| **D** | Staff Assignment & Reassignment | DB-DEV | Visit #4 reassigned Vikram → Suresh (`work_substitution_history` row recorded); all 4 visits assigned to Suresh; unauthorized staff (`[TEST] Cleaner Mahesh`) rejected with `403 STAFF_IDOR_FORBIDDEN` |
| **E** | Staff PWA Execution (Visit #1) | **Actual Chromium Browser** (`/staff/jobs`) | `GET /api/v1/workforce/me/solar-visits` (HTTP 200); **Start Job** → `POST .../start` (HTTP 200, `in_progress`); **Complete Visit** (`100` panels, `normal` inverter, `42.5` → `49.2` kW, notes) → `POST .../complete` (HTTP 200, `completed`, inspection `557219d1-...`) |
| **F** | Entitlement Consumption & Exceptions | DB-DEV | `remaining_qty = 3`, `consumed_qty = 1`, ledger `6ba14d6c-...` (`-1`); idempotent retry returned `idempotentReplay: true` with `remaining_qty = 3`; `customer_unavailable` & reschedule preserved `remaining_qty = 3` |
| **G** | Admin & Customer History Consistency | **Actual Chromium Browser** (`/admin/solar`, `/admin/customers`, `/admin/contracts`) | All 3 Admin views show `SOL-MY04AGYR-Q0SP`, `1 / 4 completed (3 remaining)`, `₹17,000.00`, `3/4 credits (active)`, `Inspected: 100 panels · Inverter normal` |

## 3. Status Classification

- **Implemented:** Complete lifecycle from quote to Staff PWA execution & Admin history.
- **Verified through automated tests:** Steps A–D, F, and pricing/IDOR/idempotency assertions.
- **Verified through actual browser interaction:** Steps E & G in Chromium on `http://localhost:3005`.
- **Not verified:** Production DB (`ep-round-glitter`).
- **Outstanding owner decision:** None.
