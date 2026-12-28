# CWP Communication Center — Environment Setup & Owner Configuration Guide

**Document Status:** Direct Meta Cloud API path documented; production live activation must be verified separately  
**Authoritative Contract:** `lib/commEnvConfig.js`, `.env.example`, `.env.development.example`  
**Security Rule:** Zero live provider credentials, BIDWAR identities, or production secrets are included.

---

## 1. Environment Variable Inventory

### 1.1 Core Engine & Worker

| Variable | Purpose | Req / Opt | Secret? | Safe Default | Where to Obtain | What Owner Must Fill | Applicable Env | Activation Effect | Validation Method |
|---|---|---|---|---|---|---|---|---|---|
| `COMM_ENGINE_ENABLED` | Master switch for Communication Center dispatch engine | Optional | No | `false` (`true` in dev example) | Internal config | Set `true` when enabling dispatch | Dev / Staging / Prod | When `false`, `enqueueDispatch` suppresses without queuing | `commEnvConfig.validateCommEnvironment()` |
| `COMM_WORKER_ENABLED` | Enables background 3-phase worker & receipt monitor intervals in `server.js` | Optional | No | `false` (`true` in dev example) | Internal config | Set `true` to run background worker | Dev / Staging / Prod | Starts `setInterval` polling and receipt sweep | Startup console `[CommWorker] Started` |
| `COMM_MOCK_MODE` | Forces mock adapters across SMS, WhatsApp, and Email | Optional | No | `true` | Internal config | Keep `true` in dev; `false` only on explicit live cutover | Local / Dev / Test | Routes all sends to `mockAdapter` | `GET /api/v1/communications/dashboard` |
| `COMM_WORKER_POLL_INTERVAL_MS` | Worker polling interval in ms (500–60000) | Optional | No | `5000` | Internal config | Optional tuning | Dev / Prod | Controls worker poll frequency | Clamped integer parser |
| `COMM_WORKER_CONCURRENCY` | Max messages claimed per batch (1–50) | Optional | No | `5` | Internal config | Optional tuning | Dev / Prod | Bounds concurrent `Promise.allSettled` sends | Clamped integer parser |
| `COMM_WORKER_LEASE_SECONDS` | Claim lease duration in seconds (15–300) | Optional | No | `60` | Internal config | Keep `60` | Dev / Prod | Sets `lease_expires_at` for crash recovery | Clamped integer parser |
| `COMM_RECEIPT_WAIT_WHATSAPP_SECONDS` | COMM-D25 WhatsApp receipt wait window | Optional | No | `900` (15m) | Locked by COMM-D25 | Do not weaken | All | Marks unconfirmed after 15m | `getReceiptWaitSeconds()` |
| `COMM_RECEIPT_WAIT_SMS_SECONDS` | COMM-D25 SMS receipt wait window | Optional | No | `900` (15m) | Locked by COMM-D25 | Do not weaken | All | Marks unconfirmed after 15m | `getReceiptWaitSeconds()` |
| `COMM_RECEIPT_WAIT_EMAIL_SECONDS` | COMM-D25 Email receipt wait window | Optional | No | `3600` (60m) | Locked by COMM-D25 | Do not weaken | All | Marks unconfirmed after 60m | `getReceiptWaitSeconds()` |
| `COMM_RECEIPT_WAIT_OTP_SECONDS` | COMM-D25 OTP receipt wait window | Optional | No | `90` (90s) | Locked by COMM-D25 | Do not weaken | All | Marks unconfirmed after 90s | `getReceiptWaitSeconds()` |
| `COMM_PAYLOAD_ENCRYPTION_KEY` | AES-256-GCM key for queued payload/address encryption | Required in Prod | **Yes** | Empty (dev fallback derives non-prod key) | `openssl rand -hex 32` | Generate 32-byte random hex before Prod live activation | Prod (Live) | Encrypts `rendered_content_enc` | `validateCommEnvironment()` fails if missing in Prod |

### 1.2 OTP Engine

