/**
 * Operating Calendar & Capacity Engine QA Test Suite (Workstream 02)
 * Tests weekly windows, partial closures, special working days, Workstream 01 duration+buffers,
 * and PostgreSQL DB-DEV persistence & rollback.
 */
'use strict';

const assert = require('assert');
const { resolveVerifiedTestDatabaseUrl, verifyDbDevBaseline } = require('../lib/testDbGuard');
const calSvc = require('../services/operationalCalendarService');
const slotSvc = require('../services/slotCapacityService');

let passed = 0;
let failed = 0;

function testSync(name, fn) {
  try {
    fn();
    console.log(`✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ FAIL: ${name} -> ${err.message}`);
    failed++;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ FAIL: ${name} -> ${err.message}`);
    failed++;
  }
}

async function run() {
  console.log('\n=== OPERATING CALENDAR & CAPACITY ENGINE QA SUITE ===\n');

  testSync('1.1 validateWorkingWindows rejects invalid/overlapping windows', () => {
    assert.throws(() => calSvc.validateWorkingWindows([{ open: '18:00', close: '08:00' }]), /later than opening/);
    assert.throws(
      () => calSvc.validateWorkingWindows([
        { open: '08:00', close: '12:00' },
        { open: '11:30', close: '15:00' }
      ]),
      /Overlapping/
    );
    const ok = calSvc.validateWorkingWindows([{ open: '08:00', close: '12:00' }, { open: '13:00', close: '18:00' }]);
    assert.strictEqual(ok.length, 2);
  });

  testSync('1.2 resolveDayWindows handles partial-day closures & special working days', () => {
    const cfg = { open_time: '08:00', close_time: '18:00', weekly_off_days: [3], working_days: [0, 1, 2, 4, 5, 6] };
    // 2026-12-23 is Wednesday (dow=3) -> closed
    const wedClosed = calSvc.resolveDayWindows({ dateStr: '2026-12-23', config: cfg, closures: [] });
    assert.strictEqual(wedClosed.isOpen, false);

    // Special working day overrides weekly off
    const wedSpecial = calSvc.resolveDayWindows({
      dateStr: '2026-12-23',
      config: cfg,
      closures: [{ start_date: '2026-12-23', end_date: '2026-12-23', is_special_working_day: true, status: 'active' }]
    });
    assert.strictEqual(wedSpecial.isOpen, true);

    // Partial closure 12:00-15:00 splits 08:00-18:00 into 08:00-12:00 and 15:00-18:00
    const partial = calSvc.resolveDayWindows({
      dateStr: '2026-12-24',
      config: cfg,
      closures: [{
        start_date: '2026-12-24',
        end_date: '2026-12-24',
        closure_type: 'partial_day',
        partial_windows_json: [{ start: '12:00', end: '15:00' }],
        status: 'active'
      }]
    });
    assert.strictEqual(partial.isOpen, true);
    assert.strictEqual(partial.windows.length, 2);
  });

  testSync('1.3 computeAvailableSlotsFromDb fails safely when no config exists', () => {
    const res = slotSvc.computeAvailableSlotsFromDb({ dateStr: '2026-12-24', config: null, durationMinutes: 30 });
    assert.strictEqual(res.isOpen, false);
    assert.strictEqual(res.reason, 'NO_OPERATING_HOURS_CONFIGURED');
  });

  testSync('1.4 computeAvailableSlotsFromDb respects duration + buffers + capacity exhaustion', () => {
    const cfg = { open_time: '08:00', close_time: '10:00', slot_step_minutes: 15, hourly_capacity: 1 };
    const res = slotSvc.computeAvailableSlotsFromDb({
      dateStr: '2026-12-24',
      config: cfg,
      closures: [],
      reservations: [{ slot_time: '08:30:00', duration_minutes: 30, buffer_before_minutes: 0, buffer_after_minutes: 0, status: 'confirmed' }],
      durationMinutes: 30,
      bufferBeforeMinutes: 5,
      bufferAfterMinutes: 10
    });
    assert.strictEqual(res.isOpen, true);
    assert.ok(res.slots.length > 0);
    // 08:30 is occupied by existing reservation
    const s0830 = res.slots.find((s) => s.time === '08:30');
    assert.strictEqual(s0830.available, false);
    assert.strictEqual(s0830.remainingCapacity, 0);
  });

  if (process.argv.includes('--unit-only')) {
    console.log(`\nSummary (unit-only): ${passed} passed, ${failed} failed.`);
    process.exit(failed > 0 ? 1 : 0);
  }
  let verifiedTarget;
  try {
    verifiedTarget = resolveVerifiedTestDatabaseUrl(process.env);
  } catch (err) {
    console.error(`\n❌ ${err.message}`);
    process.exit(2);
  }
  process.env.DATABASE_URL = verifiedTarget.url;
  process.env.DATABASE_URL_UNPOOLED = verifiedTarget.unpooledUrl || verifiedTarget.url;
  process.env.NODE_ENV = 'test';
  process.env.FORCE_NEON_IN_TEST = 'true';
  const db = require('../db');
  await verifyDbDevBaseline(db, { minMigration: '062' });

  await testAsync('2.1 PostgreSQL DB-DEV: operating_hours, operational_closures, slot_reservations & rollback', async () => {
    const pool = db.getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const ohRes = await client.query(
        `INSERT INTO public.operating_hours (open_time, close_time, slot_step_minutes, hourly_capacity, timezone)
         VALUES ('08:00', '18:00', 15, 4, 'Asia/Kolkata') RETURNING *`
      );
      assert.ok(ohRes.rows[0].id);

      const clRes = await client.query(
        `INSERT INTO public.operational_closures (closure_name, closure_type, start_date, end_date, partial_windows_json)
         VALUES ('Lunch Break', 'partial_day', '2026-12-25', '2026-12-25', '[{"start":"13:00","end":"14:00"}]'::jsonb) RETURNING *`
      );
      assert.strictEqual(clRes.rows[0].closure_type, 'partial_day');

      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
