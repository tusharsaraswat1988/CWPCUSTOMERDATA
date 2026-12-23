# CWP DCC Old-to-New Package Mapping Matrix (Phase C & D)

**Source:** `ep-round-glitter-bias6ik4-pooler...` (`packages`, `package_versions`, `package_items`)  
**Target:** `ep-still-block-bifdmum1-pooler...` (`services`, `packages`, `package_versions`, `package_items`)  
**Date:** 2026-12-23

---

## 1. New Production DCC Catalogue (Target)

Target has **2** active services and **3** published DCC packages (all `30` days validity, `fixed` pricing by vehicle segment):

| Target Package | Package ID | Published Version ID | Daily DCC | Foam Wash | 5-Seater | 5+ Seater |
|---|---|---|---|---|---:|---:|
| **DCC Only** | `4f498793-1ec6-407f-9ead-88ddc36b8732` | `7f7b9282-6311-478b-a803-0366aa3b05a9` (v2) | `Only Daily Clean` (1/day) | 0 | ₹1,200 | ₹1,200 |
| **DCC Silver** | `17a4cb07-44e5-48f5-bb42-853c3bce09be` | `e2780f79-2cab-4eb4-87d5-41eed76101f2` (v2) | `Only Daily Clean` (1/day) | 1 (`Foam Wash (One Time)`) | ₹1,300 | ₹1,600 |
| **DCC Gold** | `c1c80a7c-668a-4570-be69-3ee726dbfed5` | `1cbd6d13-8d2b-4fa7-9683-bca75e3ca677` (v4) | `Only Daily Clean` (1/day) | 2 (`Foam Wash (One Time)`) | ₹1,600 | ₹1,900 |

---

## 2. Old-to-New Package Mapping Matrix (46 DCC Bookings)

| Legacy Source Package | Source ID | Target CWP Package | Target ID (Published Version) | Bookings / Vehicles | Inclusions, Validity & Price Match | Mapping Status |
|---|---|---|---|---:|---|---|
| `Daily Car Cleaning + 2 Wash` | `c48ca0dd-8dfa-4b49-ac38-5d419e68476c` | **DCC Gold** | `c1c80a7c-...` (`1cbd6d13-...` v4) | **31** (30 active + 1 cancelled) | Daily DCC + 2 Foam Washes, 30 days, ₹1,600 / ₹1,900 — **100% identical** | **EXACT_MATCH** |
| `Daily Car Cleaning + 1 Wash` | `296e928c-fc77-4f83-a3be-7796974d0b12` | **DCC Silver** | `17a4cb07-...` (`e2780f79-...` v2) | **7** (all active) | Daily DCC + 1 Foam Wash, 30 days, ₹1,300 / ₹1,600 — **100% identical** | **EXACT_MATCH** |
| `Daily Car Cleaning Only` | `74bcf363-a275-4301-92c9-23fb8af35cd7` | **DCC Only** | `4f498793-...` (`7f7b9282-...` v2) | **6** (all active) | Daily DCC only, 30 days, ₹1,200 / ₹1,200 — **100% identical** | **EXACT_MATCH** |
| *(No Package — `Daily Car Cleaning` service only)* | `package_id = NULL`, `service_id = 2d404377-...` | **DCC Only** *(proposed)* | `4f498793-...` (`7f7b9282-...` v2) | **2** (1 active from `2026-12-15`, 1 cancelled `2026-11-29..12-15`) | Functionally equivalent to DCC Only (0 washes) | **REQUIRES_OWNER_DECISION** |

### Key Mapping Observations
- **44 of 46** bookings (`95.7%`) have an **`EXACT_MATCH`** on inclusions, validity (`30` days), and pricing (`5_seater` / `5_plus_seater`).
- **2 of 46** bookings have `package_id = NULL` in Source (service-only `Daily Car Cleaning`); requires Owner confirmation (`D-DCC-02`) to map to `DCC Only` or treat as service-only/cancelled.
- **Zero unmapped legacy DCC package definitions.**
