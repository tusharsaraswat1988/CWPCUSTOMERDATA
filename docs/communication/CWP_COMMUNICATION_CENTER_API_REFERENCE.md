# CWP Communication Center — API Reference (`/api/v1/communications/*`)

**Base Path:** `/api/v1/communications`  
**Response Envelope:** Canonical CWP `{ success, data, error, meta: { requestId, timestamp } }`  
**Auth & CSRF:** Admin endpoints require HttpOnly session cookie + `X-CSRF-Token` (on mutations) + D-17 RBAC & BU/City scope checks. Webhook endpoints verify HMAC/Svix signatures.

---

## 1. Dashboard & Registry

- **`GET /api/v1/communications/dashboard?businessUnitId=&cityId=`** (`comm.dashboard.read`)
  - Returns aggregate KPIs (`total`, `queued`, `provider_accepted`, `submitted`, `delivered`, `failed`, `dead_letter`, `suppressed`, `receipt_unconfirmed`), channel breakdown, `securityState`, and sanitized `environment` summary (zero secrets).
- **`GET /api/v1/communications/message-types`** (`comm.routing.read`)
  - Returns active registered message types and their fixed `retry_budget`.

---

## 2. Routing Matrix (COMM-D21, COMM-D22)

- **`GET /api/v1/communications/routing/rules?messageType=&scopeLevel=&businessUnitId=&cityId=&includeInactive=`** (`comm.routing.read`)
- **`GET /api/v1/communications/routing/effective?messageType=...&businessUnitId=&cityId=`** (`comm.routing.read`)
  - Example response:
    ```json
    {
      "success": true,
      "data": {
        "effective": {
          "messageType": "booking.confirmed",
          "globalMandatoryDeny": false,
          "effectiveSource": "city",
          "policyVersion": 2,
          "channels": { "sms": false, "whatsapp": true, "email": true },
          "enabledChannels": ["whatsapp", "email"]
        }
      }
    }
    ```
- **`PUT /api/v1/communications/routing/rules`** (`comm.routing.write` — **Superadmin only; 403 for BU Admin & City Manager**)
  - Request body: `{ "messageType": "booking.confirmed", "scopeLevel": "city", "businessUnitId": "<uuid>", "cityId": "<uuid>", "smsEnabled": false, "whatsappEnabled": true, "emailEnabled": true, "reason": "Enable WA+Email for Varanasi" }`
- **`POST /api/v1/communications/routing/rules/:id/deactivate`** (`comm.routing.write` — **Superadmin only**)
- **`POST /api/v1/communications/routing/global-mandatory-deny`** (`comm.routing.write` — **Superadmin only**)
  - Request body: `{ "messageType": "marketing.promo", "deny": true, "reason": "Temporary hold" }`
- **`GET /api/v1/communications/routing/audit?limit=50`** (`comm.routing.read`)

---

## 3. Communication Logs & Manual Retry (COMM-D23, COMM-D27)

- **`GET /api/v1/communications/messages?channel=&status=&messageType=&businessUnitId=&cityId=&dispatchGroupId=&search=&limit=50&offset=0`** (`comm.logs.read`)
- **`GET /api/v1/communications/messages/:id`** (`comm.logs.read`)
  - Returns `{ message, events, siblings }` with masked recipients and redacted payloads (`rendered_content_enc` stripped).
- **`GET /api/v1/communications/messages/:id/events`** (`comm.logs.read`)
- **`GET /api/v1/communications/dispatch-groups/:dispatchGroupId`** (`comm.logs.read`)
- **`POST /api/v1/communications/messages/dispatch`** (`comm.worker.manage` — **Superadmin only**)
- **`POST /api/v1/communications/messages/:id/retry`** (`comm.retry.execute` — **Superadmin or BU Admin within own BU; 403 for City Manager & staff**)
  - Request body: `{ "reason": "Customer updated email inbox quota", "duplicateRiskAcknowledged": false }`
  - Success (`201`): `{ originalMessage, childMessage, reservation, suppressedByMatrix }`
  - Errors: `400 REASON_TOO_SHORT`, `403 CROSS_BU_DENIED` / `ROLE_PERMISSION_DENIED`, `409 MESSAGE_NOT_ELIGIBLE`, `409 OTP_MANUAL_RETRY_FORBIDDEN`, `409 DUPLICATE_RISK_ACK_REQUIRED`, `409 RECONCILED_ALREADY_ACCEPTED`, `409 CONCURRENT_DUPLICATE_RETRY`, `409 GROUP_RETRY_LIMIT_REACHED`, `429 GROUP_RETRY_COOLDOWN`, `429 ACTOR_RETRY_RATE_LIMIT`.

