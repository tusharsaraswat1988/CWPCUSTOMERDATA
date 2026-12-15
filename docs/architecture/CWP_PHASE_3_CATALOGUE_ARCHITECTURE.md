# CWP Phase 3 — Canonical Catalogue Architecture

## 1. Supported Service Categories & Extensibility

- `Daily Car Cleaning` (`dcc`) — recurring daily/alternate/weekly stops (occurrence generation remains Phase 4).
- `Car Washing` (`car_washing`) — one-time or visit-credit packages (never auto-generates recurring jobs).
- `Car Detailing` (`car_detailing`) — one-time or multi-step detailing services.
- `Solar Panel Cleaning` (`solar_cleaning`) — one-time slab/panel-based cleaning.
- `Solar AMC` (`solar_amc`) — flexible recurring / half-yearly / annual maintenance.
- **Future Categories:** `category` + `service_model` (`recurring`, `one_time`, `visit_credit`, `site_quantity`, `flexible_custom`) + `config_json` allow new verticals without schema redesign.

## 2. City & Zone Isolation (Noida vs Varanasi)

- Services, packages, and add-ons support `city_ids` / `zone_ids` / `all_cities` flags plus city-specific price overrides (`cityPricing[cityId]`).
- Querying or pricing a service/package for Noida (`city-noi`) fails closed if the item is restricted to Varanasi (`city-vns`), preventing accidental Varanasi pricing/availability leakage into Noida.

## 3. Immutable Versioning Lifecycle

- **States:** `draft` -> `published` (`active`) -> `retired` (`archived`).
- **Immutability Rule:** Once a `service_version`, `package_version`, or `addon_version` is `published`, its pricing, included items, and tax rules CANNOT be edited in place. Any pricing/composition change creates `version + 1` in `draft` or `published` state.
- **Effective Dates & Overlap Guard:** `effective_from` / `effective_to` validated; publishing a new active version for the same `(entity_id, city_id)` automatically supersedes or blocks overlapping active versions per policy.
- **Historical Protection:** Customer purchases capture an immutable `purchase_snapshot` at checkout so future version publishes never alter active customer entitlements.
