'use strict';

const crypto = require('crypto');
const { Client } = require('pg');

const DEFAULT_TEST_DB = 'cwp_customer_test_db';

function hashPasswordScryptLocal(password, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(String(password).trim(), s, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt:${s}:${derivedKey.toString('hex')}`;
}

function buildTestDbUrl(dbName = DEFAULT_TEST_DB) {
  const host = process.env.TEST_PG_HOST || 'localhost';
  const port = process.env.TEST_PG_PORT || '5432';
  const user = process.env.TEST_PG_USER || 'postgres';
  const pass = process.env.TEST_PG_PASSWORD || 'postgres';
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}/${dbName}`;
}

function applyIsolatedPgEnv(dbUrl) {
  process.env.NODE_ENV = 'test';
  process.env.FORCE_NEON_IN_TEST = 'true';
  process.env.DATABASE_URL = dbUrl;
  process.env.DATABASE_URL_UNPOOLED = dbUrl;
  process.env.DIRECT_URL = dbUrl;
  process.env.EXPECTED_DB_NAME = DEFAULT_TEST_DB;
  process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'SuperTest@123';
}

async function recreateIsolatedTestDatabase(dbName = DEFAULT_TEST_DB) {
  const adminUrl = buildTestDbUrl('postgres');
  const targetUrl = buildTestDbUrl(dbName);
  const adminClient = new Client({ connectionString: adminUrl, ssl: false });
  await adminClient.connect();
  try {
    await adminClient.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
      [dbName]
    );
    await adminClient.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await adminClient.query(`CREATE DATABASE ${dbName}`);
  } finally {
    await adminClient.end();
  }

  // Provision lightweight compatibility stubs for legacy pre-033 tables referenced by migration 047
  // (historical migrations 002-032 were archived; stubs allow 001-058 to execute cleanly on a blank DB
  // without altering migration 047 checksums).
  const stubClient = new Client({ connectionString: targetUrl, ssl: false });
  await stubClient.connect();
  try {
    await stubClient.query(`
      CREATE TABLE IF NOT EXISTS public.subscriptions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        service_category_id VARCHAR(64) NULL,
        status VARCHAR(30) NULL,
        deleted_at TIMESTAMPTZ NULL
      );
      CREATE TABLE IF NOT EXISTS public.subscription_vehicles (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        subscription_id UUID NOT NULL,
        vehicle_id UUID NOT NULL
      );
    `);
  } finally {
    await stubClient.end();
  }

  applyIsolatedPgEnv(targetUrl);

  const { runMigration } = require('../../migrations/migrate');
  const migEnv = {
    ...process.env,
    NODE_ENV: 'development',
    DATABASE_URL: targetUrl,
    DATABASE_URL_UNPOOLED: targetUrl,
    DIRECT_URL: targetUrl,
    EXPECTED_DB_NAME: dbName
  };
  try {
    await runMigration({ env: migEnv, source: 'isolated-customer-test' });
  } catch (err) {
    // Migration 057 expects legacy dormant prod columns on 052 tables when running on a blank DB.
    if (err && err.code === '42703') {
      const reconClient = new Client({ connectionString: targetUrl, ssl: false });
      await reconClient.connect();
      try {
        await reconClient.query(`
          ALTER TABLE public.service_versions
            ADD COLUMN IF NOT EXISTS version INTEGER NULL,
            ADD COLUMN IF NOT EXISTS snapshot JSONB NULL;
          ALTER TABLE public.purchase_snapshots
            ADD COLUMN IF NOT EXISTS package_code VARCHAR(80) NULL,
            ADD COLUMN IF NOT EXISTS package_name VARCHAR(150) NULL;
          ALTER TABLE public.entitlement_accounts
            ADD COLUMN IF NOT EXISTS entitlement_kind VARCHAR(30) NULL DEFAULT 'wash';
          ALTER TABLE public.entitlement_ledger
            ADD COLUMN IF NOT EXISTS entry_type VARCHAR(30) NULL;
        `);
      } finally {
        await reconClient.end();
      }
      await runMigration({ env: migEnv, source: 'isolated-customer-test-pass2' });
    } else {
      throw err;
    }
  }

  return targetUrl;
}

