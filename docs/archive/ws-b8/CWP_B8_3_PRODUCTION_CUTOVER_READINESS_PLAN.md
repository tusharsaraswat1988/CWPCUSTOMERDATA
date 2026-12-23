# CWP Phase B8 — WS-B8.3: Future Production Cutover Readiness Plan

**Date (`Asia/Kolkata`):** 2026-12-22  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)  
**Scope:** Workstream E — Pre-production cutover blueprint. **No Production access, DDL, or deployment is authorized or performed in WS-B8.3.**

---

## 1. Required Blank Database Prerequisites
- Target Neon PostgreSQL project/branch provisioned with PostgreSQL 16+ and `pgcrypto` / `uuid-ossp` extensions available.
- Separate pooled (`DATABASE_URL`) and unpooled (`DATABASE_URL_UNPOOLED`) connection strings with `sslmode=verify-full` (or `require`).
- Database role with DDL privileges for migration execution and least-privilege runtime privileges for application service.

## 2. Schema Baseline and Migration Sequence
- Execute canonical migration runner (`node migrations/migrate.js`) using **unpooled** connection string (`DATABASE_URL_UNPOOLED`).
- Sequence: `000_baseline.sql` -> `001_brd_schema.sql` -> `033` through `075_b6_fuel_claims.sql` (verified clean on DB-DEV up to `075`).
- Verify `schema_migrations` ledger table matches all expected migration versions with zero failed/partial entries.
- If migrating from existing Production data rather than a blank DB: execute owner-approved `backfill_49_bookings_vns_hq.sql`, replicate Case A (`0f1fa1c3`) & Case B (`1b38c473`), and execute `OPS-P1C-PIN` (`display_pin` drop) only in an explicitly authorized maintenance window.

## 3. Environment Configuration Checklist
- `NODE_ENV=production`
- `DATABASE_URL` (pooled) & `DATABASE_URL_UNPOOLED` (migrations only)
- `ADMIN_SESSION_SECRET` / `STAFF_SESSION_SECRET` (strong random 32+ byte secrets; no dev defaults)
- `CWP_V1_PG_GUARD=strict` (prevents silent fallback to in-memory stores)
- `TZ=Asia/Kolkata` (all business dates & DCC cycles operate in IST)
- Cloudinary credentials (`CLOUDINARY_URL` or cloud name/key/secret) for Staff photo proof uploads
- VAPID keys for Admin push notifications (if enabled)

## 4. Admin Bootstrap
- Create initial `superadmin` account(s) in `public.admin_users` with `scrypt:`-hashed passwords.
- Create named D-17 accounts (`business_unit_admin`, `city_manager`, `finance_admin`) and assign explicit `public.user_business_unit_access` and `public.user_city_access` rows.
- **Prerequisite:** Resolve `LoginGate.jsx` username input (P2 carry-forward) so named accounts can sign in via the browser form.

## 5. Staff Authentication Setup
- Provision staff accounts in `public.staff` and `public.staff_auth` with `scrypt:`-hashed 4/6-digit PINs.
- Verify `staff_auth.display_pin` is omitted/dropped (`OPS-P1C-PIN`) once `scrypt:` login is verified for all staff.

## 6. Initial Business Unit and City Configuration
- Seed authoritative Business Units (e.g., `VNS-HQ` Varanasi, Noida Pilot) with legal entity name, `state_code`, and CA-verified `gstin` (`D-12`).
- Seed Cities and Zones (`public.cities`, `public.zones`) linked to each Business Unit.

## 7. Service Catalogue and Pricing Configuration
- Configure canonical 4 categories (`dcc`, `car_wash`, `solar`, `detailing`) in `public.services`.
- Publish versioned packages (`public.packages`, `public.package_versions`) and add-ons (`public.addons`).
- Configure Solar Price Book (`public.solar_pricing_tiers`) with owner-approved panel brackets (`D-19`), minimum billing floors (`D-20`), slab calculation method (`D-01`), and floor unit (`D-02`).

## 8. Operational Hours and Closures
- Configure BU/City/Zone operating hours in `public.operating_hours` (default `06:00`–`20:00` IST, 15-min slot steps).
- Pre-load known annual public holidays into `public.operational_closures` with owner-approved default action (`D-05`: `reschedule` vs `exclude`).

