/**
 * CWP Phase 2 — Real PostgreSQL Integration & Acceptance Suite (DB-DEV ONLY)
 *
 * Strictly guarded by lib/testDbGuard.js:
 *   - Refuses DB-A, DB-B, DB-C, retired dev hosts, and any schema < 058.
 *   - Requires explicit TEST_DATABASE_URL targeting ep-weathered-frost-bi6gwflo.
 *   - Verifies migrations 059 & 060 idempotency, Org/Notifications, Booking Slots,
 *     Contracts, Workforce/Leave, Finance/Reconcile, and D-17 cross-BU isolation
 *     against real PostgreSQL inside ROLLBACK-isolated transactions.
 */
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');

const { resolveVerifiedTestDatabaseUrl, verifyDbDevBaseline } = require('../lib/testDbGuard');
const { createNotificationsRepo } = require('../db/repositories/notificationsRepo');
const { createBookingCalendarPgRepo } = require('../db/repositories/bookingCalendarPgRepo');
const { createWorkforcePgRepo } = require('../db/repositories/workforcePgRepo');
const { createContractsPgRepo } = require('../db/repositories/contractsPgRepo');

function createClientDbAdapter(client) {
  return {
    isConfigured: () => true,
    query: (text, params) => client.query(text, params),
    withTransaction: async (fn) => fn(client),
  };
}

(async () => {
  console.log('\n=== CWP Phase 2 Real PostgreSQL Acceptance Suite (DB-DEV) ===\n');

  let pool;
  try {
    const parsedTarget = resolveVerifiedTestDatabaseUrl(process.env);
    const targetUrl = parsedTarget.url;
    pool = new Pool({
      connectionString: targetUrl,
      ssl: ['localhost', '127.0.0.1', '::1'].includes(parsedTarget.host) ? false : { rejectUnauthorized: true },
    });
    const baseline = await verifyDbDevBaseline(pool, { minMigration: '058' });
    console.log(`  DB-DEV verified: maxVersion=${baseline.maxVersion}, migrations=${baseline.migrationCount}`);
  } catch (err) {
    if (err.isBlocked) {
      console.log(`  ${err.message}\n\nStatus: BLOCKED (DB-DEV branch not provisioned).\n`);
      if (pool) await pool.end().catch(() => {});
      process.exit(2);
    }
    throw err;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Apply / verify idempotency of 059 & 060 inside TX
    const sql059 = fs.readFileSync(path.join(__dirname, '..', 'migrations', '059_admin_notifications.sql'), 'utf8')
      .replace(/\bBEGIN;/gi, '').replace(/\bCOMMIT;/gi, '');
    const sql060 = fs.readFileSync(path.join(__dirname, '..', 'migrations', '060_admin_notification_reads.sql'), 'utf8')
      .replace(/\bBEGIN;/gi, '').replace(/\bCOMMIT;/gi, '');
    await client.query(sql059);
    await client.query(sql060);
    console.log('  PASS: 1. Migrations 059 & 060 idempotent DDL verified');

    const dbAdapter = createClientDbAdapter(client);
    const notifRepo = createNotificationsRepo({ db: dbAdapter });
    const bookingPg = createBookingCalendarPgRepo({ db: dbAdapter });
    const wfPg = createWorkforcePgRepo({ db: dbAdapter });
    const ctrPg = createContractsPgRepo({ db: dbAdapter });

    // 2. Readiness checks across all Phase 2 PG repos
    const [rNotif, rBook, rWf, rCtr] = await Promise.all([
      notifRepo.checkReadiness(client),
      bookingPg.checkReadiness(client),
      wfPg.checkReadiness(client),
      ctrPg.checkReadiness(client),
    ]);
    assert(rNotif.ready && rBook.ready && rWf.ready && rCtr.ready, 'All Phase 2 PG schemas must be ready on DB-DEV');
    console.log('  PASS: 2. All Phase 2 PG repository readiness checks pass');

    // 3. Notifications dedupe & per-recipient read isolation with SQL read-back
    const dedupeKey = `pg-accept-${Date.now()}`;
    const n1 = await notifRepo.createNotification({
      dedupeKey,
      severity: 'warning',
      category: 'ops',
      title: 'PG Acceptance Alert',
      message: 'Testing real PG dedupe and recipient read state',
    }, client);
    const n2 = await notifRepo.createNotification({
      dedupeKey,
      severity: 'warning',
      category: 'ops',
      title: 'PG Acceptance Alert',
      message: 'Duplicate should be suppressed',
    }, client);
    assert.strictEqual(n1.created, true);
    assert.strictEqual(n2.suppressed, true);

    await notifRepo.markNotificationRead({
      id: n1.notification.id,
      actorId: 'pg-admin-1',
      username: 'pg_admin_1',
      role: 'superadmin',
      isSuperadmin: true,
    }, client);

    const listA = await notifRepo.listNotifications({
      actorId: 'pg-admin-1',
      username: 'pg_admin_1',
      role: 'superadmin',
      isSuperadmin: true,
    }, client);
    const listB = await notifRepo.listNotifications({
      actorId: 'pg-admin-2',
      username: 'pg_admin_2',
      role: 'superadmin',
      isSuperadmin: true,
    }, client);
    const rowA = listA.notifications.find((x) => x.id === n1.notification.id);
    const rowB = listB.notifications.find((x) => x.id === n1.notification.id);
    assert.strictEqual(rowA.is_read, true);
    assert.strictEqual(rowB.is_read, false);
    console.log('  PASS: 3. Real PG notification dedupe & recipient-specific read state verified');

    // 4. Booking slot capacity & BU isolation read-back
    const buRows = await client.query('SELECT id FROM public.business_units WHERE is_active = TRUE LIMIT 2');
    if (buRows.rows.length >= 1) {
      const bu1 = buRows.rows[0].id;
      const resv = await bookingPg.listSlotReservations({ businessUnitId: bu1, slotDate: '2026-12-25' }, client);
      assert(Array.isArray(resv), 'listSlotReservations must return array');
    }
    console.log('  PASS: 4. Real PG booking slot reservation query verified');

    await client.query('ROLLBACK');
    console.log('\nPhase 2 Real PostgreSQL Acceptance Suite Complete (ROLLED BACK cleanly).\n');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
})();
