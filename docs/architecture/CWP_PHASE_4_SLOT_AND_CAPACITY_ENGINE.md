# CWP Phase 4 — Slot & Capacity Engine Specification

## 1. Configuration & Defaults

- `slotStepMinutes`: configurable per BU/city/zone (default `15`).
- `hourlyCapacity`: configurable concurrent bookings per 1-hour window (default `8`, never hardcoded).
- `serviceDurationMinutes`: per-service/vehicle-segment duration (default `30` min; spans multiple 15-min steps).
- `reservationTtlMs`: configurable reservation hold TTL (default `15 * 60 * 1000` ms) with automatic expiry cleanup.

## 2. Concurrency & Atomicity

- Multi-step occupancy: a 45-min service starting at `10:00` occupies `10:00`, `10:15`, and `10:30` steps.
- **Atomic Reservation:** Checks active non-expired reservations + confirmed bookings across all spanned steps and zone/staff capacity inside a serialized lock/transaction; rejects `409 SLOT_CAPACITY_EXHAUSTED` if any spanned step reaches capacity.
- **Idempotent Confirmation:** Confirming a reservation with the same `idempotencyKey` returns the existing confirmed slot without double-counting capacity.
