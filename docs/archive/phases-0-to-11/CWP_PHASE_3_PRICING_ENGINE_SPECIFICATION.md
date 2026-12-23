# CWP Phase 3 — Pricing Engine Specification

## 1. Server-Authoritative Principle (`S-06` Structural Closure)

The server **never** trusts client-supplied `unitPrice`, `packagePrice`, `discountAmount`, `taxAmount`, or `totalAmount`. All quotes and order totals are computed deterministically by `services/pricingService.js` from the published `package_version` / `service_version` / `addon_version` and city/segment/solar rules.

## 2. Calculation Pipeline

1. **Scope & Availability Check:** Verify `service`/`package` is `published`/`active`, within `[effective_from, effective_to]`, and available in target `cityId` (and `zoneId` if zone-scoped).
2. **Base Price Resolution:**
   - Vehicle packages/services: resolve by `vehicleSegment` (`5_seater` vs `5_plus_seater`), preferring city-specific `cityPricing[cityId]` over base price.
   - Solar services/AMC: resolve by `panelCount` using `solar_pricing_tiers` (`single_slab` or `progressive` per `D-01`) with `minBilling` floor (`D-02`).
   - Quantity / multi-service package items: sum included service lines if package uses itemized composition.
3. **Add-on Pricing & Applicability:**
   - Validate each add-on is `active`, applicable to the selected `service`/`package`, available in `cityId`, and within `[minQty, maxQty]`.
   - Compute `addonUnitPrice * quantity` from server add-on version.
4. **Discounts & Controlled Overrides (`D-11`):**
   - Apply validated coupon (`percentage` or `fixed`, capped at `maxDiscount` and never exceeding subtotal).
   - Manual price override requires `superadmin` (or explicit approval flag) and is audited; unauthorized override attempts throw `403`.
5. **Tax Calculation (`D-12`):**
   - Configurable `taxRatePct` + `taxMode` (`exclusive` vs `inclusive`). Default `0%` `exclusive` until `D-12` GSTIN/HSN sign-off.
6. **Rounding & Output:**
   - All monetary values rounded to 2 decimal places (`paise`-safe integer arithmetic); returns itemized breakdown + `pricingHash` for snapshot integrity.
