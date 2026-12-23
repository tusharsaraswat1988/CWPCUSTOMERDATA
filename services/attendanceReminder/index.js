/**
 * CWP Smart Attendance Reminder Subsystem Entrypoint (STAFF-ATTENDANCE-VOICE-01)
 *
 * Automatically uses durable PostgreSQL store (Migration 091) when configured
 * and ready; falls back to in-memory store ONLY when DB is unconfigured or
 * schema is unavailable, reporting `persistenceMode` honestly.
 */
'use strict';

const defaultDb = require('../../db');
const defaultStaffPushService = require('../staffPushService');
const defaultRealtimeEventService = require('../realtimeEventService');
const defaultJobRunnerService = require('../jobRunnerService');
const operationalCalendarService = require('../operationalCalendarService');
const staffAttendanceRepo = require('../../db/repositories/staffAttendanceRepo');
const { createInMemoryReminderStore } = require('./attendanceReminderState');
const { createPgReminderStore } = require('./attendanceReminderPgStore');
const engine = require('./attendanceReminderEngine');
const { createAttendanceReminderDispatcher } = require('./attendanceReminderDispatcher');
const { createShiftReminderScheduler } = require('./shiftReminderScheduler');

function createPgReminderDataProvider({ db = defaultDb } = {}) {
  async function loadStaffRow(staffIdOrCode) {
    const clean = String(staffIdOrCode || '').trim();
    if (!clean) return null;
    const res = await db.query(
      `SELECT id, staff_code, name, is_active, status, employment_status,
              business_unit_id, city_id, zone_id,
              weekly_off, shift_start_time, shift_end_time
       FROM public.staff
       WHERE id::text = $1 OR UPPER(staff_code) = UPPER($1)
       LIMIT 1`,
      [clean]
    );
    return res.rows[0] || null;
  }

  async function loadStaffReminderContext({ staffIdOrCode, operationalDate = null, now = new Date() }) {
    if (!db || typeof db.isConfigured !== 'function' || !db.isConfigured()) {
      return null;
    }
    const staff = await loadStaffRow(staffIdOrCode);
    if (!staff) return null;

    const opDate = operationalDate || operationalCalendarService.formatIstDate(now instanceof Date ? now : new Date(now));

    const [attendance, schedRes, leaveRes, subRes, closuresRes, opCfgRes] = await Promise.all([
      staffAttendanceRepo.getTodayStatus(staff.id, opDate).catch(() => null),
      db.query(
        `SELECT w.shift_id, w.weekly_off_days, s.start_time, s.end_time,
                s.grace_late_minutes, s.early_departure_minutes, s.half_day_hours, s.full_day_hours
         FROM public.staff_weekly_off_schedules w
         LEFT JOIN public.shift_definitions s ON s.id = w.shift_id
         WHERE w.staff_id = $1::uuid
           AND w.effective_from <= $2::date
           AND (w.effective_to IS NULL OR w.effective_to >= $2::date)
         ORDER BY w.effective_from DESC
         LIMIT 1`,
        [staff.id, opDate]
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT id, leave_type_code, status
         FROM public.leave_requests
         WHERE staff_id = $1::uuid AND status = 'approved'
           AND start_date <= $2::date AND end_date >= $2::date
         LIMIT 1`,
        [staff.id, opDate]
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT original_off_date, substitute_off_date
         FROM public.staff_weekly_off_substitutions
         WHERE staff_id = $1::uuid
           AND (original_off_date = $2::date OR substitute_off_date = $2::date)`,
        [staff.id, opDate]
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT id, business_unit_id, city_id, zone_id, start_date, end_date,
                closure_type, closure_name, reason, is_special_working_day, status
         FROM public.operational_closures
         WHERE status = 'active'
           AND start_date <= $1::date AND end_date >= $1::date`,
        [opDate]
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT * FROM public.operating_hours
         WHERE is_active = TRUE
           AND (business_unit_id IS NULL OR business_unit_id = $1::uuid)
         ORDER BY (zone_id IS NOT NULL) DESC, (city_id IS NOT NULL) DESC, (business_unit_id IS NOT NULL) DESC
         LIMIT 1`,
        [staff.business_unit_id || null]
      ).catch(() => ({ rows: [] })),
    ]);

    const schedRow = schedRes.rows[0] || null;
    const schedule = schedRow
      ? { ...schedRow, source: schedRow.start_time && schedRow.end_time ? 'shift_definition' : 'unconfigured' }
      : null;

    const subRows = subRes.rows || [];
    const formatDate = (v) => (v instanceof Date ? operationalCalendarService.formatIstDate(v) : String(v || '').slice(0, 10));
    const weeklyOffSubstitution = {
      isOriginalOffSubstituted: subRows.some((r) => formatDate(r.original_off_date) === opDate),
      isSubstituteOff: subRows.some((r) => formatDate(r.substitute_off_date) === opDate),
    };

    return {
      staff,
      schedule,
      attendance,
      approvedLeave: leaveRes.rows[0] || null,
      closures: closuresRes.rows || [],
      weeklyOffSubstitution,
      operatingConfig: opCfgRes.rows[0] || null,
    };
  }

  async function listActiveStaffIds() {
    if (!db || typeof db.isConfigured !== 'function' || !db.isConfigured()) {
      return [];
    }
    const res = await db.query(
      `SELECT id FROM public.staff
       WHERE is_active = TRUE
         AND COALESCE(employment_status, 'active') NOT IN ('inactive', 'suspended', 'terminated')`
    );
    return (res.rows || []).map((r) => r.id);
  }

  return {
    loadStaffReminderContext,
    listActiveStaffIds,
  };
}

