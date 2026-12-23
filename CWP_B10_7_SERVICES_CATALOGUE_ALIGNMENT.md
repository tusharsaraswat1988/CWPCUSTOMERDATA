# CWP WS-B10.7 — Services Catalogue Documentation Alignment

**Date (`Asia/Kolkata`):** 2026-12-23  
**File Updated:** `docs/services-catalog-and-workflow.md`

---

## 1. Corrections Applied

1. **Removed Obsolete Staff UI Section:** Replaced Section 4 ("Staff Mobile Navigation (Strictly 3 Tabs)" with Hindi `दैनिक सफाई`, `अन्य काम`, `सेटिंग्स` and legacy reassign chime workflow) with the actual **4-tab React Staff PWA** (`/staff` → `Today`, `Jobs` [`Daily`, `Service`, `Solar Visits`], `Attendance`, `Profile`) backed by `/api/v1/workforce/me/*` and IndexedDB (`cwp_staff_react_offline_v1`).
2. **Aligned Active Admin Workflows:** Documented the current React Admin (`/admin` → `admin-react/src/`) modules and canonical `/api/v1/*` route groups (`crm`, `catalogue`, `contracts`, `bookings`, `ops`, `workforce`, `finance`, `payroll`, `reports`).
3. **Distinguished Implemented vs. Policy-Blocked vs. Deferred:** Explicitly listed fail-closed unresolved policies (`D-01/D-02/D-19/D-20` Solar pricing tiers, `D-10` fuel rates, `D-12` GST, `D-13` delegated refunds) and intentionally deferred items (`D-11` Coupons, `CUST-P10` Customer Portal, Phases 12–15) without inventing prices or rules.
4. **Preserved Canonical Taxonomy:** Retained the 5 core service categories (`daily_car_cleaning`, `car_washing`, `solar_cleaning`, `interior_detailing`, `exterior_detailing`) and vehicle sizing (`5_seater`, `5_plus_seater`).
