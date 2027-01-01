# ASSET VERIFICATION — FINAL PHYSICAL DEVICE ACCEPTANCE & RELEASE AUDIT

**Project:** CWP Detailers & Motors (`cwpcustomerdata`)  
**Feature:** Unified On-Site Asset Verification & Booking Correction (Vehicle + Solar)  
**Environment:** Strictly DEV (`ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech`, database `neondb`). Production (`.env.prod*`, `ep-still-block-bifdmum1`), Railway, and live customer records untouched. Zero `git commit`, `push`, `merge`, or deployment performed.  
**Audit Date:** 2027-01-01  

---

## 1. Release Baseline & Patch Integrity

- **Patch Base Commit (`origin/main` when exported):** `02d62d6cc84bfebac683b06fabd690a4c3173805` (`fix(bookings): enrich /bookings/context with DCC category, route & active DCC contracts`)
- **Latest `origin/main` at Final Audit:** `ec095d1a10cd4bb4c66fb5a6c6625d8c56e7f96b` (`fix(security): harden shared Turnstile validation and admin adaptive bot protection` — separate security track)
- **Isolated Release Patch:** `asset_verification_release.patch` (`336,013` bytes, **31 files**: `22 M`, `9 A`, zero AI MCP, zero Security Shield, zero `public/` bundles, zero credentials)
- **Patch SHA-256:** `78e4d7b0f2babda696ae2aa1d5e569871cd0fb2037ee58fbac413997371bb691`
- **Manifest:** `asset_verification_release_manifest.json`
- **Migration `127_asset_verification.sql` SHA-256:** `db28f3df1e59682f7faf899c569f245e5ec34da15a364a8ab46e9d906bdc979b` (verified in `meta.schema_migrations[127]`)

---

## 2. Live Physical Android Camera Acceptance Evidence (Real HTTPS Cloudflare Tunnel + Real DB-DEV)

- **HTTPS DEV Tunnel:** `https://survivor-phd-strengths-rain.trycloudflare.com/staff` (Cloudflare Quick Tunnel, Mumbai `bom11`, QUIC, `HTTP 200` ~1s)
- **Admin Portal:** `http://127.0.0.1:5991/admin/asset-verification`
- **Synthetic Test Dataset:** `PHYS-WAYWK` on BU `Live E2E BU LIVE_mycop7oj` (active non-GST `standard_service_bill` & `commercial_adjustment_note` series)
  - Staff: `PHYS-WAYWK-STF` (scrypt-hashed PIN, `display_pin = NULL`, single-device session locking verified)
  - Customer: `Android QA Customer PHYS-WAYWK`

| Step | Scenario | Device / Channel | Expected | Actual DB-DEV Read-Back | Status |
|---|---|---|---|---|---|
| 1 | Vehicle 1 (`Hyundai Creta`, pending plate) — real rear-camera capture + plate entry | Physical Android Chrome (HTTPS) | Mandatory popup, same UUID updated, start guard unlocks after verify | UUID **`89855c67-749e-4b85-ada2-cfbded43212f`**: `null` → **`UP32AB9901`** (`verified`), **`AVR-VEH-MYCWRN2E-E4D3`** (`approved`), photo **`/uploads/cwp_1798802839878_4p2qeu.jpg`**, Job `55a8ac14-...` started (`2027-01-01T11:27:34.800Z`) & **`completed`** (`2027-01-01T11:35:22.215Z`). Vehicle 2 stayed independently `pending_registration`. | **PASS** |
| 2 | Vehicle 2 (`Toyota Innova Crysta`, pending plate) — **Plate Unavailable** exception | Physical Android Chrome (HTTPS) | No fake plate fabricated; real camera proof queued for Admin review; job held | UUID **`194ce00a-de50-4dcb-841b-ce81e0c69bd4`**: `registration_no` stayed **`null`**, `verification_status: 'exception_pending'`, **`AVR-VEH-MYCX3V42-5DDE`** (`plate_missing`), photo **`/uploads/cwp_1798803410768_3jrz6l.jpg`**, Job `f22e0e38-...` stayed `enrolled` (not started). Admin later approved exception with `null` preserved. | **PASS** |
| 3 | Solar 1 (`Main Terrace`, Est. 20, ₹60/panel) — **`20 → 24`** real camera capture + customer ack | Physical Android Chrome (HTTPS) | Mandatory popup, master stays 20 until Admin approves, quote ₹1,440 (+₹240) | **`AVR-SOL-MYCX6J4P-F717`** (`solar_count_change`, `pending_review`), `revised_quote_amount: 1440.00`, `price_delta: 240.00`, `customer_ack_status: 'accepted'`, photo **`/uploads/cwp_1798803534086_w25hbu.jpg`**. Master `panel_count` held at `20`. | **PASS** |
| 4 | Admin UI Approval of Solar **`20 → 24`** | Real Admin Portal UI (`http://127.0.0.1:5991/admin/asset-verification`) | Master updates to `24` (`verified`), canonical bill `₹1,440.00` created | Solar `0ac28bc1-...`: `panel_count = 24`, `is_estimated = false`, `verification_status = 'verified'`, `verified_by = 'admin'`. Canonical bill **`LSB7oj/0003`** (`standard_service_bill`, **`₹1,440.00`**, `unpaid`). | **PASS** |
| 5 | Solar 1 **`24 → 18`** reduction via **`Edit count / Report change`** + Admin Approval | Physical Android / Web + Real Admin Portal UI | Credit note `₹360.00` linked to `LSB7oj/0003`, net cumulative balance `₹1,080.00`, original bill immutable | Solar `0ac28bc1-...`: `panel_count = 18` (`verified`). **`AVR-SOL-MYCXH4RL-364E`** (`approved`, `credit_note_created`), photo **`/uploads/cwp_1798804027626_oqhis8.jpg`**, `revised_quote_amount: 1080.00`, `price_delta: -360.00`. Linked credit note **`LCN7oj/0002`** (`₹360.00`, parent `LSB7oj/0003`). Original `LSB7oj/0003` **`total_amount` immutable at `₹1,440.00`**, `outstanding_balance = ₹1,080.00`! | **PASS** |