| Variable | Purpose | Req / Opt | Secret? | Safe Default | Where to Obtain | What Owner Must Fill | Applicable Env | Activation Effect | Validation Method |
|---|---|---|---|---|---|---|---|---|---|
| `COMM_OTP_ENABLED` | Enables OTP engine endpoints | Optional | No | `false` (`true` in dev example) | Internal config | Set `true` when OTP is live | Dev / Prod | Gates OTP feature flag | `readCommEnvConfig()` |
| `COMM_OTP_EXPIRY_SECONDS` | OTP validity duration (60–1800s) | Optional | No | `300` (5m) | Internal config | Confirm policy | All | Sets `otp_challenges.expires_at` | `resolveOtpPolicy()` |
| `COMM_OTP_RESEND_COOLDOWN_SECONDS` | Minimum wait before Resend OTP (10–600s) | Optional | No | `60` | Internal config | Keep `60` | All | Enforces `429 OTP_COOLDOWN_ACTIVE` | `otpService.resendOtp()` |
| `COMM_OTP_MAX_VERIFY_ATTEMPTS` | Max verify failures before challenge lock (1–5) | Optional | No | `5` | Locked by Phase 5 | Keep `5` | All | Locks challenge at 5 wrong guesses | `otpService.verifyOtp()` |
| `COMM_OTP_MOBILE_RATE_LIMIT_PER_HOUR` | Max OTP requests per mobile per hour | Optional | No | `5` | Internal config | Confirm limit | All | Enforces `429 OTP_MOBILE_RATE_LIMIT` | `otpService.requestOtp()` |
| `COMM_OTP_IP_RATE_LIMIT_PER_HOUR` | Max OTP requests per IP per hour | Optional | No | `20` | Internal config | Confirm limit | All | Enforces `429 OTP_IP_RATE_LIMIT` | `otpService.requestOtp()` |
| `COMM_OTP_EMERGENCY_SHUTDOWN` | Environment-level OTP kill-switch | Optional | No | `false` | Internal config | Keep `false` unless emergency | All | Blocks all OTP requests (`503`) | `resolveOtpPolicy()` |
| `COMM_OTP_HASH_SECRET` | HMAC-SHA256 key for OTP & identifier hashing | Required in Prod | **Yes** | Empty (dev fallback used in non-prod) | `openssl rand -hex 32` | Generate 32-byte random secret before Prod | Prod (Live) | Keys `otp_hash` & lookup hashes | `validateCommEnvironment()` |

### 1.3 Email / Resend (Live Disabled by Default)

| Variable | Purpose | Req / Opt | Secret? | Safe Default | Where to Obtain | What Owner Must Fill | Applicable Env | Activation Effect | Validation Method |
|---|---|---|---|---|---|---|---|---|---|
| `COMM_EMAIL_PROVIDER` | Selects email adapter (`mock` or `resend`) | Optional | No | `mock` | Internal config | Set `resend` only on Owner Email approval | Dev / Prod | Chooses adapter implementation | `adapterRegistry.resolveAdapter('email')` |
| `COMM_EMAIL_LIVE_ENABLED` | Explicitly authorizes live Resend API calls | Optional | No | `false` | Owner authorization | Keep `false` until authorized | Prod (Live) | Permits `fetch('https://api.resend.com/emails')` | `validateCommEnvironment()` |
| `RESEND_API_KEY` | Resend API bearer key | Future Live | **Yes** | Empty | Resend Dashboard (CWP account) | Supply live CWP Resend key | Prod (Live) | Authenticates Resend send & poll calls | `validateCommEnvironment()` rejects placeholders when live |
| `RESEND_FROM_EMAIL` | Verified CWP sender email address | Future Live | No | Empty | Resend Verified Domain (CWP) | Supply verified CWP domain email | Prod (Live) | Sets `from` header on outbound emails | Email format check in `validateCommEnvironment()` |
| `RESEND_FROM_NAME` | Sender display name | Optional | No | `CWP Detailers & Motors` | Internal branding | Confirm display name | Dev / Prod | Formats `From` display name | Read by `emailResendAdapter` |
| `RESEND_WEBHOOK_SECRET` | Signing secret for Svix/Resend webhooks | Future Live | **Yes** | Empty | Resend Webhook Settings | Supply webhook signing secret | Prod (Live) | Verifies `svix-signature` / HMAC | `emailResendAdapter.verifyWebhookSignature()` |
| `COMM_EMAIL_OPEN_TRACKING` | Locked OFF per COMM-D24 | Locked | No | `false` | Locked by COMM-D24 | Never enable; always forced `false` | All | Open events ignored (`read_ignored`) | `readCommEnvConfig()` forces `false` |

### 1.4 WhatsApp — Direct Meta Cloud API (CWP)