function createAttendanceReminderSubsystem({
  db = defaultDb,
  stateStore = null,
  staffPushService = defaultStaffPushService,
  realtimeEventService = defaultRealtimeEventService,
  jobRunnerService = defaultJobRunnerService,
  dataProvider = createPgReminderDataProvider({ db }),
  intervalMs = 60 * 1000,
  pilotStaffIds = process.env.ATTENDANCE_REMINDER_PILOT_STAFF_IDS || null,
} = {}) {
  const effectiveStore =
    stateStore ||
    (db && typeof db.isConfigured === 'function' && db.isConfigured()
      ? createPgReminderStore({ db })
      : createInMemoryReminderStore());

  const dispatcher = createAttendanceReminderDispatcher({
    stateStore: effectiveStore,
    staffPushService,
    realtimeEventService,
    recheckEligibility: async ({ staffIdOrCode, operationalDate, now }) => {
      const freshCtx = await dataProvider.loadStaffReminderContext({ staffIdOrCode, operationalDate, now });
      if (!freshCtx || !freshCtx.staff) return { eligible: false, reason: 'staff_not_found' };
      return engine.evaluateCheckoutReminder({ ...freshCtx, now, operationalDate });
    },
  });

  const scheduler = createShiftReminderScheduler({
    engine,
    stateStore: effectiveStore,
    dispatcher,
    dataProvider,
    db,
    realtimeEventService,
    jobRunnerService,
    intervalMs,
    pilotStaffIds,
  });

  async function getStaffAssistantStatus({ staffIdOrCode, now = new Date() }) {
    const operationalDate = operationalCalendarService.formatIstDate(now instanceof Date ? now : new Date(now));
    const pushSchemaReady = await staffPushService.ensureSchema().catch(() => false);
    const storeReady = typeof effectiveStore.isReady === 'function' ? await effectiveStore.isReady().catch(() => false) : true;
    const ctx = await dataProvider.loadStaffReminderContext({ staffIdOrCode, operationalDate, now }).catch(() => null);

    const shift = ctx ? engine.resolveShiftWindow(ctx.schedule, ctx.staff) : { configured: false, reason: 'shift_unconfigured' };
    const morningEval = ctx ? engine.evaluateMorningReminder({ ...ctx, operationalDate, now }) : null;
    const checkoutEval = ctx ? engine.evaluateCheckoutReminder({ ...ctx, operationalDate, now }) : null;
    const lastReminder = storeReady
      ? await (ctx
          ? effectiveStore.getLastReminderForStaff({ staffId: ctx.staff.id, staffCode: ctx.staff.staff_code, operationalDate })
          : effectiveStore.getLastReminderForStaff({ staffId: staffIdOrCode, operationalDate }))
      : null;

    return {
      operationalDate,
      shift,
      attendance: ctx?.attendance
        ? {
            checkinAt: ctx.attendance.checkin_at || null,
            checkoutAt: ctx.attendance.checkout_at || null,
            status: ctx.attendance.status || null,
            verificationStatus: ctx.attendance.verification_status || null,
          }
        : null,
      morningEligibility: morningEval ? { eligible: morningEval.eligible, reason: morningEval.reason || null } : null,
      checkoutEligibility: checkoutEval ? { eligible: checkoutEval.eligible, reason: checkoutEval.reason || null, nextSlotTime: checkoutEval.nextSlotTime || null } : null,
      checkoutScheduleSlots: shift.configured ? engine.buildCheckoutScheduleSlots({ shift }) : [],
      lastReminder,
      pushInfrastructure: {
        schemaReady: Boolean(pushSchemaReady),
        schemaPending: !pushSchemaReady,
        ttlSeconds: 900,
        reason: pushSchemaReady ? null : 'staff_push_subscriptions migration pending',
      },
      persistence: {
        mode: effectiveStore.persistenceMode,
        ready: Boolean(storeReady),
        durablePersistencePending: Boolean(effectiveStore.durablePersistencePending || !storeReady),
      },
      ttsProvider: {
        serverNeuralTtsConfigured: false,
        fallbackMode: 'browser_speech_synthesis',
        note: 'Zero-cost browser SpeechSynthesis hi-IN female voice detection (D-VOICE-01/D-VOICE-02).',
      },
    };
  }

  return {
    engine,
    stateStore: effectiveStore,
    dispatcher,
    scheduler,
    dataProvider,
    getStaffAssistantStatus,
  };
}

let defaultSubsystem = null;

function getDefaultAttendanceReminderSubsystem() {
  if (!defaultSubsystem) {
    defaultSubsystem = createAttendanceReminderSubsystem();
  }
  return defaultSubsystem;
}

module.exports = {
  createPgReminderDataProvider,
  createAttendanceReminderSubsystem,
  getDefaultAttendanceReminderSubsystem,
};
