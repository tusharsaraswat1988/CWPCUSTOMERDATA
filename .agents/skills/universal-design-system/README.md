# Quarantined Legacy `appState` / `admin-v2` Tests (B7-A Test Decoupling)

These 15 test files were moved from `tests/` to `tests/legacy_quarantine/` during B7-A test decoupling (without deletion). None are part of `package.json` `npm test`.

| File | Justification | Active Replacement |
|---|---|---|
| `test_admin_security_basic_01_qa.js` | Targets retired `public/admin-v2/` & `public/js/app.js` static/in-memory auth | `tests/test_phase1f_auth_security.js`, `tests/test_b7_a_v1_api_migration.js` |
| `test_admin_v2_phase0_phase1_qa.js` | Targets retired `public/admin-v2/` Phase 0/1 scaffolding | `tests/test_phase8_react_admin.js`, `tests/test_b6_browser_e2e.js` |
| `test_bookings_migration_qa.js` | Targets `admin-v2` bookings migration against `local_data.json` | `tests/test_phase4_booking_calendar_slots.js`, `tests/test_b7_a_v1_api_migration.js` |
| `test_clean_reports_migration_qa.js` | Targets `admin-v2` clean reports migration | `tests/test_daily_clean_reports_backend.js`, `tests/test_b5_c_dcc_entitlements.js` |
| `test_customer_migration_qa.js` | Targets `admin-v2` customer module migration | `tests/test_customer_crud_pg_rbac.js`, `tests/test_phase2_pg_integration.js` |
| `test_dashboard_audit_remediation_qa.js` | Targets `admin-v2` dashboard audit | `tests/test_phase10_stage10_1_command_centre.js` |
| `test_dashboard_migration_qa.js` | Targets `admin-v2` executive dashboard migration | `tests/test_phase10_stage10_1_command_centre.js` |
| `test_leads_migration_qa.js` | Targets `admin-v2` leads module migration | `tests/test_phase2_pg_integration.js`, `tests/test_leads_convert_catalog_qa.js` |
| `test_other_cleaning_status_migration_qa.js` | Targets `admin-v2` other cleaning status migration | `tests/test_b6_b_solar_contracts_visits.js` |
| `test_realtime_activity_alerts_qa.js` | Targets `admin-v2` DOM activity alerts | `tests/test_phase2_org_notifications_qa.js` |
| `test_staff_migration_qa.js` | Targets `admin-v2` staff management migration | `tests/test_phase7_workforce_payroll.js`, `tests/test_b6_c_staff_rules_workforce.js` |
| `test_track_staff_migration_qa.js` | Targets `admin-v2` track staff migration | `tests/test_phase7_workforce_payroll.js` |
| `test_staff_pin_reveal_qa.js` | Asserts plaintext `displayPin` in `local_data.json` (eliminated in Phase 1F) | `tests/test_phase1f_auth_security.js` |
| `test_unassigned_customer_flow.js` | Asserts `appState.customers` unassigned flow in `local_data.json` | `tests/test_dcc_route_booking_sync_qa.js` |
| `test_staff_crud_browser_e2e.js` | Forces `NEON_DATABASE_URL=''` to test no-DB `local_data.json` mode | `tests/test_customer_crud_browser_e2e.js`, `tests/test_b6_browser_e2e.js` |
| `test_daily_clean_local_completion_qa.js` | Asserts retired `done-active` HTML in legacy staff feed | `tests/test_b5_c_dcc_entitlements.js`, `tests/test_phase9_staff_pwa.js` |
| `test_daily_clean_sequence_qa.js` | Tests retired `saveStaffSequence` action & `401` vs D-17 `403` | `tests/test_b7_a_v1_api_migration.js`, `tests/test_dcc_route_booking_sync_qa.js` |
| `test_delete_customer_staff_qa.js` | Asserts retired `"Delete Staff"` button in legacy `index.html` | `tests/test_customer_crud_pg_rbac.js`, `tests/test_phase7_workforce_payroll.js` |
| `test_session_persistence_and_audit_qa.js` | Tests legacy in-memory `revokeAdminSession` + `appState.adminSessions` | `tests/test_phase1f_auth_security.js`, `tests/test_b7_a_v1_api_migration.js` |
