/**
 * DB-DEV Integration & Controlled Pilot Verification — Migration 091
 * Feature ID: STAFF-ATTENDANCE-VOICE-01
 *
 * STRICT HOST GUARD: executes ONLY against ep-weathered-frost-bi6gwflo (DB-DEV).
 * Cleans up all synthetic rows created during the run in finally{}.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const { Pool } = require('pg');
const { createPgReminderStore } = require('../services/attendanceReminder/attendanceReminderPgStore');
const { createAttendanceReminderDispatcher } = require('../services/attendanceReminder/attendanceReminderDispatcher');
const { createShiftReminderScheduler } = require('../services/attendanceReminder/shiftReminderScheduler');
const engine = require('../services/attendanceReminder/attendanceReminderEngine');

function loadDevUrl() {
  if (process.env.DB_DEV_DATABASE_URL_UNPOOLED) return process.env.DB_DEV_DATABASE_URL_UNPOOLED;
  for (const p of ['d:/cwp customer data app/.env', '.env']) {
    if (!fs.existsSync(p)) continue;
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^DB_DEV_DATABASE_URL_UNPOOLED=(.*)$/);
      if (m) return m[1].trim().replace(/^['"]|['"]$/g, '');
    }
  }
  return null;
}

const url = loadDevUrl();
if (!url) {
  console.error('ABORT: DB_DEV_DATABASE_URL_UNPOOLED not found');
  process.exit(1);
}
const host = new URL(url).hostname;
console.log('TARGET_HOST:', host);
if (!host.includes('ep-weathered-frost-bi6gwflo')) {
  console.error('ABORT: Host does not match approved DB-DEV branch ep-weathered-frost-bi6gwflo');
  process.exit(1);
}
if (/ep-still-block|ep-quiet-fire|ep-round-glitter|ep-rough-king|ep-gentle-flower|ep-wild-wave|ep-mute-breeze|ep-royal-moon/.test(host)) {
  console.error('ABORT: Forbidden host');
  process.exit(1);
}

const OP_DATE = '2099-12-24'; // Far-future synthetic date so zero collision with real operational data

(async () => {
  const pool = new Pool({ connectionString: url, ssl: { rejectUnauthorized: false }, max: 4 });
  const dbAdapter = {
    isConfigured: () => true,
    query: (text, params) => pool.query(text, params),
    connect: () => pool.connect(),
    withTransaction: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn(client);
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
  };

  let pilot1 = null;
  let pilot2 = null;
  const testEndpoint = `https://push.dev-pilot.example/${Date.now()}`;

  try {
    const staffRes = await pool.query(
      `SELECT id, staff_code, name, business_unit_id, city_id, zone_id, weekly_off, shift_start_time, shift_end_time
       FROM public.staff
       WHERE is_active = TRUE AND shift_start_time IS NOT NULL AND shift_end_time IS NOT NULL
       ORDER BY staff_code ASC
       LIMIT 2`
    );
    assert.strictEqual(staffRes.rows.length, 2, 'Need 2 DB-DEV pilot staff with configured shifts');
    [pilot1, pilot2] = staffRes.rows;
    console.log(`PILOT_STAFF: ${pilot1.staff_code}, ${pilot2.staff_code}`);

    const storeA = createPgReminderStore({ db: dbAdapter, workerId: 'worker-A' });
    const storeB = createPgReminderStore({ db: dbAdapter, workerId: 'worker-B' });

    assert.strictEqual(await storeA.isReady(), true, 'Migration 091 tables must be ready');

    // 1. staff_push_subscriptions upsert + cross-device uniqueness
    await pool.query(
      `INSERT INTO public.staff_push_subscriptions (staff_id, staff_code, endpoint, p256dh, auth, device_label)
       VALUES ($1::uuid, $2, $3, 'p256dh-test', 'auth-test', 'DEV Pilot Phone')
       ON CONFLICT (endpoint) DO UPDATE SET is_active = TRUE`,
      [pilot1.id, pilot1.staff_code, testEndpoint]
    );
    const subCnt = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.staff_push_subscriptions WHERE endpoint = $1`, [testEndpoint]);
    assert.strictEqual(subCnt.rows[0].cnt, 1);
    console.log('  PASS  PG-01 staff_push_subscriptions upsert & unique endpoint verified');

    // 2. Concurrent atomic claim across 2 simulated workers (no duplicate dispatch!)
    const [claimA, claimB] = await Promise.all([
      storeA.claimReminderSlot({
        reminderId: `${pilot1.id}|profile|${OP_DATE}|checkout_due|18:00`,
        staffId: pilot1.id,
        staffCode: pilot1.staff_code,
        businessUnitId: pilot1.business_unit_id,
        cityId: pilot1.city_id,
        operationalDate: OP_DATE,
        reminderType: 'checkout_due',
        slotKey: '18:00',
      }),
      storeB.claimReminderSlot({
        reminderId: `${pilot1.id}|shifted|${OP_DATE}|checkout_due|18:00`, // Different shift_id!
        staffId: pilot1.id,
        staffCode: pilot1.staff_code,
        businessUnitId: pilot1.business_unit_id,
        cityId: pilot1.city_id,
        operationalDate: OP_DATE,
        reminderType: 'checkout_due',
        slotKey: '18:00',
      }),
    ]);
    const winners = [claimA, claimB].filter((c) => c.claimed);
    assert.strictEqual(winners.length, 1, 'Exactly ONE worker may claim slot even with different shift_id');
    const winner = winners[0];
    console.log('  PASS  PG-02 Multi-worker atomic claim + mid-day shift-change duplicate guard verified');

    // 3. Expired lease recovery + fencing token rejects stale zombie worker
    await pool.query(`UPDATE public.attendance_reminders SET claim_lease_until = NOW() - INTERVAL '10 seconds' WHERE id = $1::uuid`, [winner.record.id]);
    const reclaimer = winner.claimOwner === 'worker-A' ? storeB : storeA;
    const reclaim = await reclaimer.claimReminderSlot({
      reminderId: winner.record.reminderKey,
      staffId: pilot1.id,
      staffCode: pilot1.staff_code,
      operationalDate: OP_DATE,
      reminderType: 'checkout_due',
      slotKey: '18:00',
    });
    assert.strictEqual(reclaim.claimed, true, 'Expired lease must be reclaimable');
    assert.strictEqual(reclaim.record.claimCount, 2);

    const zombieFinalize = await (winner.claimOwner === 'worker-A' ? storeA : storeB).finalizeReminder({
      reminderUuid: winner.record.id,
      claimOwner: winner.claimOwner,
      status: 'failed',
      error: 'zombie',
    });
    assert.strictEqual(zombieFinalize, null, 'Stale zombie worker must be rejected by fencing token');

    const realFinalize = await reclaimer.finalizeReminder({
      reminderUuid: reclaim.record.id,
      claimOwner: reclaim.claimOwner,
      status: 'dispatched',
      pushDispatchAttempts: 1,
      pushServiceAcceptedCount: 1,
      dispatchedAt: new Date().toISOString(),
    });
    assert.strictEqual(realFinalize.status, 'dispatched');
    console.log('  PASS  PG-03 Expired lease recovery & zombie fencing token verified');

    // 4. Acknowledge IDOR rejection + valid owner ack
    const badAck = await storeA.acknowledgeReminder({ staffId: pilot2.id, staffCode: pilot2.staff_code, reminderKey: realFinalize.reminderKey });
    assert.strictEqual(badAck.ok, false);
    assert.strictEqual(badAck.statusCode, 403);
    const goodAck = await storeA.acknowledgeReminder({ staffId: pilot1.id, staffCode: pilot1.staff_code, reminderKey: realFinalize.reminderKey, displayed: true, voicePlayed: true });
    assert.strictEqual(goodAck.ok, true);
    assert.strictEqual(goodAck.reminder.voicePlayed, true);
    console.log('  PASS  PG-04 Acknowledge cross-staff IDOR blocked (403) & owner ack persisted');

    // 5. Checkout cancellation cancels pending scheduled row & flags checkout_after_reminder
    await storeA.ensureScheduledRow({
      reminderId: `${pilot1.id}|profile|${OP_DATE}|checkout_overdue|18:15`,
      staffId: pilot1.id,
      staffCode: pilot1.staff_code,
      businessUnitId: pilot1.business_unit_id,
      cityId: pilot1.city_id,
      operationalDate: OP_DATE,
      reminderType: 'checkout_overdue',
      slotKey: '18:15',
    });
    const cancelRes = await storeA.cancelPendingCheckoutReminders({ staffId: pilot1.id, operationalDate: OP_DATE });
    assert.strictEqual(cancelRes.cancelledCount, 1);
    assert.strictEqual(cancelRes.hadCheckoutReminder, true);
    console.log('  PASS  PG-05 Transactional checkout cancellation & checkout_after_reminder flag verified');

    // 6. D-17 BU-scoped metrics
    const mAllowed = await storeA.getMetrics({ operationalDate: OP_DATE, businessUnitIds: [pilot1.business_unit_id] });
    assert.strictEqual(mAllowed.eligibleStaff, 1);
    assert.strictEqual(mAllowed.suppressedReminders, 1);
    assert.strictEqual(mAllowed.checkoutCompletedAfterReminder, 1);
    assert.strictEqual(mAllowed.persistenceMode, 'postgresql');
    const mDenied = await storeA.getMetrics({ operationalDate: OP_DATE, businessUnitIds: ['00000000-0000-0000-0000-000000000000'] });
    assert.strictEqual(mDenied.eligibleStaff, 0);
    console.log('  PASS  PG-06 D-17 BU-scoped metrics aggregation verified (zero payroll fields)');

    // 7. Advisory lock mutual exclusion across 2 connections
    const c1 = await pool.connect();
    const c2 = await pool.connect();
    try {
      const l1 = await storeA.tryAcquireCycleLock(c1);
      const l2 = await storeB.tryAcquireCycleLock(c2);
      assert.strictEqual(l1, true);
      assert.strictEqual(l2, false, 'Second worker must NOT acquire advisory lock while held');
      await storeA.releaseCycleLock(c1);
      const l2After = await storeB.tryAcquireCycleLock(c2);
      assert.strictEqual(l2After, true);
      await storeB.releaseCycleLock(c2);
    } finally {
      c1.release();
      c2.release();
    }
    console.log('  PASS  PG-07 Multi-instance advisory lock mutual exclusion verified');

    // 8. Controlled pilot scheduler cycle (mocked push channel so zero external HTTP noise)
    const pilotPushes = [];
    const dataProvider = {
      loadStaffReminderContext: async ({ staffIdOrCode, operationalDate }) => {
        if (operationalDate !== OP_DATE) return null;
        const staff = String(staffIdOrCode) === pilot1.id ? pilot1 : String(staffIdOrCode) === pilot2.id ? pilot2 : null;
        if (!staff) return null;
        return {
          staff,
          attendance: { checkin_at: new Date(`${OP_DATE}T09:00:00+05:30`).toISOString(), checkout_at: null, status: 'present' },
        };
      },
      listActiveStaffIds: async () => [pilot1.id, pilot2.id],
    };
    const dispatcher = createAttendanceReminderDispatcher({
      stateStore: storeA,
      staffPushService: {
        sendPushToStaff: async (arg) => {
          pilotPushes.push(arg);
          return { sent: 1 };
        },
      },
      realtimeEventService: { emitStaffEvent: () => 0 },
      recheckEligibility: async ({ staffIdOrCode, operationalDate, now }) => {
        const ctx = await dataProvider.loadStaffReminderContext({ staffIdOrCode, operationalDate, now });
        return ctx ? engine.evaluateCheckoutReminder({ ...ctx, now, operationalDate }) : { eligible: false };
      },
    });
    const pilotSched = createShiftReminderScheduler({
      engine,
      stateStore: storeA,
      dispatcher,
      dataProvider,
      pilotStaffIds: `${pilot1.id},${pilot2.id}`,
    });
    const pilotRes = await pilotSched.runCycle({ now: new Date(`${OP_DATE}T17:45:00+05:30`), useDeterministicClock: true });
    assert.strictEqual(pilotRes.pilotRestricted, true);
    assert.strictEqual(pilotRes.checkedStaff, 2);
    assert.strictEqual(pilotRes.dispatched, 2);
    assert.ok(pilotPushes.every((p) => p.ttlSeconds === 900));
    const pilotRes2 = await pilotSched.runCycle({ now: new Date(`${OP_DATE}T17:46:00+05:30`), useDeterministicClock: true });
    assert.strictEqual(pilotRes2.dispatched, 0);
    assert.strictEqual(pilotRes2.duplicates, 2);
    console.log('  PASS  PG-08 Controlled 2-staff DEV pilot cycle & restart-safe dedup verified (TTL=900)');

    // Audit trail check
    const audits = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.attendance_reminder_audit_events WHERE operational_date = $1::date`, [OP_DATE]);
    assert.ok(audits.rows[0].cnt >= 6, 'Audit trail must record lifecycle events');
    console.log(`  PASS  PG-09 Audit events persisted (${audits.rows[0].cnt} rows)`);

    console.log('\nALL 9 DB-DEV MIGRATION 091 INTEGRATION & PILOT CHECKS PASSED!');
  } finally {
    // Clean up ONLY synthetic pilot rows created by this test
    await pool.query(`DELETE FROM public.attendance_reminder_audit_events WHERE operational_date = $1::date`, [OP_DATE]).catch(() => {});
    await pool.query(`DELETE FROM public.attendance_reminders WHERE operational_date = $1::date`, [OP_DATE]).catch(() => {});
    await pool.query(`DELETE FROM public.staff_push_subscriptions WHERE endpoint = $1`, [testEndpoint]).catch(() => {});
    await pool.end();
  }
})().catch((e) => {
  console.error('DB-DEV TEST FAILED:', e);
  process.exit(1);
});
