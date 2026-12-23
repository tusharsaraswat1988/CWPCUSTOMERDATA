# CWP Database Object Reconciliation Report

**Document ID:** `CWP_DATABASE_OBJECT_RECONCILIATION_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:25 +05:30`  
**Target Database:** `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`, PostgreSQL 18.7)  
**Overall Status:** **PASS**

---

## 1. Base Tables Reconciliation (94 Original -> 138 Post-Migration)

| Schema | Pre-Migration (Clone) | Post-Migration (`049`–`057`) | Delta |
|---|---:|---:|---|
| `meta` | 1 | 1 | 0 (`meta.schema_migrations`) |
| `neon_auth` | 9 | 9 | 0 |
| `public` | 84 | 128 | +44 new Phase 2–7 tables (`050`–`056`) |
| **Total** | **94** | **138** | **+44** (all 94 original tables preserved) |

---

## 2. Trigger Count Reconciliation (`16` vs `8` Explained)

The previous clone inventory (`16`) and the full verification report (`8`) counted **the exact same 8 PostgreSQL triggers** using two different catalog views:
- **`pg_trigger WHERE NOT tgisinternal`:** **8** trigger objects.
- **`information_schema.triggers`:** **16** rows (SQL standard emits 1 row per `event_manipulation`; each of the 8 triggers fires on 2 events, `8 × 2 = 16`).

| # | Table | Trigger Name | Events (`information_schema.triggers`) | Function | Status Post-057 |
|---|---|---|---|---|---|
| 1 | `public.audit_logs` | `prevent_audit_logs_mutation` | `DELETE`, `UPDATE` (2) | `trg_protect_audit_logs()` | Intact |
| 2 | `public.entitlement_ledger` | `trg_immutable_entitlement_ledger` | `DELETE`, `UPDATE` (2) | `prevent_entitlement_ledger_mutation()` | Intact |
| 3 | `public.payment_allocations` | `trg_validate_payment_allocation` | `INSERT`, `UPDATE` (2) | `fn_validate_payment_allocation()` | Intact |
| 4 | `public.payment_correction_events` | `prevent_pce_mutation` | `DELETE`, `UPDATE` (2) | `fn_prevent_append_only_mutation()` | Intact |
| 5 | `public.payment_verification_events` | `prevent_pve_mutation` | `DELETE`, `UPDATE` (2) | `fn_prevent_append_only_mutation()` | Intact |
| 6 | `public.payments` | `prevent_payments_mutation` | `DELETE`, `UPDATE` (2) | `fn_prevent_payments_mutation()` | Intact |
| 7 | `public.purchase_snapshots` | `trg_immutable_purchase_snapshot` | `DELETE`, `UPDATE` (2) | `prevent_purchase_snapshot_mutation()` | Intact |
| 8 | `public.staff_assignments` | `trg_staff_assignments_immutability` | `DELETE`, `UPDATE` (2) | `trg_protect_staff_assignments()` | Intact |

---

## 3. Migrations `049`–`057` & `service_versions` Check

- All 9 migrations (`049`–`057`) are recorded in `meta.schema_migrations` (`applied_by = 'Dev Clone Provisioner'`).
- Migration `057` (`057_reconcile_dormant_052_columns.sql`) added missing `052` columns additively and preserved both existing `service_versions` rows (`d4ac9c46...` and `0b41493d...`, `version = 1`, `version_number = 1`, `status = 'draft'`).

---

## 4. Historical `-₹300.00` Booking Discrepancy Trace

Across all `49` original `public.bookings` rows (`SUM(total_amount)` = ₹67,800.00, `SUM(paid_amount)` = ₹0.00, `SUM(due_amount)` = ₹68,100.00), **exactly 2 bookings** have non-zero `total_amount - paid_amount - due_amount`:

| Booking ID | Customer | Status | Classification | `total_amount` | `paid_amount` | `due_amount` | Variance |
|---|---|---|---|---:|---:|---:|---:|
| `0f1fa1c3-5ce5-42bc-be42-ca6397527580` | Dilesh Motwani | `cancelled` | `unpaid` | ₹0.00 | ₹0.00 | ₹1,900.00 | **-₹1,900.00** |
| `1b38c473-e517-4db9-a7a0-460a1f315234` | Rohit Rupani | `active` | `verified` | ₹1,600.00 | ₹0.00 | ₹0.00 | **+₹1,600.00** |
| **Net Discrepancy** | — | — | — | — | — | — | **-₹300.00** |

Both records remain **100% unmodified** pending owner financial decision.
