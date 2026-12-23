# CWP Service Duration Configuration — Architecture Audit

**Date:** 2026-12-18  
**Phase:** Operations Architecture — Workstream 01  
**Target Environment:** Local development + isolated Neon DB-DEV (`dev-release-verify`, PostgreSQL 18.7)

---

## 1. Executive Summary

A forensic audit of the CWP repository and isolated DB-DEV schema confirms:
1. **Authoritative Service Definition:** Stored in `public.services` and managed via `db/repositories/catalogRepo.js` (`findAllServices`, `findServiceById`, `saveService`), exposed through `POST /api` (`getServices`, `saveService`) and `GET /api/v1/catalogue/services`.
2. **Active Admin UI:** `admin-react/src/modules/CataloguePage.jsx` (served at `/admin` via `public/admin-react/index.html`). Legacy `public/admin-v2/` is redirected to `/admin` in `server.js`.
3. **Existing Duration Fields:** `public.services` currently has **no** duration or operational fields (`id, category, name, description, price_5_seater, price_5_plus_seater, is_active, sort_order, created_at, updated_at`). `public.slot_reservations` (migration 053) has `duration_minutes INTEGER NOT NULL DEFAULT 30 CHECK (duration_minutes > 0)`.
4. **SEE Versioning & Historical Integrity:** `public.purchase_snapshots`, `public.entitlement_accounts`, `public.entitlement_ledger`, and existing `bookings` / `slot_reservations` are independent of `public.services` operational updates. Updating `public.services` does not rewrite historical purchases, entitlements, or past bookings.
5. **Package-Level Duration Overrides:** Not necessary. Operational duration is a property of executing a service, not of commercial packaging. Duration will remain authoritative at the service level.

---

## 2. Repository & Schema Findings

| Component | Location | Current State |
|---|---|---|
| Database Table | `public.services` | 10 columns; no `duration_minutes`, `buffer_before_minutes`, `buffer_after_minutes`, `required_team_size`, or `required_skills`. |
| Catalog Repository | `db/repositories/catalogRepo.js` | `findAllServices`, `findServiceById`, `saveService`, `normalizeServiceRow`. |
| Legacy/Action API | `server.js` (`POST /api`) | `getServices` and `saveService` handlers. |
| Versioned Catalogue API | `routes/v1/catalogueRouter.js` | `GET /api/v1/catalogue/services`, `POST /api/v1/catalogue/services`, `POST /api/v1/catalogue/services/:versionId/publish`. |
| In-Memory / SEE Engine | `services/catalogueService.js` | `createCatalogueEngine`, `updateDraftVersion`, `publishVersion`. |
| Active Admin UI | `admin-react/src/modules/CataloguePage.jsx` | Services & Add-ons page with Create/Edit Service dialog. |
| Staff Capabilities | `services/staffCapabilityService.js` | 4 canonical capabilities: `car_wash`, `dcc`, `solar`, `detailing`. |

---

## 3. Design Decisions & Rationale

1. **Authoritative Storage on `public.services`:**
   Add `duration_minutes INTEGER NULL`, `buffer_before_minutes INTEGER NOT NULL DEFAULT 0`, `buffer_after_minutes INTEGER NOT NULL DEFAULT 0`, `required_team_size INTEGER NULL`, and `required_skills TEXT[] NOT NULL DEFAULT '{}'` to `public.services` via a forward-only, idempotent migration (`061_service_operational_duration.sql`).
2. **No Arbitrary Default for `duration_minutes`:**
   `duration_minutes` is nullable in the schema for existing/inactive services, but **required (> 0 integer)** when saving an active/schedulable service. Existing services without a configured duration will surface a clear `Not Configured` / scheduling warning in the Admin UI rather than silently assuming a default.
3. **Validation Rules:**
   - `duration_minutes`: positive integer (`1..1440` minutes, i.e., up to 24 hours). Reject `0`, negative, decimals, or non-numeric strings. Required when `is_active === true`.
   - `buffer_before_minutes` / `buffer_after_minutes`: non-negative integer (`0..240` minutes).
   - `required_team_size`: optional positive integer (`1..20`).
   - `required_skills`: optional array of valid capability keys (`dcc`, `car_wash`, `solar`, `detailing`).
4. **Package-Level Overrides:**
   Deferred / not added. Service-level duration is authoritative.
5. **Historical Integrity:**
   `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`, and `bookings` are never mutated when a service's operational duration is updated.
