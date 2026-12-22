# CWP Phase B9 — WS-B9.4: Database Initialization Runbook

**Date (`Asia/Kolkata`):** 2026-12-22  
**Status:** Blueprint only — **not executed on Production**.

---

## 1. Migration & Baseline Sequence
1. Provision blank Neon PostgreSQL 16+ database with pooled (`DATABASE_URL`) and unpooled (`DATABASE_URL_UNPOOLED`) URLs (`sslmode=verify-full`).
2. Run `node migrations/migrate.js` against the **unpooled** URL (`DATABASE_URL_UNPOOLED`).
   - Executes `000_baseline.sql`, `001_brd_schema.sql`, and `033` through `075_b6_fuel_claims.sql` (`45` files total).
   - Advisory lock (`742190, 1001`) + SHA-256 checksum verification (`meta.schema_migrations`) verified `45/45` on DB-DEV.

## 2. Initial Configuration & Bootstrap Order
1. **Business Units & Cities:** Insert authoritative BUs (e.g., `VNS-HQ`, Noida Pilot) with `state_code` & CA-verified `gstin` (`D-12`), plus `cities` and `zones`.
2. **Admin Bootstrap:** Create `superadmin` and named D-17 accounts (`business_unit_admin`, `city_manager`, `finance_admin`) in `public.admin_users` (`scrypt:` hashes) + `user_business_unit_access` / `user_city_access`.
3. **Staff Auth:** Provision `public.staff` and `public.staff_auth` (`scrypt:` PINs; drop `display_pin` per `OPS-P1C-PIN` once verified).
4. **Catalogue & Pricing:** Seed canonical `services` (`dcc`, `car_wash`, `solar`, `detailing`), `packages`, `package_versions`, `addons`, and (once `D-01`/`D-02`/`D-19`/`D-20` approved) `solar_pricing_tiers`.
5. **Operating Hours & Closures:** Configure `operating_hours` (`06:00`–`20:00` IST) and annual holidays in `operational_closures` (`D-05`).
6. **Finance Setup:** Register `receiving_accounts`, apply `D-12` GST policy (`POST /api/v1/finance/gst-policy`), and confirm `D-13` refund threshold.
7. **Post-Init Verification:** Confirm `meta.schema_migrations` = `45` rows, `/health` = `200`, Admin login via `LoginGate.jsx`, Staff login, and `TAX_POLICY_INCOMPLETE` cleared for active BUs.
