# CWP Phase 3 — Implementation Plan

**Phase:** Phase 3 — Catalogue, Pricing, Add-ons & Entitlement Engine  
**Starting Baseline:** Phase 2 Complete (`D-17 OWNER APPROVED`, `/api/v1/*`, `orgScopeService`, `idempotencyService`, `outboxService`).

---

## 1. Architecture Strategy

- **Consolidate & Extend (No Duplication):** Reuse [`db/repositories/catalogRepo.js`](file:///d:/cwp%20customer%20data%20app/db/repositories/catalogRepo.js) and [`services/bookingService.js`](file:///d:/cwp%20customer%20data%20app/services/bookingService.js) (`bookingConsumablesRepo` credit bridge) while adding canonical Phase 3 domain services:
  1. `services/catalogueService.js` — Canonical versioned services, packages, add-ons, city/zone/segment availability, draft -> publish -> retire lifecycle.
  2. `services/pricingService.js` — Server-authoritative pricing calculation (5-seater / 5+ seater, city overrides, solar slabs, add-ons, discounts/coupons, tax policy hooks, zero client price trust).
  3. `services/entitlementService.js` & `db/repositories/entitlementsRepo.js` — Immutable `purchase_snapshots`, append-only `entitlement_ledger`, transactional `issue`, `reserve`, `consume`, `release`, `reverse`, `expire`, `cancel` with idempotency and cross-customer/cross-city guards.
  4. `routes/v1/catalogueRouter.js` — Modular `/api/v1/catalogue/*` & `/api/v1/entitlements/*` endpoints enforced by `D-17` RBAC + `orgScopeService`.
  5. Admin V2 integration (`public/admin-v2/index.html`, `v2-see-services.js`, `v2-see-packages.js`, `v2-see-addons.js`) — pricing preview, version publish/retire, and entitlement history viewer following M3 design conventions.
  6. Local unexecuted migration `migrations/052_phase3_catalogue_pricing_entitlements.sql` reconciling dormant prod SEE tables cleanly.

---

## 2. Unresolved Business Decisions (Documented, Not Guessed)

- **`D-01` (Solar slab calculation):** Single applicable rate vs progressive brackets (implemented as configurable `solarSlabMode` policy flag defaulting to `'single_slab'`).
- **`D-02` (Solar minimum billing unit):** `per_visit` vs `per_contract` vs `per_site` (implemented as explicit `minBillingUnit` policy parameter).
- **`D-11` (Coupon stacking & override threshold):** No stacking by default; manual overrides > configured threshold require `superadmin`.
- **`D-12` (GST registration, HSN/SAC & inclusive/exclusive):** Tax rate & inclusive/exclusive mode remain configurable per policy (default `0%` / `exclusive` until `D-12` is signed off; never invented).
- **`D-19` / `D-20` (Initial Solar slab seed values):** Reconciled in DB seed only after owner confirmation.
