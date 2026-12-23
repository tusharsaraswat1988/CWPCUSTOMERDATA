# CWP Phase 5 — Solar AMC Contract Specification

## 1. Supported Service & Frequency Models

`services/solarAmcService.js` supports all Solar AMC configurations without assuming a uniform frequency or pricing model:
- `one_time`: Single cleaning/inspection visit.
- `periodic`: Fixed-interval visits (e.g., `monthly`, `quarterly`, `semi_annual`, `bi_monthly`).
- `annual`: Annual maintenance contract with scheduled visits across 365 days.
- `custom`: Explicit `customIntervalDays` or explicit `scheduledVisitCount` (e.g., 6 visits/year, every 45 days).

---

## 2. Server-Authoritative Solar Pricing Models

Reuses `services/pricingService.js` (`calculateSolarPrice` & `calculateQuote`):
- **Single-Slab Pricing (`mode: 'single_slab'`):** Matches panel count against `[min_panels, max_panels]` tier and multiplies `panelCount * per_panel_rate`.
- **Progressive Slab Pricing (`mode: 'progressive'`):** Brackets panel counts across tiers cumulatively.
- **Minimum Service Charge (`D-02`):** Enforces `min_billing_amc` (for AMC) or `min_billing_onetime` (for one-time) floor when `rawAmount < minFloor`.
- **Panel-Count-Based Pricing:** Driven by the linked `solar_installation` asset's `panelCount` (validated as a positive integer).
- **Multi-Visit AMC Multiplier:** When a package/policy prices per-visit vs annual bundle, the server-computed quote records `perVisitAmount`, `visitCount`, `baseAmount`, `minFloorApplied`, and `tierName` inside the immutable `commercialSnapshot`.

---

## 3. Multiple Installations Per Customer

- Each Solar AMC contract binds to a specific `solar_installation` `assetId` owned by `customerId`.
- A single customer with multiple solar installations (e.g., Home Rooftop 10 panels + Office Rooftop 40 panels) can hold separate contracts with different frequencies, slab modes, and validity windows.
- Entitlement accounts and inspection/service histories are strictly scoped to `(customerId, assetId, contractId)` so consumption on Installation A never deducts from Installation B.

---

## 4. Inspection & Service History

- Each Solar AMC visit can record an immutable inspection & service entry:
  - `panelCountChecked`, `preCleanOutputKw`, `postCleanOutputKw`, `inverterStatus`, `hotspotDetected`, `waterUsedLiters`, `technicianId`, `notes`, `photos`, `inspectedAt`.
- Linked to `contractId`, `assetId`, and `workOccurrenceId` / `bookingId`.
