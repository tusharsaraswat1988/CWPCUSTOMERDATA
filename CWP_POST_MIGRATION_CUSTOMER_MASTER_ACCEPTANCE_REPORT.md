# CWP Post-Migration Customer Master Acceptance Report

**Verification Mode:** Strictly READ-ONLY (Database `BEGIN READ ONLY` + Admin Portal `https://cwpdetailers.in/admin`)  
**Target Database:** `ep-still-block-bifdmum1-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)  
**Admin Portal:** `https://cwpdetailers.in/admin`  
**Verification Date:** 2026-12-23  
**Overall Acceptance Recommendation:** **ACCEPTED FOR PRODUCTION USE** (with minor UI polish items & post-import address enrichment backlog noted)

---

## 1. Executive Summary & DB-to-UI Reconciliation

Both independent database verification and live Admin Portal UI inspection confirm that all **60** imported customers (**52** non-leads + **8** active leads), **60** imported service locations, **59** vehicles, and **5** solar installations are accurately persisted, accessible in the new CWP Customer Management workflows, and free of any legacy packages, subscriptions, entitlements, or notifications.

| Entity | Database Total (incl. 1 pre-existing) | Admin Portal `/admin/customers` (`is_lead=false`) | Admin Portal `/admin/leads` (`is_lead=true`) | Reconciliation |
|---|---:|---:|---:|---|
| **Customers** | **61** (60 imported + 1 existing) | **53** | **8** | **53 + 8 = 61 (EXACT MATCH)** |
| **Service Locations** | **61** (60 imported + 1 existing) | 55 (incl. 2 secondary + 1 existing) | 6 (on 6 of 8 leads) | **55 + 6 = 61 (EXACT MATCH)** |
| **Vehicles** | **59** | **58** | **1** (`LEAD_482826_3509`) | **58 + 1 = 59 (EXACT MATCH)** |
| **Solar Installations** | **5** | **4** | **1** (`LEAD_807400_2191`) | **4 + 1 = 5 (EXACT MATCH)** |
| **Contracts / Entitlements** | **0** | **0** | **0** | **EXACT MATCH** |

---

## 2. Verification Scope Checklist (Items A–J)

| Scope | Verification Check | DB Result | Admin Portal Result | Status |
|---|---|---|---|---|
| **A** | All 60 imported customers present | 60 imported + 1 existing = 61 active | 53 in `/admin/customers` + 8 in `/admin/leads` = 61 | **PASS** |
| **B** | Customer names & mobile numbers valid | 0 empty names, 0 invalid 10-digit phones | Verified on list & detail views (masked) | **PASS** |
| **C** | All 60 service locations & enrichment needs | 60 `needs_address_review = true`, 59 missing coords, 46 have Google Maps URL, 2 have 6-digit PIN in text | Displays `Home · Legacy Address`, `Primary`, `Legacy Review Needed`, `Open Map Link` | **PASS** |
| **D** | All 59 vehicles linked to valid customers & locations | 0 orphan customers, 0 invalid location FKs, 0 empty reg numbers | 58 visible in `/admin/customers` (1 on active lead in `/admin/leads`) | **PASS** |
| **E** | All 5 solar installations linked to valid customers & locations | 5 active, 0 orphan customers/locations, all `panel_count > 0` | 4 visible in `/admin/customers` (`LEAD_227300_2462` verified with `8 Panels`), 1 on `LEAD_807400_2191` | **PASS** |
| **F** | Both flagged same-name customers (`CUST_DC_R28_7355705802` & `CUST_DC_R29_9936355269`) | Separate UUIDs, distinct phones (`73******02`, `99******69`), 1 location & 1 vehicle each | Both appear as separate active records in `/admin/customers` with distinct phones & 1 vehicle each | **PASS** |
| **G** | All 8 active leads retain `is_lead = true` | 8 active leads (`is_lead = true`) | All 8 appear in `/admin/leads` (6 `open`/`New`, 1 `New`, 1 `Quoted`) | **PASS** |
| **H** | Imported customers usable in Customer Management workflows | `business_unit_id` & `city_id` populated on 61/61 | Search, sort, pagination (`50/page`), asset filters, and detail drawers all work | **PASS** |
| **I** | UI/API discrepancies identified | — | 7 minor UI/search presentation observations documented below | **PASS (Documented)** |
| **J** | Zero legacy packages, entitlements, or notifications | `contracts=0`, `entitlement_accounts=0`, `bookings=0`, `payments=0`, `domain_outbox_events=0` | `Customers with Contracts: 0`; detail drawer shows `No package entitlements issued for this customer.` | **PASS** |