---

## 4. Templates

- **`GET /api/v1/communications/templates?messageType=&channel=&language=&approvalStatus=`** (`comm.templates.read`)
- **`POST /api/v1/communications/templates`** (`comm.templates.write` — **Superadmin only**)
- **`POST /api/v1/communications/templates/:id/version`** (`comm.templates.write` — **Superadmin only**)
- **`PATCH /api/v1/communications/templates/:id/approval`** (`comm.templates.write` — **Superadmin only**)
- **`POST /api/v1/communications/templates/preview`** (`comm.templates.read`)
  - Request body: `{ "templateId": "<uuid>", "variables": { "customerName": "Aarav" } }`

---

## 5. Consent & Preferences (COMM-D26)

- **`GET /api/v1/communications/consent?businessUnitId=&cityId=&partyType=&limit=50&offset=0`** (`comm.consent.read`)
- **`GET /api/v1/communications/consent/:partyType/:partyId`** (`comm.consent.read`)
- **`PUT /api/v1/communications/consent/:partyType/:partyId`** (`comm.consent.write`)
- **`GET /api/v1/communications/consent/audit?limit=50`** (`comm.consent.read`)

---

## 6. Unified Inbox

- **`GET /api/v1/communications/inbox/conversations?businessUnitId=&cityId=&channel=&status=&limit=50&offset=0`** (`comm.inbox.read`)
- **`GET /api/v1/communications/inbox/conversations/:id`** (`comm.inbox.read`)
- **`POST /api/v1/communications/inbox/conversations`** (`comm.inbox.write`)
- **`POST /api/v1/communications/inbox/conversations/:id/messages`** (`comm.inbox.write`)
- **`PATCH /api/v1/communications/inbox/conversations/:id`** (`comm.inbox.write`)

---

## 7. OTP Engine & Security (OTP-RETRY-01)

- **`POST /api/v1/communications/otp/request`** (Public/Customer or Authenticated)
  - Request body: `{ "mobile": "9876543210", "purpose": "otp.verification", "businessUnitId": "<uuid>", "cityId": "<uuid>" }`
  - Response (`201`): `{ challengeId, purpose, mobileMasked, dispatchGroupId, resendCount, cooldownSeconds, cooldownUntil, expiresAt, maxAttempts, dispatchedChannels }`
- **`POST /api/v1/communications/otp/resend`** (Public/Customer or Authenticated)
  - Creates a brand new `dispatchGroupId` & challenge; enforces 60s cooldown & hourly rate limits.
- **`POST /api/v1/communications/otp/verify`** (Public/Customer or Authenticated)
  - Request body: `{ "challengeId": "<uuid>", "otpCode": "123456" }` (or `{ "mobile": "9876543210", "purpose": "otp.verification", "otpCode": "123456" }`)
  - Response (`200`): `{ verified: true, challengeId, purpose, mobileMasked, verifiedAt }`
- **`GET /api/v1/communications/otp/security`** (`comm.otp.security.read`)
- **`POST /api/v1/communications/otp/security/shutdown`** (`comm.otp.security.manage` — **Superadmin only**)

---

## 8. Worker & Signed Provider Webhooks

- **`POST /api/v1/communications/worker/run-once`** (`comm.worker.manage` — **Superadmin only**)
- **`POST /api/v1/communications/webhooks/:channel`** (`channel`: `whatsapp`, `sms`, `email`, `resend`)
  - Verifies provider HMAC/Svix signature (`401 INVALID_WEBHOOK_SIGNATURE` on mismatch).
  - Deduplicates via `(provider_key, provider_event_id)`.
  - Ignores email open events per COMM-D24; separates `email.bounced` vs `email.complained` per COMM-D26.
