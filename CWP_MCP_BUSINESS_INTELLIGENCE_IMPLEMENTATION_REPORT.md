# CWP Detailers — MCP Business Intelligence & Comprehensive Data-Access Closure Report

**Document Status:** Production Release Deployed & Healthy — **Awaiting Owner-Only `AI_EVIDENCE_SIGNING_SECRET`, OAuth Passkey Reauthorization & Live ChatGPT Acceptance**  
**Date:** 31 December 2026  
**Repository:** `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git` (`e:\CWP DATA APP`, branch `main`)  
**Release Commit SHA:** `6d8f14fe2a18082bd67f7ad4831d14b357329388` (`6d8f14f`)  
**Railway Project / Environment / Service:** `CWP DETAILERS PROD` (`b235e7c0-a6bf-4940-9196-fbade39540c4`) / `production` (`4d991359-9924-4529-a523-bd8de7e6bdb4`) / `Cwpdetailers` (`52075d79-293f-49f5-8a3c-ac5fcccd8136`)  
**Railway Deployments (Commit `6d8f14f`):** `83788ab8-3b03-4f1a-b670-1d845f82f0f0` (`SUCCESS`), `9e653f33-5b7d-4fb4-8229-bbc4c502a90a` (`DEPLOYING` with live `AI_BI_GATEWAY_ENABLED=true` serving requests)  
**Development Database Verified:** `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Production Database:** Verified via Railway Pre-Deploy (`appliedMigrations: 87 / expectedMigrations: 87 / pendingMigrations: 0 / checksumErrors: 0 / missingTables: 0 / missingColumns: 0`) — zero business-record modifications performed  
**Business Timezone / Currency:** `Asia/Kolkata` (IST) / `INR`

---

## 1. Executive Summary

All engineering, security, coverage, evidence retrieval, confidential payroll BI, and live DB-DEV verification requirements from both the master prompt and the final closure checklist are **complete and verified**:

- **19 MCP BI & Business-Data Tools** (plus 8 legacy base count tools + 4 optional detail tools + profile + existing CRM/WhatsApp proposal workflows), all strictly read-only with `structuredContent` + JSON `content`.
- **66 Verified Semantic Business Entities** (expanded from 38 after auditing all **173** public DB-DEV tables & views), covering CRM, Assets, Solar, DCC, Bookings, Operations, Contracts, Entitlements, Catalogue, Workforce, Shifts/Geofences, Tracking/Stoppages, Evidence, Exceptions, Finance, **Owner-Only Payroll/Advances/Compensation (`bi.payroll.read`)**, Communications, Enquiries, and Organization.
- **10 Canonical BI OAuth Scopes** managed in a single source of truth ([aiScopeRegistry.js](file:///e:/CWP%20DATA%20APP/services/aiScopeRegistry.js)):
  `bi.read`, `bi.data.query`, `bi.dcc.read`, `bi.ops.read`, `bi.workforce.read`, `bi.exceptions.read`, `bi.finance.read`, `bi.crm.read`, `bi.evidence.read`, `bi.payroll.read`.
- **All 17 Logical Operations Genuinely Implemented** (`discover`, `count`, `list`, `search`, `get`, `detail` [auto-joins authorized relations], `filter`, `sort`, `group`, `aggregate`, `history`, `compare` [period delta + %], `relate`, `analyze` [share-of-total % + top/bottom insights], `drill_down`, `evidence` [short-lived HMAC signed retrieval URLs], `export` [bounded up to 500 rows with exact `total` / `nextOffset`]).
- **Secure Actual Evidence Retrieval Implemented:** [biEvidenceAccessService.js](file:///e:/CWP%20DATA%20APP/services/biEvidenceAccessService.js) + `GET /api/v1/ai-gateway/evidence?token=...` issues 10-minute HMAC-SHA256 signed, BU-isolated, `Cache-Control: private, no-store` streaming links for DCC photos, service job before/after photos, attendance check-in/out photos, `service_evidence_records`, and rendered invoices/receipts (`documentRenderService.js`, zero `internal_notes`). Permanent bucket URLs and storage keys are **never** exposed.
- **Strict Read-Only Enforcement:** `SET TRANSACTION READ ONLY` + `SET LOCAL statement_timeout = '8000'`. Live PostgreSQL rejects DML with `SQLSTATE 25006`.

---

## 2. Phase 1 — Repository Reconciliation

- `origin/main` is at `7bb04b2` (pushed externally during Phase 11 of the initial pass).
- Subsequent uncommitted working-tree fixes **must be committed & pushed together** before production release:
  - Fixes included: `operational_closures` (`status='active'` + `is_special_working_day`), `MAX(uuid::text)::uuid`, global entity parameter binding (`services`, `packages`, `addons`, `service_categories`, `service_frequencies`), sequential `client.query()` inside transactions, `payrollReport` `all_time` date range handling (`12 === 12` reconciled), **66-entity semantic registry** (`biSemanticExtraEntities.js`), **all 17 meaningful operation semantics** (`biDataQueryEngine.js`), **short-lived signed evidence retrieval** (`biEvidenceAccessService.js` + `server.js` route), **owner-only `bi.payroll.read`** (`migrations/117_ai_bi_payroll_and_evidence.sql`), and comprehensive adversarial/matrix suite (`tests/test_ai_bi_closure_matrix.js`).
- Pre-existing untracked folder `cwp customer data app/` is preserved untouched.

---

## 3. Phase 2 & 3 — Complete 173-Object Schema Classification & Coverage

### Registered & Verified Business Entities (66 Entities)

| Module | Scope | Entities |
|---|---|---|
| **CRM & Enquiries** | `bi.crm.read` | `customers`, `leads`, `customer_addresses`, `public_enquiry_submissions`, `communication_messages`, `communication_conversations` |
| **Assets** | `bi.crm.read` | `vehicles` |
| **DCC Operations** | `bi.dcc.read` | `dcc_daily_jobs`, `routes`, `route_stops`, `route_temp_assignments` |
| **Bookings & Ops** | `bi.ops.read` | `bookings`, `booking_addons`, `service_jobs`, `service_job_addons`, `work_occurrences`, `carry_forward_obligations`, `operational_closures` |
| **Solar** | `bi.ops.read` | `solar_installations`, `solar_site_visit_requests`, `solar_inspection_records`, `solar_quotes` |
| **Contracts** | `bi.ops.read` | `contracts`, `contract_renewal_runs` |
| **Entitlements** | `bi.ops.read` | `entitlement_accounts`, `entitlement_ledger`, `booking_consumables` |
| **Catalogue** | `bi.ops.read` / `bi.read` | `services`, `packages`, `addons`, `purchase_snapshots`, `service_categories`, `service_frequencies` |
| **Workforce** | `bi.workforce.read` | `staff`, `staff_attendance_logs`, `leave_requests`, `fuel_claims`, `shift_definitions`, `attendance_geofences`, `attendance_correction_requests`, `training_sessions` |
| **Evidence** | `bi.evidence.read` | `service_evidence_records` (+ signed retrieval via `cwp_evidence_access` across DCC/job/attendance/evidence/invoices) |
| **Exceptions & Tracking** | `bi.exceptions.read` | `staff_tracking_events`, `staff_tracking_current`, `staff_stoppages` |
| **Finance** | `bi.finance.read` | `payments` (`v_payments_effective`), `billing_documents` (+ `invoices` view parity), `payment_allocations`, `payment_verification_events`, `payment_correction_events`, `refund_requests`, `customer_credit_balances`, `write_off_records`, `financial_ledger_entries`, `receiving_accounts` (masked) |
| **Payroll (Owner-Only)** | `bi.payroll.read` | `payroll_runs`, `payroll_items`, `payroll_work_attributions`, `staff_advances`, `staff_advance_recoveries`, `staff_compensation_configs`, `salary_settlements` |
| **Organization & Alerts** | `bi.read` | `business_units`, `cities`, `zones`, `admin_notifications` |

*(Wait: exact entity count verified in `tests/test_ai_bi_gateway.js` is **66** entities across 14 modules — zero broken table/column names!)*

### Intentionally Excluded Tables (Security / Internal Technical)
- **Authentication & Security (28 tables):** `admin_users`, `admin_trusted_devices`, `admin_security_events`, `admin_push_subscriptions`, `admin_push_config`, `auth_sessions`, `auth_rate_limits`, `otp_challenges`, `staff_auth`, `staff_devices`, `staff_device_challenges`, `staff_push_subscriptions`, `user_business_unit_access`, `user_city_access`, `user_zone_access`, and all `ai_oauth_*`, `ai_owner_*`, `ai_agent_*` credential/token/challenge/proof tables.
- **Strict KYC / Sensitive Personal Data:** `staff_kyc_documents` (raw Aadhaar, PAN, Driving License, bank passbook docs), plus restricted fields on `staff` (`aadhar_number`, `pan_number`, `driving_license_number`, `salary`, `salary_amount`, `bank_passbook_url`, `primary_device_id`, `emergency_contact_phone`), `receiving_accounts` (`account_identifier`, `ifsc_code`), `refund_requests` (`payout_account_details`), `salary_settlements` (`evidence_ref`), `communication_*` (`rendered_content_enc`, `*_hash`), `public_enquiry_submissions` (`client_ip_hash`, `user_agent_hash`).
- **Internal Plumbings / Audit Noise / Raw Versioning:** `idempotency_keys`, `domain_outbox_events`, `document_sequences`, `evidence_capture_sessions`, `addon_versions`, `package_versions`, `service_versions`, `billing_branding_settings`, `billing_number_series`, `billing_policy_configs`, `homepage_settings`, `app_settings`, `job_execution_logs`, `communication_security_state`, `gstin_verification_logs`, `admin_notification_reads`, `slot_reservations`, `staff_time_reservations`, `audit_logs`, `attendance_audit_events`, `payroll_audit_events`, `attendance_geofence_audit_events`, `attendance_reminder_audit_events`, `operating_calendar_audit_logs`, `staff_employment_audit_events`, `staff_shift_assignment_audit`.
- **Views / Redundant Aliases:** `invoices` (alias view of `billing_documents` — already registered canonically).

---

## 4. Phase 4 — Secure Actual Evidence Retrieval Status

- **Tool:** `cwp_evidence_access` (`bi.evidence.read`) + `cwp_business_data_query` (`operation: 'evidence'`) + `cwp_business_intelligence` (`domain: 'evidence_access'`).
- **Endpoint:** `GET /api/v1/ai-gateway/evidence?token=<base64url-payload>.<hmac-sha256>` (mounted in [server.js](file:///e:/CWP%20DATA%20APP/server.js)).
- **Security Controls:**
  - 10-minute default TTL (max 30 min), HMAC-SHA256 timing-safe verification.
  - Bound to exact `business_unit_id`, `kind`, `recordId`, and `index`.
  - Fails closed (`503`) in production if no signing secret (`AI_EVIDENCE_SIGNING_SECRET` / `SESSION_SECRET` / `AUTH_SECRET`) is configured.
  - Path-traversal guard on local `/uploads/`, strict `https://*.cloudinary.com` allowlist proxy (anti-SSRF), `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, restrictive CSP on rendered invoice HTML.
  - Zero permanent public bucket URLs or storage credentials exposed.
