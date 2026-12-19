# CWP Operational Workstream Acceptance Matrix (WS-01 through WS-05)

**Date:** 2026-12-19  
**Note:** Historical WS-01 through WS-04 PostgreSQL/Browser results were reported while `.env` pointed to DB-C and before `lib/testDbGuard.js` enforcement existed. Only currently verified results are marked `VERIFIED`.

| Workstream | Implementation | Unit | PostgreSQL DB-DEV | Browser E2E | Current Status |
|---|---|---|---|---|---|
| **WS-01 Duration** | Existing evidence (`061_service_operational_duration.sql`, `catalogRepo.js`) | **VERIFIED LOCAL ONLY** (`10/10` pass via `--unit-only`) | **BLOCKED** (`061` missing on DB-DEV; historical run unverified / likely DB-C) | N/A | **UNVERIFIED ON DB-DEV** |
| **WS-02 Calendar** | Existing evidence (`062_operating_calendar_capacity_engine.sql`, `operationalCalendarService.js`, `slotCapacityService.js`) | **VERIFIED LOCAL ONLY** (`4/4` pass via `--unit-only`) | **BLOCKED** (`062` missing on DB-DEV; historical run unverified / likely DB-C) | N/A | **UNVERIFIED ON DB-DEV** |
| **WS-03 Entitlement Scheduling** | Existing evidence (`063_entitlement_service_visit_scheduling.sql`, `entitlementEligibilityService.js`) | **VERIFIED LOCAL ONLY** (`2/2` pass via `--unit-only`) | **BLOCKED** (`063` missing on DB-DEV; historical run unverified / likely DB-C) | N/A | **UNVERIFIED ON DB-DEV** |
| **WS-04 History** | Verified intact (`entitlementHistoryService.js`, `bookingsRouter.js`, `EntitlementHistoryModal.jsx`, `BookingsPage.jsx`) | **VERIFIED LOCAL ONLY** (`4/4` pass via `--unit-only`) | **REJECTED — WRONG DATABASE USED** (historically ran on DB-C; `063` missing on DB-DEV) | **REJECTED — WRONG DATABASE USED** (historically ran on DB-C; `063` missing on DB-DEV) | **REJECTED — WRONG DATABASE USED** |
| **WS-05 Geofence** | Existing evidence (`064_attendance_geofence_configuration.sql`, `geofenceService.js`, `geofencePgRepo.js`) | **VERIFIED LOCAL ONLY** (`17/17` pass) | **UNKNOWN** (`064` is applied on DB-DEV; PG suite not re-run in this audit) | **UNKNOWN** (not re-run in this audit) | **PENDING DB-DEV RE-VERIFICATION** |
