# CWP 72-Hour Production Stability Monitoring & Owner Operations Checklist (Phase M)

**Document ID:** `CWP_72_HOUR_PRODUCTION_STABILITY_CHECKLIST`  
**Observation Window Start (T+0):** `2026-12-16 19:23 +05:30` (`2026-12-16T13:53:18Z`)  
**Scheduled Completion (T+72h):** `2026-12-19 19:23 +05:30`  
**Current 72-Hour Status:** **`IN_PROGRESS — T+0 BASELINE ONLY (NOT YET COMPLETED)`**  
*(Do NOT mark 72-hour stability as passed until the owner has operated the live system through T+72h and signed every checkpoint below.)*

**Live Deployment Reference:**
- **Production URL:** `https://cwpdetailers.in` (`/admin`, `/staff`, `/`, `/health`)
- **Active Deployment ID:** `8e03f3c8-3675-42e1-949f-97387bb8af78`
- **Known-Good Rollback Deployment:** `ca290b64-a4cf-4315-8b13-018a922d11d5` (available in Railway rollback history)
- **Production Database:** New Neon PostgreSQL (`ep-round-glitter-bias6ik4`, `neondb`, Migrations `001`–`058`)

---

## 1. Telemetry vs Manual Observation Boundaries

Railway provides build logs, deploy logs, HTTP request metrics, and `/health` probing, while **functional business validation requires owner/operator manual checkpoints** because no synthetic end-to-end transaction bot runs continuously against live customer/financial records.

| Signal Area | Automated / Platform Check | Manual Owner / Admin Verification Needed |
|---|---|---|
| **Application Availability** | `GET https://cwpdetailers.in/health` (`200`), Railway `get-status`, Railway HTTP 5xx & latency metrics | Confirm `/admin` & `/staff` open cleanly on owner desktop & staff mobile phones without `/react` |
| **Console & Route Stability** | Railway `get-logs` (`deploy` & `http`, filter `@status:500`) | Hard-reload `/admin/bookings`, `/admin/operations`, `/admin/finance`, `/staff/jobs`; check no blank screens |
| **Business Operations (DCC & Special Jobs)** | Startup / daily IST cron logs (`[Scheduler] DCC ...`) | Verify morning DCC jobs generate once (`44`+ expected, zero duplicates), proof photos load in Operations, Non-DCC lifecycle completes cleanly |
| **Contracts & Entitlements** | PostgreSQL `bookings` & `booking_consumables` queries | Verify renewals/expirations match actual active customers and Solar AMC / visit-credit balances decrement cleanly on verification |
| **Finance & Billing** | `/api/v1/finance/reconcile` (`Booking Balance Variance: ₹0.00`) | Verify all cash/UPI payments record as `pending_verification` until admin confirms; confirm receivables reduce ONLY on confirmed payments; confirm NO payment gateway appears; confirm GST invoice creation stays fail-closed while GST policy is incomplete |
| **Workforce & Staff PWA** | Staff auth audit events & device lock constraints (`STF01`, `STF02`, `STF04`) | Confirm field staff can punch attendance (`Check-In`/`Check-Out`), capture job photos outdoors on mobile networks, and offline-queued completions sync without duplicate jobs when network returns |
| **Security & Isolation** | Security Center Events + Railway deploy audit logs | Confirm Admin browser cookie (`cwp_adm_sess`) does not log in on `/staff`, D-18 salary remains completely absent from `/staff`, no PIN hashes or raw KYC numbers appear in Admin UI |

---

## 2. Emergency Rollback Protocol (If a Critical `P0` Defect Appears)