async function seedCustomerTestFixtures(dbUrl) {
  const client = new Client({ connectionString: dbUrl, ssl: false });
  await client.connect();
  try {
    await client.query('BEGIN');

    // 1. Business Units (BU-A & BU-B)
    const buARes = await client.query(
      `INSERT INTO public.business_units (code, name, city, state_name, state_code, legal_entity_name, is_active)
       VALUES ('BU_NORTH', 'Varanasi North Ops', 'Varanasi', 'Uttar Pradesh', '09', 'CWP North Operations LLP', TRUE)
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, city = EXCLUDED.city, state_name = EXCLUDED.state_name, legal_entity_name = EXCLUDED.legal_entity_name, is_active = TRUE
       RETURNING *`
    );
    const buA = buARes.rows[0];

    const buBRes = await client.query(
      `INSERT INTO public.business_units (code, name, city, state_name, state_code, legal_entity_name, is_active)
       VALUES ('BU_SOUTH', 'Prayagraj South Ops', 'Prayagraj', 'Uttar Pradesh', '09', 'CWP South Operations LLP', TRUE)
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, city = EXCLUDED.city, state_name = EXCLUDED.state_name, legal_entity_name = EXCLUDED.legal_entity_name, is_active = TRUE
       RETURNING *`
    );
    const buB = buBRes.rows[0];

    // 2. Cities (A1, A2 under BU-A; B1 under BU-B)
    const cityA1Res = await client.query(
      `INSERT INTO public.cities (business_unit_id, code, name, is_active)
       VALUES ($1, 'VNS', 'Varanasi', TRUE)
       ON CONFLICT (code) DO UPDATE SET business_unit_id = EXCLUDED.business_unit_id, name = EXCLUDED.name
       RETURNING *`,
      [buA.id]
    );
    const cityA1 = cityA1Res.rows[0];

    const cityA2Res = await client.query(
      `INSERT INTO public.cities (business_unit_id, code, name, is_active)
       VALUES ($1, 'MGS', 'Mughalsarai', TRUE)
       ON CONFLICT (code) DO UPDATE SET business_unit_id = EXCLUDED.business_unit_id, name = EXCLUDED.name
       RETURNING *`,
      [buA.id]
    );
    const cityA2 = cityA2Res.rows[0];

    const cityB1Res = await client.query(
      `INSERT INTO public.cities (business_unit_id, code, name, is_active)
       VALUES ($1, 'PRJ', 'Prayagraj', TRUE)
       ON CONFLICT (code) DO UPDATE SET business_unit_id = EXCLUDED.business_unit_id, name = EXCLUDED.name
       RETURNING *`,
      [buB.id]
    );
    const cityB1 = cityB1Res.rows[0];

    // 3. Zones
    const zoneA1 = (await client.query(
      `INSERT INTO public.zones (city_id, code, name, is_active)
       VALUES ($1, 'VNS-Z1', 'Lanka Sector', TRUE)
       ON CONFLICT (city_id, code) DO UPDATE SET name = EXCLUDED.name RETURNING *`,
      [cityA1.id]
    )).rows[0];
    const zoneA2 = (await client.query(
      `INSERT INTO public.zones (city_id, code, name, is_active)
       VALUES ($1, 'MGS-Z1', 'Station Road', TRUE)
       ON CONFLICT (city_id, code) DO UPDATE SET name = EXCLUDED.name RETURNING *`,
      [cityA2.id]
    )).rows[0];
    const zoneB1 = (await client.query(
      `INSERT INTO public.zones (city_id, code, name, is_active)
       VALUES ($1, 'PRJ-Z1', 'Civil Sector', TRUE)
       ON CONFLICT (city_id, code) DO UPDATE SET name = EXCLUDED.name RETURNING *`,
      [cityB1.id]
    )).rows[0];

    // 4. D-17 Admin Users for all roles
    const passHash = hashPasswordScryptLocal('TestPass@123');
    const roleSpecs = [
      { username: 'test_superadmin', role: 'superadmin' },
      { username: 'test_bu_admin_a', role: 'business_unit_admin', buId: buA.id },
      { username: 'test_city_mgr_a1', role: 'city_manager', buId: buA.id, cityId: cityA1.id },
      { username: 'test_fin_admin_a', role: 'finance_admin', buId: buA.id },
      { username: 'test_supervisor_a1', role: 'supervisor', buId: buA.id, cityId: cityA1.id, zoneId: zoneA1.id },
      { username: 'test_team_leader_a1', role: 'team_leader', buId: buA.id, cityId: cityA1.id, zoneId: zoneA1.id },
      { username: 'test_cleaner_a1', role: 'field_staff', buId: buA.id }
    ];
    const users = {};
    for (const spec of roleSpecs) {
      const uRes = await client.query(
        `INSERT INTO public.admin_users (username, phone, password_hash, role, is_active)
         VALUES ($1, NULL, $2, $3, TRUE)
         ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role, is_active = TRUE
         RETURNING *`,
        [spec.username, passHash, spec.role]
      );
      const u = uRes.rows[0];
      users[spec.role] = u;
      if (spec.buId) {
        const buRoleScope = spec.role === 'finance_admin'
          ? 'finance_admin'
          : (spec.role === 'city_manager' ? 'city_manager' : (spec.role === 'business_unit_admin' ? 'operations_admin' : 'auditor_readonly'));
        await client.query(
          `INSERT INTO public.user_business_unit_access (admin_user_id, business_unit_id, role_scope, is_active)
           VALUES ($1, $2, $3, TRUE) ON CONFLICT (admin_user_id, business_unit_id) DO NOTHING`,
          [u.id, spec.buId, buRoleScope]
        );
      }
      if (spec.cityId) {
        await client.query(
          `INSERT INTO public.user_city_access (admin_user_id, city_id, is_active)
           VALUES ($1, $2, TRUE) ON CONFLICT (admin_user_id, city_id) DO NOTHING`,
          [u.id, spec.cityId]
        );
      }
      if (spec.zoneId) {
        await client.query(
          `INSERT INTO public.user_zone_access (admin_user_id, zone_id, is_active)
           VALUES ($1, $2, TRUE) ON CONFLICT (admin_user_id, zone_id) DO NOTHING`,
          [u.id, spec.zoneId]
        );
      }
    }

    // 5. Customers in BU-A City-A1, BU-A City-A2, and BU-B City-B1
    const custRichA1 = (await client.query(
      `INSERT INTO public.customers (customer_code, name, phone, email, notes, is_active, is_lead, business_unit_id, city_id, zone_id)
       VALUES ('CUST_RICH_A1', 'Vikramaditya Rao', '9811110001', 'vikram@example.com', 'Seeded SEE & Finance customer', TRUE, FALSE, $1, $2, $3)
       RETURNING *`,
      [buA.id, cityA1.id, zoneA1.id]
    )).rows[0];

    const custA2 = (await client.query(
      `INSERT INTO public.customers (customer_code, name, phone, notes, is_active, is_lead, business_unit_id, city_id, zone_id)
       VALUES ('CUST_MGS_A2', 'Ananya Tiwari', '9811110002', 'City A2 customer', TRUE, FALSE, $1, $2, $3)
       RETURNING *`,
      [buA.id, cityA2.id, zoneA2.id]
    )).rows[0];

    const custB1 = (await client.query(
      `INSERT INTO public.customers (customer_code, name, phone, notes, is_active, is_lead, business_unit_id, city_id, zone_id)
       VALUES ('CUST_PRJ_B1', 'Siddharth Mishra', '9811110003', 'BU-B customer', TRUE, FALSE, $1, $2, $3)
       RETURNING *`,
      [buB.id, cityB1.id, zoneB1.id]
    )).rows[0];

    // 6. Service Locations & Assets for Rich A1 + B1
    const locRich1 = (await client.query(
      `INSERT INTO public.service_locations (customer_id, label, address_text, city_id, zone_id, is_primary, is_active)
       VALUES ($1, 'Home', 'House 12, Lanka Main Road', $2, $3, TRUE, TRUE) RETURNING *`,
      [custRichA1.id, cityA1.id, zoneA1.id]
    )).rows[0];
    await client.query(
      `INSERT INTO public.service_locations (customer_id, label, address_text, city_id, zone_id, is_primary, is_active)
       VALUES ($1, 'Office', 'Suite 5, Sigra Tech Park', $2, $3, FALSE, TRUE)`,
      [custRichA1.id, cityA1.id, zoneA1.id]
    );
    const locB1 = (await client.query(
      `INSERT INTO public.service_locations (customer_id, label, address_text, city_id, zone_id, is_primary, is_active)
       VALUES ($1, 'Home', 'Plot 8, Civil Lines', $2, $3, TRUE, TRUE) RETURNING *`,
      [custB1.id, cityB1.id, zoneB1.id]
    )).rows[0];

    const vehRich1 = (await client.query(
      `INSERT INTO public.vehicles (customer_id, location_id, registration_no, car_model, seater_type, is_active)
       VALUES ($1, $2, 'UP 65 AA 1111', 'Hyundai Creta', '5_plus_seater', TRUE) RETURNING *`,
      [custRichA1.id, locRich1.id]
    )).rows[0];
    const solarRich1 = (await client.query(
      `INSERT INTO public.solar_installations (customer_id, location_id, panel_count, kw_load, notes, is_active)
       VALUES ($1, $2, 12, 5.5, 'Terrace array', TRUE) RETURNING *`,
      [custRichA1.id, locRich1.id]
    )).rows[0];

    // 7. Catalogue, Purchase Snapshot, Entitlement Account & Ledger (Rich A1)
    const svcWash = (await client.query(
      `INSERT INTO public.services (category, name, service_code, price_5_seater, price_5_plus_seater, is_active)
       VALUES ('car_wash', 'Foam Car Wash', 'CAR_WASH_FOAM', 499, 699, TRUE)
       RETURNING *`
    )).rows[0];
    const pkgMonthly = (await client.query(
      `INSERT INTO public.packages (name, description, validity_days, price_5_seater, price_5_plus_seater, is_active)
       VALUES ('Foam Wash 4-Pack', '4 exterior foam washes valid 60 days', 60, 1799, 2399, TRUE)
       RETURNING *`
    )).rows[0];
    const pkgVer = (await client.query(
      `INSERT INTO public.package_versions (package_id, version_number, status, all_cities, validity_days, pricing_json, included_services_json)
       VALUES ($1, 1, 'published', TRUE, 60, '{"5_seater":1799,"5_plus_seater":2399}'::jsonb, '[{"serviceCode":"CAR_WASH_FOAM","qty":4}]'::jsonb)
       RETURNING *`,
      [pkgMonthly.id]
    )).rows[0];
    const snap = (await client.query(
      `INSERT INTO public.purchase_snapshots (sale_reference, customer_id, business_unit_id, city_id, package_id, package_version_id, pricing_snapshot, created_by)
       VALUES ('SALE-TEST-001', $1, $2, $3, $4, $5, '{"unitPrice":2399,"finalAmount":2399}'::jsonb, 'test_superadmin')
       RETURNING *`,
      [custRichA1.id, buA.id, cityA1.id, pkgMonthly.id, pkgVer.id]
    )).rows[0];
    const entAcc = (await client.query(
      `INSERT INTO public.entitlement_accounts (purchase_snapshot_id, customer_id, service_id, asset_id, purchased_qty, consumed_qty, remaining_qty, valid_to, status)
       VALUES ($1, $2, $3, $4, 4, 1, 3, NOW() + INTERVAL '60 days', 'active')
       RETURNING *`,
      [snap.id, custRichA1.id, svcWash.id, vehRich1.id]
    )).rows[0];
    await client.query(
      `INSERT INTO public.entitlement_ledger (entitlement_account_id, event_type, quantity, balance_after, idempotency_key, actor, reason)
       VALUES ($1, 'issue', 4, 4, 'led-issue-001', 'test_superadmin', 'Initial package purchase'),
              ($1, 'consume', 1, 3, 'led-consume-001', 'test_superadmin', 'First wash completed')`,
      [entAcc.id]
    );

    // 8. Canonical Contract + Booking + Finance (Invoices, Payments, Ledger) for Rich A1 + B1
    const contractRich = (await client.query(
      `INSERT INTO public.contracts (contract_number, contract_type, status, customer_id, asset_id, asset_type, business_unit_id, city_id, zone_id, service_id, start_date, end_date, billing_frequency, service_frequency, created_by)
       VALUES ('CNT-SOLAR-001', 'solar_amc', 'active', $1, $2, 'solar_installation', $3, $4, $5, $6, CURRENT_DATE, CURRENT_DATE + 365, 'annual', 'monthly', 'test_superadmin')
       RETURNING *`,
      [custRichA1.id, solarRich1.id, buA.id, cityA1.id, zoneA1.id, svcWash.id]
    )).rows[0];

    const bookingRich = (await client.query(
      `INSERT INTO public.bookings (customer_id, service_id, asset_type, vehicle_id, location_id, frequency, start_date, total_amount, payment_status, total_count, remaining_count, status)
       VALUES ($1, $2, 'vehicle', $3, $4, 'one_time', CURRENT_DATE, 699, 'paid', 1, 0, 'active')
       RETURNING *`,
      [custRichA1.id, svcWash.id, vehRich1.id, locRich1.id]
    )).rows[0];

    const recvA = (await client.query(
      `INSERT INTO public.receiving_accounts (business_unit_id, name, account_type, account_identifier, is_default, is_active)
       VALUES ($1, 'Varanasi HDFC UPI', 'upi', 'cwp@hdfcbank', TRUE, TRUE) RETURNING *`,
      [buA.id]
    )).rows[0];
    const recvB = (await client.query(
      `INSERT INTO public.receiving_accounts (business_unit_id, name, account_type, account_identifier, is_default, is_active)
       VALUES ($1, 'Prayagraj ICICI UPI', 'upi', 'cwp-prj@icici', TRUE, TRUE) RETURNING *`,
      [buB.id]
    )).rows[0];

    const payConfirmed = (await client.query(
      `INSERT INTO public.payments (business_unit_id, receipt_number, customer_id, currency_code, amount, payment_mode, receiving_account_id, payment_date, verification_status, recorded_by)
       VALUES ($1, 'RCPT-A1-001', $2, 'INR', 3000, 'upi', $3, CURRENT_DATE, 'confirmed', 'test_fin_admin_a') RETURNING *`,
      [buA.id, custRichA1.id, recvA.id]
    )).rows[0];
    await client.query(
      `INSERT INTO public.payments (business_unit_id, receipt_number, customer_id, currency_code, amount, payment_mode, receiving_account_id, payment_date, verification_status, recorded_by)
       VALUES ($1, 'RCPT-A1-002', $2, 'INR', 1000, 'upi', $3, CURRENT_DATE, 'pending_verification', 'test_fin_admin_a')`,
      [buA.id, custRichA1.id, recvA.id]
    );
    await client.query(
      `INSERT INTO public.payments (business_unit_id, receipt_number, customer_id, currency_code, amount, payment_mode, receiving_account_id, payment_date, verification_status, recorded_by)
       VALUES ($1, 'RCPT-B1-001', $2, 'INR', 2500, 'upi', $3, CURRENT_DATE, 'confirmed', 'test_superadmin')`,
      [buB.id, custB1.id, recvB.id]
    );

    const invRich = (await client.query(
      `INSERT INTO public.billing_documents (document_number, financial_year, doc_type, billing_trigger, document_status, business_unit_id, numbering_scope_id, city_id, customer_id, booking_id, total_amount, allocated_amount, outstanding_balance, issue_date, due_date, issued_by)
       VALUES ('INV-TEST-001', '2026-27', 'advance_receipt', 'advance', 'issued', $1, $1, $2, $3, $4, 5000, 3000, 2000, CURRENT_DATE, CURRENT_DATE + 15, 'test_fin_admin_a')
       RETURNING *`,
      [buA.id, cityA1.id, custRichA1.id, bookingRich.id]
    )).rows[0];

    await client.query(
      `INSERT INTO public.financial_ledger_entries (transaction_ref, business_unit_id, city_id, customer_id, source_document_type, source_document_id, entry_type, direction, amount, effective_date, actor)
       VALUES ('TXN-A1-001', $1, $2, $3, 'payment', $4, 'manual_payment', 'credit', 3000, CURRENT_DATE, 'test_fin_admin_a')`,
      [buA.id, cityA1.id, custRichA1.id, payConfirmed.id]
    );

    await client.query('COMMIT');
    return {
      buA, buB, cityA1, cityA2, cityB1, zoneA1, zoneA2, zoneB1,
      users, custRichA1, custA2, custB1,
      locRich1, locB1, vehRich1, solarRich1,
      svcWash, pkgMonthly, pkgVer, snap, entAcc,
      contractRich, bookingRich, payConfirmed, invRich
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }
}

module.exports = {
  DEFAULT_TEST_DB,
  buildTestDbUrl,
  applyIsolatedPgEnv,
  recreateIsolatedTestDatabase,
  seedCustomerTestFixtures
};
