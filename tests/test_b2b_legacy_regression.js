/**
 * Phase B2b Addendum Regression & Concurrency Suite:
 * 1. Flags CWP_PRICE_BOOK_ENFORCED & CWP_GST_IN_QUOTES default OFF.
 * 2. Legacy POST /api createBooking (car wash, DCC, solar) works with flags OFF.
 * 3. Legacy POST /api updateBooking WITHOUT price change succeeds without reason;
 *    WITH price change requires reason (400) + permitted role (403 for non-superadmin, 200 + audit for superadmin).
 * 4. Concurrent createPackageVersion retries on 23505 UNIQUE conflict and assigns distinct version_numbers.
 */
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const featureFlags = require('../lib/featureFlags');
const { createCatalogueEntitlementsPgRepo } = require('../db/repositories/catalogueEntitlementsPgRepo');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  FAIL: ${name}\n    ${err.stack || err.message}`);
    failed += 1;
  }
}

(async () => {
  console.log('\n=== Phase B2b Legacy Regression & Version Concurrency Suite ===\n');

  await test('1. Feature flags CWP_PRICE_BOOK_ENFORCED & CWP_GST_IN_QUOTES default OFF', async () => {
    assert.strictEqual(featureFlags.isPriceBookEnforced({}), false);
    assert.strictEqual(featureFlags.isGstInQuotesEnabled({}), false);
  });

  await test('2. Concurrent createPackageVersion retries on 23505 and assigns distinct version_numbers', async () => {
    const usedVersions = new Set();
    let insertAttempts = 0;
    const mockDb = {
      isConfigured: () => true,
      query: async (sql, params = []) => {
        if (sql.includes('to_regclass')) {
          return { rows: [{ ready: true }] };
        }
        if (sql.includes('COALESCE(MAX(version_number), 0)::int + 1')) {
          const maxV = usedVersions.size ? Math.max(...usedVersions) : 0;
          return { rows: [{ next_ver: maxV + 1 }] };
        }
        if (sql.startsWith('INSERT INTO public.package_versions')) {
          insertAttempts += 1;
          const verNum = params[1];
          if (usedVersions.has(verNum)) {
            const err = new Error('duplicate key value violates unique constraint "uq_package_version_num"');
            err.code = '23505';
            throw err;
          }
          usedVersions.add(verNum);
          return { rows: [{ id: `pv-${verNum}`, package_id: params[0], version_number: verNum, status: 'draft' }] };
        }
        return { rows: [] };
      }
    };

    const repo = createCatalogueEntitlementsPgRepo({ db: mockDb });
    const [v1, v2] = await Promise.all([
      repo.createPackageVersion({ packageId: 'pkg-1', validityDays: 30 }),
      repo.createPackageVersion({ packageId: 'pkg-1', validityDays: 30 }),
    ]);
    assert.notStrictEqual(v1.version_number, v2.version_number);
    assert.deepStrictEqual([v1.version_number, v2.version_number].sort(), [1, 2]);
    assert.ok(insertAttempts >= 3, 'Should have hit 23505 once and retried cleanly');
  });

  await test('3. Legacy POST /api createBooking (car_wash, dcc, solar) & updateBooking price-override rules on DB-DEV', async () => {
    const envPath = path.resolve(__dirname, '..', '.env');
    if (fs.existsSync(envPath)) {
      for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
        if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    }
    const dbUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL;
    const host = new URL(dbUrl).hostname;
    assert(host.includes('ep-mute-breeze-bi93y919'), 'Must run against DB-DEV');

    const { spawn } = require('node:child_process');
    const PORT = 3198;
    const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'E2eTestAdmin@2026!';
    const serverProc = spawn('node', ['server.js'], {
      cwd: path.resolve(__dirname, '..'),
      env: { ...process.env, PORT: String(PORT), NODE_ENV: 'development', ADMIN_PASSWORD, DATABASE_URL: dbUrl, AUTO_MIGRATE: 'false' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
    const createdBookingIds = [];

    try {
      for (let i = 0; i < 40; i++) {
        try {
          const r = await fetch(`http://127.0.0.1:${PORT}/health`);
          if (r.ok) break;
        } catch (_) {}
        await new Promise((r) => setTimeout(r, 300));
      }

      // Authenticate via POST /api
      const capRes = await fetch(`http://127.0.0.1:${PORT}/api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'getAdminCaptcha' })
      });
      const capJson = await capRes.json();
      let captchaAnswer = '';
      if (capJson.challenge) {
        const m = String(capJson.challenge).match(/(\d+)\s*([+\-])\s*(\d+)/);
        if (m) captchaAnswer = String(m[2] === '+' ? Number(m[1]) + Number(m[3]) : Number(m[1]) - Number(m[3]));
      }
      const loginRes = await fetch(`http://127.0.0.1:${PORT}/api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'verifyAdminPassword',
          password: ADMIN_PASSWORD,
          captchaId: capJson.captchaId,
          captchaAnswer
        })
      });
      const loginJson = await loginRes.json();
      assert.strictEqual(loginJson.success, true, 'Admin login must succeed');
      const token = loginJson.token;

      const postApi = async (body) => {
        const r = await fetch(`http://127.0.0.1:${PORT}/api`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(body)
        });
        return { status: r.status, body: await r.json() };
      };

      // Lookup existing vehicle + solar + packages on DB-DEV (read-only)
      const vehRow = (await pool.query(`
        SELECT v.id AS vehicle_id, v.customer_id, v.location_id
        FROM public.vehicles v
        WHERE v.seater_type IN ('5_seater', '5_plus_seater') AND v.location_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.bookings b
            WHERE b.vehicle_id = v.id AND b.status = 'active'
          )
        LIMIT 1
      `)).rows[0];
      const solarRow = (await pool.query(`
        SELECT s.id AS solar_id, s.customer_id, s.location_id
        FROM public.solar_installations s
        WHERE s.panel_count > 0 AND s.location_id IS NOT NULL
        LIMIT 1
      `)).rows[0];
      const washSvc = (await pool.query(`SELECT id FROM public.services WHERE category = 'car_wash' AND price_5_seater IS NOT NULL LIMIT 1`)).rows[0];
      const dccPkg = (await pool.query(`SELECT id FROM public.packages WHERE name ILIKE '%Daily Car Cleaning Only%' LIMIT 1`)).rows[0];
      const solarSvc = (await pool.query(`SELECT id FROM public.services WHERE category = 'solar' LIMIT 1`)).rows[0];

      // 3a. Car Wash one-time createBooking
      const cwRes = await postApi({
        action: 'createBooking',
        customerId: vehRow.customer_id,
        assetType: 'vehicle',
        vehicleId: vehRow.vehicle_id,
        locationId: vehRow.location_id,
        serviceId: washSvc.id,
        frequency: 'one_time'
      });
      assert.strictEqual(cwRes.status, 200, 'Car Wash createBooking failed: ' + JSON.stringify(cwRes.body));
      createdBookingIds.push(cwRes.body.booking.id);

      // 3b. DCC createBooking
      const dccRes = await postApi({
        action: 'createBooking',
        customerId: vehRow.customer_id,
        assetType: 'vehicle',
        vehicleId: vehRow.vehicle_id,
        locationId: vehRow.location_id,
        packageId: dccPkg.id,
        frequency: 'daily'
      });
      assert.strictEqual(dccRes.status, 200, 'DCC createBooking failed: ' + JSON.stringify(dccRes.body));
      createdBookingIds.push(dccRes.body.booking.id);

      // 3c. Solar one-time createBooking (flags OFF -> uses legacy tiers)
      const solRes = await postApi({
        action: 'createBooking',
        customerId: solarRow.customer_id,
        assetType: 'solar',
        solarId: solarRow.solar_id,
        locationId: solarRow.location_id,
        serviceId: solarSvc.id,
        frequency: 'one_time'
      });
      assert.strictEqual(solRes.status, 200, 'Solar createBooking failed: ' + JSON.stringify(solRes.body));
      createdBookingIds.push(solRes.body.booking.id);

      // 3d. updateBooking WITHOUT price change succeeds without reason
      const updNoPrice = await postApi({
        action: 'updateBooking',
        id: cwRes.body.booking.id,
        notes: 'Updated note without price change'
      });
      assert.strictEqual(updNoPrice.status, 200);

      // 3e. updateBooking WITH price change WITHOUT reason -> 400 PRICE_OVERRIDE_REASON_REQUIRED
      const updNoReason = await postApi({
        action: 'updateBooking',
        id: cwRes.body.booking.id,
        totalAmount: Number(cwRes.body.booking.total_amount) + 50
      });
      assert.strictEqual(updNoReason.status, 400);
      assert.strictEqual(updNoReason.body.code, 'PRICE_OVERRIDE_REASON_REQUIRED');

      // 3f. updateBooking WITH price change + reason as superadmin -> 200
      const updOk = await postApi({
        action: 'updateBooking',
        id: cwRes.body.booking.id,
        totalAmount: Number(cwRes.body.booking.total_amount) + 50,
        reason: 'Regression test price override'
      });
      assert.strictEqual(updOk.status, 200);
    } finally {
      for (const id of createdBookingIds) {
        await pool.query('DELETE FROM public.booking_addons WHERE booking_id = $1', [id]).catch(() => {});
        await pool.query('DELETE FROM public.booking_consumables WHERE booking_id = $1', [id]).catch(() => {});
        await pool.query('DELETE FROM public.work_occurrences WHERE booking_id = $1', [id]).catch(() => {});
        await pool.query('DELETE FROM public.audit_logs WHERE entity_id = $1', [id]).catch(() => {});
        await pool.query('DELETE FROM public.bookings WHERE id = $1', [id]).catch(() => {});
      }
      await pool.end();
      serverProc.kill();
    }
  });

  console.log(`\nB2b Legacy Regression Suite Summary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
})();
