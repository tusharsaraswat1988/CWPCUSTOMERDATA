# CWP PROJECT — PRODUCTION OFFLINE, CANONICAL DB-DEV & DEVELOPMENT-FIRST POLICY

**Effective Date:** `2026-12-21`  
**Status:** Owner-Approved Active Policy

---

## 1. Current Project Objective

The primary objective is to complete and stabilize the entire CWP application architecture, business workflows, database design, backend services, Admin React panel (`admin-react/`), and Staff React panel (`staff-react/`) before any fresh production launch.

**Production (`ep-round-glitter-bias6ik4`) is declared OFFLINE and NO-TOUCH during the active development phase.**

---

## 2. Production Data Policy

The owner has explicitly declared the following existing production operational data disposable for the planned future production reset:

- Customer bookings and booking history
- Booking assignments
- Job creation, assignment, and completion records
- Staff salary and payroll-related operational records

**Rules:**
- These records must **not** be treated as mandatory historical data that the new architecture must preserve or migrate.
- Do **not** allow legacy production data migration, reconciliation, or historical inconsistencies to block architecture implementation and DB-DEV testing.
- Do **not** connect development code or test runners to Production (`ep-round-glitter-bias6ik4`).
- Do **not** execute any bulk reset or delete historical data from the replica without a separate reviewed plan.

---

## 3. Canonical DB-DEV Identity & Environment Isolation

The owner has approved the following Neon replica endpoint as the **single canonical shared CWP DEVELOPMENT / TESTING / TRIAL DATABASE**:

- **Canonical DB-DEV Host Prefix:** `ep-weathered-frost-bi6gwflo`
- **Database Name:** `neondb`
- **Pooled Endpoint:** `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech`
- **Unpooled Endpoint (Migrations):** `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech`

### Shared Replica Warning
- `ep-weathered-frost-bi6gwflo` is a **shared development/testing/trial replica** containing historical Production data.
- **Tests MUST NOT assume empty or isolated test data.** All DB tests must create uniquely keyed fixtures and clean up or roll back their own test rows without mutating unrelated historical rows.

### Hard-Blocked Endpoints
- **Production (`ep-round-glitter-bias6ik4`)**: Hard-blocked (`NO-TOUCH`) for all development migrations, tests, and writes.
- **Frozen DB-A (`ep-gentle-flower-aoym4u09`)**: Hard-blocked.
- **Stale DB-C (`ep-wild-wave-b3b9l7xf`)**: Hard-blocked.
- **Retired Dev Hosts (`ep-mute-breeze-bi93y919`, `ep-royal-moon-bipdfo5t`)**: Retired and blocked by `lib/testDbGuard.js`.

All test suites and migration scripts must enforce `lib/testDbGuard.js` (`resolveVerifiedTestDatabaseUrl`, `resolveVerifiedMigrationDatabaseUrl`, `assertSafeTestServerEnv`). Never commit `.env` or expose credentials.

---

## 4. Architecture and Implementation Priority

Complete and verify:
1. Database architecture and migrations
2. Backend services, APIs, and transaction boundaries
3. Admin React workflows
4. Staff React workflows
5. DCC renewal, entitlements, and billing
6. Solar and car-wash service flows
7. Booking and scheduling engines
8. Finance, GST, and payroll
9. Authorization, IDOR protection, and audit logs
10. End-to-end integration and regression testing

Do not compromise new architecture to preserve obsolete legacy production behavior unless explicitly approved.

---

## 5. Git and Railway Deployment Policy

- Pushing to Git `main` automatically triggers Railway deployment and is accepted as part of the active development workflow.
- Never use Railway deployment as authorization to migrate or modify Production DB (`ep-round-glitter-bias6ik4`).
- Never copy local DB-DEV credentials into Railway environment variables or change Railway database configuration without explicit owner approval.
- Verify startup safety and database target selection before merging/pushing DB-dependent changes.

---

## 6. Future Production Reset

A fresh production launch happens only after the owner approves overall architecture readiness. At that stage, prepare a separate reviewed **Production Reset Plan** that:
- Identifies the exact Neon Production project and branch (`ep-round-glitter-bias6ik4`).
- Lists every table and dependent record within the approved deletion scope.
- Reviews financial, GST, audit, and legal retention obligations.
- Establishes the backup/retention decision.
- Defines referential integrity and deletion order.
- Includes pre-reset and post-reset verification.
- Requires explicit final confirmation before destructive execution.

**Non-Negotiable Rule: Architecture first. Fresh production data later.**