| Variable | Purpose | Req / Opt | Secret? | Safe Default | Where to Obtain | What Owner Must Fill | Applicable Env | Activation Effect | Validation Method |
|---|---|---|---|---|---|---|---|---|---|
| `COMM_WHATSAPP_PROVIDER` | Selects WhatsApp adapter (`meta_cloud` or `kv_techmedia`) | Required for live | No | `mock` | Internal config | Use `meta_cloud` for CWP's direct Meta Cloud API connection | Dev / Prod | Routes messages to the selected adapter | `validateCommEnvironment()` |
| `COMM_WHATSAPP_LIVE_ENABLED` | Explicitly authorizes live WhatsApp sends | Optional | No | `false` | Owner authorization | Set `true` only after all live prerequisites are verified | Prod (Live) | Permits real WhatsApp API calls | `validateCommEnvironment()` |
| `WHATSAPP_BSP_PROVIDER_KEY` | Identifier for a third-party BSP adapter | Optional for Meta; required only if a provider implementation needs it | No | Empty | Selected BSP | Not required for direct `meta_cloud`; do not add a placeholder | Prod (Live) | No effect on direct Meta Cloud API sends | Provider-specific |
| `WHATSAPP_API_BASE_URL` | Versioned Meta Graph API endpoint | Required for live | No | Empty | Meta Graph API configuration | Use `https://graph.facebook.com/vXX.X` with the API version approved for the app | Prod (Live) | Target URL for WhatsApp sends | Validated against provider-specific HTTPS URL |
| `WHATSAPP_ACCESS_TOKEN` | Meta WhatsApp Cloud API access token | Required for live | **Yes** | Empty | Meta app / system-user token configuration | Supply the active CWP token through Railway's secret variable UI; never paste it into chat or source | Prod (Live) | Authenticates Meta API requests | Rejects missing or placeholder values |
| `WHATSAPP_PHONE_NUMBER_ID` | CWP WhatsApp sender's Meta Phone Number ID | Required for live | No | Empty | Meta WhatsApp phone number details | Supply the ID for CWP's approved sender | Prod (Live) | Identifies the sending phone number | Numeric ID validation |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Verifies Meta webhook subscription challenge | Required for live/webhook | **Yes** | Empty | Random value created by CWP owner | Keep the same value in Railway and Meta webhook configuration | Prod (Live) | Allows webhook subscription verification | GET challenge comparison |
| `WHATSAPP_WEBHOOK_SIGNING_SECRET` | Verifies Meta webhook request signature | Required for live/webhook | **Yes** | Empty | Meta app secret for the connected app | Supply through Railway secret variables; never paste it into chat or source | Prod (Live) | Rejects forged webhook deliveries | HMAC SHA-256 signature verification |

Direct Meta Cloud API does not require a Business Solution Provider key. A successful Meta test message confirms Meta credentials can send, but it does not confirm CWP's own worker, environment switches, templates, or webhook route are live. Keep the worker and live flags disabled until each prerequisite is verified.
### 1.5 SMS / Indian DLT (Pending Owner Vendor Selection; Live Disabled)

| Variable | Purpose | Req / Opt | Secret? | Safe Default | Where to Obtain | What Owner Must Fill | Applicable Env | Activation Effect | Validation Method |
|---|---|---|---|---|---|---|---|---|---|
| `COMM_SMS_PROVIDER` | Selects SMS adapter (`mock` or `dlt_pending`) | Optional | No | `mock` | Internal config | Set after SMS vendor selection | Dev / Prod | Routes to mock or SMS adapter | `adapterRegistry.resolveAdapter('sms')` |
| `COMM_SMS_LIVE_ENABLED` | Explicitly authorizes live SMS sends | Optional | No | `false` | Owner authorization | Keep `false` until DLT vendor selected | Prod (Live) | Gates live SMS sending | `validateCommEnvironment()` |
| `SMS_PROVIDER_KEY` | Identifier of Owner-chosen SMS vendor | Pending Vendor | No | Empty | Chosen Indian DLT SMS vendor | Supply after `D-22` decision | Prod (Live) | Identifies SMS vendor | Required when live enabled |
| `SMS_API_BASE_URL` | Vendor HTTP API endpoint | Pending Vendor | No | Empty | Vendor API documentation | Supply vendor URL | Prod (Live) | Target URL for SMS sends | Required when live enabled |
| `SMS_API_KEY` | Vendor API key / webhook secret | Pending Vendor | **Yes** | Empty | Vendor portal | Supply vendor API key | Prod (Live) | Authenticates SMS API & webhooks | Required non-placeholder when live |
| `SMS_SENDER_ID` | DLT-approved 6-character Header / Sender ID | Pending DLT | No | Empty | Indian Telecom DLT Portal | Supply CWP registered header | Prod (Live) | Sets SMS sender header | Required when live enabled |
| `SMS_DLT_ENTITY_ID` | Principal Entity (PE) ID on Indian DLT | Pending DLT | No | Empty | Indian Telecom DLT Portal | Supply CWP DLT Entity ID | Prod (Live) | Required for Indian DLT compliance | Required when live enabled |
| `SMS_DLT_TEMPLATE_MAP_JSON` | JSON map of `template_key` -> DLT Template ID | Pending DLT | No | `{}` | Indian Telecom DLT Portal | Map approved DLT template IDs | Prod (Live) | Attaches DLT template ID per send | Parsed & validated JSON object |

