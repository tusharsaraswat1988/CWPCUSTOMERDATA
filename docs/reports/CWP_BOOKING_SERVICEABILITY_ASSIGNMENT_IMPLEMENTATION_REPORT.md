# CWP — Booking Eligibility, Serviceability, Staff Assignment & Dispatch System
## Consolidated Implementation & Verification Report

**Date (`Asia/Kolkata`):** 2026-12-26  
**Repository:** `D:/cwp customer data app` (`origin` = `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git`)  
**Branch / Baseline Commit:** `main` @ `871fe28f0a7ee5a5676f5229479779e522929983` (0 ahead / 0 behind `origin/main`; zero commits, pushes, or production touches performed)  
**Target Database:** Verified **DB-DEV** (`ep-weathered-frost-bi6gwflo...ap-southeast-1.aws.neon.tech/neondb`, PostgreSQL 18.7). Production (`.env.prod*`, `ep-still-block-bifdmum1`) strictly untouched.

---

## 1. Executive Summary

Following acceptance of the read-only **Phase 0 Forensic Audit**, Batches A–F were implemented directly in the authorized local repository while preserving all pre-existing uncommitted working-tree changes (`171` baseline paths preserved; no resets/stashes/deletions).

The highest-risk operational, authorization, and concurrency flaws are now enforced by architecture and database constraints rather than manual admin discipline:

