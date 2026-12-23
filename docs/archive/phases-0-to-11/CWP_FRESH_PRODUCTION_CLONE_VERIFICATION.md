# CWP Fresh Production Clone Verification (Phase B)

**Document ID:** `CWP_FRESH_PRODUCTION_CLONE_VERIFICATION`  
**Verified At (UTC):** `2026-12-16T12:16:14.351Z`  
**Status:** **`PASS`** (`0` table mismatches across all `94` base tables)

---

## 1. Restore Method & Endpoint Identity

- **Source (Read-Only):** `ep-gentle-flower-aoym4u09-pooler.c-2.ap-southeast-1.aws.neon.tech` / `neondb` (PostgreSQL 18.7)
- **Rehearsal Target (Isolated):** `ep-delicate-lab-bilnie07.c-5.ap-southeast-1.aws.neon.tech` / `neondb` (Project `solitary-lab-67784995`, Branch `br-royal-frog-bic5y2kw`)
- **Method:** `pg_dump --format=custom --no-owner --no-privileges` (PostgreSQL 18, `674,513` bytes, `729` TOC entries, exit `0`) followed by `pg_restore --no-owner --no-privileges --exit-on-error` (exit `0`).

---

## 2. Object & Schema Parity Summary

| Category | Source | Rehearsal Target | Diffs | Status |
|---|---:|---:|---:|---|
| Base Tables | 94 | 94 | 0 | **PASS** |
| Columns | 1319 | 1319 | 0 (`colsDigestMatch=true`) | **PASS** |
| Constraints | 1250 | 1250 | 0 | **PASS** |
| Indexes | 310 | 310 | 0 | **PASS** |
| Functions | 44 | 44 | 0 | **PASS** |
| Triggers | 8 | 8 | 0 | **PASS** |
| Views | 1 | 1 | 0 (`viewsMatch=true`) | **PASS** |
| Extensions | 2 | 2 | 0 (`extMatch=true`) | **PASS** |
| Sequences | 6 | 6 | 0 (`seqMatch=true`) | **PASS** |
| Migrations (`meta.schema_migrations`) | 48 | 48 | 0 (`migMatch=true`) | **PASS** |
| **Table Row & MD5 Mismatches** | — | — | **0** | **PASS** |

---

## 3. Full 94-Table Row Count & Deterministic MD5 Fingerprint Matrix

Tables with a primary key are ordered by primary key; tables without a primary key fall back to `row_to_json(t)::text`.

