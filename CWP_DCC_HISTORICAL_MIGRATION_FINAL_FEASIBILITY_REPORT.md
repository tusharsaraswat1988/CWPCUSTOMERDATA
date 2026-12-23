# CWP DCC Historical Data & Photo Migration — Final Feasibility Report (Phase J)

**Date:** 2026-12-23  
**Mode:** READ-ONLY FORENSIC AUDIT & ARCHITECTURE REVIEW (Zero Production Writes)  
**Source:** `ep-round-glitter-bias6ik4-pooler...` | **Target:** `ep-still-block-bifdmum1-pooler...`

---

## 1. Final Feasibility Verdict

### **VERDICT: `FEASIBLE WITH ARCHITECTURAL CHANGES` (Controlled Prerequisites Required)**

The December 1–20, 2026 DCC historical migration (`890` jobs, `434` photos, `39` customers, `46` vehicles) is **data-clean and technically feasible**, with **100% customer/vehicle match**, **0 duplicate jobs**, **100% accessible Cloudinary photos**, and **exact 1:1 package mappings** for all 3 legacy DCC packages.

However, it **cannot** be executed directly without **Owner-approved prerequisites**:
1. **Staff FK Blocker (`STF03` & `STF04` Missing in Target):** Target `dcc_daily_jobs.assigned_staff_id` is `NOT NULL` with an FK to `public.staff(id)`. `478` of the `890` jobs belong to `STF04` (`450`) and `STF03` (`28`), which do not exist in Target (`STF01` exists under a different UUID). Non-payroll operational staff records for `STF03` and `STF04` must be created in Target `public.staff` (and `STF01` UUID remapped) before importing `dcc_daily_jobs` — we must **not** fabricate staff attribution by reassigning their jobs to `STF01`.
2. **2 Bookings with `package_id = NULL` & 2 Cancelled Bookings:** Requires Owner decision (`D-DCC-02`) on whether to map the 2 `package_id = NULL` bookings to `DCC Only` and whether to import the 2 cancelled bookings as `status = 'cancelled'`.
3. **32 Jobs with Soft-Deleted `location_id`:** Must be remapped to each customer's active primary `service_location` in Target.
4. **6 Verified Car Foam Wash Jobs (`service_jobs`):** If Foam Wash entitlements are backdated to Dec 1, those 6 verified washes must be accounted for in `entitlement_accounts.consumed_qty` so customers do not receive duplicate free washes.

---

## 2. Recommended Implementation Sequence (Pending Owner Approval)

1. **Owner Decisions (`D-DCC-01` through `D-DCC-04`):** Approve Approach A (Canonical Contracts + Entitlements + `dcc_daily_jobs`), operational staff stubs for `STF03`/`STF04`, `package_id = NULL` handling, and photo URL preservation vs Cloudinary copy.
2. **Neon Pre-Migration Snapshot** on Target (`ep-still-block-bifdmum1`).
3. **Atomic Migration Transaction:**
   - Seed `STF03` & `STF04` operational `staff` rows (no payroll/salary/auth data) + build `STF01` UUID map.
   - Create `contracts`, `purchase_snapshots`, `entitlement_accounts`, and `entitlement_ledger` (`grant` + `consume` for `684` completed DCC jobs + `6` verified washes).
   - Insert `890` `dcc_daily_jobs` (remapping the `32` soft-deleted `location_id`s, preserving original `status`, `job_date`, `completed_at`, `notes`, `photo_url`, and setting `booking_id = NULL`, `contract_id = <new_contract_id>`).
   - Optionally index `434` rows in `media_assets`.
4. **Post-Migration Reconciliation:** Verify `890` jobs, `434` photos, `684` consumed DCC credits, and `0` double-consumption.

---

## 3. Rollback & Recovery Design

- **Pre-Execution:** Mandatory Neon snapshot on `ep-still-block-bifdmum1`.
- **In-Transaction:** Single `BEGIN ... COMMIT` block; any count or FK mismatch triggers `ROLLBACK`.
- **Post-Commit:** Restore Neon snapshot or delete migrated IDs in reverse FK order (`dcc_daily_jobs` -> `entitlement_ledger` -> `entitlement_accounts` -> `contracts` -> `purchase_snapshots` -> `staff` stubs).

---

## 4. Required Owner Decisions to Proceed

- **D-DCC-01 (Architecture):** Approve **Approach A** (backdated Dec 1 canonical contracts + entitlements + `dcc_daily_jobs`) vs **Approach B** (historical jobs only) vs **Approach C** (Dec 21 cutover, leave Dec 1–20 in legacy).
- **D-DCC-02 (Staff Prerequisite):** Authorize creating non-payroll operational `staff` records for `STF03` and `STF04` in Target `public.staff` so original staff attribution is preserved.
- **D-DCC-03 (Unpackaged/Cancelled Bookings):** Confirm mapping the `2` `package_id = NULL` bookings to `DCC Only` and importing the `2` cancelled bookings as `status = 'cancelled'`.
- **D-DCC-04 (Photo Storage):** Confirm preserving existing Cloudinary `photo_url`s verbatim vs copying into Target's Cloudinary folder.
