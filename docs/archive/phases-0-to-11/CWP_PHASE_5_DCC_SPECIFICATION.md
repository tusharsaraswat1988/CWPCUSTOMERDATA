# CWP Phase 5 — Daily Car Cleaning (DCC) Contract Specification

## 1. Reuse of Phase 4 Engines

`services/dccContractService.js` orchestrates DCC contracts directly on top of:
- `services/operationalCalendarService.js` (weekly offs, special working days, closures with `exclude | reschedule | carry_forward`, `Asia/Kolkata` dates).
- `services/dccRecurrenceService.js` (`computeAnniversaryCycleRange`, `generateForDate`, `recordOutcome` distinguishing `completed`, `company_missed`, `customer_unavailable`, `customer_skipped`).

No duplicate recurrence generator or booking engine is created.

---

## 2. Dynamic Eligible Occurrence Calculation (No Hardcoded 26)

- A normal 30-day operating cycle with a weekly off yields ~26 occurrences, **only when the operational calendar has 26 open days**.
- `calculateEligibleCycleOccurrences({ calendarEngine, businessUnitId, cityId, zoneId, cycleStart, cycleEnd, frequency, weeklyOffOverride })` iterates each IST date from `cycleStart` to `cycleEnd`:
  - Evaluates `calendarEngine.evaluateDate(...)` (or contract-level `weeklyOffOverride` merged with calendar config).
  - Applies `alternate` day parity when `frequency === 'alternate'`.
  - Counts open operating days and records closed/weekly-off dates with their closure policy (`exclude`, `reschedule`, `carry_forward`).
- Entitlement issuance uses the dynamically computed eligible count (or package-defined wash entitlements for additional washes such as interior/foam wash).

---

## 3. Cycle Anniversary, Exceptions & Carry-Forward

- **Anniversary Anchoring:** Anchored on `firstBookingDate` (or `startDate` if first booking is on start date) via `dccRecurrenceService.computeAnniversaryCycleRange`, clamping month-end dates (e.g., 31st -> 28th/29th/30th).
- **Company-Missed vs Customer-Unavailable:**
  - `company_missed`: Creates a `carry_forward` obligation (`carryForwardEligible: true`) and does **not** forfeit customer value.
  - `customer_unavailable` / `customer_skipped`: Recorded distinctly; does **not** create a company-missed carry-forward obligation.
- **Closures:** `carry_forward` closures create carry-forward obligations; `exclude` closures omit the day; `reschedule` flags rescheduling.

---

## 4. Staff Assignment & Substitution History

- Primary cleaner assignment is stored on the contract and propagated to generated occurrences.
- Every assignment change (`primary`, `temp_cover`, `reassigned`) appends an immutable record to `staffAssignmentHistory` with `{ id, contractId, staffId, previousStaffId, assignmentType, effectiveFrom, effectiveTo, reason, assignedBy, assignedAt }`.
- Historical assignments are never overwritten.

---

## 5. Pause / Resume, Renewal & Expiry

- **Pause (`suspend`):** Records pause window (`pausedAt`, `pauseReason`); prevents `generateDailyOccurrences` from creating occurrences while suspended.
- **Resume (`active`):** Records `resumedAt` and optionally extends/adjusts active window per policy without mutating historical occurrences.
- **Renewal & Expiry:** Expired DCC contracts do not generate occurrences; renewal creates a new contract/version with fresh catalogue pricing.
