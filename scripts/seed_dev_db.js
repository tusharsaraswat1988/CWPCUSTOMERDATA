'use strict';

/**
 * =========================================================================
 * CWP DATA APP — Deterministic Dummy Seed for Verified DB-DEV
 *
 * Strictly restricted to DB-DEV (ep-weathered-frost-bi6gwflo / neondb).
 * Creates clearly marked dummy/test records for:
 *   - Identity & Organization (BUs, Cities, Zones, Admin Roles, Staff, Customers)
 *   - Assets & Catalogue (5 & 5+ seater vehicles, Solar sites, Services, Published & Retired Packages, Add-ons)
 *   - DCC Renewal (Anchors 1, 28, 29, 30, 31, Leap-year fixture, Cycle 1..3, Auto-renew ON/OFF,
 *                  Pending, Unpaid/Partial/Paid, Failed/Retry, Controlled 26-credit entitlements)
 *   - Operations & Staff (Routes, Stops, Daily jobs in multiple states, Weekly-off, Closures)
 *   - Finance (Dummy BU GST policies, Receiving accounts, Invoices, Payments,
 *              Partial/Multiple allocations, Unallocated credit, Reversal fixtures)
 * =========================================================================
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

const { assertSafeTestDatabaseUrl } = require('../lib/testDbGuard');

function detUuid(tag) {
  const h = crypto.createHash('sha256').update(`cwp-dev-seed:${tag}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function hashTestPassword(pw) {
  const salt = 'cwp_test_salt_2026';
  const derived = crypto.scryptSync(pw.toString().trim(), salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

async function seedDevDb() {
  const unpooledUrl = String(process.env.DB_DEV_DATABASE_URL_UNPOOLED || '').trim();
  if (!unpooledUrl) throw new Error('BLOCKED: DB_DEV_DATABASE_URL_UNPOOLED is missing in .env');

  const verified = assertSafeTestDatabaseUrl(unpooledUrl, { unpooledUrl });
  if (!verified.host.includes('ep-weathered-frost-bi6gwflo')) {
    throw new Error(`BLOCKED: Host '${verified.host}' is not verified DB-DEV.`);
  }
  console.log(`[Seed DB-DEV] Verified target host: ${verified.host} (db: ${verified.databaseName})`);

  const client = new Client({
    connectionString: unpooledUrl,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 15000,
  });
  await client.connect();

  try {
    await client.query('BEGIN');

    // -------------------------------------------------------------------
    // 1. IDENTITY & ORGANIZATION
    // -------------------------------------------------------------------
    const buNorthId = detUuid('bu:north');
    const buSouthId = detUuid('bu:south');
    await client.query(`
      INSERT INTO public.business_units (id, code, name, city, state_name, state_code, legal_entity_name, gstin, receipt_prefix, is_active)
      VALUES
        ($1, 'TEST-BU-NORTH', '[TEST] CWP North Zone', 'Noida', 'Uttar Pradesh', '09', '[TEST] CWP Demo North Pvt Ltd', '09AAACT0000T1Z5', 'TSTN', true),
        ($2, 'TEST-BU-SOUTH', '[TEST] CWP South Zone', 'Gurugram', 'Haryana', '06', '[TEST] CWP Demo South Pvt Ltd', '06AAACT0000T1Z2', 'TSTS', true)
      ON CONFLICT (id) DO NOTHING
    `, [buNorthId, buSouthId]);

    const cityNoidaId = detUuid('city:noida');
    const cityGgnId = detUuid('city:gurugram');
    await client.query(`
      INSERT INTO public.cities (id, code, name, state, timezone, is_active, business_unit_id, state_name, state_code)
      VALUES
        ($1, 'TEST-NOIDA', '[TEST] Noida', 'Uttar Pradesh', 'Asia/Kolkata', true, $3, 'Uttar Pradesh', '09'),
        ($2, 'TEST-GGN', '[TEST] Gurugram', 'Haryana', 'Asia/Kolkata', true, $4, 'Haryana', '06')
      ON CONFLICT (id) DO NOTHING
    `, [cityNoidaId, cityGgnId, buNorthId, buSouthId]);

    const zoneNoida62Id = detUuid('zone:noida62');
    const zoneNoida137Id = detUuid('zone:noida137');
    const zoneGgnDlfId = detUuid('zone:ggndlf');
    await client.query(`
      INSERT INTO public.zones (id, city_id, code, name, is_active)
      VALUES
        ($1, $4, 'Z-N62', '[TEST] Sector 62', true),
        ($2, $4, 'Z-N137', '[TEST] Sector 137', true),
        ($3, $5, 'Z-DLF4', '[TEST] DLF Phase 4', true)
      ON CONFLICT (id) DO NOTHING
    `, [zoneNoida62Id, zoneNoida137Id, zoneGgnDlfId, cityNoidaId, cityGgnId]);

    // Admin Users (D-17 canonical roles + explicit BU/City scope assignments)
    const testPwHash = hashTestPassword('TestAdmin@2026!');
    const adminSuperId = detUuid('admin:super');
    const adminBuId = detUuid('admin:admin');
    const adminOpsId = detUuid('admin:ops');
    const adminFinId = detUuid('admin:fin');
    await client.query(`
      INSERT INTO public.admin_users (id, username, phone, password_hash, role, is_active)
      VALUES
        ($1, 'test_superadmin', '9000000001', $5, 'superadmin', true),
        ($2, 'test_admin', '9000000002', $5, 'business_unit_admin', true),
        ($3, 'test_ops_mgr', '9000000003', $5, 'city_manager', true),
        ($4, 'test_finance', '9000000004', $5, 'finance_admin', true)
      ON CONFLICT (id) DO NOTHING
    `, [adminSuperId, adminBuId, adminOpsId, adminFinId, testPwHash]);

    await client.query(`
      INSERT INTO public.user_business_unit_access (id, admin_user_id, business_unit_id, role_scope, is_active)
      VALUES
        ($1, $3, $5, 'operations_admin', true),
        ($2, $4, $5, 'finance_admin', true)
      ON CONFLICT (admin_user_id, business_unit_id) DO NOTHING
    `, [detUuid('bua:admin'), detUuid('bua:fin'), adminBuId, adminFinId, buNorthId]);

    await client.query(`
      INSERT INTO public.user_city_access (id, admin_user_id, city_id, is_active, granted_by)
      VALUES
        ($1, $2, $3, true, 'seed_dev_db')
      ON CONFLICT (admin_user_id, city_id) DO NOTHING
    `, [detUuid('ca:ops'), adminOpsId, cityNoidaId]);

    // Staff Designations & Types & Leave Types
    await client.query(`
      INSERT INTO public.staff_designations (id, name, hierarchy_level, is_supervisory, is_system_protected, is_active)
      VALUES
        ('cleaner', 'Cleaner', 1, false, true, true),
        ('detailer', 'Detailer', 2, false, true, true),
        ('solar_tech', 'Solar Technician', 2, false, true, true),
        ('supervisor', 'Supervisor', 5, true, true, true)
      ON CONFLICT (id) DO NOTHING
    `);

    await client.query(`
      INSERT INTO public.designations (id, code, name, role_key, is_active)
      VALUES
        ($1, 'CLEANER', 'Cleaner', 'cleaner', true),
        ($2, 'SUPERVISOR', 'Supervisor', 'supervisor', true)
      ON CONFLICT (id) DO NOTHING
    `, [detUuid('desig:cleaner'), detUuid('desig:supervisor')]);

    await client.query(`
      INSERT INTO public.leave_types (code, name, is_paid, annual_quota, is_active)
      VALUES
        ('CL', 'Casual Leave', true, 12, true),
        ('SL', 'Sick Leave', true, 8, true),
        ('LWP', 'Leave Without Pay', false, 0, true)
      ON CONFLICT (code) DO NOTHING
    `);

    // Staff: 1 Supervisor + 3 Cleaners
    const supId = detUuid('staff:sup1');
    const cleaner1Id = detUuid('staff:cleaner1');
    const cleaner2Id = detUuid('staff:cleaner2');
    const cleaner3Id = detUuid('staff:cleaner3');
    await client.query(`
      INSERT INTO public.staff (
        id, staff_code, name, phone, is_active, weekly_off, designation_id,
        can_dcc, can_car_wash, can_solar, can_detailing, status,
        business_unit_id, city_id, zone_id, employment_status, max_daily_jobs
      ) VALUES
        ($1, 'TST-SUP-01', '[TEST] Supervisor Vikram', '9100000001', true, 'Sunday', 'supervisor', true, true, true, true, 'Active', $5, $7, $9, 'active', 15),
        ($2, 'TST-CLN-01', '[TEST] Cleaner Ramesh', '9100000002', true, 'Sunday', 'cleaner', true, true, false, false, 'Active', $5, $7, $9, 'active', 12),
        ($3, 'TST-CLN-02', '[TEST] Cleaner Suresh', '9100000003', true, 'Tuesday', 'cleaner', true, false, true, false, 'Active', $5, $7, $10, 'active', 12),
        ($4, 'TST-CLN-03', '[TEST] Cleaner Mahesh', '9100000004', true, 'Wednesday', 'cleaner', true, true, false, true, 'Active', $6, $8, $11, 'active', 12)
      ON CONFLICT (id) DO NOTHING
    `, [supId, cleaner1Id, cleaner2Id, cleaner3Id, buNorthId, buSouthId, cityNoidaId, cityGgnId, zoneNoida62Id, zoneNoida137Id, zoneGgnDlfId]);

    // Customers (6 test customers)
    const custIds = Array.from({ length: 6 }, (_, i) => detUuid(`cust:${i + 1}`));
    await client.query(`
      INSERT INTO public.customers (id, customer_code, name, phone, is_active, business_unit_id, city_id, zone_id, notes)
      VALUES
        ($1, 'TST-C001', '[TEST] Aarav Sharma (Anchor 1)', '9200000001', true, $7, $9, $11, 'Dummy test customer - Anchor 1'),
        ($2, 'TST-C002', '[TEST] Priya Verma (Anchor 28)', '9200000002', true, $7, $9, $11, 'Dummy test customer - Anchor 28'),
        ($3, 'TST-C003', '[TEST] Rohan Mehta (Anchor 29)', '9200000003', true, $7, $9, $12, 'Dummy test customer - Anchor 29'),
        ($4, 'TST-C004', '[TEST] Sneha Kapoor (Anchor 30)', '9200000004', true, $7, $9, $12, 'Dummy test customer - Anchor 30'),
        ($5, 'TST-C005', '[TEST] Kabir Singh (Anchor 31 & Leap)', '9200000005', true, $8, $10, $13, 'Dummy test customer - Anchor 31 & Leap'),
        ($6, 'TST-C006', '[TEST] Ananya Iyer (Failed/Stop/Solar)', '9200000006', true, $8, $10, $13, 'Dummy test customer - Failed/Stop/Solar')
      ON CONFLICT (id) DO NOTHING
    `, [...custIds, buNorthId, buSouthId, cityNoidaId, cityGgnId, zoneNoida62Id, zoneNoida137Id, zoneGgnDlfId]);

    // Service Locations
    const locIds = custIds.map((_, i) => detUuid(`loc:${i + 1}`));
    for (let i = 0; i < custIds.length; i++) {
      const isSouth = i >= 4;
      await client.query(`
        INSERT INTO public.service_locations (id, customer_id, address_type, address_text, is_primary, is_active, location_name, city_id, zone_id)
        VALUES ($1, $2, 'home', $3, true, true, $4, $5, $6)
        ON CONFLICT (id) DO NOTHING
      `, [
        locIds[i],
        custIds[i],
        `[TEST] Tower ${i + 1}, Flat ${101 + i}, Test Society`,
        `Test Residence ${i + 1}`,
        isSouth ? cityGgnId : cityNoidaId,
        isSouth ? zoneGgnDlfId : (i < 2 ? zoneNoida62Id : zoneNoida137Id),
      ]);
    }

    // -------------------------------------------------------------------
    // 2. ASSETS & CATALOGUE
    // -------------------------------------------------------------------
    // Vehicles (multiple vehicles per customer, 5_seater & 5_plus_seater)
    const vehDefs = [
      { key: 'v1', custIdx: 0, reg: 'UP16TS0001', make: 'Maruti Swift', seater: '5_seater' },
      { key: 'v2', custIdx: 0, reg: 'UP16TS0002', make: 'Toyota Innova', seater: '5_plus_seater' },
      { key: 'v3', custIdx: 1, reg: 'UP16TS0003', make: 'Hyundai i20', seater: '5_seater' },
      { key: 'v4', custIdx: 2, reg: 'UP16TS0004', make: 'Kia Seltos', seater: '5_seater' },
      { key: 'v5', custIdx: 3, reg: 'UP16TS0005', make: 'Mahindra XUV700', seater: '5_plus_seater' },
      { key: 'v6', custIdx: 4, reg: 'HR26TS0006', make: 'Honda City', seater: '5_seater' },
      { key: 'v7', custIdx: 4, reg: 'HR26TS0007', make: 'MG Hector Plus', seater: '5_plus_seater' },
      { key: 'v8', custIdx: 5, reg: 'HR26TS0008', make: 'Tata Nexon', seater: '5_seater' },
    ];
    const vehIds = {};
    for (const v of vehDefs) {
      const id = detUuid(`veh:${v.key}`);
      vehIds[v.key] = id;
      await client.query(`
        INSERT INTO public.vehicles (id, customer_id, default_location_id, location_id, registration_no, brand_or_model, car_make, seater_type, vehicle_type, is_active)
        VALUES ($1, $2, $3, $3, $4, $5, $5, $6, 'car', true)
        ON CONFLICT (id) DO NOTHING
      `, [id, custIds[v.custIdx], locIds[v.custIdx], v.reg, v.make, v.seater]);
    }

    // Solar Sites
    await client.query(`
      INSERT INTO public.solar_installations (id, customer_id, location_id, panel_count, kw_load, notes, is_active)
      VALUES
        ($1, $3, $5, 12, 5.0, '[TEST] Rooftop 12-panel array', true),
        ($2, $4, $6, 24, 10.0, '[TEST] Commercial 24-panel array', true)
      ON CONFLICT (id) DO NOTHING
    `, [detUuid('solar:1'), detUuid('solar:2'), custIds[0], custIds[5], locIds[0], locIds[5]]);

    // Service Categories & Frequencies
    await client.query(`
      INSERT INTO public.service_categories (id, display_name, description, is_active)
      VALUES
        ('daily_cleaning', 'Daily Car Cleaning', 'Daily exterior/interior car cleaning', true),
        ('car_wash', 'Car Wash & Detailing', 'On-demand & scheduled car wash', true),
        ('solar', 'Solar Panel Cleaning', 'Solar array cleaning service', true)
      ON CONFLICT (id) DO NOTHING
    `);

    await client.query(`
      INSERT INTO public.service_frequencies (id, code, name, frequency_type, interval_value, interval_unit, is_active)
      VALUES
        ($1, 'DAILY', 'Daily', 'daily', 1, 'day', true),
        ($2, 'MONTHLY', 'Monthly', 'monthly', 1, 'month', true),
        ($3, 'ONE_TIME', 'One Time', 'one_time', 1, 'once', true)
      ON CONFLICT (id) DO NOTHING
    `, [detUuid('freq:daily'), detUuid('freq:monthly'), detUuid('freq:onetime')]);

    // Services & Versions
    const svcDccId = detUuid('svc:dcc');
    const svcWashId = detUuid('svc:wash');
    const svcSolarId = detUuid('svc:solar');
    await client.query(`
      INSERT INTO public.services (id, service_code, name, service_category_id, category, price_5_seater, price_5_plus_seater, status, is_active, asset_type, duration_minutes)
      VALUES
        ($1, 'SVC-DCC', '[TEST] Daily Car Cleaning', 'daily_cleaning', 'daily_cleaning', 999, 1299, 'active', true, 'vehicle', 20),
        ($2, 'SVC-WASH', '[TEST] Foam Car Wash', 'car_wash', 'car_wash', 499, 699, 'active', true, 'vehicle', 45),
        ($3, 'SVC-SOLAR', '[TEST] Solar Panel Wash', 'solar', 'solar', 0, 0, 'active', true, 'solar', 60)
      ON CONFLICT (id) DO NOTHING
    `, [svcDccId, svcWashId, svcSolarId]);

    // Packages: Published DCC, Retired DCC (v1 + retired pkg), Car Wash Package
    const pkgDccStdId = detUuid('pkg:dcc_std');
    const pkgDccRetiredId = detUuid('pkg:dcc_retired');
    const pkgWashId = detUuid('pkg:wash');
    await client.query(`
      INSERT INTO public.packages (id, package_code, name, main_service_id, validity_value, validity_unit, validity_days, price_5_seater, price_5_plus_seater, status, version, is_active)
      VALUES
        ($1, 'PKG-DCC-STD', '[TEST] DCC Monthly Standard', $4, 1, 'months', 30, 1200, 1500, 'active', 2, true),
        ($2, 'PKG-DCC-OLD', '[TEST] DCC Legacy Retired Plan', $4, 1, 'months', 30, 1000, 1300, 'retired', 1, false),
        ($3, 'PKG-WASH-4X', '[TEST] Monthly 4x Foam Wash', $5, 1, 'months', 30, 1600, 2200, 'active', 1, true)
      ON CONFLICT (id) DO NOTHING
    `, [pkgDccStdId, pkgDccRetiredId, pkgWashId, svcDccId, svcWashId]);

    const pvDccV1RetId = detUuid('pv:dcc_std_v1');
    const pvDccV2PubId = detUuid('pv:dcc_std_v2');
    const pvDccOldRetId = detUuid('pv:dcc_old_v1');
    const pvWashV1PubId = detUuid('pv:wash_v1');
    await client.query(`
      INSERT INTO public.package_versions (id, package_id, version_number, status, all_cities, validity_days, pricing_json, published_by)
      VALUES
        ($1, $5, 1, 'retired', true, 30, '{"5_seater": 1100, "5_plus_seater": 1400}'::jsonb, 'test_seed'),
        ($2, $5, 2, 'published', true, 30, '{"5_seater": 1200, "5_plus_seater": 1500}'::jsonb, 'test_seed'),
        ($3, $6, 1, 'retired', true, 30, '{"5_seater": 1000, "5_plus_seater": 1300}'::jsonb, 'test_seed'),
        ($4, $7, 1, 'published', true, 30, '{"5_seater": 1600, "5_plus_seater": 2200}'::jsonb, 'test_seed')
      ON CONFLICT (id) DO NOTHING
    `, [pvDccV1RetId, pvDccV2PubId, pvDccOldRetId, pvWashV1PubId, pkgDccStdId, pkgDccRetiredId, pkgWashId]);

    // Add-ons
    const addonVacId = detUuid('addon:vac');
    const addonShineId = detUuid('addon:shine');
    await client.query(`
      INSERT INTO public.addons (id, addon_code, name, default_price, price, status, is_active)
      VALUES
        ($1, 'ADDON-VAC', '[TEST] Deep Interior Vacuum', 250, 250, 'active', true),
        ($2, 'ADDON-SHINE', '[TEST] Tyre & Trim Dressing', 150, 150, 'active', true)
      ON CONFLICT (id) DO NOTHING
    `, [addonVacId, addonShineId]);

    await client.query(`
      INSERT INTO public.addon_versions (id, addon_id, version_number, status, all_cities, pricing_json, published_by)
      VALUES
        ($1, $3, 1, 'published', true, '{"price": 250}'::jsonb, 'test_seed'),
        ($2, $4, 1, 'published', true, '{"price": 150}'::jsonb, 'test_seed')
      ON CONFLICT (id) DO NOTHING
    `, [detUuid('av:vac_v1'), detUuid('av:shine_v1'), addonVacId, addonShineId]);

    // -------------------------------------------------------------------
    // 3. FINANCE CONFIG (DUMMY GST POLICIES & RECEIVING ACCOUNTS)
    // -------------------------------------------------------------------
    await client.query(`
      INSERT INTO public.gst_tax_policies (id, business_unit_id, service_code, tax_enabled, rate_pct, sac_code, tax_mode, rounding_mode, is_active, updated_by)
      VALUES
        ($1, $3, 'DCC', true, 18.00, '998533', 'exclusive', 'nearest_rupee', true, 'TEST_SEED_DUMMY_POLICY'),
        ($2, $4, 'DCC', true, 18.00, '998533', 'exclusive', 'nearest_rupee', true, 'TEST_SEED_DUMMY_POLICY')
      ON CONFLICT (id) DO NOTHING
    `, [detUuid('gst:north'), detUuid('gst:south'), buNorthId, buSouthId]);

    const raNorthUpiId = detUuid('ra:north_upi');
    const raSouthBankId = detUuid('ra:south_bank');
    await client.query(`
      INSERT INTO public.receiving_accounts (id, business_unit_id, name, account_type, account_identifier, upi_id, is_default, is_active)
      VALUES
        ($1, $3, '[TEST] North UPI Account', 'upi', 'test-north@upi', 'test-north@upi', true, true),
        ($2, $4, '[TEST] South Bank Account', 'bank', 'TESTBANK0001234', null, true, true)
      ON CONFLICT (id) DO NOTHING
    `, [raNorthUpiId, raSouthBankId, buNorthId, buSouthId]);

    // -------------------------------------------------------------------
    // 4. DCC CONTRACTS, RENEWALS & ENTITLEMENTS
    // -------------------------------------------------------------------
    const contractSpecs = [
      // Anchor 1, Cycle 1, Active, Auto-renew ON, Paid
      { key: 'a1_c1', num: 'TST-DCC-A01-C1', custIdx: 0, vehKey: 'v1', bu: buNorthId, city: cityNoidaId, zone: zoneNoida62Id, pkg: pkgDccStdId, pv: pvDccV2PubId, staff: cleaner1Id, anchor: 1, cycle: 1, start: '2026-12-01', end: '2026-12-31', status: 'active', autoRenew: true, entStatus: 'active', consumed: 15, remaining: 11, expired: 0 },
      // Anchor 28, Cycle 2, Active, Auto-renew ON, Partially Paid
      { key: 'a28_c2', num: 'TST-DCC-A28-C2', custIdx: 1, vehKey: 'v3', bu: buNorthId, city: cityNoidaId, zone: zoneNoida62Id, pkg: pkgDccStdId, pv: pvDccV2PubId, staff: cleaner1Id, anchor: 28, cycle: 2, start: '2026-11-28', end: '2026-12-27', status: 'active', autoRenew: true, entStatus: 'active', consumed: 18, remaining: 8, expired: 0 },
      // Anchor 29, Cycle 1, Active, Auto-renew ON, Unpaid + Future renewal_pending child (Cycle 2)
      { key: 'a29_c1', num: 'TST-DCC-A29-C1', custIdx: 2, vehKey: 'v4', bu: buNorthId, city: cityNoidaId, zone: zoneNoida137Id, pkg: pkgDccStdId, pv: pvDccV2PubId, staff: cleaner2Id, anchor: 29, cycle: 1, start: '2026-11-29', end: '2026-12-28', status: 'active', autoRenew: true, entStatus: 'active', consumed: 20, remaining: 6, expired: 0 },
      // Anchor 30, Cycle 3, Active, Auto-renew STOPPED
      { key: 'a30_c3', num: 'TST-DCC-A30-C3', custIdx: 3, vehKey: 'v5', bu: buNorthId, city: cityNoidaId, zone: zoneNoida137Id, pkg: pkgDccStdId, pv: pvDccV2PubId, staff: cleaner2Id, anchor: 30, cycle: 3, start: '2026-11-30', end: '2026-12-29', status: 'active', autoRenew: false, entStatus: 'active', consumed: 10, remaining: 16, expired: 0, stopReason: 'Customer travelling in Jan' },
      // Anchor 31, Cycle 1, Active, Auto-renew ON
      { key: 'a31_c1', num: 'TST-DCC-A31-C1', custIdx: 4, vehKey: 'v6', bu: buSouthId, city: cityGgnId, zone: zoneGgnDlfId, pkg: pkgDccStdId, pv: pvDccV2PubId, staff: cleaner3Id, anchor: 31, cycle: 1, start: '2026-12-01', end: '2026-12-30', status: 'active', autoRenew: true, entStatus: 'active', consumed: 12, remaining: 14, expired: 0 },
      // Leap-year fixture (2024-02-29 Cycle 2, expired historical test fixture)
      { key: 'leap_c2', num: 'TST-DCC-LEAP-C2', custIdx: 4, vehKey: 'v7', bu: buSouthId, city: cityGgnId, zone: zoneGgnDlfId, pkg: pkgDccStdId, pv: pvDccV2PubId, staff: cleaner3Id, anchor: 31, cycle: 2, start: '2024-02-29', end: '2024-03-30', status: 'expired', autoRenew: false, entStatus: 'expired', consumed: 20, remaining: 0, expired: 6 },
      // Failed renewal fixture (active Cycle 1 on retired package)
      { key: 'fail_c1', num: 'TST-DCC-FAIL-C1', custIdx: 5, vehKey: 'v8', bu: buSouthId, city: cityGgnId, zone: zoneGgnDlfId, pkg: pkgDccRetiredId, pv: pvDccOldRetId, staff: cleaner3Id, anchor: 25, cycle: 1, start: '2026-11-25', end: '2026-12-24', status: 'active', autoRenew: true, entStatus: 'active', consumed: 26, remaining: 0, expired: 0, forceEntStatus: 'exhausted' },
    ];

    const cIds = {};
    const entIds = {};
    for (const s of contractSpecs) {
      const cId = detUuid(`contract:${s.key}`);
      const psId = detUuid(`ps:${s.key}`);
      const eaId = detUuid(`ea:${s.key}`);
      cIds[s.key] = cId;
      entIds[s.key] = eaId;

      await client.query(`
        INSERT INTO public.purchase_snapshots (
          id, sale_reference, customer_id, package_id, package_version, package_code, package_name,
          service_definitions, addon_definitions, quantities, frequencies, validity,
          base_price, discount_amount, final_price, terms
        ) VALUES ($1, $4, $2, $3, 1, $4, '[TEST] DCC Package', '[]'::jsonb, '[]'::jsonb, '{"dcc_daily":26}'::jsonb, '{"dcc":"daily"}'::jsonb, '{"days":30}'::jsonb, 1200, 0, 1200, '{"test":true}'::jsonb)
        ON CONFLICT (id) DO NOTHING
      `, [psId, custIds[s.custIdx], s.pkg, s.num]);

      await client.query(`
        INSERT INTO public.contracts (
          id, contract_number, contract_type, status, customer_id, asset_id, asset_type,
          business_unit_id, city_id, zone_id, service_id, package_id, catalogue_version_id,
          catalogue_version_number, commercial_snapshot, start_date, end_date, first_booking_date,
          purchase_snapshot_id, assigned_staff_id, anniversary_day, cycle_number, auto_renew,
          renewal_stopped_at, renewal_stopped_by, renewal_stop_reason, renewal_stop_source, effective_stop_date,
          created_by
        ) VALUES (
          $1, $2, 'dcc', $3, $4, $5, 'vehicle',
          $6, $7, $8, $9, $10, $11,
          2, '{"totalAmount":1200,"test":true}'::jsonb, $12::date, $13::date, $12::date,
          $14, $15, $16, $17, $18,
          $19, $20, $21, $22, $23,
          'test_seed'
        )
        ON CONFLICT (id) DO NOTHING
      `, [
        cId, s.num, s.status, custIds[s.custIdx], vehIds[s.vehKey],
        s.bu, s.city, s.zone, svcDccId, s.pkg, s.pv,
        s.start, s.end, psId, s.staff, s.anchor, s.cycle, s.autoRenew,
        s.stopReason ? new Date().toISOString() : null,
        s.stopReason ? 'test_admin' : null,
        s.stopReason || null,
        s.stopReason ? 'admin' : null,
        s.stopReason ? s.end : null,
      ]);

      await client.query(`
        INSERT INTO public.entitlement_accounts (
          id, purchase_snapshot_id, customer_id, vehicle_id, asset_id, service_id,
          entitlement_kind, purchased_qty, reserved_qty, consumed_qty, expired_qty,
          adjusted_qty, refunded_qty, remaining_qty, valid_from, valid_to, status,
          contract_id, cycle_number, business_unit_id, city_id
        ) VALUES (
          $1, $2, $3, $4, $4, $5,
          'dcc_daily', 26, 0, $6, $7,
          0, 0, $8, $9::date, $10::date, $11,
          $12, $13, $14, $15
        )
        ON CONFLICT (id) DO NOTHING
      `, [
        eaId, psId, custIds[s.custIdx], vehIds[s.vehKey], svcDccId,
        s.consumed, s.expired, s.remaining, s.start, s.end, s.forceEntStatus || s.entStatus,
        cId, s.cycle, s.bu, s.city,
      ]);
    }

    // Future renewal_pending child for Anchor 29 (Cycle 2)
    const a29ChildId = detUuid('contract:a29_c2_pending');
    await client.query(`
      INSERT INTO public.contracts (
        id, contract_number, contract_type, status, customer_id, asset_id, asset_type,
        business_unit_id, city_id, zone_id, service_id, package_id, catalogue_version_id,
        catalogue_version_number, commercial_snapshot, start_date, end_date, first_booking_date,
        parent_contract_id, assigned_staff_id, anniversary_day, cycle_number, auto_renew, created_by
      ) VALUES (
        $1, 'TST-DCC-A29-C2', 'dcc', 'renewal_pending', $2, $3, 'vehicle',
        $4, $5, $6, $7, $8, $9,
        2, '{"totalAmount":1200,"test":true}'::jsonb, '2026-12-29'::date, '2027-01-28'::date, '2026-12-29'::date,
        $10, $11, 29, 2, true, 'test_seed'
      )
      ON CONFLICT (id) DO NOTHING
    `, [a29ChildId, custIds[2], vehIds.v4, buNorthId, cityNoidaId, zoneNoida137Id, svcDccId, pkgDccStdId, pvDccV2PubId, cIds.a29_c1, cleaner2Id]);

    // -------------------------------------------------------------------
    // 5. INVOICES, PAYMENTS, ALLOCATIONS & RENEWAL RUNS
    // -------------------------------------------------------------------
    const invPaidId = detUuid('inv:paid');
    const invPartialId = detUuid('inv:partial');
    const invUnpaidId = detUuid('inv:unpaid');
    await client.query(`
      INSERT INTO public.billing_documents (
        id, document_number, financial_year, doc_type, billing_trigger, document_status,
        business_unit_id, numbering_scope_id, city_id, customer_id, contract_id,
        subtotal, discount_amount, taxable_value, cgst_amount, sgst_amount, igst_amount,
        total_amount, allocated_amount, outstanding_balance,
        issue_date, due_date, cycle_number, billing_cycle_start, billing_cycle_end, issued_by
      ) VALUES
        ($1, 'TST-INV-001', '2026-27', 'tax_invoice', 'periodic_contract', 'issued', $4, $4, $5, $6, $9, 1200, 0, 1200, 108, 108, 0, 1416, 1416, 0, '2026-12-01', '2026-12-01', 1, '2026-12-01', '2026-12-31', 'test_seed'),
        ($2, 'TST-INV-002', '2026-27', 'tax_invoice', 'advance', 'issued', $4, $4, $5, $7, $10, 1200, 0, 1200, 108, 108, 0, 1416, 700, 716, '2026-11-23', '2026-11-28', 2, '2026-11-28', '2026-12-27', 'test_seed'),
        ($3, 'TST-INV-003', '2026-27', 'tax_invoice', 'advance', 'issued', $4, $4, $5, $8, $11, 1200, 0, 1200, 108, 108, 0, 1416, 0, 1416, '2026-12-21', '2026-12-29', 2, '2026-12-29', '2027-01-28', 'test_seed')
      ON CONFLICT (id) DO NOTHING
    `, [invPaidId, invPartialId, invUnpaidId, buNorthId, cityNoidaId, custIds[0], custIds[1], custIds[2], cIds.a1_c1, cIds.a28_c2, a29ChildId]);

    // Renewal runs (1 invoice_generated, 1 failed)
    await client.query(`
      INSERT INTO public.contract_renewal_runs (
        id, parent_contract_id, child_contract_id, cycle_number, scheduled_for_date,
        billing_cycle_start, billing_cycle_end, invoice_id, status, notification_status, idempotency_key
      ) VALUES
        ($1, $2, $3, 2, '2026-12-21', '2026-12-29', '2027-01-28', $4, 'invoice_generated', 'not_required', 'seed:run:a29:c2')
      ON CONFLICT (id) DO NOTHING
    `, [detUuid('rr:a29_c2'), cIds.a29_c1, a29ChildId, invUnpaidId]);

    await client.query(`
      INSERT INTO public.contract_renewal_runs (
        id, parent_contract_id, cycle_number, scheduled_for_date,
        billing_cycle_start, billing_cycle_end, status, failure_code, failure_message, retry_count, last_attempt_at, idempotency_key
      ) VALUES
        ($1, $2, 2, '2026-12-20', '2026-12-25', '2027-01-24', 'failed', 'PACKAGE_RETIRED', '[TEST] Package PKG-DCC-OLD is retired and requires replacement mapping.', 1, CURRENT_TIMESTAMP, 'seed:run:fail:c2')
      ON CONFLICT (id) DO NOTHING
    `, [detUuid('rr:fail_c2'), cIds.fail_c1]);

    // Payments: Full, Partial + Unallocated Credit, Reversal Fixture
    const payFullId = detUuid('pay:full');
    const payPartialCreditId = detUuid('pay:partial_credit');
    const payRevId = detUuid('pay:rev_fixture');
    await client.query(`
      INSERT INTO public.payments (id, business_unit_id, receipt_number, customer_id, amount, payment_mode, receiving_account_id, payment_date, verification_status, recorded_by)
      VALUES
        ($1, $4, 'TST-RCPT-001', $5, 1416.00, 'upi', $7, '2026-12-01', 'confirmed', 'test_finance'),
        ($2, $4, 'TST-RCPT-002', $6, 1000.00, 'upi', $7, '2026-11-29', 'confirmed', 'test_finance'),
        ($3, $4, 'TST-RCPT-003', $6, 500.00, 'cash', $7, '2026-12-05', 'confirmed', 'test_finance')
      ON CONFLICT (id) DO NOTHING
    `, [payFullId, payPartialCreditId, payRevId, buNorthId, custIds[0], custIds[1], raNorthUpiId]);

    // Allocations (including 1 reversed allocation fixture)
    await client.query(`
      INSERT INTO public.payment_allocations (id, payment_id, invoice_id, contract_id, allocated_amount, status, allocated_by, reversed_by, reversed_at, reversal_reason)
      VALUES
        ($1, $4, $7, $9, 1416.00, 'active', 'test_finance', NULL, NULL, NULL),
        ($2, $5, $8, $10, 700.00, 'active', 'test_finance', NULL, NULL, NULL),
        ($3, $6, $8, $10, 200.00, 'reversed', 'test_finance', 'test_superadmin', CURRENT_TIMESTAMP, '[TEST] Reversal fixture')
      ON CONFLICT (id) DO NOTHING
    `, [detUuid('pa:1'), detUuid('pa:2'), detUuid('pa:3'), payFullId, payPartialCreditId, payRevId, invPaidId, invPartialId, cIds.a1_c1, cIds.a28_c2]);

    // -------------------------------------------------------------------
    // 6. OPERATIONS & STAFF (ROUTES, STOPS, JOBS, CLOSURES)
    // -------------------------------------------------------------------
    await client.query(`
      INSERT INTO public.operating_hours (id, business_unit_id, open_time, close_time, slot_step_minutes, hourly_capacity, weekly_off_days, timezone, is_active)
      VALUES
        ($1, $3, '06:00', '20:00', 30, 8, '{0}'::integer[], 'Asia/Kolkata', true),
        ($2, $4, '06:00', '20:00', 30, 8, '{0}'::integer[], 'Asia/Kolkata', true)
      ON CONFLICT (id) DO NOTHING
    `, [detUuid('oh:north'), detUuid('oh:south'), buNorthId, buSouthId]);

    await client.query(`
      INSERT INTO public.operational_closures (id, business_unit_id, start_date, end_date, closure_policy, closure_name, closure_type, status, reason, created_by)
      VALUES
        ($1, $2, '2026-12-25', '2026-12-25', 'exclude', '[TEST] Holiday Closure', 'holiday', 'active', '[TEST] Scheduled holiday closure fixture', 'test_ops_mgr')
      ON CONFLICT (id) DO NOTHING
    `, [detUuid('closure:1'), buNorthId]);

    const routeNorthId = detUuid('route:north1');
    const routeSouthId = detUuid('route:south1');
    await client.query(`
      INSERT INTO public.routes (id, route_code, route_name, name, status, assigned_staff_id, staff_id, is_active, business_unit_id, city_id, zone_id)
      VALUES
        ($1, 'TST-RT-N1', '[TEST] Noida Sec 62 Morning', '[TEST] Noida Sec 62 Morning', 'active', $3, $3, true, $5, $7, $9),
        ($2, 'TST-RT-S1', '[TEST] Gurugram DLF4 Morning', '[TEST] Gurugram DLF4 Morning', 'active', $4, $4, true, $6, $8, $10)
      ON CONFLICT (id) DO NOTHING
    `, [routeNorthId, routeSouthId, cleaner1Id, cleaner3Id, buNorthId, buSouthId, cityNoidaId, cityGgnId, zoneNoida62Id, zoneGgnDlfId]);

    const rs1Id = detUuid('rs:1');
    const rs2Id = detUuid('rs:2');
    const rs3Id = detUuid('rs:3');
    await client.query(`
      INSERT INTO public.route_stops (id, route_id, vehicle_id, customer_id, location_id, sequence_order, is_active)
      VALUES
        ($1, $4, $6, $9, $12, 1, true),
        ($2, $4, $7, $10, $13, 2, true),
        ($3, $5, $8, $11, $14, 1, true)
      ON CONFLICT (id) DO NOTHING
    `, [rs1Id, rs2Id, rs3Id, routeNorthId, routeSouthId, vehIds.v1, vehIds.v3, vehIds.v6, custIds[0], custIds[1], custIds[4], locIds[0], locIds[1], locIds[4]]);

    // Daily Jobs in completed, missed, car_not_available, auto_generated states
    await client.query(`
      INSERT INTO public.dcc_daily_jobs (
        id, job_date, route_id, route_stop_id, vehicle_id, customer_id, location_id,
        assigned_staff_id, actual_staff_id, frequency, status, contract_id, entitlement_account_id, notes
      ) VALUES
        ($1, '2026-12-20', $5, $7, $9, $12, $15, $18, $18, 'daily', 'completed', $21, $24, '[TEST] Completed job'),
        ($2, '2026-12-20', $5, $8, $10, $13, $16, $18, NULL, 'daily', 'missed', $22, $25, '[TEST] Missed job'),
        ($3, '2026-12-20', $6, $20, $11, $14, $17, $19, $19, 'daily', 'car_not_available', $23, $26, '[TEST] Car not available'),
        ($4, '2026-12-21', $5, $7, $9, $12, $15, $18, NULL, 'daily', 'auto_generated', $21, $24, '[TEST] Pending today job')
      ON CONFLICT (id) DO NOTHING
    `, [
      detUuid('job:1'), detUuid('job:2'), detUuid('job:3'), detUuid('job:4'),
      routeNorthId, routeSouthId, rs1Id, rs2Id,
      vehIds.v1, vehIds.v3, vehIds.v6,
      custIds[0], custIds[1], custIds[4],
      locIds[0], locIds[1], locIds[4],
      cleaner1Id, cleaner3Id, rs3Id,
      cIds.a1_c1, cIds.a28_c2, cIds.a31_c1,
      entIds.a1_c1, entIds.a28_c2, entIds.a31_c1,
    ]);

    await client.query('COMMIT');
    console.log('[Seed DB-DEV] Deterministic dummy seed committed successfully.');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  seedDevDb()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Seed DB-DEV] FAILED:', err.message);
      process.exit(1);
    });
}

module.exports = { seedDevDb };