If any `P0_CRITICAL` regression occurs during the 72-hour window (5xx outage, broken Admin/Staff login, financial variance != ₹0.00, duplicate DCC generation, or Staff device lock failure):
1. Do **NOT** delete production database rows or modify schema migrations.
2. Capture Railway logs (`railway logs` / MCP `get-logs` with `types: ["deploy", "http"]`) and exact browser network/console errors.
3. Roll back Railway service `Cwpdetailers` (`52075d79-293f-49f5-8a3c-ac5fcccd8136`, env `production`) to preserved deployment **`ca290b64-a4cf-4315-8b13-018a922d11d5`**.
4. Verify `GET https://cwpdetailers.in/health` returns `200` and confirm rollback state in Railway `get-status`.

---

## 3. Known Non-Blocking Observations Entering T+0

1. **`/admin/staff` Attendance & Exceptions tab (`2026-12-16`):** Displayed `No records found` on post-deploy check while Command Centre Widget #7 reported `Checked In / Out: 2 / 1`; verify staff check-in/out listing behavior during morning shift at **T+12h / T+24h**.
2. **`/admin/finance` Payment Audit Logs (`entityType: 'payment'`):** Showed empty table on historical `case B` (`VNS/RCPT/26-27/0001`); verify newly recorded manual payment & confirmation events populate audit rows during live operations.
3. **`/admin/customers` Price column:** Directory summary shows `—` where booking price isn't projected onto the customer summary object; Booking/Contract rates remain authoritative under `/admin/bookings` and `/admin/contracts`.

---

## 4. 72-Hour Owner Checkpoint Schedule

| Checkpoint | Target IST Time | Health & 5xx | Console / UI Errors | Operations (DCC / Special Jobs) | Workforce & Staff PWA (Mobile / Offline / GPS) | Finance Reconciliation & Dues | Security (Sessions / Privacy / D-18) | Corrective Actions / Owner Sign-Off |
|---|---|---|---|---|---|---|---|---|
| **T+0 (Baseline)** | `2026-12-16 19:23` | **OK** (`/health 200`, `0` 5xx) | **OK** (`0` console errors across `/admin*`, `/staff*`, `/`) | **44** DCC (`32` done, `8` pend, `4` unavail), **1** special today, **2** unassigned | **4** crew (`2/1` in/out), `/staff` login & `360x780` clean | Bookings `₹67,800`, Paid `₹1,600`, Due `₹66,200`, Variance **`₹0.00`** | Dual-cookie isolated, **20** trusted devices, D-12 fail-closed | **Executed (T+0 verified)** — *Pending owner 72h start* |
| **T+6 Hours** | `2026-12-17 01:23` | *Pending* | *Pending* | *Pending* (EOD missed job cron check) | *Pending* | *Pending* | *Pending* | *Not Started* |
| **T+12 Hours** | `2026-12-17 07:23` | *Pending* | *Pending* | *Pending* (Morning DCC generation & crew punch check) | *Pending* (Check-in & GPS proof) | *Pending* | *Pending* | *Not Started* |
| **T+24 Hours** | `2026-12-17 19:23` | *Pending* | *Pending* | *Pending* (Full Day-1 cycle) | *Pending* (Checkout + offline sync) | *Pending* (Verify Day-1 receipts & variance `₹0.00`) | *Pending* | *Not Started* |
| **T+36 Hours** | `2026-12-18 07:23` | *Pending* | *Pending* | *Pending* (Day-2 alternate parity & morning DCC) | *Pending* | *Pending* | *Pending* | *Not Started* |
| **T+48 Hours** | `2026-12-18 19:23` | *Pending* | *Pending* | *Pending* (Full Day-2 cycle) | *Pending* | *Pending* | *Pending* | *Not Started* |
| **T+60 Hours** | `2026-12-19 07:23` | *Pending* | *Pending* | *Pending* (Day-3 morning DCC) | *Pending* | *Pending* | *Pending* | *Not Started* |
| **T+72 Hours (Final Gate)** | `2026-12-19 19:23` | *Pending* | *Pending* | *Pending* (Full 72h sign-off) | *Pending* (Final mobile PWA & device lock check) | *Pending* (Final `/reconcile` `₹0.00` variance check) | *Pending* (Audit log & role isolation review) | *Pending Owner Final Approval* |
