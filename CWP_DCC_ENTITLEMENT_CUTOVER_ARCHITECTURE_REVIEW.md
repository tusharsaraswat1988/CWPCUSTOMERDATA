# CWP DCC Entitlement Cutover & Daily Job Architecture Review (Phase E & F)

**Date:** 2026-12-23  
**Reviewed Codebase Modules:** `services/dccEntitlementService.js`, `services/dccCutoverService.js`, `services/dccExecutionService.js`, `services/cycleCalendarService.js`  
**Target Schema:** `ep-still-block-bifdmum1-pooler...`

---

## 1. New Entitlement Engine Rules (Verified from Code & Schema)

1. **Contract-Centric Validity:** `dccEntitlementService.js` resolves an active `contracts` row (`contract_type = 'dcc'`, `asset_id = vehicle_id`) where `start_date <= job_date_ist <= end_date`. Overlapping active contracts for the same vehicle throw `409 DCC_ENTITLEMENT_AMBIGUOUS`.
2. **Account & Ledger Invariant:** `entitlement_accounts` tracks `purchased_qty`, `reserved_qty`, `consumed_qty`, `expired_qty`, `remaining_qty` over `[valid_from, valid_to]` in `Asia/Kolkata`, backed by append-only `entitlement_ledger` (`grant`, `consume`, `expire`, `reverse`).
3. **Completion-Based Consumption & No Carry-Forward:** Only `completed` DCC jobs consume `1` daily clean credit (`car_not_available`, `missed`, `auto_generated` do **not** consume). At `valid_to`, unused `remaining_qty` expires (`expired_qty`) with no carry-forward.
4. **Target `dcc_daily_jobs` Schema Constraints:**
   - `assigned_staff_id` is **`NOT NULL`** with **`FOREIGN KEY (assigned_staff_id) -> public.staff(id)`**.
   - `location_id` is **`NOT NULL`** with **`FOREIGN KEY (location_id) -> public.service_locations(id)`**.
   - `uq_dcc_daily_jobs_date_vehicle` enforces unique `(job_date, vehicle_id)`.
   - `booking_id`, `contract_id`, `entitlement_account_id`, `entitlement_ledger_id`, `route_id`, `route_stop_id` are all **nullable** FKs.

---

## 2. Critical Architectural Blockers Discovered

1. **Missing Staff in Target (`STF03`, `STF04`) & UUID Mismatch (`STF01`):**
   - `450` Dec 1–20 jobs belong to `STF04` and `28` belong to `STF03`, neither of which exists in Target `public.staff`.
   - `412` jobs belong to `STF01`, whose Target UUID (`66eb4955-...`) differs from Source (`d8a68612-...`).
   - **Impact:** Inserting `dcc_daily_jobs` into Target is **blocked** by `dcc_daily_jobs_assigned_staff_id_fkey` unless `STF03` and `STF04` are created in Target `public.staff` (non-payroll operational stubs) and `STF01` is remapped.
2. **32 Jobs Pointing to Soft-Deleted Locations:**
   - `32` Dec 1–20 jobs reference `3` soft-deleted `service_locations` excluded in Phase 7. Must remap to the customer's active primary `service_location`.
3. **2 Cancelled Bookings & 2 `package_id = NULL` Bookings:**
   - Creating active `contracts` for the `2` cancelled bookings (ended `2026-12-15`) would violate historical accuracy unless marked `status = 'cancelled'` with `end_date = '2026-12-15'`.

---

## 3. Architecture Comparison (Approaches A, B, C)

| Dimension | **Approach A: Backdated Canonical Contracts + Entitlements + `dcc_daily_jobs`** *(Recommended if Owner approves Staff Stubs)* | **Approach B: `dcc_daily_jobs` Historical Evidence Only (No Dec Contracts/Entitlements)** | **Approach C: Dec 21 Forward Cutover + Read-Only Dec 1–20 Archive** |
|---|---|---|---|
| **Technical Feasibility** | High, **if** `STF03`/`STF04` operational staff records are created in Target `public.staff` and `booking_id = NULL` | Medium — still blocked by `assigned_staff_id NOT NULL` FK unless `STF03`/`STF04` exist | High — avoids backdated entitlement ledger complexity |
| **Accounting Accuracy** | Preserves Dec 1–30 cycle (`purchased_qty = 30`, `consumed_qty = completed_jobs`, `remaining_qty = 30 - completed`) | No package/entitlement balance in Target for Dec 1–20 | Cleanest Dec 21+ accounting; Dec 1–20 stays historical |
| **Double Consumption Risk** | Zero if `entitlement_ledger` rows use deterministic `idempotency_key` (`mig-dcc-consume:<job_id>`) | Zero (no entitlement ledger) | Zero |
| **Compatibility with App** | Full: Admin & Staff portals show Dec 1–20 jobs, photos, and remaining Dec 21–30 entitlements | Partial: Jobs visible, but Customer Contracts/Entitlements tab stays `0` | Requires separate archive viewer or read-only legacy flag |
| **Required Changes** | Owner approval to seed `STF03`/`STF04` in `staff` + resolve 2 `package_id = NULL` bookings + Foam Wash consumption sync (`6` verified washes) | Owner approval to seed `STF03`/`STF04` in `staff` | Owner decision to leave Dec 1–20 entitlements unbackdated |
