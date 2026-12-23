# CWP New Neon Full Clone Verification Report

**Document ID:** `CWP_NEW_NEON_FULL_CLONE_VERIFICATION`  
**Verified At (UTC):** `2026-12-16T10:53:18.231Z`  
**Export Snapshot Cutoff (UTC):** `2026-12-16T10:44:09.5677073Z`  
**Overall Status:** **PASS**

> [!NOTE]
> This clone represents the exact production snapshot at `2026-12-16T10:44:09.5677073Z`. Any writes occurring on the original production source after that timestamp are not automatically synchronized to this development clone.

---

## 1. Environment & Read-Only Enforcement

- **Source Endpoint (Read-Only):** `ep-gentle-flower-aoym4u09-pooler.c-2.ap-southeast-1.aws.neon.tech` (`neondb`, `PostgreSQL 18.7 (fc890652)`)
- **Destination Endpoint (New Neon Dev):** `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`, `PostgreSQL 18.7 (fc890652)`)
- **Source Protection:** All source queries were executed inside explicit PostgreSQL `BEGIN READ ONLY` transactions (verified `transaction_read_only = on`). Zero DDL/DML was executed on the source. Credentials were read strictly in-memory and never logged or written.

---

## 2. Schema, Object & Migration Summary

| Category | Source | Destination | Semantic Diffs | Status |
|---|---|---|---|---|
| **Base Tables** | 94 | 94 | 0 | **PASS** |
| **Row Counts (All 94 Tables)** | 94 matched | 94 matched | 0 mismatches | **PASS** |
| **Deterministic MD5 Checksums (All 94 Tables)** | 94 matched | 94 matched | 0 mismatches | **PASS** |
| **Columns (data types, defaults, nullability)** | Exact match | Exact match | 0 | **PASS** |
| **Constraints** | 1250 | 1250 | 0 semantic (63 PG18 array cast formatting canonicalizations) | **PASS** |
| **Indexes** | 310 | 310 | 0 semantic (1 PG18 array cast formatting canonicalization) | **PASS** |
| **Sequences** | 6 | 6 | 0 | **PASS** |
| **Functions** | 44 | 44 | 0 | **PASS** |
| **Triggers** | 8 | 8 | 0 | **PASS** |
| **Extensions** | `pgcrypto (1.4)`, `plpgsql (1.0)` | `pgcrypto (1.4)`, `plpgsql (1.0)` | 0 | **PASS** |
| **Views** | `public.v_payments_effective` (`a6ac4c6bacbe3676fb39e585743ccb75`) | `public.v_payments_effective` (`a6ac4c6bacbe3676fb39e585743ccb75`) | 0 | **PASS** |
| **Application Grants (`neondb_owner`)** | — | 86 relations in `public` + `meta` (85 tables + 1 view) | 0 | **PASS** |
| **Migration History (`meta.schema_migrations`)** | 48 rows (through `048`) | 48 rows (through `048`) | 0 (`049`–`056` not executed) | **PASS** |

---

## 3. Financial Reconciliation & Preserved ₹300 Discrepancy

| Metric (`public.bookings`) | Source | Destination | Status |
|---|---|---|---|
| **Row Count** | 49 | 49 | **PASS** |
| **`SUM(total_amount)`** | ₹67800.00 | ₹67800.00 | **PASS** |
| **`SUM(paid_amount)`** | ₹0.00 | ₹0.00 | **PASS** |
| **`SUM(due_amount)`** | ₹68100.00 | ₹68100.00 | **PASS** |

> [!IMPORTANT]
> The existing **₹300 discrepancy** (`SUM(total_amount)` = ₹67,800.00, `SUM(paid_amount)` = ₹0.00, `SUM(due_amount)` = ₹68,100.00) is faithfully preserved in the clone and was **not** silently modified. It remains flagged for separate financial investigation.

---

## 4. Full 94-Table Row Count & Deterministic MD5 Checksum Matrix