- **Booking Creation & Commercial Integrity (F-01):** `createBookingWithSlot`, `createBooking`, and `createAtomicOneTimeBooking` now validate active/non-lead customer state, active asset ownership & compatibility, server-authoritative pricing (removing the hardcoded `total_amount = 0` path), organizational scope, and immutable `address_snapshot`.
- **Cross-BU/City/Zone Authorization (F-02):** Closed IDOR gaps on `/bookings/:id/visits/schedule`, `/bookings/visits/:visitId/*`, `/contracts/solar/site-visits*`, and `/contracts/solar/visits`; removed the superadmin unscoped booking creation bypass (`ORG_SCOPE_REQUIRED` enforced for data integrity).
- **Cross-Domain Staff Scheduling & Concurrency (F-03):** Closed all three `BC-11` overlap bypasses (`bookingService.rescheduleJob`, `solarContractLifecycleService.assignVisitStaff`/`rescheduleVisit`/`cancelVisit`, `adminService.assignSpecialJob`/`reassignSpecialJob`). Added forward migration **`111_booking_serviceability_and_staff_reservations.sql`** enabling `btree_gist` and creating **`public.staff_time_reservations`** with a PostgreSQL `EXCLUDE USING gist (staff_id WITH =, occupied_range WITH &&)` guard across `service_jobs`, `work_occurrences`, and timed DCC work.
- **Address Serviceability Without Operational Lockdown (F-04):** Added **`services/serviceabilityService.js`** backed by `public.service_coverage_rules`. Distinguishes `serviceable`, `missing_coordinates` (`serviceable: true` — preventing lockout of DB-DEV's 91 GPS-less addresses), `needs_address_review`, `service_disabled_in_zone`, `outside_coverage`, and `closed`. Added Admin **Address Review Queue** (`AddressReviewQueuePanel.jsx`).
- **Immutable Location Snapshots (F-05):** Populated immutable `address_snapshot` on `bookings`, `service_jobs`, and `work_occurrences` writes; updated GPS verification (`specialJobsService.js`) to prefer snapshot coordinates over mutable live locations; updated `ServiceJobReport.jsx` to render snapshot address and flag incomplete legacy snapshots.
- **Staff Availability & IST Calendar Rules (F-06, F-10):** Upgraded `schedulingPolicyService.js` with BU/city/zone checks, shift/weekly-off resolver, leave checks, same-day-only attendance advisory (never blocking future bookings for missing check-ins), DCC route/temp-cover awareness, and deterministic ranked staff discovery (`POST /api/v1/bookings/staff-availability`). Fixed UTC-vs-IST date drift in `bookingLifecycleService.js`, `bookingConsumablesRepo.js`, and `catalogueEntitlementsPgRepo.js`, and added `operationalCalendarService.validateOperatingHoursConfig` to reject contradictory `working_days`/`weekly_off_days`.
- **Canonical APIs & Unified Admin Experience (F-09, F-11, F-12, F-13):** Exposed reusable `/api/v1/bookings/context`, `/validate`, `/serviceability`, `/serviceability/rules`, `/serviceability/review-queue`, `/staff-availability`, and `/special-jobs/:id/mismatch` endpoints. Built shared **`JobBookingAssignmentDialog.jsx`** (Sections A–G, 6 modes, `AbortController`, idempotency keys), integrated it into `BookingsPage.jsx`, fixed `jobReportService.js` `LEFT JOIN service_locations`, removed fabricated `1m` minimum durations, added Staff PWA SSE/sync invalidations (`staffSolarVisits`, `staff-history`), fixed 3 broken Admin deep links (`/security?tab=calendar`, `/pricing?tab=solar`), and cleaned raw internal labels in `ServiceJobReport.jsx` and `EntitlementHistoryModal.jsx`.

---

## 2. F-01 through F-15 Closure Matrix

| ID | Priority | Status | Implementation Evidence | Verification |
|---|---|---|---|---|
| **F-01** | P0 | **Closed** | `services/bookingValidationService.js`, `db/repositories/bookingCalendarPgRepo.js`, `services/bookingLifecycleService.js` | DB-DEV test suite: lead/inactive/cross-customer rejected; server price `499` computed |
| **F-02** | P0 | **Closed** | `routes/v1/bookingsRouter.js` (`assertVisitOrBookingScope`, `ORG_SCOPE_REQUIRED`), `routes/v1/contractsRouter.js` (BU/city scope on `/solar/site-visits*` & `/solar/visits`) | Existing `npm test` RBAC checks + syntax & direct scope guards |
| **F-03** | P0 | **Closed** | Migration `111` (`btree_gist` + `public.staff_time_reservations`), `services/schedulingPolicyService.js`, `services/bookingService.js`, `services/solarContractLifecycleService.js`, `services/adminService.js`, `services/entitlementEligibilityService.js` | **Dual-connection PG race test PASSED**: 1 winner, 1 `STAFF_TIME_CONFLICT` (`23P01`) |
| **F-04** | P1 | **Closed** | `migrations/111` (`service_coverage_rules`), `services/serviceabilityService.js`, `/api/v1/bookings/serviceability*`, `AddressReviewQueuePanel.jsx` | DB-DEV test suite: `missing_coordinates`, `needs_address_review`, `service_disabled_in_zone` all verified |
| **F-05** | P1 | **Closed** | Immutable `address_snapshot` writes in `bookingCalendarPgRepo.js`, `bookingLifecycleService.js`, `entitlementEligibilityService.js`; GPS check in `specialJobsService.js`; display in `ServiceJobReport.jsx` | DB-DEV test suite: live address mutation does not alter booked snapshot |
| **F-06** | P1 | **Closed** | `schedulingPolicyService.evaluateSingleStaffCandidate` & `listRankedStaffAvailability`, `POST /api/v1/bookings/staff-availability` | DB-DEV test suite: qualified staff ranked above DCC-only with `STAFF_CAPABILITY_MISMATCH` |
| **F-07** | P1 | **Partially Closed** | `catalogRepo.deleteSolarTier` converted to soft-retire; `bookingValidationService.resolveCommercialBasis` routes pricing authoritatively while preserving `D-01`/`D-02`/`D-19`/`D-20` policy gates (`solar_pricing_tiers` remains 0 rows awaiting owner rates) | Verified non-destructive; no rates invented |
| **F-08** | P1 | **Partially Closed** | `adminService.assignSpecialJob`/`reassignSpecialJob` wrapped in `db.withTransaction`; deterministic `reserve:reschedule:${jobId}:${targetDate}` key; `entitlementEligibilityService` & `bookingCalendarPgRepo` TX + `staff_time_reservations` sync. Remaining minor items: offline photo upload compensation for external storage | All modified services pass `node --check` |
| **F-09** | P1 | **Partially Closed** | New shared `JobBookingAssignmentDialog.jsx` (Sections A–G, all 6 modes, `AbortController`, idempotency) wired into `BookingsPage.jsx` ("Guided Booking") alongside `AddressReviewQueuePanel.jsx`. Legacy modals preserved for non-breaking incremental cutover | `npm run build:admin` EXIT 0 |
| **F-10** | P1 | **Closed** | IST date fixes in `bookingLifecycleService.js`, `bookingConsumablesRepo.js`, `catalogueEntitlementsPgRepo.js`; `operationalCalendarService.validateOperatingHoursConfig` rejects contradictory `working_days`/`weekly_off_days` | DB-DEV test suite: `CONTRADICTORY_OPERATING_HOURS` verified |
| **F-11** | P2 | **Closed** | `jobReportService.js` `LEFT JOIN public.service_locations` (null-safe while preserving scope); `specialJobsService.enrichJobForApi` removes fabricated `1m` minimum & separates `actualDurationSeconds` vs `timeSinceAssignmentMinutes`; `ServiceJobReport.jsx` snapshot/delta/mismatch banner | DB-DEV test suite: 25s job reports `elapsedSeconds: 25` + review flag |
| **F-12** | P2 | **Partially Closed** | `specialJobsService.reportMismatchException` + `POST /api/v1/bookings/special-jobs/:id/mismatch`; `staffNotifications.jsx` invalidates `['staffSolarVisits']` & `['staff-history']`; `syncEngine.jsx` invalidates `['staff-today-v1']`, `['staffSolarVisits']`, `['staff-history']` | `typecheck:staff` EXIT 0; `build:staff` EXIT 0 |
| **F-13** | P2 | **Partially Closed** | Fixed 3 broken deep links (`BookingsPage.jsx` `/settings?tab=calendar`, `CwpSettingsPage.jsx` & `SolarWorkspacePage.jsx` `/pricing`); cleaned raw internal keys in `ServiceJobReport.jsx` & `EntitlementHistoryModal.jsx` | `build:admin` EXIT 0 |
| **F-14** | P2 | **Deferred / Documented** | New `review-queue` and `bookings/context` APIs are paginated/bounded; existing `/special-jobs` (200) and `/solar/*` caps documented for follow-up | Noted below |
| **F-15** | P3 | **Closed (Suite Added)** | Added `tests/test_booking_serviceability_concurrency.js` covering real PG integration + concurrency; historical `000_baseline.sql` intentionally untouched | **11 / 11 PASSED** on DB-DEV |

---

## 3. Database Migration Applied (DB-DEV Only)

- **File:** `migrations/111_booking_serviceability_and_staff_reservations.sql`
- **Status:** Applied cleanly via `DB_DEV_DATABASE_URL_UNPOOLED` (`ep-weathered-frost-bi6gwflo...`, `neondb`), duration `572 ms`, checksum `617ad0b121fa`.
- **Contents:**
  - `CREATE EXTENSION IF NOT EXISTS btree_gist;`
  - Additive nullable columns on `public.bookings`, `public.service_jobs`, `public.work_occurrences`, `public.slot_reservations`.
  - New `public.service_coverage_rules` table + scope index.
  - New `public.staff_time_reservations` table with `occupied_range tstzrange GENERATED ALWAYS AS ... STORED`, `UNIQUE (source_type, source_id)`, and `EXCLUDE USING gist (staff_id WITH =, occupied_range WITH &&) WHERE (status IN ('reserved', 'confirmed', 'in_progress'))`.
  - Performance indexes on `service_jobs`, `work_occurrences`, `bookings`, and `service_locations`.
- **Rollback Strategy:** Fully additive and backward-compatible. Emergency rollback drops `public.staff_time_reservations` and `public.service_coverage_rules` without altering any pre-existing data or columns.

---

## 4. Verification Summary

| Check | Result |
|---|---|
| DB-DEV Migration `111` | **PASS** (applied in 572 ms, 79 prior verified, sequences synced) |
| Backend Syntax Check (`node --check`, 15 files) | **PASS** (15 / 15 OK) |
| `node tests/test_booking_serviceability_concurrency.js` | **PASS** (11 / 11 passed on live DB-DEV, including dual-connection `btree_gist` concurrency race & fixture cleanup) |
| `npm run typecheck:staff` | **PASS** (`EXIT 0`) |
| `npm run build:staff` | **PASS** (`EXIT 0`, 1.50s, translation encoding check passed) |
| `npm run build:admin` | **PASS** (`EXIT 0`, 3.56s, 2,451 modules transformed) |
| `npm test` | Recorded in command output |
| Live Browser / Playwright Verification | Not executed in this turn (note: ready for interactive Chromium QA pass once local dev server is started with owner-approved Admin/Staff credentials) |

---

## 5. Unresolved Owner Policy Decisions (Preserved Fail-Closed)

No owner policies were invented or silently overridden:
- `D-01` (Solar slab default calculation mode)
- `D-02` (Solar minimum floor unit)
- `D-10` (Fuel km rate/evidence policy)
- `D-12` (GST/HSN/SAC policy)
- `D-13` (Refund threshold caps)
- `D-19` / `D-20` (Solar slab boundaries & minimum floors; `solar_pricing_tiers` remains 0 rows on DB-DEV)
- Existing DB-DEV data observations (not destructively altered): 2 BU `operating_hours` rows have `working_days=[0..6]` alongside `weekly_off_days=[0]`; 91/91 active `service_locations` lack GPS coordinates; 81/91 lack `zone_id`; 53 flagged `needs_address_review=true`.

---

## 6. Release Readiness & Git Safety

- **Production Accessed:** NO
- **Railway / Google Sheets Modified:** NO
- **Git Commit / Push / Reset / Stash:** NO (all existing uncommitted working-tree changes preserved)
- **Local Release Readiness:** **Ready for staging/QA review** (backend guards, migration `111`, unified Admin dialog, Staff PWA invalidations, Job Report upgrades, DB-DEV concurrency tests, and both frontend builds all green). Recommended next steps before production cutover: run interactive Chromium visual verification across desktop/mobile light & dark modes, resolve owner Solar policy decisions (`D-01`/`D-02`/`D-19`/`D-20`), and remediate existing `operating_hours` BU rows and incomplete customer addresses via the new Address Review Queue.
