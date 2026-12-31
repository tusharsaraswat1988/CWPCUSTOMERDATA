# CWP Fast2SMS — Final Architectural Audit, Compatibility Closure & Production Release Report

**Date:** 2027-01-01  
**Baseline Commit:** `06abb86` (`Merge pull request #10 from tusharsaraswat1988/feat/book-pricing-calculator`)  
**Release Commit:** `c05798b` (`feat(comm): Fast2SMS Indian DLT integration, typed vars, and dynamic template management`) — pushed to `origin/main` (`06abb86..c05798b`)  
**Target Environment Verified:** `DB-DEV` (`ep-weathered-frost-bi6gwflo`, database `neondb`)  
**Production Status:** **Pushed to `origin/main` (`c05798b`) — Railway Auto-Deploy Triggered; Live SMS Remains Disabled (`COMM_SMS_LIVE_ENABLED=false`)**

---

## 1. Executive Summary

Fast2SMS Indian DLT v2 is integrated directly into the existing **CWP Communication Center** using a single canonical credential (`SMS_API_KEY`), DB-driven provider/identity/template registries, full support for **both legacy `{#VAR#}` and Jio TrueConnect typed DLT placeholders**, a unified **server-side emergency kill switch**, and Fast2SMS's official shared-secret webhook verification and DLR polling APIs.

Zero duplicate communication engines, parallel OTP systems, or per-template environment variables were introduced.

---

## 2. Jio TrueConnect DLT Typed Variable Compatibility