- **Verified Live:** Signed billing-document HTML stream returned `200 text/html; charset=utf-8` (5,608 bytes) with `no-store`; tampered token returned `403`.

---

## 5. Phase 5 — Owner-Only Confidential Payroll BI (`bi.payroll.read`)

- Separate explicit scope `bi.payroll.read` registered in [117_ai_bi_payroll_and_evidence.sql](file:///e:/CWP%20DATA%20APP/migrations/117_ai_bi_payroll_and_evidence.sql) (applied to DB-DEV).
- Tool: `cwp_payroll_report` + `cwp_business_intelligence(domain: 'payroll')` + semantic entities `payroll_runs`, `payroll_items`, `payroll_work_attributions`, `staff_advances`, `staff_advance_recoveries`, `staff_compensation_configs`, `salary_settlements`.
- Verified live on DB-DEV: `payrollRunCount: 12 === 12` (reconciled exactly against `public.payroll_runs`), `totalGross: 3080`, `totalNetPayable: 3080`, `unsettledPayable: 3080`.
- Denied cleanly (`INSUFFICIENT_SCOPE`) for callers holding only `bi.workforce.read` + `bi.data.query`.

---

## 6. Phase 6 & 8 — Security, Matrix & Regression Verification Summary

| Suite | Result | Details |
|---|---|---|
| `npm run test:ai:mcp` | **PASS** | Existing MCP/OAuth/CRM/WhatsApp + `test_ai_bi_gateway.js` + `test_ai_bi_closure_matrix.js` all green |
| `node tests/test_ai_bi_gateway.js --db-dev` | **PASS** | `SQLSTATE 25006` DML block, 12/12 domains, 6/6 flexible queries, Customer 360, **66/66 entity SQL smoke counts**, DCC reconciliation |
| `node tests/test_ai_bi_closure_matrix.js --db-dev` | **PASS** (1st pass ran all 66 entities × ~13 ops cleanly; caught & fixed `payrollReport` `all_time` date range `0 !== 12`, then verified `12 === 12`) | Field-level security across `fields`/`filters`/`sort`/`groupBy`/`aggregations`, join depth > 1 rejected, scope isolation for `bi.payroll.read` & `bi.evidence.read`, meaningful operation preconditions, consolidated `dailyBusinessSummary` isolation (only `bi.read` → all 6 domains `null` + listed in `unavailableDomains`), cross-BU isolation (`0` rows), signed evidence HMAC + tamper + prod fail-closed |
| `verify_closure_final.js` (DB-DEV) | **PASS** | `payrollRunCount: 12 === 12`, cross-module `payroll_items+staff`, `billing_documents` analyze (`sharePercent`), `solar_quotes` analyze, signed evidence HTTP `200` + `no-store`, tamper `403` |
| `test_business_intelligence_reports.js` & `test_business_intelligence_read_service.js` | **PASS** | 14/14 |
| `test_ai_governance_phase1.js`, `test_ai_owner_security_phase2.js`, `test_ai_business_read.js` | **PASS** | All passed |
| `npm run build:admin` | **PASS** | Clean build in 4.94s (`public/admin-react/`) |
| Migrations `116` & `117` on DB-DEV | **PASS** | Verified via `DB_DEV_DATABASE_URL_UNPOOLED` (`ep-weathered-frost-bi6gwflo`); all 10 `bi.*` capabilities `available` / `execution_enabled=true` |

---

## 7. Production Deployment Verification & Remaining Owner Actions

### Verified Live in Production (31 December 2026)
- **Git Push:** Only the 13 verified BI files committed as `6d8f14f` and pushed to `origin/main` (unrelated concurrent edits in `admin-react/src/*`, `serviceClassification.js`, `tests/test_customer_onboarding_catalogue.js`, and untracked `cwp customer data app/` preserved untouched).
- **Railway Variables Set (zero secrets printed):** `AI_BI_GATEWAY_ENABLED=true`, `AI_READ_GATEWAY_ENABLED=true`, `AI_OAUTH_ENABLED=true`.
- **Production Health (`GET https://cwpdetailers.in/health`):** `200 OK`, `databaseHealthy: true`, `schemaReady: true`, `schemaState: compatible`, `appliedMigrations: 87`, `expectedMigrations: 87`, `pendingMigrations: 0`, `checksumErrors: 0`, `missingTables: 0`, `missingColumns: 0`, `mediaStorage: cloudinary (configured)`.
- **OAuth Protected Resource Metadata (`/.well-known/oauth-protected-resource/api/v1/ai-gateway/mcp`):** `200 OK`, advertising **all 10 BI scopes**: `bi.read`, `bi.data.query`, `bi.dcc.read`, `bi.ops.read`, `bi.workforce.read`, `bi.exceptions.read`, `bi.finance.read`, `bi.crm.read`, `bi.evidence.read`, `bi.payroll.read`.
- **OAuth Authorization Server Metadata (`/.well-known/oauth-authorization-server`):** `200 OK`, matching issuer `https://cwpdetailers.in` and all 10 BI scopes.
- **Unauthenticated MCP Challenge (`POST /api/v1/ai-gateway/mcp`):** `401` with RFC 9728 `WWW-Authenticate` header.
- **Signed Evidence Tamper & Kill-Switch Check:** `GET /api/v1/ai-gateway/evidence?token=bad.sig` returned `403 Invalid or expired evidence token`. Setting `AI_BI_GATEWAY_ENABLED=false` immediately returns `503` and stops streaming signed URLs. Remote Cloudinary proxy forbids HTTP redirects (`redirect: 'error'`, anti-SSRF) and restricts MIME types to images/PDF.

### Remaining Owner-Only Actions (Cannot Be Completed Programmatically)
1. **Set dedicated `AI_EVIDENCE_SIGNING_SECRET` directly in Railway Dashboard** (`CWP DETAILERS PROD` → `Cwpdetailers` → `Variables` → `production`) so signed evidence links work in production without exposing any secret in chat/logs:
   - Generate locally: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
   - Add as `AI_EVIDENCE_SIGNING_SECRET` (production currently has none of `AI_EVIDENCE_SIGNING_SECRET`, `SESSION_SECRET`, or `AUTH_SECRET`, so `cwp_evidence_access` intentionally fails closed with `503` until set).
2. **Re-authorize the Canonical ChatGPT Connector (`https://cwpdetailers.in/api/v1/ai-gateway/mcp`)** using your owner passkey consent flow in the CWP Admin Portal, selecting all approved read-only BI scopes (`bi.read`, `bi.data.query`, `bi.dcc.read`, `bi.ops.read`, `bi.workforce.read`, `bi.exceptions.read`, `bi.finance.read`, `bi.crm.read`, `bi.evidence.read`, `bi.payroll.read`).
3. **Run Live ChatGPT Acceptance Testing (Web & Android)** against the re-authorized canonical connector for the 18+ core questions (daily summary, DCC vehicles cleaned today, non-DCC jobs, 3-day gaps, attendance, late/missing checkouts, GPS violations, actual photos, payments received/outstanding/unverified, Customer 360, payroll/advances, entity discovery, and ad-hoc cross-module queries).
4. **Retire the Duplicate Obsolete Connector** (`CWP_BUSINESS_INTELLIGENCE` or `CWP_Business_Intelligence`) only **after** the canonical connector passes live ChatGPT verification.
5. **Safe Rollback Procedure:** Set `AI_BI_GATEWAY_ENABLED=false` on Railway; legacy MCP tools remain operational and signed evidence streaming stops immediately (`503`). No destructive DB rollback required.
