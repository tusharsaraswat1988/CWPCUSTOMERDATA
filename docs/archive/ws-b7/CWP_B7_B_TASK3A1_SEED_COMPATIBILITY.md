# CWP — B7-B Task 3A.1: Seed Compatibility Audit

**Script Audited:** `scripts/seed_dev_db.js`  
**Schema Baseline:** Live DB-DEV (`000`–`075`, 145 `public` tables)

---

## 1. Schema & Column Compatibility

Read-only inspection of `information_schema.columns` on DB-DEV (`075`) against all **33 tables** referenced by `scripts/seed_dev_db.js`:

| Check | Result |
|---|---|
| Seeded tables present in `public` | **33 / 33** (`MISSING_SEED_TABLES = []`) |
| Seeded columns present with compatible types | **100%** (`MISSING_SEED_COLUMNS = []`) |
| `ON CONFLICT` targets | Valid (`id` PK on 32 tables; `code` unique/PK on `leave_types`) |
| Foreign key insertion order | Valid (Org → Users/Staff → Customers/Locations/Assets → Catalogue → Finance Config → Contracts/Entitlements → Invoices/Renewals/Payments → Operations) |
| Trigger compatibility (`fn_validate_payment_allocation`) | Valid (confirmed payments, matching `customer_id` & `business_unit_id`, valid `invoice_id` + `contract_id`, total ≤ payment amount) |
| Deterministic UUIDs (`detUuid(tag)`) | Stable SHA-256 v4-formatted UUIDs; zero dependency on pre-reset DB-DEV data |

---

## 2. Known Seed Gaps (Non-Blocking for Reset/Seed Execution)

- `public.staff_auth` is not seeded by `scripts/seed_dev_db.js` (PINs for `TST-SUP-01`, `TST-CLN-01..03` must be provisioned via `POST /api/v1/workforce/staff/:staffId/reset-pin` during rehearsal).
- Secondary workflow tables (`bookings`, `solar_plan_slabs`, `solar_quotes`, solar `contracts`, `work_occurrences`, `staff_attendance_logs`, `fuel_claims`, `payroll_runs`) start empty and are exercised via UI/API creation during rehearsal.
