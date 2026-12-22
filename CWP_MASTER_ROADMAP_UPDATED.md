# CWP — Master Roadmap (Updated Post-B7)

**Last Updated:** 2026-12-22 (IST)  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2, §15)

---

## 1. Core Platform Phases (SOT §15, Phases 1–11)

| Phase | Scope Summary | Current Status | Notes |
|---|---|---|---|
| **Phases 1–2** | Auth, RBAC (D-17), Org/City/Zone Scope, CRM & Assets | **COMPLETE** | PostgreSQL-authoritative; `/api/v1/auth/*`, `/org/*`, `/crm/*` |
| **Phase 3** | Service Catalogue, Versioning, Solar Price Book & Entitlements | **COMPLETE** | Migrations `052`, `067`–`069`, `071`; **D-11 Coupons deferred** |
| **Phase 4** | Bookings, Operational Calendar, Slots & Unassigned Queue | **COMPLETE** | Migrations `053`, `061`–`065` |
| **Phase 5** | DCC Recurring Engine, Entitlements & Automated Renewal (B5-C/D) | **COMPLETE** | Migrations `071`–`073`; B5-C & B5-D concurrency verified |
| **Phase 6** | Solar Contracts, Quotes, Inspections & Visits (B6) | **COMPLETE** | Migration `074`; Playwright B6 E2E verified |
| **Phase 7** | Workforce, Geofence Attendance, Fuel Claims & React Staff PWA | **COMPLETE** | Migrations `045`, `064`, `075`; `public/staff-react/` live at `/staff` |
| **Phase 8** | Finance, GST Invoices, Manual Payments, Allocations & Refunds | **COMPLETE** | Migration `055`, `072`; manual payments only per SOT §0.3 |
| **Phase 9** | Compensation, Advances, 30-Min Block Hours & Payroll | **COMPLETE** | Migration `056`, `070` |
| **Phase 10** | React Admin Portal & Command Centre | **COMPLETE** | `public/admin-react/` live at `/admin` (13 routes) |
| **Phase 11 (B7)** | API Migration (B7-A), Backend Decoupling (B7-B1), Blank DB-DEV Rehearsal (B7-B), Legacy Retirement Steps 1–4 (B7-C) | **CLOSED WITH DOCUMENTED GAPS** | Task 3B.1 fixes in working tree; **B7-C Step 5 DB table drops NOT AUTHORIZED** |

---

## 2. Recommended Next Phase (Pre-Production Stabilization)

| Phase | Scope Summary | Status | Gate / Dependency |
|---|---|---|---|
| **Phase B8** | **Pre-Production Stabilization & Cutover Readiness** (Commit Task 3B.1 + D-17 seed roles; Multi-city & Offline Sync E2E; Scale benchmark; Owner `D-01`..`D-20` sign-off; Production clone rehearsal; optional Admin UI completeness & gated Step 5 DB cleanup) | **PROPOSED — AWAITING OWNER AUTHORIZATION** | Owner review of B7 Closure & authorization of Phase B8 |

---

## 3. Future Planned Workstreams (SOT §15 & §19 — NOT STARTED)

> **Governance Rule (`SOT §15`, `§22`):** Phases 12–15 are **FUTURE PLANNED WORK**. They must NOT begin until Phases 1–11 (and Phase B8 stabilization / Production cutover) are verified and separately authorized.

| Phase | Workstream | Scope Summary | Status | Key Pre-Requisites |
|---|---|---|---|---|
| **Phase 12** | **Workstream A (Part 1)** | Centralized Communication & Notification Platform (Outbox, routing rules, English/Hindi templates, opt-out, provider-independent adapters) | **FUTURE PLANNED WORK** | Core platform stable in Production; `D-33` |
| **Phase 13** | **Workstream A (Part 2)** | WhatsApp BSP, Resend Email & Indian DLT SMS Provider Integrations | **FUTURE PLANNED WORK** | Phase 12 verified; `D-21`, `D-22`, `D-25`, `D-26`; DLT approvals |
| **Phase 14** | **Workstream B** | Owner-Only Smart Operations Assistant (WhatsApp & Telegram two-way gateway wired to canonical `/api/v1/*` APIs) | **FUTURE PLANNED WORK** | Phases 10, 12, 13 stable; `D-23`, `D-27`, `D-28`, `D-29`, `D-34` |
| **Phase 15** | **Workstream C** | Online Payment Gateway Integration & Settlement Reconciliation (Provider comparison incl. Razorpay/Cashfree, webhooks, auto-allocation) | **FUTURE PLANNED WORK** | Phases 8, 10, 12, 13 stable; `D-24`, `D-30`, `D-31`, `D-32` |
