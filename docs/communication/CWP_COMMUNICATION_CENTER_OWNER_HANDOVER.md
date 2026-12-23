# CWP Communication Center — Owner Handover & Readiness Classification

**Status Classification:** **Mock-Tested & Development-Verified on DB-DEV**  
**Production Activation:** **NOT AUTHORIZED / DISABLED**

---

## 1. Status Breakdown by Deliverable

| Component | Status | Notes |
|---|---|---|
| DB Schema & Migration `086` (`11` tables/extensions + Corrections A, B, C) | **Implemented & Tested (DB-DEV)** | Applied cleanly to `ep-weathered-frost-bi6gwflo`; never applied to Production |
| Routing Matrix Engine (`COMM-D21`, `COMM-D22`) | **Implemented & Tested** | Universal Parallel Delivery; Global Mandatory Deny; Superadmin-only writes |
| Three-Phase Worker & Receipt Monitor (`COMM-D25`) | **Implemented & Tested** | `FOR UPDATE SKIP LOCKED` + 60s lease + lease recovery + receipt wait windows |
| Atomic Manual Retry (`COMM-D23`, `COMM-D27`) | **Implemented & Tested** | 3/group, 10/min actor, 60s cooldown, >=10 char reason, reconciliation |
| OTP Engine (`OTP-RETRY-01`) | **Implemented & Tested** | Zero auto-retries, explicit resend new group, 60s cooldown, 5 attempts, single-use, shutdown |
| Consent, Bounce & Complaint Engine (`COMM-D24`, `COMM-D26`) | **Implemented & Tested** | Open tracking permanently OFF; complaints suppress marketing only; transactional preserved |
| Mock Provider Adapters (`sms`, `whatsapp`, `email`) | **Implemented & Mock-Tested** | Full end-to-end simulation without external credentials |
| Resend Email Adapter (`emailResendAdapter.js`) | **Configured Behind Guard (Inactive)** | `COMM_EMAIL_LIVE_ENABLED=false` by default; awaits Owner live Email authorization & keys |
| WhatsApp BSP Adapter (`whatsappBspAdapter.js`) | **Scaffolded (Waiting for Owner Input)** | Awaits Owner BSP selection (`D-21`) & credentials; live disabled |
| Indian DLT SMS Adapter (`smsDltAdapter.js`) | **Scaffolded (Waiting for Owner Input)** | Awaits Owner DLT vendor selection (`D-22`), Entity ID, Header & DLT templates; live disabled |
| Admin Communication Center UI (`/admin/communications`) | **Implemented & E2E-Verified** | Built into `public/admin-react/`; verified in headless Chromium |
| Environment Templates & Validation (`lib/commEnvConfig.js`, `.env.example`, `.env.development.example`) | **Implemented & Tested** | All live providers disabled by default |

---

## 2. Exact Owner Actions Required Before Future Live Activation

1. **Select WhatsApp BSP (`D-21`):** Choose official Meta BSP (e.g., Gupshup, Interakt, AiSensy, Twilio) and implement vendor-specific REST payload inside `services/communications/adapters/whatsappBspAdapter.js`. Supply `WHATSAPP_*` variables.
2. **Select Indian DLT SMS Provider (`D-22`):** Complete DLT Entity & Template registration for CWP (never reuse BIDWAR), select vendor, implement REST transport in `services/communications/adapters/smsDltAdapter.js`, and supply `SMS_*` variables.
3. **Authorize Resend Email (when ready):** Verify CWP sending domain in Resend, generate CWP `RESEND_API_KEY` and `RESEND_WEBHOOK_SECRET`, set `RESEND_FROM_EMAIL`, and test in staging before live cutover.
4. **Generate Production Cryptographic Secrets:** Generate fresh 32-byte random keys for `COMM_PAYLOAD_ENCRYPTION_KEY` and `COMM_OTP_HASH_SECRET`.
5. **Production Cutover Authorization:** Issue separate explicit Owner authorization before running Migration `086` on Production, setting `COMM_MOCK_MODE=false`, or enabling `COMM_*_LIVE_ENABLED=true`.
6. **Git Operations:** Review working tree changes and perform Owner-reserved `git commit` / `git push` when satisfied.