| # | Table | Source Rows | Target Rows | Source MD5 | Target MD5 | Order Key | Result |
|---|---|---:|---:|---|---|---|---|
| 1 | `meta.schema_migrations` | 48 | 48 | `417715c4bc614a2220815c980aed26be` | `417715c4bc614a2220815c980aed26be` | `version` | **PASS** |
| 2 | `neon_auth.account` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 3 | `neon_auth.invitation` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 4 | `neon_auth.jwks` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 5 | `neon_auth.member` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 6 | `neon_auth.organization` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 7 | `neon_auth.project_config` | 1 | 1 | `4716c62f5dc2701bf53d223a6ba54357` | `4716c62f5dc2701bf53d223a6ba54357` | `id` | **PASS** |
| 8 | `neon_auth.session` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 9 | `neon_auth.user` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 10 | `neon_auth.verification` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 11 | `public.addon_service_applicability` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `addon_id,service_id` | **PASS** |
| 12 | `public.addons` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 13 | `public.admin_push_config` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `config_key` | **PASS** |
| 14 | `public.admin_push_subscriptions` | 2 | 2 | `2d4617ff58a82e136c7027f85c9369fa` | `2d4617ff58a82e136c7027f85c9369fa` | `id` | **PASS** |
| 15 | `public.admin_security_events` | 73 | 73 | `56c030d1f8ad2d45730a2e2faadad7c4` | `56c030d1f8ad2d45730a2e2faadad7c4` | `id` | **PASS** |
| 16 | `public.admin_trusted_devices` | 7 | 7 | `33d078d48260b45eb8d7266ce216b2b9` | `33d078d48260b45eb8d7266ce216b2b9` | `id` | **PASS** |
| 17 | `public.admin_users` | 1 | 1 | `ed00142a34d27c6ca5bcc2266abe3769` | `ed00142a34d27c6ca5bcc2266abe3769` | `id` | **PASS** |
| 18 | `public.app_settings` | 1 | 1 | `7431691608ce39e3c54d7f6466add7df` | `7431691608ce39e3c54d7f6466add7df` | `key` | **PASS** |
| 19 | `public.audit_logs` | 132 | 132 | `13fbb0c4bc732d2fc7b8b0de2f94ac37` | `13fbb0c4bc732d2fc7b8b0de2f94ac37` | `id` | **PASS** |
| 20 | `public.auth_sessions` | 71 | 71 | `c415915904c8e0df08d67f7c98f66f80` | `c415915904c8e0df08d67f7c98f66f80` | `id` | **PASS** |
| 21 | `public.booking_addons` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 22 | `public.booking_consumables` | 88 | 88 | `0aaee5f27d5b4f9d364e5a44e1b04dc4` | `0aaee5f27d5b4f9d364e5a44e1b04dc4` | `id` | **PASS** |
| 23 | `public.bookings` | 49 | 49 | `f12f2631d86198d882007570666131c0` | `f12f2631d86198d882007570666131c0` | `id` | **PASS** |
| 24 | `public.business_units` | 1 | 1 | `5afef1c2256d23bff0e2fd5bc5206ddb` | `5afef1c2256d23bff0e2fd5bc5206ddb` | `id` | **PASS** |
| 25 | `public.cities` | 1 | 1 | `a8ceee544380f7f481460f62155809e0` | `a8ceee544380f7f481460f62155809e0` | `id` | **PASS** |
| 26 | `public.customer_packages` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 27 | `public.customers` | 58 | 58 | `ccdb5fa64163f7f033f63f9dc681eeef` | `ccdb5fa64163f7f033f63f9dc681eeef` | `id` | **PASS** |
| 28 | `public.dcc_daily_jobs` | 782 | 782 | `4e5fe5064dd0ce8eb2f43fb4317d33bc` | `4e5fe5064dd0ce8eb2f43fb4317d33bc` | `id` | **PASS** |
| 29 | `public.document_sequences` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 30 | `public.entitlement_accounts` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 31 | `public.entitlement_ledger` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 32 | `public.entity_marketing_tags` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 33 | `public.holiday_blackouts` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 34 | `public.homepage_settings` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 35 | `public.hybrid_membership_components` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 36 | `public.hybrid_membership_events` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 37 | `public.hybrid_membership_renewal_components` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 38 | `public.hybrid_membership_renewals` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 39 | `public.hybrid_memberships` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 40 | `public.hybrid_packages` | 2 | 2 | `eefaff84a69d8abb77b8b6527f4b20c7` | `eefaff84a69d8abb77b8b6527f4b20c7` | `id` | **PASS** |
| 41 | `public.job_applications` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 42 | `public.legacy_service_mapping` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 43 | `public.marketing_tags` | 7 | 7 | `636f2c93b6738c048be2384e2806dec6` | `636f2c93b6738c048be2384e2806dec6` | `id` | **PASS** |
| 44 | `public.media_assets` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 45 | `public.package_addons` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 46 | `public.package_benefits` | 1 | 1 | `886eb43986a9d4437457f6a1ad865ee9` | `886eb43986a9d4437457f6a1ad865ee9` | `id` | **PASS** |
| 47 | `public.package_items` | 8 | 8 | `5c11c4027ebdcbbdc2ba51c0e4bb87ad` | `5c11c4027ebdcbbdc2ba51c0e4bb87ad` | `id` | **PASS** |
| 48 | `public.package_pricing_rules` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 49 | `public.package_redemption_logs` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 50 | `public.packages` | 6 | 6 | `b699d9545334db62a693239a178d3ec9` | `b699d9545334db62a693239a178d3ec9` | `id` | **PASS** |
| 51 | `public.payment_allocations` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 52 | `public.payment_correction_events` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 53 | `public.payment_verification_events` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 54 | `public.payments` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 55 | `public.purchase_snapshots` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 56 | `public.receiving_accounts` | 3 | 3 | `77c3be81d92bfa6510396b90c191ace7` | `77c3be81d92bfa6510396b90c191ace7` | `id` | **PASS** |
| 57 | `public.route_stops` | 44 | 44 | `890ff4a0853f6b41de63108d03fe51e6` | `890ff4a0853f6b41de63108d03fe51e6` | `id` | **PASS** |
| 58 | `public.route_temp_assignments` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 59 | `public.routes` | 2 | 2 | `9cc2bacd2c4416b93bf2d114f7399836` | `9cc2bacd2c4416b93bf2d114f7399836` | `id` | **PASS** |
| 60 | `public.service_categories` | 6 | 6 | `722aaca08b104d8c797a77554b30d3cc` | `722aaca08b104d8c797a77554b30d3cc` | `id` | **PASS** |
| 61 | `public.service_executions` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 62 | `public.service_frequencies` | 7 | 7 | `7226db2a75365f90489d49f25c7f5b26` | `7226db2a75365f90489d49f25c7f5b26` | `id` | **PASS** |
| 63 | `public.service_job_addons` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 64 | `public.service_jobs` | 9 | 9 | `cf520dc544b3f5760fcf4a6081a012bf` | `cf520dc544b3f5760fcf4a6081a012bf` | `id` | **PASS** |
| 65 | `public.service_locations` | 68 | 68 | `7e72e4feae57956acbabb371fda70f61` | `7e72e4feae57956acbabb371fda70f61` | `id` | **PASS** |
| 66 | `public.service_logs` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 67 | `public.service_versions` | 2 | 2 | `5a404dd6ebe8b4e2096df68ddb3a7820` | `5a404dd6ebe8b4e2096df68ddb3a7820` | `id` | **PASS** |
| 68 | `public.services` | 7 | 7 | `c101e5245af98870f7a9b267d27efbf0` | `c101e5245af98870f7a9b267d27efbf0` | `id` | **PASS** |
| 69 | `public.solar_installations` | 4 | 4 | `17d4e06c9554f742d894f66ca0a2a71b` | `17d4e06c9554f742d894f66ca0a2a71b` | `id` | **PASS** |
| 70 | `public.solar_pricing_tiers` | 3 | 3 | `f3fb9b7222fc7c7bf244cf8be37ab9e9` | `f3fb9b7222fc7c7bf244cf8be37ab9e9` | `id` | **PASS** |
| 71 | `public.solar_verifications` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 72 | `public.staff` | 4 | 4 | `7aceb64b2ec2a60d39de564616694f85` | `7aceb64b2ec2a60d39de564616694f85` | `id` | **PASS** |
| 73 | `public.staff_assignments` | 19 | 19 | `1673972ff131bee39540dd0ef952c45e` | `1673972ff131bee39540dd0ef952c45e` | `id` | **PASS** |
| 74 | `public.staff_attendance_locations` | 2 | 2 | `64d427e23790314eb1f5123b6a226ce7` | `64d427e23790314eb1f5123b6a226ce7` | `id` | **PASS** |
| 75 | `public.staff_attendance_logs` | 4 | 4 | `5231e8f592a6e63cf6b1e5cd14981993` | `5231e8f592a6e63cf6b1e5cd14981993` | `id` | **PASS** |
| 76 | `public.staff_auth` | 4 | 4 | `1618af4eb9360e3d5ae57a70e5fb5a91` | `1618af4eb9360e3d5ae57a70e5fb5a91` | `staff_id` | **PASS** |
| 77 | `public.staff_capability_overrides` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 78 | `public.staff_designations` | 7 | 7 | `8e52f7f9654f6caec46048359fa318b9` | `8e52f7f9654f6caec46048359fa318b9` | `id` | **PASS** |
| 79 | `public.staff_location_pings` | 8 | 8 | `1ea589de0f1982b312a43186fadf2a4d` | `1ea589de0f1982b312a43186fadf2a4d` | `id` | **PASS** |
| 80 | `public.staff_locations` | 889 | 889 | `0f1dc6ac9af8c201ef24ce04fa6bb37d` | `0f1dc6ac9af8c201ef24ce04fa6bb37d` | `id` | **PASS** |
| 81 | `public.staff_route_sequences` | 6 | 6 | `3f650ec337770c0fc588e61de7b63c43` | `3f650ec337770c0fc588e61de7b63c43` | `id` | **PASS** |
| 82 | `public.staff_service_capabilities` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 83 | `public.staff_stoppages` | 128 | 128 | `26cae479b87674dcb9134e997610869e` | `26cae479b87674dcb9134e997610869e` | `id` | **PASS** |
| 84 | `public.staff_tracking_current` | 4 | 4 | `07a32e814630cbab574565236494ddda` | `07a32e814630cbab574565236494ddda` | `staff_id` | **PASS** |
| 85 | `public.staff_tracking_events` | 30 | 30 | `87774370dc85e78574259112de3c690d` | `87774370dc85e78574259112de3c690d` | `id` | **PASS** |
| 86 | `public.staff_type_addon_capabilities` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `staff_type_id,addon_id` | **PASS** |
| 87 | `public.staff_type_service_capabilities` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `staff_type_id,service_id` | **PASS** |
| 88 | `public.staff_types` | 3 | 3 | `94fae7f7a422d61fa2e85ef0f8d57d18` | `94fae7f7a422d61fa2e85ef0f8d57d18` | `id` | **PASS** |
| 89 | `public.subscription_vehicles` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 90 | `public.subscriptions` | 19 | 19 | `df2810ac78f8cc9add7e0769dd6be2e9` | `df2810ac78f8cc9add7e0769dd6be2e9` | `id` | **PASS** |
| 91 | `public.user_business_unit_access` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
| 92 | `public.vehicle_segments` | 2 | 2 | `cb5dea933d96ac53f6ff91e9cd9cebbd` | `cb5dea933d96ac53f6ff91e9cd9cebbd` | `code` | **PASS** |
| 93 | `public.vehicles` | 59 | 59 | `7928086980c19315f9ddec8908b5b0c2` | `7928086980c19315f9ddec8908b5b0c2` | `id` | **PASS** |
| 94 | `public.zones` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | `id` | **PASS** |
