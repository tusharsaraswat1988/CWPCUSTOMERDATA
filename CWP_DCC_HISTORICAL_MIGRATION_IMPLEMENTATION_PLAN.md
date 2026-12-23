# CWP DCC Historical Migration Implementation Plan

**Date:** 2026-12-23  
**Status:** ARCHITECTURE & IMPLEMENTATION PLAN — NO EXECUTION AUTHORIZATION

---

## 1. Staged Execution Sequence (Aligned with Part D)

1. **Stage 1 — Staff Attribution (`STF01`, `STF03`, and `D-STF-01` Gate):**
   - Remap `STF01` (`d8a68612-...` -> `66eb4955-...`).
   - Insert `STF03` (`Rahul`, `e1e84bdc-...`) as `is_active = false`, `status = 'Inactive'`, `employment_status = 'inactive'`, zero auth/payroll/attendance rows.
   - **Gate `D-STF-01`:** Hold `STF04`'s `450` jobs unless Owner explicitly confirms whether Source `STF04` (`Danish Arshi`) maps to Target `STF02` (`Danish Arshi`, `79fc0032-...`).
2. **Stage 2 — Customer ID Standardization (`CUST-001`..`CUST-053` & `LEAD-001`..`LEAD-008`):**
   - Execute Customer ID standardization prior to DCC contract/job creation so all new `contracts` and `purchase_snapshots` reference standardized IDs.
3. **Stage 3 — Canonical Package, Contract & Entitlement Creation:**
   - For each eligible vehicle (excluding the `2` `package_id = NULL` bookings per `DCC-02`), insert `purchase_snapshots` (`unpaid`, `0` fabricated payments), `contracts` (`contract_type = 'dcc'`), `entitlement_accounts`, and `grant` ledger entries.
4. **Stage 4 — Historical `dcc_daily_jobs` Import & Consumption Ledger:**
   - Remap the `32` soft-deleted `location_id`s to each customer's active primary `service_location` (preserving legacy `location_id` in migration audit JSON).
   - Insert eligible `dcc_daily_jobs` with original `id`, `job_date`, `status`, `completed_at`, `notes`, `photo_url`, `assigned_staff_id`, `actual_staff_id`, `booking_id = NULL`, `contract_id`, `entitlement_account_id`, `entitlement_ledger_id`.
   - For each `completed` job, insert `1` `consume` ledger entry (`idempotency_key = 'mig-dcc-consume:<job_id>'`) and update `entitlement_accounts.consumed_qty` / `remaining_qty`.
5. **Stage 5 — Photo Verification (`DCC-06`):**
   - Preserve original `res.cloudinary.com` `photo_url`s verbatim; verify HTTP `200 OK` and UI rendering in Admin Portal.
6. **Stage 6 — Independent Reconciliation:**
   - Verify counts, `0` double-consumption, `0` fabricated `completed` jobs, `0` `payments` rows, and `0` `STF03` auth/payroll rows.

---

## 2. Idempotency & Rollback Strategy

- **Idempotency Keys:** `contracts.idempotency_key = 'mig-dcc-contract:<legacy_booking_id>'`, `entitlement_ledger.idempotency_key = 'mig-dcc-grant:<account_id>'` / `'mig-dcc-consume:<job_id>'`, `dcc_daily_jobs` `ON CONFLICT (id) DO NOTHING`.
- **Rollback:** Mandatory Neon snapshot before execution + single `BEGIN ... COMMIT` transaction + reverse-FK cleanup capability.
