# CWP — Customer Address Foundation V1: Final Closure Report

**Date:** 2026-12-23  
**Status:** Complete & Verified  
**Priority:** P0 — Foundational

---

## 1. Before vs. After Summary

- **Before:** `public.service_locations` stored a single unstructured `address_text` string, conflated identity (`Home`/`Office`) with type (`Apartment`/`primary`/`secondary`), lacked structured unit/locality/access fields, had no `address_snapshot` on `bookings`/`service_jobs`/`dcc_daily_jobs`, and exposed only `address_text` + `parking_details` to Staff PWA.
- **After:**
  - **Data Model (`083_customer_address_foundation_v1.sql`):** Extended `public.service_locations` with `house_unit_details`, `locality`, optional structured fields (`building_society`, `street_road`, `landmark`, `gate_entry_instructions`, `address_notes`, `onsite_contact_name`, `onsite_contact_mobile`), and legacy compatibility columns (`legacy_address_text`, `needs_address_review`). Added `address_snapshot JSONB` to `bookings`, `service_jobs`, and `dcc_daily_jobs`.
  - **API & Domain (`addressFoundationService.js`, `crmRouter.js`, `adminService.js`, `serviceLocationsRepo.js`):** Enforced 4 mandatory fields (`label`, `addressType`, `houseUnitDetails`, `locality`) with PIN code explicitly non-mandatory, duplicate active address guard, cross-customer IDOR protection, and non-authoritative locality autocomplete.
  - **UI (`CustomerAddressForm.jsx`, `AddressMapPicker.jsx`, `CustomerFormDialog.jsx`, `CustomerProfileDrawer.jsx`, `BookingsPage.jsx`, Staff `JobsPage.jsx` & `TodayPage.jsx`):** Delivered type-aware smart address form, expandable optional details, multi-address management, compact Google Maps URL + interactive map preview, expanded Map Picker dialog (search, draggable marker, Map/Satellite toggle, My Location, bidirectional URL/pin sync), and Staff PWA coordinate-first navigation.
  - **Migrations:** `083_customer_address_foundation_v1.sql` and `084_address_v1_map_location.sql` applied cleanly on DB-DEV.

## 2. Legacy Compatibility & Billing Separation

- **Legacy Data:** All 53 existing DB-DEV `service_locations` rows retain their original `address_text` in `legacy_address_text` with `needs_address_review = TRUE` — no destructive parsing or guessing.
- **Billing / Invoices:** `billingEngineService.js` and `documentRenderService.js` use `billing_documents.immutable_snapshot.buyerSnapshot` and `supplier_gst_registrations.registered_address`, remaining decoupled from `service_locations` edits.

## 3. Environment & Delivery Confirmations

- **DB-DEV Host Used:** `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` (migrations via `DB_DEV_DATABASE_URL_UNPOOLED` on `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech`).
- **Production DB:** **Untouched** (`.env.prod.env` not accessed; no production migrations or writes).
- **Railway Deployment:** **Not performed**.
- **Google Sheets:** **Untouched**.
- **Builds & Tests:** `build:admin`, `typecheck:staff`, `build:staff`, `npm test`, `test_address_foundation_v1.js`, and `test_address_ui_browser_e2e.js` all passed.
