# CWP Phase 11.5 Consolidated Release Blockers

**Document ID:** `CWP_PHASE_11_5_CONSOLIDATED_RELEASE_BLOCKERS`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Details:** Consolidates `CWP_PHASE_11_3_RELEASE_BLOCKER_REGISTER.md` and `CWP_PHASE_11_1_OWNER_DECISION_PRIORITY_REGISTER.md`.

---

| # | Blocker | Severity | Impact & Technical Dependency | Required Authorization / Closure Evidence | Can Non-DB Work Continue? |
|---|---|---|---|---|---|
| 1 | **Neon Database Identity & Persistence Hold** | **P0** | All live DB reads/writes, `staging/track-b2`, PITR backup/restore | Owner confirms Neon account/URL; Track B2B-1A preflight passes | Yes (already maximized) |
| 2 | **Migrations `049`–`056` & Track B1 Adapter Wiring** | **P0** | Phases 3–7 `/api/v1/*` routers remain in-memory (`catalogue`, `slots`, `contracts`, `finance`, `workforce`, `payroll`) | Owner DDL auth; staging replay `001`–`056` + live PG integration tests | No (requires Neon) |
| 3 | **49 Booking BU Backfill (`VNS-HQ`)** | **P0** | 49 historical `bookings` have `business_unit_id IS NULL` | Execute `backfill_49_bookings_vns_hq.sql` in authorized DDL window | No (requires Neon) |
| 4 | **Outstanding `-₹300` Financial Reconciliation** | **P0** | 2 drifted `bookings` rows (`0f1fa1c3`, `1b38c473`) block `chk_bookings_balance_eq` | Owner confirms both adjustments + live DB verification | No (requires Neon) |
| 5 | **Physical Android/iOS Staff PWA Acceptance** | **P0** | Real camera/HEIC, HTTPS `Secure` cookies, Airplane-mode cold boot unverified on hardware | Execute `CWP_PHASE_11_2_DEVICE_TEST_EXECUTION_CHECKLIST.md` on HTTPS staging | No (requires staging + devices) |
| 6 | **Tier 1 & Tier 2 Owner Policy Approvals** | **P1** | `D-15` (GPS ping), `D-12` (GST), `D-13` (refunds), `D-10` (fuel), `D-09` (training), `UX-P1D-COPY`, `OBS-Q1-LEG` | Written owner sign-off in decision register | Policy collection yes |
| 7 | **Legacy Staff Bearer Retirement (`UX-SEC-01` / `OPS-P1C-PIN`)** | **P1** | Vanilla `/staff` still uses Bearer in storage; `display_pin` column still exists | Staging test of 4 `scrypt:` logins + `UX-SEC-01` check + `049` cleanup | No (requires staging) |
| 8 | **Remaining In-Memory API/Store Implementations** | **P1** | `/api/v1/{catalogue,bookings/slots,contracts,finance,workforce,payroll}/*` & `local_data.json` fallback | Track B1 PG adapter wiring + `050`–`056` execution | No (requires Neon) |
| 9 | **Phase 11.3/11.4 Operational Gaps** | **P2** | External APM, client `sync_failed` beacon, Neon PITR restore rehearsal | Configure Railway log alerting & execute PITR drill post-hold | Post-hold |
