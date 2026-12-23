# CWP — Final Consolidated Gap Register (`GAP-001`–`GAP-042` + `P2-DEF-001`–`P2-DEF-006`)

**Date (`Asia/Kolkata`):** `2026-12-17`  
**Legend:** `VERIFIED` (verified end-to-end without mocks) · `FIXED` (code + unit/mock-PG/mock-E2E passing; `DB-DEV` PG E2E pending) · `BLOCKED` (external dependency: `DB-DEV` or Owner Decision) · `OPEN` (implementation incomplete) · `DEFERRED` (post-launch)

---

## 1. Phase 2 Defects (`P2-DEF-001`–`P2-DEF-006`)

| ID | Summary | Status | Blocking Dependency |
|---|---|---|---|
| `P2-DEF-001` | `BookingsPage.jsx:1176` `formatIstDate(slotDate)` crash | **`VERIFIED` (UI Contract)** | `DB-DEV` for live PG slot round-trip |
| `P2-DEF-002` | Missing `GET /api/v1/workforce/leave-requests` + silent `404` swallow | **`FIXED`** | `DB-DEV` (`056`) |
| `P2-DEF-003` | `syncEngine.jsx` dropped `special_start` + missing idempotent replay | **`FIXED`** | Physical Android/iOS UAT |
| `P2-DEF-004` | Cross-BU IDOR on 5 finance mutations, `/reconcile` SQL & `/org/zones` | **`FIXED`** | `DB-DEV` (`055`/`050`) |
| `P2-DEF-005` | Shared `is_read` in `059` (moved to `060`) & unscoped `slot_reservations` | **`FIXED`** | Apply `060` on `DB-DEV` (`P1-01`) |
| `P2-DEF-006` | `offlineStore.js` `scrubJobs` stripped `checklistItems` & `checklist` | **`VERIFIED` (UI Contract)** | Physical device UAT |

---

## 2. Consolidated Original Gaps (`GAP-001`–`GAP-042`)

| Gap ID(s) | Domain | Current Status | Notes / Remaining Work |
|---|---|---|---|
| `GAP-001`–`GAP-008`, `GAP-011`, `GAP-012`, `GAP-016`, `GAP-017`, `GAP-020`, `GAP-021`, `GAP-023`, `GAP-024`, `GAP-025`, `GAP-029`, `GAP-031`, `GAP-037` | Core D-17, Entitlements (`052`), Routes, Slots (`053`), Workforce (`045`/`056`), Org (`050`), Notifications (`059`/`060`), Finance UI, Staff PWA | **`FIXED` (`BLOCKED` on `DB-DEV`)** | All code & mock-PG/Chromium contract tests pass; live PostgreSQL (`DB-DEV` `058`–`060`) acceptance required before marking `VERIFIED`. |
| `GAP-009` | GST Matrix & Non-Superadmin Refunds | **`BLOCKED` (`D-12`, `D-13`)** | Intentionally fail-closed until owner approves `D-12` & `D-13`. |
| `GAP-010` | `DB-DEV` Environment & Prod Sync | **`BLOCKED` (`P1-01`)** | Owner must provision isolated `DB-DEV` Neon branch cloned from `DB-B` (`058`). |
| `GAP-013`, `GAP-014`, `GAP-015` | Versioned Catalogue/Add-on/Solar Tier UI | **`OPEN`** | `CataloguePage.jsx` & `PricingPackagesPage.jsx` still dual-write legacy `/api` alongside `/api/v1/catalogue/*`. |
| `GAP-018` | Contracts & Solar AMC | **`FIXED` (Backend) / `OPEN` (Partial UI)** | `ContractsPage.jsx` lacks Create (`POST /`), Activate (`/:id/activate`), and Reconcile (`/:id/reconcile`) UI. |
| `GAP-019` | Payroll (`D-10` Fuel/Proration/Incentives) | **`BLOCKED` (`D-10`)** | Run lifecycle (`056`) is `FIXED`; `D-10` formulas remain fail-closed pending owner approval. |
| `GAP-022` | Live Staff GPS Tracking Heartbeat | **`BLOCKED` (`D-15`)** | Pending owner approval (`D-15`: `06:00–21:00` IST, retention). |
| `GAP-032` | Customer Self-Service Portal & Comms | **`DEFERRED` (`CUST-P10`, `D-14`)** | Post-launch roadmap. |
| `GAP-026`–`GAP-028`, `GAP-030`, `GAP-033`–`GAP-036`, `GAP-038`–`GAP-042` | Admin PWA manifest/SW, Customer `Default` city cleanup, Dashboard widget #9, DB jargon & DataTable prop cleanup, Voice alerts, Server-side pagination | **`OPEN`** | Phase 3–4 polish & architecture cleanup backlog. |