### 1.6 Security, Timeouts & Reconciliation

| Variable | Purpose | Req / Opt | Secret? | Safe Default | Where to Obtain | What Owner Must Fill | Applicable Env | Activation Effect | Validation Method |
|---|---|---|---|---|---|---|---|---|---|
| `COMM_WEBHOOK_SIGNATURE_REQUIRED` | Enforces cryptographic webhook signature checks | Optional | No | `true` | Security policy | Keep `true` in staging/prod | All | Rejects unsigned webhooks (`401`) | `verifyWebhookSignature()` |
| `COMM_PROVIDER_REQUEST_TIMEOUT_MS` | HTTP timeout for outbound send calls (ms) | Optional | No | `10000` | Internal config | Optional tuning | All | Prevents stuck worker locks | Clamped 1000–60000 |
| `COMM_STATUS_POLLING_TIMEOUT_MS` | HTTP timeout for receipt polling (ms) | Optional | No | `8000` | Internal config | Optional tuning | All | Bounds reconciliation poll latency | Clamped 1000–30000 |
| `COMM_RECONCILIATION_INTERVAL_MS` | Receipt wait sweep interval (ms) | Optional | No | `30000` | Internal config | Optional tuning | Dev / Prod | Schedules `runReceiptWaitSweep()` | Clamped 5000–600000 |
| `COMM_LOG_REDACTION_STRICT` | Enforces strict OTP/secret/PII redaction | Optional | No | `true` | Security policy | Keep `true` | All | Redacts sensitive fields in logs & DB | `commCrypto.redactPayload()` |

---

## 2. Owner Input Checklist

### Values Antigravity Already Configured (Mock / Safe Defaults)
- `COMM_MOCK_MODE=true`, `COMM_EMAIL_LIVE_ENABLED=false`, `COMM_WHATSAPP_LIVE_ENABLED=false`, `COMM_SMS_LIVE_ENABLED=false`
- `COMM_EMAIL_OPEN_TRACKING=false` (COMM-D24)
- Receipt wait windows (`900s` WA/SMS, `3600s` Email, `90s` OTP — COMM-D25)
- OTP cooldown (`60s`), expiry (`300s`), max verify attempts (`5`), rate limits (`5/hr` mobile, `20/hr` IP)
- `COMM_WEBHOOK_SIGNATURE_REQUIRED=true` & `COMM_LOG_REDACTION_STRICT=true`

### Values Pending Vendor Selection (`D-22`)
- **SMS DLT Provider (`D-22`):** `SMS_PROVIDER_KEY`, `SMS_API_BASE_URL`, `SMS_API_KEY`, `SMS_SENDER_ID`, `SMS_DLT_ENTITY_ID`, `SMS_DLT_TEMPLATE_MAP_JSON`
- **WhatsApp:** CWP uses direct Meta Cloud API; no BSP selection or BSP provider key is required.

### Values Needed Only for Future Live Activation (No Action Needed for Mock Testing)
- `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `RESEND_WEBHOOK_SECRET`, `COMM_EMAIL_LIVE_ENABLED=true`, `COMM_EMAIL_PROVIDER=resend`
- `COMM_PAYLOAD_ENCRYPTION_KEY` (32-byte random key for Production)
- `COMM_OTP_HASH_SECRET` (32-byte random key for Production)
- `COMM_MOCK_MODE=false` (only when Owner explicitly authorizes live messaging)
