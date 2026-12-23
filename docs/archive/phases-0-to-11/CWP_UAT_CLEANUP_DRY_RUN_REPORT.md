# CWP UAT Cleanup Dry-Run Report

**Document ID:** `CWP_UAT_CLEANUP_DRY_RUN_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:50 +05:30`  
**Execution Status:** **DRY-RUN ONLY — ZERO RECORDS MODIFIED OR DELETED**  

---

## 1. Critical Architectural Finding: Why Production Must NOT Be Cloned From Dev DB

1. **Append-Only Immutability Triggers:** `public.payments`, `public.payment_verification_events`, `public.audit_logs`, and `public.entitlement_ledger` enforce PostgreSQL `BEFORE UPDATE OR DELETE` immutability triggers (`fn_prevent_payments_mutation`, `fn_prevent_append_only_mutation`, `trg_protect_audit_logs`).
2. **Recommended Release Hygiene Strategy:** Rather than mutating or disabling triggers on the contaminated Dev DB to "clean" it for production, **do not promote the Dev DB data to production**. Instead, at cutover:
   - Provision/sync from **Original Production Neon** (`ep-gentle-flower-aoym4u09`) as the clean historical source (`LEGITIMATE_HISTORICAL`).
   - Apply migrations `049`–`057` (`SYSTEM_CONFIGURATION`).
   - Execute `backfill_49_bookings_vns_hq.sql` + `admin_role_assignments` seed.
   - Apply **only** the `OWNER_APPROVED_CORRECTION` transaction (`Case A` `₹1,900` waiver + `Case B` `₹1,600` cash payment `VNS/RCPT/26-27/0001`).

---

## 2. Financial Impact of Excluding UAT Test Data

| Metric | Current Dev DB (With UAT) | Clean Release Candidate (Without UAT) | Delta (UAT Removed) |
|---|---:|---:|---:|
| Bookings count | `49` | `49` | `0` |
| Booking total value | `₹67,800.00` | `₹67,800.00` | `₹0.00` |
| Booking paid amount | `₹1,600.00` | `₹1,600.00` (Case B) | `₹0.00` |
| Booking due amount | `₹66,200.00` | `₹66,200.00` | `₹0.00` |
| Booking balance variance | `₹0.00` | `₹0.00` | `₹0.00` |
| Confirmed payments | `7` (`₹4,900.00`) | `1` (`₹1,600.00` Case B) | `-6` (`-₹3,300.00`) |
| `Cash Drawer (Office)` total | `₹2,400.00` | `₹1,600.00` (Case B) | `-₹800.00` (`UAT-20261216-9619`) |
| Invoices | `8` (`₹4,300.00`, `₹1,000.00` due) | `0` (`₹0.00`) | `-8` (`-₹4,300.00`) |
| Financial ledger entries | `8` | `2` (Case A `₹1,900` + Case B `₹1,600`) | `-6` (`-₹3,300.00`) |

---

## 3. Dependency-Aware Cleanup Sequence (Dev DB Only, If Owner Approves Dev Reset)

If the owner explicitly authorizes resetting the **Dev DB** (instead of re-cloning from Production), execute in a single transaction **only after owner approval**:

1. **Leaf operational/contract children:** `solar_inspection_records` (`12`), `contract_amendments` (`12`), `contract_events` (`24`), `contracts` (`24`), `slot_reservations` (`2`).
2. **Payroll & workforce test rows:** `payroll_runs` (`2` finalized), `staff_compensation_configs` (`2`), `staff_auth` (for `12` `WF04` staff), `staff` (`12` `WF04` rows).
3. **Catalogue test versions:** `service_versions` (`17` post-cutoff rows, preserving `d4ac9c46...` and `0b41493d...`).
4. **Financial test rows (requires temporary session-scoped trigger bypass on dev only):**
   - `financial_ledger_entries`: delete the `6` `pay-verify-*` rows (preserve `ccea3305` & `1f48e678`).
   - `invoices`: delete the `8` post-cutoff UAT invoices.
   - `payments`: delete the `6` UAT payments (`cef5a0c9`, `f6ee93ba`, `57916eec`, `c06cde60`, `e04b9c66`, `eb2d8f7f`); **preserve `c92e4653` (`VNS/RCPT/26-27/0001`)**.
   - `receiving_accounts`: delete the `7` `WF07 Test Account *` rows; **preserve the `3` seeded accounts**.
5. **CRM test rows:** `vehicles` (`19` post-cutoff rows), `customers` (`20` post-cutoff rows).
6. **Audit logs:** delete `#134`–`#167` (excl. `#168`, `#169`) under dev-only trigger bypass, or leave as dev history.
7. **Post-Cleanup Verification:** Re-run `GET /api/v1/finance/reconcile` and confirm `bookings = 49`, `paid_amount = 1600.00`, `due_amount = 66200.00`, `bookingBalanceVariance = 0`, `confirmedPayments = 1 (₹1,600.00)`, `invoices = 0`, `ledgerEntriesCount = 2`.