> **Non-blocking Observation Logged:** `asset_verification_requests.evidence_id` was `null` while `evidence_url` stored the real local upload path (`/uploads/cwp_*.jpg`) in all 4 real device captures because DEV runs with `mediaStorage: local_uploads` rather than `service_evidence_records` capture-session linking for the modal upload shortcut. Consider wiring `evidence_id` persistence during a future hardening pass; proof photos are stored and previewed cleanly in Admin UI.

---

## 3. Automated Verification Matrix (Previously + Current Session)

| Gate / Suite | Result |
|---|---|
| `tests/test_asset_verification_dev.js` (DB-DEV) | **PASS (12/12)** |
| `tests/test_asset_verification_finance_forensic.js` (DB-DEV) | **PASS (8/8)** |
| `tests/test_asset_verification_gst_dev.js` (synthetic GST `tax_invoice`/`debit_note`/`credit_note`) | **PASS (4/4)** |
| `tests/test_asset_verification_sequential_accounting.js` (`20→24→18` non-GST & GST + direct API start bypass guards `A1`–`A3`) | **PASS (5/5)** |
| `test_evidence_idor.js` (assigned vs unrelated staff `403 STAFF_IDOR_FORBIDDEN`) | **PASS (5/5)** |
| `test_capture_session_security.js` (single-use replay, stolen token, cross-target, expiry) | **PASS (6/6)** |
| Migration `127` double-execution idempotency (`BEGIN / ROLLBACK`) | **PASS (0 errors)** |
| Linux native `sharp` (independently verified per baseline) | **PASS (12/12)** |
| Clean PostgreSQL & isolated Neon DEV `000→127` (independently verified per baseline) | **PASS** |
| `npm run build:admin`, `npm run build:staff`, `npm run typecheck:staff` | **PASS (0 errors)** |
| Authenticated Playwright Chromium QA (Admin 9/9 + Staff Hindi Popups 7/7) | **PASS** |
| Real Physical Android Camera + HTTPS + Admin UI Approval (`PHYS-WAYWK`) | **PASS (5/5 core journeys)** |

---

## 4. Key Bugs Caught & Fixed During Audits
1. **`services/evidenceSecurityService.js`:** Enforced active job/route assignment for `asset_verification` evidence uploads (closed IDOR gap; fixed `work_occurrences.solar_installation_id` column name).
2. **`services/assetVerificationService.js`:** Removed all raw `billing_documents`/`customer_credit_balances` inserts in favor of canonical `billingEngineService`; fixed `contract_amendments.amendment_type = 'asset_update'`; fixed `disputed`/`refused` `canProceedWithWork=false`; fixed sequential `20→24→18` cumulative baseline (`COALESCE(total_amount, 0)` across primary + linked adjustments).
3. **`staff-react/src/lib/offlineStore.js`:** Added all 7 asset-verification fields (`solarId`, `solarIsEstimated`, `solarVerificationStatus`, `solarVerifiedAt`, `registrationNo`, `vehicleVerificationStatus`, `vehicleVerifiedAt`) to `scrubJobs()` so `Start Service` never bypasses verification popups.
4. **`services/specialJobsService.js`:** Added server-side `409 ASSET_VERIFICATION_REQUIRED` and `409 QUOTE_DISPUTED_HOLD` guards inside `startSpecialJob()` so direct API calls or stale offline replays cannot bypass verification or disputed quotes.
5. **`admin-react/src/modules/AssetVerificationPage.jsx`:** Clarified `Duplicate Norm` KPI card as `39 (8 grp)` (reconciling 8 cross-customer groups totaling 39 rows).

---

## 5. Final Verdict: **`READY FOR OWNER REVIEW`**

All mandatory DEV, automated security/accounting, Linux `sharp`, clean Neon `000→127`, Admin UI, and **real physical Android camera acceptance** gates have **PASS**ed cleanly.

**Before production release (owner-reserved actions):**
1. Apply the isolated patch (`asset_verification_release.patch`, SHA-256 `78e4d7b0f2babda696ae2aa1d5e569871cd0fb2037ee58fbac413997371bb691`) onto a clean branch off `origin/main`, commit, and review PR (re-check cleanly against `ec095d1a` if desired).
2. Take a fresh production Neon branch backup before applying `migrations/127_asset_verification.sql` (SHA-256 `db28f3df1e59682f7faf899c569f245e5ec34da15a364a8ab46e9d906bdc979b`).
3. Confirm production statutory GST numbering series configuration if issuing statutory `tax_invoice`/`debit_note`/`credit_note` adjustments.