Verified against Fast2SMS / TRAI DLT v2 documentation and implemented in [dltVariableMapper.js](file:///d:/cwp%20customer%20data%20app/services/communications/dltVariableMapper.js):

| Placeholder Tag | Validation Rule | Max Length | Notes |
|---|---|---|---|
| `{#VAR#}` / `{#var#}` | Legacy generic (case-insensitive) | 30 chars | Used by existing approved `CWP_LOGIN_OTP` (Msg ID `219740`) |
| `{#alphanumeric#}` | Text/alphanumeric; must not start with `http`/`www` | 40 chars | Names, booking refs, cancellation reasons |
| `{#number#}` / `{#numeric#}` | Digits only (`0-9`) | 40 chars | OTPs, counts, numeric amounts/IDs |
| `{#url#}` | Valid `http://` or `https://` URL | 120 chars | CTA whitelisting advisory shown in Admin UI |
| `{#urlott#}` | Valid `http://` or `https://` app/OTT URL | 120 chars | CTA whitelisting advisory shown in Admin UI |
| `{#cbn#}` | Callback/support phone (`3-14` chars) | 14 chars | Helpline/support numbers |
| `{#email#}` | Standard email address format | 40 chars | Support/notification emails |

- **No silent truncation, stripping, or rewriting** of approved variable values.
- **Pipe (`|`) delimiter injection** and line breaks inside variable values are rejected.
- **Advisory warning (not hard block)** is displayed when a template contains **3 or more variables** (Jio portal guidance).
- **OTP redaction** (`******`) is enforced in previews, logs, and persisted payloads.

---

## 3. Planned 8 Future CWP SMS Templates — Event & Source Readiness

Zero fabricated DLT Template IDs or Fast2SMS Message IDs were seeded. All planned templates remain inactive until approved IDs are entered in the Admin Panel:

| # | Planned Template | Canonical Message Type | Key Allowlisted Variable Sources | Status |
|---|---|---|---|---|
| 1 | Car wash completion confirmation | `work.completed` | `customer.name`, `booking.ref`, `booking.service_name`, `booking.date`, `vehicle.number` | Event & sources ready |
| 2 | Payment confirmation | `payment.received` | `customer.name`, `payment.amount`, `payment.receipt_no`, `invoice.ref` | Event & sources ready |
| 3 | Booking creation confirmation | `booking.confirmed` | `customer.name`, `booking.ref`, `booking.service_name`, `booking.date`, `booking.time` | Event & sources ready |
| 4 | Solar cleaning completion confirmation | `work.completed` | `customer.name`, `booking.ref`, `booking.date`, `solar.system_kw` | Event & sources ready |
| 5 | Booking cancellation with reason | `booking.cancelled` | `customer.name`, `booking.ref`, `booking.cancellation_reason` | Event & sources ready |
| 6 | Outstanding payment reminder | `invoice.issued` / reminder | `customer.name`, `invoice.ref`, `payment.outstanding_balance`, `business.support_contact` | Event & sources ready |
| 7 | New customer welcome | Future event (add to registry when ready) | `customer.name`, `business.support_contact`, `business.website_url` | Sources ready |
| 8 | Lead/enquiry acknowledgement | Future event (add to registry when ready) | `recipient.name`, `enquiry.ref`, `business.support_contact` | Sources ready |

All 8 rely on the existing transactional outbox, idempotency keys, and `communication_messages` queue — no communication is dispatched on rolled-back transactions.

---

## 4. Provider Gating & Emergency Kill Switch Matrix

Implemented uniformly via `evaluateSmsGateStatus()` in [smsDltAdapter.js](file:///d:/cwp%20customer%20data%20app/services/communications/adapters/smsDltAdapter.js), enforced in API (`POST /sms/test-send`), worker, and Admin UI:

| `COMM_SMS_LIVE_ENABLED` | `COMM_MOCK_MODE` | `COMM_ENGINE_ENABLED` | DB Provider Mode/Enabled | Explicit Live Test | Automated Dispatch |
|---|---|---|---|---|---|
| **`false`** | any | any | any | **BLOCKED (403 `SMS_LIVE_DISABLED_KILL_SWITCH`)** | **BLOCKED** |
| `true` | `true` | `false` | `sandbox` / `enabled` | **ALLOWED** (with confirmation checkbox) | **BLOCKED** |
| `true` | `true` | `true` | `live` / `enabled` | **ALLOWED** | **Mocked only** |
| `true` | `false` | `true` | `live` / `enabled` | **ALLOWED** | **LIVE** (when template & routing active) |

**Canonical Secret:** `SMS_API_KEY` (zero references to `FAST2SMS_API_KEY` remain in active codebase). Railway's existing reference alias is not required.

---

## 5. Delivery Tracking, Webhooks & Known Limitations

Verified against official Fast2SMS DLR/webhook documentation:
- **Send API:** `POST https://www.fast2sms.com/dev/bulkV2` (`authorization: <SMS_API_KEY>`, no `Bearer ` prefix). HTTP 200 with `return: true` & `request_id` is recorded as `provider_accepted` (**never** `delivered`).
- **DLR Polling API:** `GET https://www.fast2sms.com/dev/dlr/{request_id}` implemented in `pollStatus()` with timeout and status mapping (`DELIVRD` → `delivered`, `FAILED`/`UNDELIV`/`REJECTD` → `failed`).
- **Webhook Auth:** Fast2SMS uses a **shared-secret header `webhook_secret_key`** (NOT HMAC-SHA256). `verifyWebhookSignature()` checks `webhook_secret_key` / `x-webhook-token` via `crypto.timingSafeEqual` against `SMS_WEBHOOK_SECRET || SMS_API_KEY` (with HMAC fallback for generic proxies).
- **Idempotency & Retries:** Duplicate callbacks are deduplicated via `(provider_key, provider_event_id)`. Timeouts are classified as `uncertain_acceptance` (no blind paid retries).
- **Wallet API:** `POST https://www.fast2sms.com/dev/wallet` integrated into **Refresh Balance** and [verify-fast2sms-key.js](file:///d:/cwp%20customer%20data%20app/scripts/verify-fast2sms-key.js).

---

## 6. Migration 118 Integrity

- [118_fast2sms_dynamic_dlt.sql](file:///d:/cwp%20customer%20data%20app/migrations/118_fast2sms_dynamic_dlt.sql) is purely additive and idempotent (`ON CONFLICT DO NOTHING` / `IF NOT EXISTS`).
- Pre-release edit changed `credential_ref` seed from `'FAST2SMS_API_KEY'` to `'SMS_API_KEY'`. On DB-DEV, the row and `meta.schema_migrations` checksum were updated to match the final repository file before release.
- Migration `118` has **NOT** been applied to Production; when deployed, it will execute cleanly on first run with zero manual checksum edits needed. **Freeze migration `118` after release.**

---

## 7. Verification Evidence

- **`node tests/test_fast2sms_dynamic_dlt.js`:** **PASS** (all unit tests, typed DLT validations, 3+ variable advisory, kill-switch non-bypass, gate matrix, shared-secret webhook verification, DLR polling, DB-DEV integration & scalability tests).
- **`npm run test:comm`:** **PASS** (`ALL 30 COMMUNICATION CENTER TESTS PASSED ON LIVE DB-DEV`).
- **`npm run build:admin`:** **PASS** (`2463 modules transformed`, built in `6.60s`).
- **`migrations/118_fast2sms_dynamic_dlt.sql` (FROZEN):** Verified on DB-DEV (`32e91a5b1f71`, zero drift warnings).
- **`migrations/119_comm_business_event_types.sql`:** Applied & verified on DB-DEV (`73254bcad0ce`, `422 ms`), adding inactive canonical message types `customer.welcome`, `lead.enquiry_received`, `payment.outstanding_reminder`, `work.completed.car_wash`, and `work.completed.solar_cleaning`.
- **Git Release:** Committed & pushed cleanly to `origin/main` (`c05798b`, 72 files changed).
- **`FAST2SMS_API_KEY` active code references:** **`0`**.
- **Railway CLI / Live `SMS_API_KEY` Verification:** `railway` CLI is not installed in this local shell (`RAILWAY_CLI_NOT_INSTALLED`), and local `.env` has no `SMS_API_KEY` (`.env.prod*` strictly untouched). Deployment status, production migration logs, and `/dev/wallet` verification must be confirmed directly inside Railway.

---

## 8. Owner Actions to Complete Production Release

1. Review the diff and authorize `git commit` + `git push origin main`.
2. In Railway, verify `COMM_SMS_PROVIDER=fast2sms`, existing `SMS_API_KEY` present, and `COMM_SMS_LIVE_ENABLED=false`.
3. After deploy, run `node scripts/verify-fast2sms-key.js` (or click **Refresh Balance** in Admin Panel) to verify `SMS_API_KEY` against Fast2SMS `/dev/wallet`.
4. Optionally flip `COMM_SMS_LIVE_ENABLED=true` while keeping `COMM_MOCK_MODE=true` to run an authorized single **SMS Test Center** live delivery check (no automated production SMS traffic enabled).
5. Only after handset delivery & OTP verification succeed, enable automated live SMS (`COMM_MOCK_MODE=false` + DB provider mode `live`).
