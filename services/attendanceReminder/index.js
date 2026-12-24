/**
 * CWP Smart Attendance Reminder Subsystem Entrypoint (STAFF-ATTENDANCE-VOICE-01)
 *
 * Wires AttendanceReminderEngine, AttendanceReminderState,
 * AttendanceReminderDispatcher, and ShiftReminderScheduler to existing
 * CWP repositories and notification services WITHOUT executing any DDL/DML.
 */
'use strict';

const defaultDb = require('../../db');
const defaultStaffPushService = require('../staffPushService');
const defaultRealtimeEventService = require('../realtimeEventService');
const defaultJobRunnerService = require('../jobRunnerService');
const operationalCalendarService = require('../operationalCalendarService');
const workforceScheduleResolver = require('../workforceScheduleResolver');
const staffAttendanceRepo = require('../../db/repositories/staffAttendanceRepo');
const { createInMemoryReminderStore } = require('./attendanceReminderState');
const engine = require('./attendanceReminderEngine');
const { createAttendanceReminderDispatcher } = require('./attendanceReminderDispatcher');
const { createShiftReminderScheduler } = require('./shiftReminderScheduler');

function createPgReminderDataProvider({ db = defaultDb } = {}) {
  async function loadStaffRow(staffIdOrCode) {
    const clean = String(staffIdOrCode || '').trim();
    if (!clean) return null;
    const res = await db.query(
      `SELECT id, staff_code, name, is_active, status, employment_status,
              business_unit_id, city_id, zone_id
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

    const [attendance, resolvedShift, woRange, leaveRes, closuresRes, opCfgRes] = await Promise.all([
      staffAttendanceRepo.getTodayStatus(staff.id, opDate).catch(() => null),
      workforceScheduleResolver.resolveEffectiveShiftAssignment(db, staff.id, opDate).catch(() => null),
      workforceScheduleResolver.loadWeeklyOffForRange(db, staff.id, opDate, opDate).catch(() => ({ schedules: [], substitutions: [] })),
      db.query(
        `SELECT id, leave_type_code, status
         FROM public.leave_requests
         WHERE staff_id = $1::uuid AND status = 'approved'
           AND start_date <= $2::date AND end_date >= $2::date
         LIMIT 1`,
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

    const woToday = workforceScheduleResolver.resolveWeeklyOffOnDate(woRange.schedules, woRange.substitutions, opDate);
    const schedule = resolvedShift
      ? {
          shift_id: resolvedShift.shiftId,
          start_time: resolvedShift.startTime,
          end_time: resolvedShift.endTime,
          grace_late_minutes: resolvedShift.graceLateMinutes,
          early_departure_minutes: resolvedShift.earlyDepartureMinutes,
          half_day_hours: resolvedShift.halfDayHours,
          full_day_hours: resolvedShift.fullDayHours,
          is_overnight: resolvedShift.isOvernight,
          weekly_off_days: woToday.schedule ? woToday.schedule.weeklyOffDays : [],
          source: 'shift_assignment',
        }
      : (woToday.schedule ? { weekly_off_days: woToday.schedule.weeklyOffDays, source: 'unconfigured' } : null);

    const weeklyOffSubstitution = {
      isOriginalOffSubstituted: woToday.isSubstitutedToWorkingDay,
      isSubstituteOff: woToday.isSubstitutedToWeeklyOff,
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
  stateStore = createInMemoryReminderStore(),
  staffPushService = defaultStaffPushService,
  realtimeEventService = defaultRealtimeEventService,
  jobRunnerService = defaultJobRunnerService,
  dataProvider = createPgReminderDataProvider({ db }),
  intervalMs = 60 * 1000,
} = {}) {
  const dispatcher = createAttendanceReminderDispatcher({
    stateStore,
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
    stateStore,
    dispatcher,
    dataProvider,
    realtimeEventService,
    jobRunnerService,
    intervalMs,
  });

  async function getStaffAssistantStatus({ staffIdOrCode, now = new Date() }) {
    const operationalDate = operationalCalendarService.formatIstDate(now instanceof Date ? now : new Date(now));
    const pushSchemaReady = await staffPushService.ensureSchema().catch(() => false);
    const ctx = await dataProvider.loadStaffReminderContext({ staffIdOrCode, operationalDate, now }).catch(() => null);

    const shift = ctx ? engine.resolveShiftWindow(ctx.schedule, ctx.staff) : { configured: false, reason: 'shift_unconfigured' };
    const morningEval = ctx ? engine.evaluateMorningReminder({ ...ctx, operationalDate, now }) : null;
    const checkoutEval = ctx ? engine.evaluateCheckoutReminder({ ...ctx, operationalDate, now }) : null;
    const lastReminder = ctx
      ? stateStore.getLastReminderForStaff({
          staffId: ctx.staff.id,
          staffCode: ctx.staff.staff_code,
          operationalDate,
        })
      : stateStore.getLastReminderForStaff({ staffId: staffIdOrCode, operationalDate });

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
        reason: pushSchemaReady ? null : 'staff_push_subscriptions migration pending owner authorization',
      },
      persistence: {
        mode: stateStore.persistenceMode,
        durablePersistencePending: Boolean(stateStore.durablePersistencePending),
      },
      ttsProvider: {
        serverNeuralTtsConfigured: false,
        fallbackMode: 'browser_speech_synthesis',
        note: 'No approved neural TTS vendor configured; using browser SpeechSynthesis hi-IN female voice detection.',
      },
    };
  }

  return {
    engine,
    stateStore,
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