## 9. Staff Onboarding
- Create staff master records (`public.staff`) with BU/City/Zone assignment, designation, KYC verification status, and compensation rule (`D-09` training stipend rate per BU; `D-10` fuel policy).
- Assign staff to daily cleaning routes (`public.routes`, `public.route_stops`).

## 10. Customer Onboarding / Import Strategy
- Import/create customers (`public.customers`), service locations (`public.service_locations`), vehicles (`public.vehicles`), and solar sites (`public.solar_installations`) with explicit `business_unit_id` and `city_id`.
- Run duplicate phone/vehicle check (`/api/v1/crm/customers/duplicates`) post-import.

## 11. Opening Balances and Receivables Strategy
- Record any pre-cutover customer advances or outstanding receivables as opening `invoices` / `advance_receipt` + `financial_ledger_entries` with `idempotency_key` (`opening:<customer_id>`).
- Verify `total_amount = allocated_amount + credited_amount + written_off_amount + outstanding_balance` across all imported invoices.

## 12. DCC and Solar Contract Activation
- Activate active DCC contracts (`public.contracts`) with `commercial_snapshot`, `start_date`, `end_date`, and initial `entitlement_accounts` / `entitlement_ledger` credits (`cycle_number = 1`).
- Activate Solar AMC / Half-Yearly contracts with panel count snapshot and visit entitlements (`D-07`).

## 13. Finance Account Setup
- Register active manual receiving accounts (`public.receiving_accounts`: Cash, UPI, Bank Transfer) scoped per Business Unit.
- Configure BU GST Tax Policies (`D-12`) via `POST /api/v1/finance/gst-policy` and verify `TAX_POLICY_INCOMPLETE` no longer triggers for active BUs.
- Lock Refund Threshold Policy (`D-13`, e.g., superadmin-only at launch).

## 14. Backup and Restore Strategy
- Enable Neon Point-in-Time Recovery (PITR) / automated daily snapshots on Production branch.
- Perform a pre-cutover logical backup (`pg_dump`) and test restore to a staging branch before opening Production traffic.

## 15. Monitoring and Error Reporting
- Monitor `/health` endpoint (DB connectivity + process RSS).
- Aggregate structured JSON logs (`lib/logger.js` with `X-Request-Id` correlation) and alert on `5xx` spikes, `PG_REQUIRED`, `TAX_POLICY_INCOMPLETE`, and `contract_renewal_runs` failures.

## 16. Security Verification
- Verify HTTPS/TLS termination and `Secure` + `HttpOnly` + `SameSite=Lax` cookie flags.
- Verify CSRF enforcement (`403 CSRF_INVALID` on cookie mutations without `cwp_csrf`).
- Verify D-17 cross-BU/cross-city isolation (`403 CROSS_BU_DENIED` / `CROSS_CITY_DENIED`) and Staff-on-Admin `403`.
- Verify legacy `GET /api/customers` and `GET /api/leads` D-17 remediation (B8.4) is deployed before go-live.

## 17. Rollback Strategy
- **Code Rollback:** Revert Railway deployment to previous verified release tag.
- **Database Rollback:** Restore Neon Production branch to pre-cutover PITR timestamp / snapshot (never run destructive `DROP` on live data).
- **Cutover Freeze Window:** Hold manual ops entries during cutover window until smoke tests pass.

## 18. Go-Live Acceptance Checklist
- [ ] All `P0` and `P1` defects resolved (including legacy `GET /api/customers` & `GET /api/leads` D-17 scoping).
- [ ] Owner decisions `D-12` (GST), `D-13` (Refunds), `D-01`/`D-02`/`D-19`/`D-20` (if Solar live at launch), and `D-10` (Fuel) signed off.
- [ ] `LoginGate.jsx` username input deployed for multi-admin sign-in.
- [ ] `npm run build:admin`, `npm run build:staff`, `npm run typecheck:staff` pass with 0 errors.
- [ ] Smoke test: Admin login -> CRM customer -> Booking -> DCC daily clean (Staff PWA) -> Invoice -> Payment -> Allocation -> Ledger reconciliation.
