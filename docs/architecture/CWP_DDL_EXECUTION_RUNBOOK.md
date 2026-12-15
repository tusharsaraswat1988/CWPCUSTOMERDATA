# CWP — DDL Execution Runbook (DRAFT — NOT AUTHORIZED FOR EXECUTION)

**Status:** `DRAFTED FOR REVIEW — DO NOT EXECUTE WITHOUT EXPLICIT WRITTEN AUTHORIZATION`  
**Target:** Neon `CWP DATA PRODUCTION` (`tiny-band-64812059` / `br-icy-resonance-aoscu22e` / `neondb`)

---

## 1. Execution Order & Operation Classification

| Seq | File / Step | Operations | Classification | Lock / Downtime |
|---|---|---|---|---|
| **0** | Pre-Flight & Neon Snapshot | Create Neon branch/restore point; enable `protected: true` post-run; deploy app code removing `repos.subscriptions` & `display_pin` reads | **Non-destructive** | Zero downtime |
| **1** | [`migrations/049_reconcile_baseline_columns.sql`](file:///d:/cwp%20customer%20data%20app/migrations/049_reconcile_baseline_columns.sql) *(drafted locally)* | `ALTER TABLE service_jobs ADD COLUMN IF NOT EXISTS scheduled_time ...`; `ALTER TABLE customers ADD COLUMN IF NOT EXISTS source_row_index ...` | **Non-destructive, Data-preserving** | No-op on prod; <50ms lock |
| **2** | `050_reconcile_bookings_bu_and_ledger.sql` *(template below — pending owner approval)* | Backfill `bookings.business_unit_id = VNS-HQ` (`49` rows); reconcile `2` drifted `bookings` (`-₹300`); add `chk_bookings_balance_eq NOT VALID` + `VALIDATE CONSTRAINT` | **Data-preserving, Requires backfill, Requires owner decision** | <100ms (`49` rows); `NOT VALID` avoids long lock |
| **3** | `051_retire_legacy_subscriptions_and_display_pin.sql` *(template below — pending code cleanup & owner approval)* | Retire `subscriptions`/`subscription_vehicles`; `ALTER TABLE staff_auth DROP COLUMN IF EXISTS display_pin` | **Potentially destructive, Requires owner decision** | <100ms; requires app deploy **first** |

---

## 2. Transaction & Lock Guardrails

Every migration step must run inside `migrations/migrate.js` (advisory lock `742190, 1001`, single transaction per file) with:
- `SET lock_timeout = '5s';`
- `SET statement_timeout = '30s';`
- Pre-execution `runSchemaPreflight({ client })` and post-execution read-only validation queries.

---

## 3. Proposed `050` & `051` Templates (Pending Owner Decisions)

### Template `050_reconcile_bookings_bu_and_ledger.sql` *(DO NOT SAVE OR RUN UNTIL OWNER APPROVES)*
```sql
-- Requires owner confirmation: VNS-HQ for 49 bookings + ₹300 adjustment on 2 UUIDs
UPDATE public.bookings
SET business_unit_id = (SELECT id FROM public.business_units WHERE code = 'VNS-HQ' LIMIT 1)
WHERE business_unit_id IS NULL;

UPDATE public.bookings
SET due_amount = GREATEST(0, total_amount - paid_amount)
WHERE id IN ('0f1fa1c3-5ce5-42bc-be42-ca6397527580', '1b38c473-e517-4db9-a7a0-460a1f315234')
  AND total_amount <> (paid_amount + due_amount);

ALTER TABLE public.bookings
  ADD CONSTRAINT chk_bookings_balance_eq CHECK (total_amount = paid_amount + due_amount) NOT VALID;
ALTER TABLE public.bookings VALIDATE CONSTRAINT chk_bookings_balance_eq;
```

### Template `051_retire_legacy_subscriptions_and_display_pin.sql` *(DO NOT SAVE OR RUN UNTIL CODE CLEANUP + `OPS-P1C-PIN`)*
```sql
-- Requires: 0 remaining code references to subscriptions/display_pin + OPS-P1C-PIN sign-off
ALTER TABLE public.staff_auth DROP COLUMN IF EXISTS display_pin;
-- Archive/drop subscriptions & subscription_vehicles per owner decision
```

---

## 4. Pre- & Post-Deployment Validation

- **Pre-Check:** Confirm `0` active `payments` conflicts, `4/4` `staff_auth.pin_hash LIKE 'scrypt:%'`, and Phase 1B `createBooking`/`cancelAndSettleCentralBooking` deployed.
- **Post-Check:**
  1. `SELECT COUNT(*) FROM public.bookings WHERE business_unit_id IS NULL;` -> `0`
  2. `SELECT COUNT(*) FROM public.bookings WHERE total_amount <> (paid_amount + due_amount);` -> `0`
  3. `SELECT COUNT(*) FROM public.staff_auth WHERE pin_hash LIKE 'scrypt:%';` -> `4`
  4. `runSchemaPreflight({ client })` -> `missingTables: []`, `missingColumns: []`.
