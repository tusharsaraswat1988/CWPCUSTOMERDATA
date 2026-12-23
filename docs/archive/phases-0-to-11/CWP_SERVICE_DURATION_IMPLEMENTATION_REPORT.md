# CWP Service Duration Configuration — Implementation Report

**Date:** 2026-12-18  
**Phase:** Operations Architecture — Workstream 01  
**Target Environment:** Local development + isolated Neon DB-DEV (`dev-release-verify`, PostgreSQL 18.7)

---

## 1. Exact Files Modified / Created

| File | Change |
|---|---|
| `migrations/061_service_operational_duration.sql` | Forward-only, idempotent migration adding `duration_minutes`, `buffer_before_minutes`, `buffer_after_minutes`, `required_team_size`, `required_skills` and `CHECK` constraints to `public.services`. |
| `db/repositories/catalogRepo.js` | Added `validateServiceOperationalSettings`, `parseStrictInt`, updated `normalizeServiceRow` (including `duration_status`), and updated `saveService` to validate and persist operational duration fields. |
| `server.js` | Updated `saveService` action handler (`POST /api`) to pass `duration_minutes`, `buffer_before_minutes`, `buffer_after_minutes`, `required_team_size`, and `required_skills` to `repos.catalog.saveService`. |
| `admin-react/src/modules/CataloguePage.jsx` | Added `Duration` column to Services table, `Operational Settings` section to Create/Edit Service dialog (Default Duration, Buffer Before, Buffer After, Required Team Size, Required Skills, Scheduling Readiness badge & warning), and client-side validation. |
| `public/admin-react/*` | Rebuilt production React Admin bundle via `npm run build:admin`. |
| `tests/test_service_duration_qa.js` | Added 11 unit + PostgreSQL DB-DEV integration tests. |

---

## 2. API Contract Changes

- `POST /api` (`action: 'getServices'`): Each service object now includes:
  - `duration_minutes` (`number | null`)
  - `buffer_before_minutes` (`number`, default `0`)
  - `buffer_after_minutes` (`number`, default `0`)
  - `required_team_size` (`number | null`)
  - `required_skills` (`string[]`)
  - `duration_status` (`'configured' | 'not_configured'`)
- `POST /api` (`action: 'saveService'`): Accepts the above fields (snake_case or camelCase) and enforces server-side integer and range validation.
