# CWP Phase 4 — Operational Calendar Specification

## 1. Hierarchy & Timezone

- All operational dates/times are evaluated in `Asia/Kolkata` (`+05:30`) for Indian operations.
- Operating hours resolve from most-specific to least-specific: `Zone` -> `City` -> `Business Unit` -> configurable default (`08:00`–`18:00`, replaceable per city/zone).
- Configurable `workingDays` (`0`–`6`, e.g., `[1,2,3,4,5,6]` or `[0,1,2,3,4,5,6]`), `weeklyOffDay` (never hardcoded to Sunday), `specialWorkingDays` (override weekly off), and `closures` (holidays/weather/operational closures).

## 2. Closure Policies

Every closure specifies an explicit policy:
- `exclude`: skip occurrence without carry-forward.
- `reschedule`: move occurrence to next open operational day.
- `carry_forward`: record a `carry_forward_obligation` extending validity/credit.

## 3. Outcomes Separation

- `company_missed` (eligible for carry-forward per policy) is strictly separated from `customer_unavailable` (no automatic company carry-forward).
