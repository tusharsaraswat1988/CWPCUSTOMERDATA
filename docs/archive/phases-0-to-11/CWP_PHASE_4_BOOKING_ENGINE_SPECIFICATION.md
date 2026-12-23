# CWP Phase 4 — Unified Booking Engine Specification

## 1. Canonical Booking Lifecycle States

`draft` -> `quote_generated` -> `pending_confirmation` -> `confirmed` -> `scheduled` -> `assigned` -> `in_progress` -> `completed`  
Terminal/exception branches: `cancelled` (from pre-completion states), `failed` (from `in_progress`/`assigned`/`confirmed`).

## 2. Distinct Domain Statuses (Never Conflated)

Every booking maintains five independent status dimensions:
- `bookingStatus`: commercial order lifecycle (`draft` .. `completed` | `cancelled` | `failed`)
- `workStatus`: field execution (`unassigned` | `assigned` | `in_progress` | `completed` | `customer_unavailable` | `company_missed` | `rescheduled` | `failed`)
- `entitlementStatus`: (`none` | `reserved` | `consumed` | `released` | `reversed`)
- `paymentStatus`: (`unpaid` | `partial` | `paid` — controlled solely by Phase 1B `paymentService`, never client-supplied)
- `invoiceStatus`: (`not_issued` | `pending_phase6` — reserved for Phase 6)

## 3. Invariants

- Server-authoritative pricing via `pricingService.calculateQuote` (clients cannot set `unitPrice`, `totalAmount`, `paymentStatus`, `paidAmount`, `dueAmount`).
- Idempotent booking creation via `idempotencyService` (`idempotencyKey` per scope).
- Transactional entitlement reservation on `confirmed` / `scheduled`, consumption on `completed`, release on `cancelled` (never auto-settled).
- Outbox event emission (`booking.confirmed`, `booking.completed`, `booking.cancelled`).