Digest formula: `COALESCE(md5(string_agg(row_to_json(t)::text, '|' ORDER BY <pk_or_row>)), md5('__EMPTY__'))`

| # | Table | Source Rows | Dest Rows | Source MD5 | Dest MD5 | Result |
|---|---|---:|---:|---|---|---|
| 1 | `meta.schema_migrations` | 48 | 48 | `417715c4bc614a2220815c980aed26be` | `417715c4bc614a2220815c980aed26be` | **PASS** |
| 2 | `neon_auth.account` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 3 | `neon_auth.invitation` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 4 | `neon_auth.jwks` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 5 | `neon_auth.member` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 6 | `neon_auth.organization` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 7 | `neon_auth.project_config` | 1 | 1 | `4716c62f5dc2701bf53d223a6ba54357` | `4716c62f5dc2701bf53d223a6ba54357` | **PASS** |
| 8 | `neon_auth.session` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 9 | `neon_auth.user` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 10 | `neon_auth.verification` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 11 | `public.addon_service_applicability` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 12 | `public.addons` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 13 | `public.admin_push_config` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 14 | `public.admin_push_subscriptions` | 2 | 2 | `63da55b509a20607ef97983d961bb19c` | `63da55b509a20607ef97983d961bb19c` | **PASS** |
| 15 | `public.admin_security_events` | 73 | 73 | `56c030d1f8ad2d45730a2e2faadad7c4` | `56c030d1f8ad2d45730a2e2faadad7c4` | **PASS** |
| 16 | `public.admin_trusted_devices` | 7 | 7 | `33d078d48260b45eb8d7266ce216b2b9` | `33d078d48260b45eb8d7266ce216b2b9` | **PASS** |
| 17 | `public.admin_users` | 1 | 1 | `ed00142a34d27c6ca5bcc2266abe3769` | `ed00142a34d27c6ca5bcc2266abe3769` | **PASS** |
| 18 | `public.app_settings` | 1 | 1 | `7431691608ce39e3c54d7f6466add7df` | `7431691608ce39e3c54d7f6466add7df` | **PASS** |
| 19 | `public.audit_logs` | 132 | 132 | `13fbb0c4bc732d2fc7b8b0de2f94ac37` | `13fbb0c4bc732d2fc7b8b0de2f94ac37` | **PASS** |
| 20 | `public.auth_sessions` | 71 | 71 | `c415915904c8e0df08d67f7c98f66f80` | `c415915904c8e0df08d67f7c98f66f80` | **PASS** |
| 21 | `public.booking_addons` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 22 | `public.booking_consumables` | 88 | 88 | `0aaee5f27d5b4f9d364e5a44e1b04dc4` | `0aaee5f27d5b4f9d364e5a44e1b04dc4` | **PASS** |
| 23 | `public.bookings` | 49 | 49 | `f12f2631d86198d882007570666131c0` | `f12f2631d86198d882007570666131c0` | **PASS** |
| 24 | `public.business_units` | 1 | 1 | `5afef1c2256d23bff0e2fd5bc5206ddb` | `5afef1c2256d23bff0e2fd5bc5206ddb` | **PASS** |
| 25 | `public.cities` | 1 | 1 | `a8ceee544380f7f481460f62155809e0` | `a8ceee544380f7f481460f62155809e0` | **PASS** |
| 26 | `public.customer_packages` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 27 | `public.customers` | 58 | 58 | `ccdb5fa64163f7f033f63f9dc681eeef` | `ccdb5fa64163f7f033f63f9dc681eeef` | **PASS** |
| 28 | `public.dcc_daily_jobs` | 782 | 782 | `4e5fe5064dd0ce8eb2f43fb4317d33bc` | `4e5fe5064dd0ce8eb2f43fb4317d33bc` | **PASS** |
| 29 | `public.document_sequences` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 30 | `public.entitlement_accounts` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 31 | `public.entitlement_ledger` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 32 | `public.entity_marketing_tags` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 33 | `public.holiday_blackouts` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 34 | `public.homepage_settings` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 35 | `public.hybrid_membership_components` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 36 | `public.hybrid_membership_events` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 37 | `public.hybrid_membership_renewal_components` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 38 | `public.hybrid_membership_renewals` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 39 | `public.hybrid_memberships` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 40 | `public.hybrid_packages` | 2 | 2 | `eefaff84a69d8abb77b8b6527f4b20c7` | `eefaff84a69d8abb77b8b6527f4b20c7` | **PASS** |
| 41 | `public.job_applications` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 42 | `public.legacy_service_mapping` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 43 | `public.marketing_tags` | 7 | 7 | `636f2c93b6738c048be2384e2806dec6` | `636f2c93b6738c048be2384e2806dec6` | **PASS** |
| 44 | `public.media_assets` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 45 | `public.package_addons` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 46 | `public.package_benefits` | 1 | 1 | `886eb43986a9d4437457f6a1ad865ee9` | `886eb43986a9d4437457f6a1ad865ee9` | **PASS** |
| 47 | `public.package_items` | 8 | 8 | `5c11c4027ebdcbbdc2ba51c0e4bb87ad` | `5c11c4027ebdcbbdc2ba51c0e4bb87ad` | **PASS** |
| 48 | `public.package_pricing_rules` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 49 | `public.package_redemption_logs` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 50 | `public.packages` | 6 | 6 | `b699d9545334db62a693239a178d3ec9` | `b699d9545334db62a693239a178d3ec9` | **PASS** |
| 51 | `public.payment_allocations` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 52 | `public.payment_correction_events` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 53 | `public.payment_verification_events` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 54 | `public.payments` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 55 | `public.purchase_snapshots` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 56 | `public.receiving_accounts` | 3 | 3 | `77c3be81d92bfa6510396b90c191ace7` | `77c3be81d92bfa6510396b90c191ace7` | **PASS** |
| 57 | `public.route_stops` | 44 | 44 | `890ff4a0853f6b41de63108d03fe51e6` | `890ff4a0853f6b41de63108d03fe51e6` | **PASS** |
| 58 | `public.route_temp_assignments` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 59 | `public.routes` | 2 | 2 | `9cc2bacd2c4416b93bf2d114f7399836` | `9cc2bacd2c4416b93bf2d114f7399836` | **PASS** |
| 60 | `public.service_categories` | 6 | 6 | `722aaca08b104d8c797a77554b30d3cc` | `722aaca08b104d8c797a77554b30d3cc` | **PASS** |
| 61 | `public.service_executions` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 62 | `public.service_frequencies` | 7 | 7 | `7226db2a75365f90489d49f25c7f5b26` | `7226db2a75365f90489d49f25c7f5b26` | **PASS** |
| 63 | `public.service_job_addons` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 64 | `public.service_jobs` | 9 | 9 | `cf520dc544b3f5760fcf4a6081a012bf` | `cf520dc544b3f5760fcf4a6081a012bf` | **PASS** |
| 65 | `public.service_locations` | 68 | 68 | `7e72e4feae57956acbabb371fda70f61` | `7e72e4feae57956acbabb371fda70f61` | **PASS** |
| 66 | `public.service_logs` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 67 | `public.service_versions` | 2 | 2 | `5a404dd6ebe8b4e2096df68ddb3a7820` | `5a404dd6ebe8b4e2096df68ddb3a7820` | **PASS** |
| 68 | `public.services` | 7 | 7 | `c101e5245af98870f7a9b267d27efbf0` | `c101e5245af98870f7a9b267d27efbf0` | **PASS** |
| 69 | `public.solar_installations` | 4 | 4 | `17d4e06c9554f742d894f66ca0a2a71b` | `17d4e06c9554f742d894f66ca0a2a71b` | **PASS** |
| 70 | `public.solar_pricing_tiers` | 3 | 3 | `f3fb9b7222fc7c7bf244cf8be37ab9e9` | `f3fb9b7222fc7c7bf244cf8be37ab9e9` | **PASS** |
| 71 | `public.solar_verifications` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 72 | `public.staff` | 4 | 4 | `7aceb64b2ec2a60d39de564616694f85` | `7aceb64b2ec2a60d39de564616694f85` | **PASS** |
| 73 | `public.staff_assignments` | 19 | 19 | `1673972ff131bee39540dd0ef952c45e` | `1673972ff131bee39540dd0ef952c45e` | **PASS** |
| 74 | `public.staff_attendance_locations` | 2 | 2 | `64d427e23790314eb1f5123b6a226ce7` | `64d427e23790314eb1f5123b6a226ce7` | **PASS** |
| 75 | `public.staff_attendance_logs` | 4 | 4 | `5231e8f592a6e63cf6b1e5cd14981993` | `5231e8f592a6e63cf6b1e5cd14981993` | **PASS** |
| 76 | `public.staff_auth` | 4 | 4 | `1618af4eb9360e3d5ae57a70e5fb5a91` | `1618af4eb9360e3d5ae57a70e5fb5a91` | **PASS** |
| 77 | `public.staff_capability_overrides` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 78 | `public.staff_designations` | 7 | 7 | `8e52f7f9654f6caec46048359fa318b9` | `8e52f7f9654f6caec46048359fa318b9` | **PASS** |
| 79 | `public.staff_location_pings` | 8 | 8 | `1ea589de0f1982b312a43186fadf2a4d` | `1ea589de0f1982b312a43186fadf2a4d` | **PASS** |
| 80 | `public.staff_locations` | 886 | 886 | `ae5a93ab1800181fe2a583f3b7ebb757` | `ae5a93ab1800181fe2a583f3b7ebb757` | **PASS** |
| 81 | `public.staff_route_sequences` | 6 | 6 | `3f650ec337770c0fc588e61de7b63c43` | `3f650ec337770c0fc588e61de7b63c43` | **PASS** |
| 82 | `public.staff_service_capabilities` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 83 | `public.staff_stoppages` | 127 | 127 | `cad4bfc43349a5a55d964b6e082285a2` | `cad4bfc43349a5a55d964b6e082285a2` | **PASS** |
| 84 | `public.staff_tracking_current` | 4 | 4 | `680830e200ed2ecd5306c58c5bb30470` | `680830e200ed2ecd5306c58c5bb30470` | **PASS** |
| 85 | `public.staff_tracking_events` | 29 | 29 | `7dee04ba2221613018861f9718782848` | `7dee04ba2221613018861f9718782848` | **PASS** |
| 86 | `public.staff_type_addon_capabilities` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 87 | `public.staff_type_service_capabilities` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 88 | `public.staff_types` | 3 | 3 | `94fae7f7a422d61fa2e85ef0f8d57d18` | `94fae7f7a422d61fa2e85ef0f8d57d18` | **PASS** |
| 89 | `public.subscription_vehicles` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 90 | `public.subscriptions` | 19 | 19 | `df2810ac78f8cc9add7e0769dd6be2e9` | `df2810ac78f8cc9add7e0769dd6be2e9` | **PASS** |
| 91 | `public.user_business_unit_access` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
| 92 | `public.vehicle_segments` | 2 | 2 | `cb5dea933d96ac53f6ff91e9cd9cebbd` | `cb5dea933d96ac53f6ff91e9cd9cebbd` | **PASS** |
| 93 | `public.vehicles` | 59 | 59 | `7928086980c19315f9ddec8908b5b0c2` | `7928086980c19315f9ddec8908b5b0c2` | **PASS** |
| 94 | `public.zones` | 0 | 0 | `d75e58d9cb64f8c5ff176753dbe67c52` | `d75e58d9cb64f8c5ff176753dbe67c52` | **PASS** |
