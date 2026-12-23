# CWP — B7-B: Seed Data Readiness Matrix

**Script:** `scripts/seed_dev_db.js`  
**Target Guard:** `DB_DEV_DATABASE_URL_UNPOOLED` validated via `lib/testDbGuard.js` (`ep-weathered-frost-bi6gwflo` / `neondb`)  
**Determinism:** Uses SHA-256 `detUuid(tag)` + `ON CONFLICT ... DO NOTHING` inside a single `BEGIN ... COMMIT` transaction.  
**External Imports:** Zero Production data, zero CSV/XLS imports, zero Google Sheets calls.

---

## 1. Seed Dependency Map (Insertion Order)

1. **Org & Identity:** `business_units` (2) → `cities` (2) → `zones` (3) → `admin_users` (4) → `staff_designations` (4), `designations` (2), `leave_types` (3) → `staff` (4)
2. **CRM & Assets:** `customers` (6) → `service_locations` (6) → `vehicles` (8) & `solar_installations` (2)
3. **Catalogue:** `service_categories` (3), `service_frequencies` (3) → `services` (3) → `packages` (3) → `package_versions` (4) → `addons` (2) → `addon_versions` (2)
4. **Finance Config:** `gst_tax_policies` (2, DCC only) & `receiving_accounts` (2)
5. **DCC Contracts & Entitlements:** `purchase_snapshots` (7) → `contracts` (7 DCC + 1 `renewal_pending` child) → `entitlement_accounts` (7)
6. **Billing & Renewals:** `invoices` (3) → `contract_renewal_runs` (2) → `payments` (3) → `payment_allocations` (3, incl. 1 reversed)
7. **Operations:** `operating_hours` (2) → `operational_closures` (1) → `routes` (2) → `route_stops` (3) → `dcc_daily_jobs` (4)

All foreign keys in `seed_dev_db.js` respect parent-before-child ordering, and `payment_allocations` satisfies `fn_validate_payment_allocation()` (confirmed payments, matching `customer_id` and `business_unit_id`, valid `invoice_id` + `contract_id`, total ≤ payment amount).

---

## 2. Workflow Coverage & Gaps

| Workflow Domain | Seeded Coverage | Gap / Limitation | Rehearsal Impact |
|---|---|---|---|
| **Admin Auth & RBAC** | 4 `admin_users` (`superadmin`, `admin`, `ops_manager`, `finance`), password `TestAdmin@2026!` | None | **Ready** |
| **Staff Auth** | 4 `staff` rows (`TST-SUP-01`, `TST-CLN-01..03`) | **`staff_auth` table is NOT seeded** (no PIN hashes) | **Blocker for direct Staff login** until PINs are set via Admin UI/API or `seed_dev_db.js` is updated |
| **DCC Contracts & Renewals** | Anchors 1, 28, 29, 30, 31, leap-year (`2024-02-29`), stopped, `renewal_pending`, failed run | None | **Ready** |
| **Finance & GST** | `gst_tax_policies` (DCC 18% exclusive), `receiving_accounts`, paid/partial/unpaid invoices, unallocated credit, reversed allocation | No `car_wash` or `solar` GST policies seeded (falls back or requires config) | **Ready for DCC; partial for Wash/Solar** |
| **Operations & Today Jobs** | 2 routes, 3 stops, 4 jobs (`2026-12-20` & `2026-12-21`) | No jobs pre-seeded for `2026-12-22`; `catchUpDCCGeneration()` on server boot generates them | **Ready after server boot** |
| **Bookings & Slots** | `operating_hours`, `operational_closures` | No `bookings` or `service_jobs` pre-seeded | **Testable via UI/API creation** |
| **Solar Contracts & Visits** | 2 `solar_installations`, `SVC-SOLAR` | No `service_versions`, `solar_plan_slabs`, `solar_quotes`, solar `contracts`, or `work_occurrences` | **Testable via UI/API creation** |
| **Attendance, Geofence, Fuel, Payroll** | `leave_types` only | No `staff_attendance_logs`, `fuel_claims`, `payroll_runs`, `staff_advances` | **Testable via UI/API creation** |
