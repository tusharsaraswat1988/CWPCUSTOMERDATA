# CWP Phase 4 — Work Execution & DCC Recurrence Specification

## 1. DCC Recurring Operations (`services/dccRecurrenceService.js`)

- **Anniversary Cycle (`D-03`):** Cycle boundaries anchor on the first booking date's day-of-month (clamping cleanly to shorter months like Feb 28/29), never an arbitrary calendar-month reset.
- **Frequency & Non-DCC Guard:** Only services with `serviceModel === 'recurring'` (DCC) generate recurring occurrences; `Car Washing` / `Car Detailing` NEVER auto-generate recurring jobs.
- **Idempotency:** Unique `(bookingId, scheduledDate)` key prevents duplicate occurrences under concurrent cron runs.
- **Staff Substitution:** Append-only assignment history tracks primary vs temporary cover staff.

## 2. Work Execution & Staff Portal Integration

- Enforces `D-17` scope (`cleaner` -> own assigned work only; `supervisor` -> assigned zone/team/route; `city_manager` -> assigned city; `finance_admin` -> denied operational execution).
- Preserves Phase 1A IDOR guards and Phase 1B atomic `work.completed` -> `entitlement.consume` rollback invariants.
