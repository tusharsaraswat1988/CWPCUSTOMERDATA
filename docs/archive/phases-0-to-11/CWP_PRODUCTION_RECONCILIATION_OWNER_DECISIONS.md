# CWP — Production Reconciliation Owner Decisions (`AUTH-PROD-SCHEMA-READ`)

**Constraint:** Zero DDL/DML executed. Explicit owner approval is required for Decisions 1–4 before any production database change.

---

## Decision 1: Historical Business-Unit Assignment (`49` Bookings)

- **Current State:** `49 / 49` rows in `public.bookings` have `business_unit_id IS NULL`. `public.business_units` contains `1` active row (`VNS-HQ`).
- **Proposed Mapping:** Assign all `49` historical bookings to `VNS-HQ`.
- **Why Believed Correct:** CWP currently operates exclusively in Varanasi (`VNS-HQ` is the sole `business_units` record), and `042_phase1a_financial_foundation.sql` added `business_unit_id` without a backfill.
- **Evidence Gaps:** Individual customer/location street addresses in `service_locations` were **not** inspected due to the strict PII boundary.
- **Before / After Impact:** `NULL` `business_unit_id` bookings: `49` -> `0`. `fn_validate_payment_allocation` BU enforcement becomes active for all `49` bookings, preventing future multi-city leakage (e.g., Noida).
- **Owner Confirmation Required:** **YES** — Confirm all `49` historical bookings belong to `VNS-HQ`. `[ ] Approved  [ ] Rejected / Needs Split`

---

## Decision 2: Two Financial Discrepancies (`-₹300.00` Net)

**Important:** A mathematical correction of `due_amount` does **not** constitute owner-approved financial settlement.

| Booking UUID | Field | Current Production Value | Proposed Value (`GREATEST(0, total - paid)`) | Cause & Context |
|---|---|---|---|---|
| `0f1fa1c3-5ce5-42bc-be42-ca6397527580` | `total_amount` / `paid_amount` / `due_amount` | `0.00` / `0.00` / **`1900.00`** | `0.00` / `0.00` / **`0.00`** | `status='cancelled'`, `payment_status='unpaid'`, `historical_classification='unpaid'`. `CANCEL_AND_SETTLE` (`waive`) zeroed `total_amount` pre-Ph1B without zeroing `due_amount`. |
| `1b38c473-e517-4db9-a7a0-460a1f315234` | `total_amount` / `paid_amount` / `due_amount` | `1600.00` / `0.00` / **`0.00`** | `1600.00` / `0.00` / **`1600.00`** | `status='active'`, `payment_status='unpaid'`, `historical_classification='verified'`. Created post-`042` pre-Ph1B when `createBooking` omitted `due_amount`. |

- **Aggregate Impact:** `sum(total_amount) = ₹67,800.00`, `sum(paid_amount) = ₹0.00`, `sum(due_amount)` changes from `₹68,100.00` to `₹67,800.00` (`0` mismatched rows).
- **Audit Preservation:** Original `due_amount` values (`1900.00` and `0.00`) are recorded in `audit_logs` before-images prior to any update.
- **Owner Confirmation Required:** **YES** — Confirm `0f1fa1c3` is waived (`₹0.00` due) and `1b38c473` is unpaid (`₹1,600.00` due). `[ ] Approved  [ ] Rejected`

---

## Decision 3: Legacy Staff PIN Removal (`staff_auth.display_pin`)

- **Remaining `display_pin` Code References:** Only [`db/repositories/staffAuthRepo.js:30,36`](file:///d:/cwp%20customer%20data%20app/db/repositories/staffAuthRepo.js#L30-L36) (`setPin` writes `NULL` on insert/update). `revealStaffPin` and hardcoded PIN fallbacks were removed in Phase 1A.
- **`scrypt:` Verification Paths:** [`services/authService.js:60-75, 269, 290-295, 467`](file:///d:/cwp%20customer%20data%20app/services/authService.js#L60-L75) verifies `scrypt:` `pin_hash` via `crypto.scryptSync` and auto-upgrades legacy hashes. Production `staff_auth` already has `4/4` `pin_hash LIKE 'scrypt:%'`.
- **Required Staging/Device Verification:** Verify all `4` staff login/unlock flows on staging using `pin_hash` only, and confirm `staffAuthRepo.setPin` works without referencing `display_pin`.
- **Proposed Migration (Separate, Not Executed):** Remove `display_pin` from `staffAuthRepo.js` first, then run `ALTER TABLE public.staff_auth DROP COLUMN IF EXISTS display_pin;` (`051a`).
- **Owner Confirmation Required:** **YES** (`OPS-P1C-PIN` SOP sign-off). `[ ] Approved  [ ] Hold`

---

## Decision 4: Subscription Archival or Retirement (`19` Active Rows)

- **Code & SQL References Found:**
  - Dead repo calls (`repos.subscriptions` removed from `db/repositories/index.js`): `services/dccService.js` (`84, 178, 305, 317, 380, 435, 835`), `services/adminService.js` (`3706, 3761, 3763, 3767, 3780, 3875, 3907, 4164, 4184`).
  - Raw SQL callers: `db/repositories/dccDailyJobsRepo.js` (`82, 229, 342`), `db/repositories/routesRepo.js` (`109`), `services/bookingService.js` (`1343, 1355, 1468, 1560, 1605`), `services/staffPortalService.js` (`124`), `services/adminService.js` (`2416, 2567, 3714, 3778, 3789, 3883, 3993, 4155, 4167, 4178, 4195, 4323`), `migrations/047_reconcile_inactive_dcc_operational_state.sql` (`90, 178`).
- **Production Relationship:** `19` active `subscriptions`, `0` `subscription_vehicles`. `19/19` distinct subscription customers **already** have active canonical `bookings`; `44/44` `route_stops` link via `booking_id` (`0` via `subscription_id`).
- **Options Comparison:**
  1. **Archival (`status = 'stopped'` + rename/archive table after code cleanup):** Preserves historical audit trail; zero risk of data loss; reversible.
  2. **Compatibility Retention (keep tables read-only, stop writes):** Zero DDL risk, but perpetuates stale `19` active rows and fresh-DB mismatch.
  3. **Eventual `DROP TABLE` (`051b`):** Cleanest long-term schema, but **requires** removing all 6+ JS callers and guarding `047` first; irreversible without snapshot.
- **Owner Confirmation Required:** **YES** — Choose: `[ ] Option 1 (Archive)  [ ] Option 2 (Retain Read-Only)  [ ] Option 3 (Drop after code cleanup)`
