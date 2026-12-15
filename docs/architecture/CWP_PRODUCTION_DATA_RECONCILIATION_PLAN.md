# CWP — Production Data Reconciliation Plan (`AUTH-PROD-SCHEMA-READ`)

**Constraint:** Strictly planning only. **Zero DML/DDL executed.** All counts and states below are from the `2026-12-16` read-only production snapshot (`neondb`).

---

## 1. 49 Bookings with `NULL` `business_unit_id`

- **Current Observed State:** `49 / 49` rows in `public.bookings` have `business_unit_id IS NULL`. `public.business_units` has `1` active row (`VNS-HQ`).
- **Intended Final State:** All `49` historical bookings assigned to `VNS-HQ` (`business_unit_id IS NOT NULL`), enabling `fn_validate_payment_allocation` BU enforcement without NULL bypass.
- **Mapping / Correction Rule:** `UPDATE public.bookings SET business_unit_id = (SELECT id FROM public.business_units WHERE code = 'VNS-HQ' LIMIT 1) WHERE business_unit_id IS NULL;` (**Data-preserving, Requires backfill, Requires owner decision**).
- **Preconditions:** Neon snapshot taken; owner confirms all `49` historical bookings belong to `VNS-HQ`.
- **Validation Query:** `SELECT COUNT(*) AS null_bu FROM public.bookings WHERE business_unit_id IS NULL;` (expect `0`).
- **Rollback / Recovery:** Restore `business_unit_id = NULL` for pre-cutoff booking IDs from pre-DML `audit_logs`/snapshot or Neon branch restore.
- **Manual Owner Input Needed?** **YES** (`VNS-HQ` ownership confirmation).

---

## 2. Two Bookings with `-₹300.00` Financial Ledger Mismatch

- **Current Observed State:** `2 / 49` rows in `public.bookings` violate `total_amount = paid_amount + due_amount` (`sum_total = ₹67,800.00`, `sum_paid = ₹0.00`, `sum_due = ₹68,100.00`, net `-₹300.00`):
  - `0f1fa1c3-5ce5-42bc-be42-ca6397527580` (`status='cancelled'`, `total_amount=0.00`, `paid_amount=0.00`, `due_amount=1900.00`, waived via `CANCEL_AND_SETTLE`).
  - `1b38c473-e517-4db9-a7a0-460a1f315234` (`status='active'`, `total_amount=1600.00`, `paid_amount=0.00`, `due_amount=0.00`, created post-`042` before Phase 1B fix).
- **Intended Final State:** `due_amount = 0.00` on cancelled/waived `0f1fa1c3`, `due_amount = 1600.00` on active unpaid `1b38c473`, and `0` rows violating `total_amount = paid_amount + due_amount` (`sum_total = sum_due = ₹67,800.00` with `0` payments).
- **Mapping / Correction Rule:** Recompute `due_amount = GREATEST(0, total_amount - paid_amount)` for the `2` specific UUIDs inside a transaction, recording before/after values in `audit_logs`, then add `CHECK (total_amount = paid_amount + due_amount) NOT VALID` + `VALIDATE CONSTRAINT` (**Data-preserving, Requires owner decision**).
- **Preconditions:** Phase 1B code deployed in production (preventing new drift); Neon snapshot taken; owner approves financial adjustment on `1b38c473` and `0f1fa1c3`.
- **Validation Query:** `SELECT COUNT(*) FROM public.bookings WHERE total_amount <> (paid_amount + due_amount);` (expect `0`).
- **Rollback / Recovery:** Compensating `UPDATE` using `audit_logs` before-image or Neon snapshot restore.
- **Manual Owner Input Needed?** **YES** (confirm `1b38c473` is indeed unpaid `₹1,600.00` due and `0f1fa1c3` is waived `₹0.00` due).

---

## 3. Six `service_jobs` with `NULL` `booking_id`

- **Current Observed State:** `6 / 8` rows in `public.service_jobs` have `booking_id IS NULL` (standalone/legacy service jobs).
- **Intended Final State:** Preserve `booking_id IS NULL` for legacy standalone jobs without forcing `NOT NULL` on `service_jobs.booking_id` until Phase 4 (`orders` -> `work_occurrences` migration).
- **Mapping / Correction Rule:** **No data mutation in Phase 1C/1D.** Keep `service_jobs.booking_id` nullable (**Non-destructive, Data-preserving**).
- **Preconditions:** None.
- **Validation Query:** `SELECT COUNT(*), COUNT(*) FILTER (WHERE booking_id IS NULL) FROM public.service_jobs;` (expect `8`, `6`).
- **Rollback / Recovery:** N/A (no change).
- **Manual Owner Input Needed?** **NO** (deferred to Phase 4 by architecture).

---

## 4. Four `staff_auth.display_pin` Values

- **Current Observed State:** `4 / 4` `staff_auth` rows have valid `scrypt:` `pin_hash` AND `4 / 4` have non-null `display_pin`.
- **Intended Final State:** `display_pin` column dropped from `public.staff_auth`; authentication relies exclusively on `pin_hash` (`scrypt:`).
- **Mapping / Correction Rule:** Deploy Phase 1A/1D code removing `revealStaffPin` and all `display_pin` reads/writes, confirm `4/4` `pin_hash LIKE 'scrypt:%'`, then `ALTER TABLE public.staff_auth DROP COLUMN IF EXISTS display_pin;` (**Potentially destructive, Requires owner decision**).
- **Preconditions:** `OPS-P1C-PIN` SOP sign-off; zero remaining code references to `display_pin`; Neon snapshot taken.
- **Validation Query:** `SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE pin_hash LIKE 'scrypt:%') AS scrypt_count FROM public.staff_auth;` (expect `4`, `4`).
- **Rollback / Recovery:** Column drop is destructive; rollback requires Neon snapshot/branch restore.
- **Manual Owner Input Needed?** **YES** (`OPS-P1C-PIN` SOP confirmation).

---

## 5. Subscription & Booking Relationship Integrity

- **Current Observed State:** `19` active `subscriptions` rows; `0` `subscription_vehicles` rows; `19 / 19` distinct subscription customers **already** have active canonical `bookings`; `44 / 44` `route_stops` link via `booking_id` (`0` via `subscription_id`).
- **Intended Final State:** Canonical `bookings` + `route_stops` remain the single source of truth; legacy `subscriptions` & `subscription_vehicles` are retired without duplicating any of the `19` active DCC customers.
- **Mapping / Correction Rule:** Do **NOT** copy `subscriptions` into `bookings`. Remove remaining `repos.subscriptions.*` and raw SQL references from `dccService.js`, `adminService.js`, `dccDailyJobsRepo.js`, `routesRepo.js`, `bookingService.js`, `staffPortalService.js`, then mark `subscriptions` `status = 'stopped'` (or archive/drop in `051`) (**Potentially destructive, Requires owner decision**).
- **Preconditions:** Code cleanup deployed and verified on staging; owner confirms no unmigrated subscription exists outside `bookings`.
- **Validation Query:** `SELECT COUNT(DISTINCT s.customer_id) AS active_subs, COUNT(DISTINCT b.customer_id) AS with_booking FROM public.subscriptions s LEFT JOIN public.bookings b ON b.customer_id = s.customer_id AND b.status = 'active' WHERE s.status = 'active';` (expect `19`, `19`).
- **Rollback / Recovery:** If marked `'stopped'`, reversible via `UPDATE`; if dropped, requires Neon snapshot restore.
- **Manual Owner Input Needed?** **YES** (confirm archival vs. `DROP TABLE` for `subscriptions` / `subscription_vehicles`).
