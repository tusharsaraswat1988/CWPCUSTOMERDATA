# CWP DCC December 01–20 Dry-Run & Reconciliation Design (Phase I)

**Mode:** ZERO-WRITE DRY-RUN SIMULATION  
**Date Range:** `2026-12-01` through `2026-12-20` inclusive

---

## 1. Complete Dry-Run Metrics (All 19 Required Counts)

| # | Metric | Observed Count | Notes |
|---:|---|---:|---|
| 1 | Eligible DCC customer count | **39** | 100% matched to Target `customers` |
| 2 | Eligible vehicle count | **46** | 100% matched to Target `vehicles` |
| 3 | Legacy DCC package distribution | `44` packaged + `2` service-only | `31` +2 Wash, `7` +1 Wash, `6` DCC Only, `2` `package_id=NULL` |
| 4 | Proposed new package assignments | **44** exact + **2** pending decision | `31` DCC Gold, `7` DCC Silver, `6` DCC Only, `2` `D-DCC-02` |
| 5 | Unmapped package count | **0** *(2 `package_id=NULL`)* | All 3 legacy DCC packages map 1:1 |
| 6 | Historical job count by status | **890** total | `684` completed, `113` auto_generated, `56` missed, `37` car_not_available |
| 7 | Completed job count | **684** | Consume `1` DCC credit each |
| 8 | Missed job count | **56** | `0` entitlement consumption |
| 9 | Car-not-available count | **37** | `0` entitlement consumption (`37` proof photos) |
| 10 | Total source photographs | **434** | `397` completed + `37` car_not_available |
| 11 | Accessible photograph count | **434** | `100%` HTTP `200 OK` (`image/jpeg`, ~42.4 MB) |
| 12 | Missing photograph count | **0** | — |
| 13 | Duplicate photograph count | **0** | 434/434 unique URLs |
| 14 | Unmatched customer count | **0** | — |
| 15 | Unmatched vehicle count | **0** | — |
| 16 | Proposed entitlement consumption | **684** DCC units (+ up to `6` Foam Wash) | `auto_generated` (`113`), `missed` (`56`), `car_not_available` (`37`) = `0` |
| 17 | Expected package balances (as of Dec 20) | `30 - completed_count` per active vehicle | 30-day cycle `2026-12-01..2026-12-30` (for 42/46 bookings) |
| 18 | Duplicate target job count | **0** | Target `dcc_daily_jobs` currently has `0` rows |
| 19 | Proposed target insertion counts | `44–46` contracts/accounts, `890` `dcc_daily_jobs`, `684+` `entitlement_ledger` | **Blocked on `STF03`/`STF04` staff prerequisite** |

---

## 2. Reconciliation Rules (For Future Authorized Execution)

1. **Customer & Vehicle Level:** `COUNT(DISTINCT customer_id) = 39`, `COUNT(DISTINCT vehicle_id) = 46`, `0` orphan FKs.
2. **Job Level:** `890` rows in `dcc_daily_jobs` (`684` `completed`, `113` `auto_generated`, `56` `missed`, `37` `car_not_available`); `0` `auto_generated` converted to `completed`.
3. **Photo Level:** `434` non-null `photo_url` rows in Target `dcc_daily_jobs`, `434/434` HTTP `200`.
4. **Entitlement Level:** For every contract `C`, `SUM(consumed_qty) == COUNT(completed dcc_daily_jobs for C)`.
