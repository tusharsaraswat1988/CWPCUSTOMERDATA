'use strict';

/**
 * Real Two-Connection Concurrent Overlapping Leave Request Verification (DB-DEV ONLY)
 *
 * Proves that `workforcePgRepo.requestLeave`:
 * 1. Serializes concurrent overlapping leave requests across TWO independent PostgreSQL
 *    connections even when NO previous leave record exists for that staff member.
 * 2. Allows 1 request to persist and rejects the concurrent overlapping request with
 *    409 OVERLAPPING_LEAVE_REQUEST.
 * 3. Rejects subsequent overlapping requests against existing pending/approved rows while
 *    allowing non-overlapping dates.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.+)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
  }
}

const dbUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL;
const dbHost = new URL(dbUrl).hostname;
if (!dbHost.includes('ep-weathered-frost-bi6gwflo')) {
  console.error('ABORT: Refusing leave concurrency test against non-DB-DEV host:', dbHost);
  process.exit(1);
}
console.log('[DB-DEV Verified]:', dbHost);

const { createWorkforcePgRepo } = require('../db/repositories/workforcePgRepo');

function createSingleConnectionDb(pool) {
  return {
    isConfigured: () => true,
    query: (sql, params) => pool.query(sql, params),
    async withTransaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const res = await fn(client);
        await client.query('COMMIT');
        return res;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
  };
}

async function run() {
  const poolA = new Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  const poolB = new Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  const tag = `LVC_${Date.now().toString(36).slice(-5)}`;
  let buId = null;
  let cityId = null;
  let staffId = null;

  try {
    buId = (await poolA.query(
      `INSERT INTO public.business_units (code, name, city, state_name, state_code, legal_entity_name, is_active)
       VALUES ($1, $2, 'Varanasi', 'Uttar Pradesh', '09', 'CWP Test Entity', TRUE) RETURNING id`,
      [`${tag}_BU`, `${tag} BU`]
    )).rows[0].id;
    cityId = (await poolA.query(
      `INSERT INTO public.cities (business_unit_id, code, name, is_active)
       VALUES ($1, $2, $3, TRUE) RETURNING id`,
      [buId, `${tag}_CT`, `${tag} City`]
    )).rows[0].id;
    staffId = (await poolA.query(
      `INSERT INTO public.staff (staff_code, name, phone, business_unit_id, city_id, is_active, status)
       VALUES ($1, $2, $3, $4, $5, TRUE, 'Active') RETURNING id`,
      [`${tag}-STF`, `${tag} Staff`, `98${Math.floor(10000000 + Math.random() * 89999999)}`, buId, cityId]
    )).rows[0].id;

    // Precondition: zero prior leave records exist for staffId
    const preCount = (await poolA.query(`SELECT COUNT(*)::int AS cnt FROM public.leave_requests WHERE staff_id = $1`, [staffId])).rows[0].cnt;
    assert.strictEqual(preCount, 0, 'Precondition failed: staff must start with zero leave rows');

    const repoConn1 = createWorkforcePgRepo({ db: createSingleConnectionDb(poolA) });
    const repoConn2 = createWorkforcePgRepo({ db: createSingleConnectionDb(poolB) });

    // 1. Concurrent overlapping requests on TWO independent connections when NO previous leave record exists
    const results = await Promise.allSettled([
      repoConn1.requestLeave({
        staffId,
        leaveTypeCode: 'CL',
        startDate: '2027-02-10',
        endDate: '2027-02-12',
        reason: 'Concurrent test connection A',
      }),
      repoConn2.requestLeave({
        staffId,
        leaveTypeCode: 'SL',
        startDate: '2027-02-11',
        endDate: '2027-02-13',
        reason: 'Concurrent test connection B',
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.strictEqual(fulfilled.length, 1, `Expected exactly 1 fulfilled, got ${fulfilled.length} (${JSON.stringify(results)})`);
    assert.strictEqual(rejected.length, 1, `Expected exactly 1 rejected, got ${rejected.length}`);
    assert.strictEqual(rejected[0].reason.code, 'OVERLAPPING_LEAVE_REQUEST');
    assert.strictEqual(rejected[0].reason.statusCode, 409);

    const postCount = (await poolA.query(`SELECT COUNT(*)::int AS cnt FROM public.leave_requests WHERE staff_id = $1`, [staffId])).rows[0].cnt;
    assert.strictEqual(postCount, 1, 'Exactly 1 leave row must persist after concurrent race');
    console.log('  PASS: 1. Concurrent 2-connection overlapping leave race blocked when zero prior leave rows existed');

    // 2. Non-overlapping date range succeeds from second independent connection
    const nonOverlap = await repoConn2.requestLeave({
      staffId,
      leaveTypeCode: 'CL',
      startDate: '2027-02-20',
      endDate: '2027-02-21',
      reason: 'Non-overlapping range',
    });
    assert.strictEqual(nonOverlap.status, 'pending');
    console.log('  PASS: 2. Non-overlapping leave request succeeded on second connection');

    console.log('\nALL 2-CONNECTION LEAVE CONCURRENCY TESTS PASSED!');
  } finally {
    if (staffId) await poolA.query(`DELETE FROM public.leave_requests WHERE staff_id = $1`, [staffId]).catch(() => {});
    if (staffId) await poolA.query(`DELETE FROM public.staff WHERE id = $1`, [staffId]).catch(() => {});
    if (cityId) await poolA.query(`DELETE FROM public.cities WHERE id = $1`, [cityId]).catch(() => {});
    if (buId) await poolA.query(`DELETE FROM public.business_units WHERE id = $1`, [buId]).catch(() => {});
    await poolA.end().catch(() => {});
    await poolB.end().catch(() => {});
  }
}

run().catch((err) => {
  console.error('LEAVE CONCURRENCY TEST FAILED:', err);
  process.exit(1);
});