---

## 3. Address Enrichment Requirements (60 Imported Service Locations)

- **Structured V1 Fields (`house_unit_details`, `locality`, etc.):** `60 / 60` imported locations have `needs_address_review = true` and `house_unit_details IS NULL`, `locality IS NULL` (legacy one-line `address_text` preserved in `legacy_address_text` without fabrication).
- **Coordinates (`latitude` / `longitude`):** `59 / 60` imported locations have `NULL` coordinates (`46 / 60` have a `google_maps_url` available for staff/admin pin verification).
- **PIN Codes:** Only `2 / 60` locations contain a 6-digit PIN code inside `address_text`.

---

## 4. UI / API Discrepancies & Observations (Admin Portal)

1. **Global Search Displays `"Unnamed Lead"`:** Searching `807400` in the top Global Search modal returns `"Unnamed Lead | ******7400 · open | Lead"` instead of the lead's name, even though the name is populated in `/admin/leads`.
2. **Leads Page Missing Total Counter & Read-Only View Drawer:** `/admin/leads` does not display a total lead count header, and rows have no read-only `View` drawer (only stage dropdown, Add Note, Edit, Convert) and no `customer_code` column.
3. **Mixed Lead Status Badges on `/admin/leads`:** 6 leads display a lowercase `open` badge alongside a `New` stage dropdown, while 1 displays `New` + `New` and 1 displays `Quoted` + `Quoted`.
4. **`Profile Only (No Active Service)` Filter on `/admin/customers`:** Returns all `53` customers (filtering by active contracts = 0 rather than 0 registered assets; `3` customers have 0 assets).
5. **Minor 1440×900 Horizontal Clipping:** Right-edge `Edit` (`/admin/customers`) and `Convert` (`/admin/leads`) buttons clip slightly, and the customer detail drawer tab bar shows a horizontal scrollbar.
6. **Badge Wording:** UI displays `Legacy Review Needed` for `needs_address_review = true`.
7. **Vehicle Make/Model:** Older migrated records without `car_model` display `Model not specified` (e.g., `CUST_DC_R28_*`, `CUST_DC_R29_*`), while records with `car_model` populated (e.g., `LEAD_940001_4911`) render full details (`BREEZA · White`).

---

## 5. Captured Admin Portal Evidence (Screenshots)

- Customer Directory (`/admin/customers`): `C:\Users\ishit\.gemini\antigravity\brain\4ed8a342-d171-4e26-ad83-2532e789f9e3\browser_sandbox\screenshots\step_18_shot_1_customers_list.png`
- Leads Pipeline (`/admin/leads`): `C:\Users\ishit\.gemini\antigravity\brain\4ed8a342-d171-4e26-ad83-2532e789f9e3\browser_sandbox\screenshots\step_30_shot_1_leads_view.png`
- Customer Detail — Vehicle & Location (`CUST_DC_R29_9936355269`): `C:\Users\ishit\.gemini\antigravity\brain\4ed8a342-d171-4e26-ad83-2532e789f9e3\browser_sandbox\screenshots\step_22_shot_1_customer_detail_vehicle.png`
- Customer Detail — Packages (`CUST_DC_R29_9936355269`): `C:\Users\ishit\.gemini\antigravity\brain\4ed8a342-d171-4e26-ad83-2532e789f9e3\browser_sandbox\screenshots\step_28_shot_1_customer_detail_packages_r29.png`
- Customer Detail — Solar (`LEAD_227300_2462`): `C:\Users\ishit\.gemini\antigravity\brain\4ed8a342-d171-4e26-ad83-2532e789f9e3\browser_sandbox\screenshots\step_36_shot_1_customer_detail_solar.png`

---

## 6. Final Acceptance Recommendation

**RECOMMENDATION: ACCEPT.**  
The Customer Master Data Migration is **complete, reconciled, and verified** across both PostgreSQL (`ep-still-block-bifdmum1`) and the live Admin Portal (`cwpdetailers.in/admin`). Operations may now proceed with:
1. Manual review of the flagged same-name pair (`CUST_DC_R28_7355705802` & `CUST_DC_R29_9936355269`).
2. Progressive structured address & map-pin enrichment for the 60 locations marked `Legacy Review Needed`.
3. Assigning new services, packages, and subscriptions in the new CWP application.
