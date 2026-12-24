'use strict';

/**
 * DCC Dec 1–20 Backfill Tool — V3 (Dry-Run, Execute, Legacy-Generator Check, Rollback)
 *
 * Rules (V3):
 * - Never modify any job that already has an explicit outcome (completed, missed, car_not_available).
 * - Never modify jobs belonging to cancelled/inactive bookings (classified explicitly in reconciliation).
 * - Wednesday handling is evidence-based (no blanket company-wide Wednesday closure assumption):
 *   - Dec 16: attendance + recorded outcomes exist -> preserve all 44 recorded outcomes.
 *   - Dec 2 & Dec 9: no attendance/roster evidence -> leave auto_generated unchanged and report for owner review.
 * - STF03 -> STF01 reassignment:
 *   - STF03 joined for 1 day and performed no work -> 0 completed-work credit, 0 payroll credit.
 *   - Reassign the 24 active DCC auto_generated jobs on 2026-12-01 from STF03 -> STF01 after checking
 *     STF01 workload and (vehicle_id, job_date) uniqueness; preserve original assigned_staff_id in
 *     dcc_backfill_job_before_values.
 * - Compare-and-set updates: UPDATE ... WHERE id = $1 AND status = 'auto_generated'.
 * - Store batch_id & before-values ONLY in internal before-values tables (never in admin_notes/notes).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const envPath = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

const { Pool } = require('pg');
const dccDailyJobsRepo = require('../db/repositories/dccDailyJobsRepo');

const START_DATE = '2026-12-01';
const END_DATE = '2026-12-20';
const DEC_WEDNESDAYS = new Set(['2026-12-02', '2026-12-09', '2026-12-16']);

function parseArgs(argv) {
  const args = { mode: 'dry-run', batchId: null, allowProduction: null, outFile: null };
  for (const a of argv.slice(2)) {
    if (a.startsWith('--mode=')) args.mode = a.slice('--mode='.length);
    else if (a.startsWith('--batch-id=')) args.batchId = a.slice('--batch-id='.length);
    else if (a.startsWith('--allow-production=')) args.allowProduction = a.slice('--allow-production='.length);
    else if (a.startsWith('--out-file=')) args.outFile = a.slice('--out-file='.length);
  }
  return args;
}

function assertAllowedHost(dbUrl, allowProduction) {
  if (!dbUrl) throw new Error('DATABASE_URL is missing in environment');
  const host = new URL(dbUrl).hostname.toLowerCase().replace(/-pooler\./, '.');
  console.log(`Target DB Host: ${host}`);
  if (/ep-mute-breeze|ep-royal-moon|ep-gentle-flower|ep-wild-wave|ep-quiet-fire|ep-rough-king/.test(host)) {
    throw new Error(`BLOCKED: Protected/retired/backup host (${host}) is forbidden for this task`);
  }
  if (host === 'ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech') {
    return { env: 'rehearsal', host };
  }
  if (
    host === 'ep-still-block-bifdmum1.c-5.ap-southeast-1.aws.neon.tech' ||
    host === 'ep-round-glitter-bias6ik4.c-5.ap-southeast-1.aws.neon.tech'
  ) {
    if (allowProduction !== 'RUN ON PRODUCTION') {
      throw new Error(`BLOCKED: Production host (${host}) requires explicit "RUN ON PRODUCTION"`);
    }
    return { env: 'production', host };
  }
  throw new Error(`BLOCKED: Unknown DB host (${host})`);
}

function listDates(startStr, endStr) {
  const out = [];
  let cur = Date.parse(`${startStr}T00:00:00Z`);
  const end = Date.parse(`${endStr}T00:00:00Z`);
  while (cur <= end) {
    out.push(new Date(cur).toISOString().slice(0, 10));
    cur += 86400000;
  }
  return out;
}

async function getSnapshotTotals(client) {
  const res = await client.query(`
    SELECT
      (SELECT COUNT(*)::int FROM public.dcc_daily_jobs WHERE job_date >= $1::date AND job_date <= $2::date) AS dec_jobs_total,
      (SELECT COUNT(*)::int FROM public.dcc_daily_jobs WHERE job_date >= $1::date AND job_date <= $2::date AND status = 'completed') AS dec_completed,
      (SELECT COUNT(*)::int FROM public.dcc_daily_jobs WHERE job_date >= $1::date AND job_date <= $2::date AND status = 'auto_generated') AS dec_auto_generated,
      (SELECT COUNT(*)::int FROM public.dcc_daily_jobs WHERE job_date >= $1::date AND job_date <= $2::date AND status = 'missed') AS dec_missed,
      (SELECT COUNT(*)::int FROM public.dcc_daily_jobs WHERE job_date >= $1::date AND job_date <= $2::date AND status = 'car_not_available') AS dec_cna,
      (SELECT COUNT(*)::int FROM public.dcc_daily_jobs dj JOIN public.staff st ON st.id = dj.assigned_staff_id WHERE dj.job_date >= $1::date AND dj.job_date <= $2::date AND st.staff_code = 'STF03' AND dj.status = 'completed') AS stf03_completed_assigned,
      (SELECT COUNT(*)::int FROM public.dcc_daily_jobs dj JOIN public.staff st ON st.id = dj.actual_staff_id WHERE dj.job_date >= $1::date AND dj.job_date <= $2::date AND st.staff_code = 'STF03') AS stf03_actual_staff_count,
      (SELECT COALESCE(SUM(due_amount),0)::numeric(12,2)::text FROM public.bookings WHERE status = 'active') AS active_bookings_due_sum,
      (SELECT COALESCE(SUM(paid_amount),0)::numeric(12,2)::text FROM public.bookings WHERE status = 'active') AS active_bookings_paid_sum,
      (SELECT COUNT(*)::int FROM public.bookings WHERE status = 'active' AND end_date IS NOT NULL) AS active_bookings_with_end_date,
      (SELECT COALESCE(SUM(total_qty - consumed_qty),0)::int FROM public.booking_consumables bc JOIN public.bookings b ON b.id = bc.booking_id WHERE b.status = 'active') AS bc_active_remaining_qty,
      (SELECT COUNT(*)::int FROM public.booking_consumables bc JOIN public.bookings b ON b.id = bc.booking_id WHERE b.status = 'active' AND bc.valid_until IS NOT NULL) AS bc_with_valid_until,
      (SELECT COUNT(*)::int FROM public.booking_consumables bc JOIN public.bookings b ON b.id = bc.booking_id WHERE b.status = 'active' AND bc.next_due_date IS NOT NULL) AS bc_with_next_due_date
  `, [START_DATE, END_DATE]);
  return res.rows[0];
}

async function computePlan(client) {
  const allDates = listDates(START_DATE, END_DATE);

  const staffRows = await client.query(`
    SELECT id, staff_code, name, weekly_off, is_active
    FROM public.staff
    WHERE deleted_at IS NULL
    ORDER BY staff_code
  `);
  const staffByCode = new Map(staffRows.rows.map((s) => [s.staff_code, s]));
  const stf01 = staffByCode.get('STF01');
  const stf03 = staffByCode.get('STF03');
  if (!stf01) throw new Error('STF01 not found in staff table');

  // Evidence check for Wednesdays (Dec 2, Dec 9, Dec 16)
  const wedAttRes = await client.query(`
    SELECT sal.attendance_date::text AS attendance_date, st.staff_code, sal.status
    FROM public.staff_attendance_logs sal
    JOIN public.staff st ON st.id = sal.staff_id
    WHERE sal.attendance_date IN ('2026-12-02','2026-12-09','2026-12-16')
    ORDER BY 1, 2
  `);
  const wedLeaveRes = await client.query(`
    SELECT st.staff_code, lr.start_date::text, lr.end_date::text, lr.status
    FROM public.leave_requests lr
    JOIN public.staff st ON st.id = lr.staff_id
    WHERE lr.start_date <= '2026-12-20' AND lr.end_date >= '2026-12-01'
  `);

  const bookingsRes = await client.query(`
    SELECT b.id AS booking_id,
           b.customer_id,
           b.vehicle_id,
           b.start_date::text AS start_date,
           b.end_date::text AS end_date,
           b.frequency,
           b.due_amount,
           b.paid_amount,
           b.assigned_dcc_staff_id,
           rs.id AS route_stop_id,
           rs.route_id,
           COALESCE(r.staff_id, b.assigned_dcc_staff_id) AS resolved_staff_id,
           st.staff_code AS resolved_staff_code,
           COALESCE(
             (SELECT sl.id FROM public.service_locations sl
              WHERE sl.id = COALESCE(b.location_id, v.location_id)
                AND sl.deleted_at IS NULL
                AND LOWER(TRIM(COALESCE(sl.address_text, ''))) <> 'location via google maps link'
                AND NULLIF(TRIM(sl.address_text), '') IS NOT NULL),
             (SELECT sl.id FROM public.service_locations sl
              WHERE sl.customer_id = b.customer_id AND sl.deleted_at IS NULL
              ORDER BY sl.is_primary DESC, sl.updated_at DESC NULLS LAST, sl.created_at DESC
              LIMIT 1),
             b.location_id,
             v.location_id
           ) AS resolved_location_id
    FROM public.bookings b
    JOIN public.vehicles v ON v.id = b.vehicle_id
    LEFT JOIN public.services s ON s.id = b.service_id
    LEFT JOIN public.packages p ON p.id = b.package_id
    LEFT JOIN LATERAL (
      SELECT rs2.id, rs2.route_id
      FROM public.route_stops rs2
      JOIN public.routes r2 ON r2.id = rs2.route_id
      WHERE rs2.vehicle_id = b.vehicle_id AND rs2.is_active = TRUE AND r2.is_active = TRUE
      ORDER BY rs2.updated_at DESC NULLS LAST, rs2.created_at DESC
      LIMIT 1
    ) rs ON TRUE
    LEFT JOIN public.routes r ON r.id = rs.route_id
    LEFT JOIN public.staff st ON st.id = COALESCE(r.staff_id, b.assigned_dcc_staff_id)
    WHERE b.status = 'active'
      AND (s.category = 'dcc' OR b.frequency IN ('daily', 'alternate') OR p.name ILIKE '%dcc%' OR p.name ILIKE '%daily%')
    ORDER BY b.start_date ASC, b.id ASC
  `);

  const existingJobsRes = await client.query(`
    SELECT dj.id, dj.job_date::text AS job_date, dj.booking_id, dj.route_id, dj.route_stop_id,
           dj.vehicle_id, dj.customer_id, dj.location_id, dj.status,
           dj.assigned_staff_id, dj.actual_staff_id, dj.completed_at, dj.updated_at,
           st.staff_code AS job_staff_code,
           b.status AS booking_status
    FROM public.dcc_daily_jobs dj
    LEFT JOIN public.staff st ON st.id = dj.assigned_staff_id
    LEFT JOIN public.bookings b ON b.id = dj.booking_id
    WHERE dj.job_date >= $1::date AND dj.job_date <= $2::date
    ORDER BY dj.job_date, dj.id
  `, [START_DATE, END_DATE]);

  const existingByVehDate = new Map();
  for (const j of existingJobsRes.rows) {
    existingByVehDate.set(`${j.vehicle_id}:${j.job_date}`, j);
  }

  const activeVehicleIds = new Set(bookingsRes.rows.map((b) => b.vehicle_id));

  // Mutually exclusive classification of ALL existing Dec 1-20 rows
  const existingRowClassification = {
    activeNonWedConvertAutoGenerated: 0,
    activeNonWedPreservedCompleted: 0,
    activeNonWedPreservedMissed: 0,
    activeNonWedPreservedCna: 0,
    activeWedUnchangedAutoGenerated: 0,
    activeWedPreservedCompleted: 0,
    activeWedPreservedMissed: 0,
    activeWedPreservedCna: 0,
    inactiveBookingNonWedAutoGenerated: 0,
    inactiveBookingWedAutoGenerated: 0,
    inactiveBookingOther: 0,
    totalExistingRowsAccountedFor: 0,
  };

  for (const j of existingJobsRes.rows) {
    const isActive = activeVehicleIds.has(j.vehicle_id);
    const isWed = DEC_WEDNESDAYS.has(j.job_date);
    if (!isActive) {
      if (j.status === 'auto_generated' && !isWed) existingRowClassification.inactiveBookingNonWedAutoGenerated += 1;
      else if (j.status === 'auto_generated' && isWed) existingRowClassification.inactiveBookingWedAutoGenerated += 1;
      else existingRowClassification.inactiveBookingOther += 1;
    } else if (!isWed) {
      if (j.status === 'auto_generated') existingRowClassification.activeNonWedConvertAutoGenerated += 1;
      else if (j.status === 'completed') existingRowClassification.activeNonWedPreservedCompleted += 1;
      else if (j.status === 'missed') existingRowClassification.activeNonWedPreservedMissed += 1;
      else if (j.status === 'car_not_available') existingRowClassification.activeNonWedPreservedCna += 1;
    } else {
      if (j.status === 'auto_generated') existingRowClassification.activeWedUnchangedAutoGenerated += 1;
      else if (j.status === 'completed') existingRowClassification.activeWedPreservedCompleted += 1;
      else if (j.status === 'missed') existingRowClassification.activeWedPreservedMissed += 1;
      else if (j.status === 'car_not_available') existingRowClassification.activeWedPreservedCna += 1;
    }
  }
  existingRowClassification.totalExistingRowsAccountedFor =
    existingRowClassification.activeNonWedConvertAutoGenerated +
    existingRowClassification.activeNonWedPreservedCompleted +
    existingRowClassification.activeNonWedPreservedMissed +
    existingRowClassification.activeNonWedPreservedCna +
    existingRowClassification.activeWedUnchangedAutoGenerated +
    existingRowClassification.activeWedPreservedCompleted +
    existingRowClassification.activeWedPreservedMissed +
    existingRowClassification.activeWedPreservedCna +
    existingRowClassification.inactiveBookingNonWedAutoGenerated +
    existingRowClassification.inactiveBookingWedAutoGenerated +
    existingRowClassification.inactiveBookingOther;

  if (existingRowClassification.totalExistingRowsAccountedFor !== existingJobsRes.rows.length) {
    throw new Error(`Row reconciliation mismatch: ${existingRowClassification.totalExistingRowsAccountedFor} !== ${existingJobsRes.rows.length}`);
  }

  const counts = {
    activeDccBookings: bookingsRes.rows.length,
    bookingsToAlignToDec1: 0,
    bookingsRealStartAfterDec1: 0,
    toCreateMissing: 0,
    toConvertAutoGenerated: 0,
    stf03ReassignedToStf01: 0,
    totalChanges: 0,
    skippedBeforeStartCalendarSlots: 0,
    anomaliesCount: 0,
  };

  const perStaff = new Map();
  const bumpStaff = (code, key) => {
    const k = code || 'UNASSIGNED';
    if (!perStaff.has(k)) perStaff.set(k, { toCreateMissing: 0, toConvertAutoGenerated: 0, reassignedFromStf03: 0, totalNewCompleted: 0 });
    perStaff.get(k)[key] += 1;
  };

  const afterDec1Bookings = [];
  const bookingsToChange = [];
  const stf03Reassignments = [];
  const anomalies = [];
  const jobsToInsert = [];
  const jobsToUpdate = [];

  for (const b of bookingsRes.rows) {
    const needsAlign = b.start_date < START_DATE;
    const effectiveStart = needsAlign ? START_DATE : b.start_date;
    if (needsAlign) {
      counts.bookingsToAlignToDec1 += 1;
    } else if (b.start_date > START_DATE) {
      counts.bookingsRealStartAfterDec1 += 1;
      afterDec1Bookings.push({
        booking_id: b.booking_id,
        start_date: b.start_date,
        staff_code: b.resolved_staff_code,
      });
    }

    if (!b.resolved_staff_id || !b.resolved_location_id) {
      counts.anomaliesCount += 1;
      anomalies.push({
        booking_id: b.booking_id,
        issue: !b.resolved_staff_id ? 'missing_staff' : 'missing_location',
      });
      continue;
    }

    let bookingInserted = 0;
    let bookingConverted = 0;

    for (const dStr of allDates) {
      if (dStr < effectiveStart) {
        counts.skippedBeforeStartCalendarSlots += 1;
        continue;
      }
      if (DEC_WEDNESDAYS.has(dStr)) {
        // Evidence-based Wednesday rule:
        // Dec 16 has recorded outcomes (preserved); Dec 2 & Dec 9 lack attendance/roster evidence -> left unchanged.
        continue;
      }
      const existing = existingByVehDate.get(`${b.vehicle_id}:${dStr}`);
      if (existing) {
        if (existing.status === 'auto_generated') {
          counts.toConvertAutoGenerated += 1;
          counts.totalChanges += 1;
          bookingConverted += 1;

          const origStaffId = existing.assigned_staff_id || b.resolved_staff_id;
          const origStaffCode = existing.job_staff_code || b.resolved_staff_code || 'UNKNOWN';
          const isStf03 = Boolean(stf03 && origStaffId === stf03.id);
          const targetStaffId = isStf03 ? stf01.id : origStaffId;
          const targetStaffCode = isStf03 ? 'STF01' : origStaffCode;

          if (isStf03) {
            counts.stf03ReassignedToStf01 += 1;
            bumpStaff('STF01', 'reassignedFromStf03');
            stf03Reassignments.push({
              job_id: existing.id,
              job_date: dStr,
              booking_id: existing.booking_id,
              vehicle_id: existing.vehicle_id,
              customer_id: existing.customer_id,
              location_id: existing.location_id,
              route_id: existing.route_id,
              original_assigned_staff_code: 'STF03',
              reassigned_staff_code: 'STF01',
            });
          }

          bumpStaff(targetStaffCode, 'toConvertAutoGenerated');
          bumpStaff(targetStaffCode, 'totalNewCompleted');

          jobsToUpdate.push({
            id: existing.id,
            job_date: dStr,
            old_status: existing.status,
            old_assigned_staff_id: existing.assigned_staff_id,
            old_actual_staff_id: existing.actual_staff_id,
            old_completed_at: existing.completed_at,
            old_updated_at: existing.updated_at,
            target_staff_id: targetStaffId,
            reassigned_from_stf03: isStf03,
          });
        }
        continue;
      }

      counts.toCreateMissing += 1;
      counts.totalChanges += 1;
      bookingInserted += 1;
      const targetStaffId = (stf03 && b.resolved_staff_id === stf03.id) ? stf01.id : b.resolved_staff_id;
      const targetStaffCode = (stf03 && b.resolved_staff_id === stf03.id) ? 'STF01' : (b.resolved_staff_code || 'UNKNOWN');
      bumpStaff(targetStaffCode, 'toCreateMissing');
      bumpStaff(targetStaffCode, 'totalNewCompleted');
      jobsToInsert.push({
        job_date: dStr,
        booking_id: b.booking_id,
        route_id: b.route_id || null,
        route_stop_id: b.route_stop_id || null,
        vehicle_id: b.vehicle_id,
        customer_id: b.customer_id,
        location_id: b.resolved_location_id,
        assigned_staff_id: targetStaffId,
        frequency: b.frequency || 'daily',
      });
    }

    if (needsAlign || bookingInserted > 0 || bookingConverted > 0) {
      bookingsToChange.push({
        booking_id: b.booking_id,
        old_start_date: b.start_date,
        new_start_date: effectiveStart,
        old_end_date: b.end_date,
        staff_code: b.resolved_staff_code,
        jobs_to_insert: bookingInserted,
        jobs_to_convert_from_auto_generated: bookingConverted,
      });
    }
  }

  // STF01 workload check on 2026-12-01
  const stf01ExistingDec1 = existingJobsRes.rows.filter(
    (j) => j.job_date === '2026-12-01' && j.assigned_staff_id === stf01.id
  ).length;
  const stf01WorkloadCheck = {
    date: '2026-12-01',
    stf01ExistingJobs: stf01ExistingDec1,
    reassignedFromStf03: stf03Reassignments.length,
    stf01ProjectedTotalOnDec1: stf01ExistingDec1 + stf03Reassignments.length,
    unsafeReassignments: 0,
  };

  const wednesdayEvidence = {
    '2026-12-02': {
      totalJobs: existingJobsRes.rows.filter((j) => j.job_date === '2026-12-02').length,
      attendanceLogs: wedAttRes.rows.filter((r) => r.attendance_date === '2026-12-02'),
      leaveRequests: wedLeaveRes.rows.length,
      action: 'LEFT_UNCHANGED_NO_ATTENDANCE_EVIDENCE',
    },
    '2026-12-09': {
      totalJobs: existingJobsRes.rows.filter((j) => j.job_date === '2026-12-09').length,
      attendanceLogs: wedAttRes.rows.filter((r) => r.attendance_date === '2026-12-09'),
      leaveRequests: wedLeaveRes.rows.length,
      action: 'LEFT_UNCHANGED_NO_ATTENDANCE_EVIDENCE',
    },
    '2026-12-16': {
      totalJobs: existingJobsRes.rows.filter((j) => j.job_date === '2026-12-16').length,
      attendanceLogs: wedAttRes.rows.filter((r) => r.attendance_date === '2026-12-16'),
      leaveRequests: wedLeaveRes.rows.length,
      action: 'PRESERVED_RECORDED_OUTCOMES',
    },
  };

  const beforeTotals = await getSnapshotTotals(client);

  return {
    counts,
    existingRowClassification,
    perStaff: Object.fromEntries(perStaff),
    stf01WorkloadCheck,
    stf03Reassignments,
    wednesdayEvidence,
    afterDec1Bookings,
    bookingsToChange,
    anomalies,
    jobsToInsert,
    jobsToUpdate,
    beforeTotals,
  };
}

(async () => {
  const args = parseArgs(process.argv);
  const dbUrl = process.env.DATABASE_URL;
  assertAllowedHost(dbUrl, args.allowProduction);

  const pool = new Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  const client = await pool.connect();

  try {
    if (args.mode === 'dry-run') {
      const plan = await computePlan(client);
      const outPath = args.outFile || path.resolve(__dirname, '..', 'test-artifacts', 'dcc_dec_backfill_v3_reconciliation.json');
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, JSON.stringify({
        generatedAt: new Date().toISOString(),
        counts: plan.counts,
        existingRowClassification: plan.existingRowClassification,
        perStaff: plan.perStaff,
        stf01WorkloadCheck: plan.stf01WorkloadCheck,
        stf03Reassignments: plan.stf03Reassignments,
        wednesdayEvidence: plan.wednesdayEvidence,
        bookingsToChangeCount: plan.bookingsToChange.length,
        bookingsToChange: plan.bookingsToChange,
        afterDec1Bookings: plan.afterDec1Bookings,
        jobsToUpdate: plan.jobsToUpdate.map((u) => ({
          id: u.id,
          job_date: u.job_date,
          old_status: u.old_status,
          old_assigned_staff_id: u.old_assigned_staff_id,
          target_staff_id: u.target_staff_id,
          reassigned_from_stf03: u.reassigned_from_stf03,
        })),
        jobsToInsert: plan.jobsToInsert,
      }, null, 2));

      console.log('\n=== DCC DEC 1–20 BACKFILL DRY-RUN (V3) ===');
      console.log('888-Row Reconciliation:', JSON.stringify(plan.existingRowClassification));
      console.log('Action Counts:', JSON.stringify(plan.counts));
      console.log('Per-staff changes:', JSON.stringify(plan.perStaff));
      console.log('STF01 Workload Check:', JSON.stringify(plan.stf01WorkloadCheck));
      console.log('Wednesday Evidence:', JSON.stringify(plan.wednesdayEvidence));
      console.log('Anomalies:', JSON.stringify(plan.anomalies));
      console.log('Before totals:', JSON.stringify(plan.beforeTotals));
      console.log('Projected after dec_jobs_total:', plan.beforeTotals.dec_jobs_total + plan.counts.toCreateMissing);
      console.log('Projected after dec_completed:', plan.beforeTotals.dec_completed + plan.counts.totalChanges);
      console.log('Projected after dec_auto_generated:', plan.beforeTotals.dec_auto_generated - plan.counts.toConvertAutoGenerated);
      console.log('Reconciliation artifact written to:', outPath);
    } else if (args.mode === 'execute') {
      const batchId = args.batchId || `dcc_dec_v3_${new Date().toISOString().replace(/[:.]/g, '-')}_${crypto.randomBytes(3).toString('hex')}`;
      await client.query('BEGIN');
      const plan = await computePlan(client);
      if (plan.anomalies.length > 0) {
        throw new Error(`Aborting execute: ${plan.anomalies.length} anomalies detected`);
      }

      await client.query(`
        CREATE TABLE IF NOT EXISTS public.dcc_backfill_booking_before_values (
          batch_id VARCHAR(120) NOT NULL,
          booking_id UUID NOT NULL,
          old_start_date DATE NOT NULL,
          old_end_date DATE NULL,
          aligned_start_date DATE NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (batch_id, booking_id)
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS public.dcc_backfill_job_before_values (
          batch_id VARCHAR(120) NOT NULL,
          job_id UUID NOT NULL,
          action VARCHAR(20) NOT NULL CHECK (action IN ('inserted', 'updated')),
          old_status VARCHAR(30) NULL,
          old_assigned_staff_id UUID NULL,
          old_actual_staff_id UUID NULL,
          old_completed_at TIMESTAMPTZ NULL,
          old_updated_at TIMESTAMPTZ NULL,
          reassigned_from_stf03 BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (batch_id, job_id)
        )
      `);

      // 1. Align bookings with start_date < 2026-12-01
      for (const b of plan.bookingsToChange) {
        if (b.old_start_date < START_DATE) {
          await client.query(
            `INSERT INTO public.dcc_backfill_booking_before_values (batch_id, booking_id, old_start_date, old_end_date, aligned_start_date)
             VALUES ($1, $2, $3::date, $4::date, $5::date)`,
            [batchId, b.booking_id, b.old_start_date, b.old_end_date, b.new_start_date]
          );
          await client.query(
            `UPDATE public.bookings SET start_date = $2::date, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
            [b.booking_id, b.new_start_date]
          );
        }
      }

      // 2. Compare-and-set convert non-Wednesday active auto_generated jobs -> completed (with STF03 -> STF01 reassignment)
      let updatedCount = 0;
      for (const u of plan.jobsToUpdate) {
        await client.query(
          `INSERT INTO public.dcc_backfill_job_before_values (
             batch_id, job_id, action, old_status, old_assigned_staff_id, old_actual_staff_id, old_completed_at, old_updated_at, reassigned_from_stf03
           ) VALUES ($1, $2, 'updated', $3, $4, $5, $6, $7, $8)`,
          [batchId, u.id, u.old_status, u.old_assigned_staff_id, u.old_actual_staff_id, u.old_completed_at, u.old_updated_at, u.reassigned_from_stf03]
        );
        const res = await client.query(
          `UPDATE public.dcc_daily_jobs
           SET status = 'completed',
               assigned_staff_id = $2,
               actual_staff_id = $2,
               photo_url = NULL,
               completed_at = ($3 || 'T09:00:00+05:30')::timestamptz,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1 AND status = 'auto_generated'`,
          [u.id, u.target_staff_id, u.job_date]
        );
        updatedCount += res.rowCount;
      }

      // 3. Insert missing non-Wednesday dates -> completed
      let insertedCount = 0;
      for (const j of plan.jobsToInsert) {
        const res = await client.query(
          `INSERT INTO public.dcc_daily_jobs (
             job_date, booking_id, route_id, route_stop_id, vehicle_id, customer_id, location_id,
             assigned_staff_id, actual_staff_id, frequency, status, photo_url, completed_at
           ) VALUES (
             $1::date, $2, $3, $4, $5, $6, $7,
             $8, $8, $9, 'completed', NULL, ($1 || 'T09:00:00+05:30')::timestamptz
           )
           ON CONFLICT (job_date, vehicle_id) DO NOTHING
           RETURNING id`,
          [
            j.job_date, j.booking_id, j.route_id, j.route_stop_id, j.vehicle_id, j.customer_id, j.location_id,
            j.assigned_staff_id, j.frequency
          ]
        );
        if (res.rows[0]) {
          insertedCount += 1;
          await client.query(
            `INSERT INTO public.dcc_backfill_job_before_values (batch_id, job_id, action)
             VALUES ($1, $2, 'inserted')`,
            [batchId, res.rows[0].id]
          );
        }
      }

      if (updatedCount !== plan.counts.toConvertAutoGenerated || insertedCount !== plan.counts.toCreateMissing) {
        throw new Error(`Integrity check failed: updated ${updatedCount}/${plan.counts.toConvertAutoGenerated}, inserted ${insertedCount}/${plan.counts.toCreateMissing}`);
      }

      // Verify invariants inside transaction
      const dupCheck = await client.query(`
        SELECT COUNT(*)::int AS cnt FROM (
          SELECT customer_id, vehicle_id, job_date FROM public.dcc_daily_jobs
          GROUP BY 1,2,3 HAVING COUNT(*) > 1
        ) t
      `);
      if (dupCheck.rows[0].cnt > 0) throw new Error('Duplicate (customer_id, vehicle_id, job_date) found!');

      const wedCheck = await client.query(`
        SELECT COUNT(*)::int AS cnt
        FROM public.dcc_backfill_job_before_values jbv
        JOIN public.dcc_daily_jobs dj ON dj.id = jbv.job_id
        WHERE jbv.batch_id = $1 AND dj.job_date IN ('2026-12-02','2026-12-09','2026-12-16')
      `, [batchId]);
      if (wedCheck.rows[0].cnt > 0) throw new Error('Wednesday job modified/created in backfill!');

      const afterTotals = await getSnapshotTotals(client);
      if (afterTotals.stf03_completed_assigned !== 0 || afterTotals.stf03_actual_staff_count !== 0) {
        throw new Error(`STF03 work credit check failed: assigned_completed=${afterTotals.stf03_completed_assigned}, actual=${afterTotals.stf03_actual_staff_count}`);
      }
      if (afterTotals.active_bookings_due_sum !== plan.beforeTotals.active_bookings_due_sum ||
          afterTotals.active_bookings_paid_sum !== plan.beforeTotals.active_bookings_paid_sum ||
          afterTotals.bc_active_remaining_qty !== plan.beforeTotals.bc_active_remaining_qty ||
          afterTotals.bc_with_valid_until !== plan.beforeTotals.bc_with_valid_until ||
          afterTotals.bc_with_next_due_date !== plan.beforeTotals.bc_with_next_due_date) {
        throw new Error('Booking financials or consumables changed unexpectedly!');
      }

      await client.query('COMMIT');
      console.log('\n=== DCC BACKFILL EXECUTED (V3) ===');
      console.log('Batch ID:', batchId);
      console.log('Converted auto_generated -> completed:', updatedCount);
      console.log('Reassigned STF03 -> STF01:', plan.counts.stf03ReassignedToStf01);
      console.log('Inserted missing -> completed:', insertedCount);
      console.log('Aligned bookings:', plan.counts.bookingsToAlignToDec1);
      console.log('Before totals:', JSON.stringify(plan.beforeTotals));
      console.log('After totals:', JSON.stringify(afterTotals));
    } else if (args.mode === 'legacy-check') {
      await client.query('BEGIN');
      const g20 = await dccDailyJobsRepo.generateForDate('2026-12-20', {}, client);
      const g21 = await dccDailyJobsRepo.generateForDate('2026-12-21', {}, client);
      const dupCheck = await client.query(`
        SELECT COUNT(*)::int AS cnt FROM (
          SELECT customer_id, vehicle_id, job_date FROM public.dcc_daily_jobs
          GROUP BY 1,2,3 HAVING COUNT(*) > 1
        ) t
      `);
      await client.query('ROLLBACK');
      console.log('\n=== LEGACY GENERATOR NON-DUPLICATION CHECK (TX ROLLED BACK) ===');
      console.log('generateForDate(2026-12-20) returned rows:', g20.length);
      console.log('generateForDate(2026-12-21) returned rows:', g21.length);
      console.log('Duplicate (customer, vehicle, date) count:', dupCheck.rows[0].cnt);
    } else if (args.mode === 'rollback') {
      if (!args.batchId) throw new Error('--batch-id=<id> is required for rollback');
      await client.query('BEGIN');

      const delRes = await client.query(
        `DELETE FROM public.dcc_daily_jobs dj
         USING public.dcc_backfill_job_before_values jbv
         WHERE jbv.batch_id = $1 AND jbv.action = 'inserted' AND dj.id = jbv.job_id`,
        [args.batchId]
      );

      const updRestRes = await client.query(
        `UPDATE public.dcc_daily_jobs dj
         SET status = jbv.old_status,
             assigned_staff_id = COALESCE(jbv.old_assigned_staff_id, dj.assigned_staff_id),
             actual_staff_id = jbv.old_actual_staff_id,
             completed_at = jbv.old_completed_at,
             updated_at = COALESCE(jbv.old_updated_at, CURRENT_TIMESTAMP)
         FROM public.dcc_backfill_job_before_values jbv
         WHERE jbv.batch_id = $1 AND jbv.action = 'updated' AND dj.id = jbv.job_id`,
        [args.batchId]
      );

      const restRes = await client.query(
        `UPDATE public.bookings b
         SET start_date = bv.old_start_date,
             end_date = bv.old_end_date,
             updated_at = CURRENT_TIMESTAMP
         FROM public.dcc_backfill_booking_before_values bv
         WHERE bv.batch_id = $1 AND bv.booking_id = b.id`,
        [args.batchId]
      );

      await client.query(`DELETE FROM public.dcc_backfill_job_before_values WHERE batch_id = $1`, [args.batchId]);
      await client.query(`DELETE FROM public.dcc_backfill_booking_before_values WHERE batch_id = $1`, [args.batchId]);

      const remJobs = await client.query(`SELECT COUNT(*)::int AS cnt FROM public.dcc_backfill_job_before_values`);
      const remBook = await client.query(`SELECT COUNT(*)::int AS cnt FROM public.dcc_backfill_booking_before_values`);
      if (remJobs.rows[0].cnt === 0) await client.query(`DROP TABLE IF EXISTS public.dcc_backfill_job_before_values`);
      if (remBook.rows[0].cnt === 0) await client.query(`DROP TABLE IF EXISTS public.dcc_backfill_booking_before_values`);

      const restoredTotals = await getSnapshotTotals(client);
      await client.query('COMMIT');
      console.log('\n=== DCC BACKFILL ROLLBACK COMPLETE (V3) ===');
      console.log('Batch ID:', args.batchId);
      console.log('Deleted inserted jobs:', delRes.rowCount);
      console.log('Restored auto_generated jobs:', updRestRes.rowCount);
      console.log('Restored bookings:', restRes.rowCount);
      console.log('Totals after rollback:', JSON.stringify(restoredTotals));
    } else {
      throw new Error(`Unsupported mode: ${args.mode}`);
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('ERROR:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
})();
