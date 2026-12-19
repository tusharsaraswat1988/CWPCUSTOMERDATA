/**
 * Entitlement History & Service Consumption Audit Service (Workstream 04)
 * Strictly read-only: queries booking_consumables, entitlement_visit_events,
 * service_jobs, dcc_daily_jobs, slot_reservations, and audit_logs.
 * Never mutates balances, reservations, snapshots, or historical events.
 */
'use strict';

const orgScopeService = require('./orgScopeService');

function shortRef(prefix, id) {
  if (!id) return null;
  const clean = String(id).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return `${prefix}-${clean.slice(0, 8)}`;
}

function toIstDateStr(val) {
  if (!val) return null;
  if (val instanceof Date) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(val);
  }
  const s = String(val);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  }
  return s.slice(0, 10);
}

function toIsoTimestamp(val) {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function assertScopeForBooking(scope, booking) {
  if (!scope) return;
  if (scope.role === 'customer') {
    if (!scope.customerId || String(booking.customer_id) !== String(scope.customerId)) {
      const err = new Error('Forbidden: booking belongs to another customer');
      err.statusCode = 403;
      err.code = 'FORBIDDEN';
      throw err;
    }
    return;
  }
  const buId = booking.business_unit_id || null;
  if (buId) orgScopeService.assertBusinessUnitAccess(scope, buId);
}

async function loadAuthorizedBookingAndConsumable(db, bookingId, consumableId, scope) {
  const bRes = await db.query(
    `SELECT b.*,
            c.name AS customer_name,
            c.phone AS customer_phone,
            p.name AS package_name,
            s.name AS booking_service_name
     FROM public.bookings b
     JOIN public.customers c ON c.id = b.customer_id
     LEFT JOIN public.packages p ON p.id = b.package_id
     LEFT JOIN public.services s ON s.id = b.service_id
     WHERE b.id = $1
     LIMIT 1`,
    [bookingId]
  );
  const booking = bRes.rows[0];
  if (!booking) {
    const err = new Error('Booking not found');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  assertScopeForBooking(scope, booking);

  const cRes = await db.query(
    `SELECT bc.*,
            s.name AS service_name,
            s.category AS catalog_category,
            s.duration_minutes
     FROM public.booking_consumables bc
     JOIN public.services s ON s.id = bc.service_id
     WHERE bc.id = $1 AND bc.booking_id = $2
     LIMIT 1`,
    [consumableId, bookingId]
  );
  const consumable = cRes.rows[0];
  if (!consumable) {
    const err = new Error('Consumable entitlement not found for this booking');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  return { booking, consumable };
}

function buildSummary(booking, consumable, dccStats = null) {
  const totalQty = Number(consumable.total_qty || 0);
  const reservedQty = Number(consumable.reserved_qty || 0);
  const consumedQty = Number(consumable.consumed_qty || 0);
  const availableQty = Math.max(0, totalQty - reservedQty - consumedQty);
  const isDcc = consumable.service_category === 'dcc' || consumable.cadence_mode === 'dcc_recurring';

  return {
    bookingRef: shortRef('BK', booking.id),
    consumableRef: shortRef('ENT', consumable.id),
    customerName: booking.customer_name || 'Customer',
    packageName: booking.package_name || booking.booking_service_name || consumable.service_name,
    serviceName: consumable.service_name,
    serviceCategory: consumable.service_category,
    isDcc,
    purchaseDate: toIstDateStr(booking.start_date || booking.created_at),
    validFrom: toIstDateStr(consumable.valid_from),
    validUntil: toIstDateStr(consumable.valid_until),
    totalQty,
    consumedQty,
    reservedQty,
    availableQty,
    frequency: consumable.frequency || 'one_time',
    cadenceMode: consumable.cadence_mode,
    intervalDays: consumable.interval_days || null,
    status: consumable.status,
    lastCompletedAt: toIsoTimestamp(consumable.last_completed_at),
    nextDueDate: toIstDateStr(consumable.next_due_date),
    durationMinutes: consumable.duration_minutes || null,
    dccStats,
  };
}

function mapVisitEventPresentation(eventType) {
  switch (String(eventType || '').toLowerCase()) {
    case 'reserved':
      return {
        category: 'reservation',
        filterTags: ['scheduled', 'reservation'],
        eventLabel: 'Scheduled',
        statusLabel: 'Reserved',
        quantityDelta: 1,
        tone: 'info',
      };
    case 'started':
      return {
        category: 'scheduled',
        filterTags: ['scheduled'],
        eventLabel: 'Started',
        statusLabel: 'In Progress',
        quantityDelta: 0,
        tone: 'info',
      };
    case 'consumed':
    case 'completed':
      return {
        category: 'consumption',
        filterTags: ['completed', 'consumption'],
        eventLabel: 'Completed',
        statusLabel: 'Consumed',
        quantityDelta: 1,
        tone: 'success',
      };
    case 'released':
    case 'cancelled':
      return {
        category: 'cancelled',
        filterTags: ['cancelled', 'reservation'],
        eventLabel: 'Cancelled',
        statusLabel: 'Released',
        quantityDelta: 0,
        tone: 'warning',
      };
    case 'rescheduled':
      return {
        category: 'rescheduled',
        filterTags: ['rescheduled'],
        eventLabel: 'Rescheduled',
        statusLabel: 'Rescheduled',
        quantityDelta: 0,
        tone: 'neutral',
      };
    default:
      return {
        category: 'other',
        filterTags: ['other'],
        eventLabel: String(eventType || 'Event'),
        statusLabel: String(eventType || 'Recorded'),
        quantityDelta: 0,
        tone: 'neutral',
      };
  }
}

/**
 * Deduplicate and assemble non-DCC timeline from entitlement_visit_events,
 * legacy service_jobs (without visit events), and audit_logs.
 */
function assembleNonDccTimeline({ consumable, visitEvents = [], serviceJobs = [], auditLogs = [] }) {
  const timeline = [];
  const integrityWarnings = [];
  const jobsById = new Map(serviceJobs.map((j) => [String(j.id), j]));
  const eventsByJob = new Map();

  for (const ev of visitEvents) {
    const jKey = ev.service_job_id ? String(ev.service_job_id) : `nojob:${ev.id}`;
    if (!eventsByJob.has(jKey)) eventsByJob.set(jKey, []);
    eventsByJob.get(jKey).push(ev);
  }

  const jobsWithEvents = new Set();
  const consumedJobIds = new Set();

  for (const [jKey, evList] of eventsByJob.entries()) {
    if (!jKey.startsWith('nojob:')) jobsWithEvents.add(jKey);

    // Prevent double-counting if both 'completed' and 'consumed' exist for the same visit
    const hasConsumed = evList.some((e) => e.event_type === 'consumed');
    let emittedCompletion = false;

    for (const ev of evList) {
      if ((ev.event_type === 'completed' || ev.event_type === 'consumed')) {
        if (hasConsumed && ev.event_type === 'completed') continue;
        if (emittedCompletion) continue;
        emittedCompletion = true;
        if (ev.service_job_id) consumedJobIds.add(String(ev.service_job_id));
      }

      const job = ev.service_job_id ? jobsById.get(String(ev.service_job_id)) : null;
      const pres = mapVisitEventPresentation(ev.event_type);
      const ts = toIsoTimestamp(ev.created_at) || toIsoTimestamp(job?.completed_at) || toIsoTimestamp(job?.created_at);
      const eventDate = toIstDateStr(ev.created_at) || toIstDateStr(ev.metadata?.newDate) || toIstDateStr(ev.metadata?.scheduledDate) || toIstDateStr(job?.scheduled_date);

      timeline.push({
        eventId: `eve:${ev.id}`,
        eventRef: shortRef('EV', ev.id),
        visitRef: job ? shortRef('JOB', job.id) : null,
        sourceTable: 'entitlement_visit_events',
        isLegacyRecord: false,
        timestampFallback: !ev.created_at,
        eventType: ev.event_type,
        eventLabel: pres.eventLabel,
        statusLabel: pres.statusLabel,
        category: pres.category,
        filterTags: pres.filterTags,
        tone: pres.tone,
        quantityDelta: pres.quantityDelta,
        eventTimestamp: ts,
        eventDate,
        scheduledDate: toIstDateStr(ev.metadata?.newDate || ev.metadata?.scheduledDate || job?.scheduled_date),
        scheduledTime: ev.metadata?.newTime || ev.metadata?.scheduledTime || (job?.scheduled_time ? String(job.scheduled_time).slice(0, 5) : null),
        staffName: job?.assigned_staff_name || null,
        actor: ev.actor || null,
        reason: ev.reason || null,
        visitStatus: job?.status || null,
        metadata: ev.metadata || {},
        _raw: { ev, job },
      });
    }
  }

  // Legacy service_jobs (predating WS03 entitlement_visit_events)
  const legacyCompletedJobIds = new Set();
  const activeOpenJobIds = new Set();

  for (const job of serviceJobs) {
    const st = String(job.status || '').toLowerCase();
    if (['scheduled', 'assigned', 'enrolled', 'in_progress'].includes(st)) {
      activeOpenJobIds.add(String(job.id));
    }
    if (['completed', 'verified'].includes(st)) {
      if (jobsWithEvents.has(String(job.id))) {
        consumedJobIds.add(String(job.id));
      } else {
        legacyCompletedJobIds.add(String(job.id));
      }
    }

    if (jobsWithEvents.has(String(job.id))) continue;

    // Emit scheduled/reserved record if scheduled_date or created_at exists
    const schedTs = toIsoTimestamp(job.created_at) || (job.scheduled_date ? `${toIstDateStr(job.scheduled_date)}T00:00:00+05:30` : null);
    timeline.push({
      eventId: `sj:${job.id}:scheduled`,
      eventRef: shortRef('JOB', job.id),
      visitRef: shortRef('JOB', job.id),
      sourceTable: 'service_jobs',
      isLegacyRecord: true,
      timestampFallback: !job.created_at,
      eventType: 'reserved',
      eventLabel: 'Scheduled (Legacy)',
      statusLabel: ['scheduled', 'assigned', 'enrolled', 'in_progress'].includes(st) ? 'Reserved' : 'Scheduled',
      category: 'reservation',
      filterTags: ['scheduled', 'reservation'],
      tone: 'info',
      quantityDelta: ['scheduled', 'assigned', 'enrolled', 'in_progress'].includes(st) ? 1 : 0,
      eventTimestamp: schedTs,
      eventDate: toIstDateStr(job.scheduled_date || job.created_at),
      scheduledDate: toIstDateStr(job.scheduled_date),
      scheduledTime: job.scheduled_time ? String(job.scheduled_time).slice(0, 5) : null,
      staffName: job.assigned_staff_name || null,
      actor: 'legacy-system',
      reason: null,
      visitStatus: job.status,
      metadata: {},
      _raw: { job, milestone: 'scheduled' },
    });

    if (['completed', 'verified'].includes(st)) {
      const compTs = toIsoTimestamp(job.completed_at) || toIsoTimestamp(job.verified_at) || toIsoTimestamp(job.updated_at) || schedTs;
      timeline.push({
        eventId: `sj:${job.id}:completed`,
        eventRef: shortRef('JOB', job.id),
        visitRef: shortRef('JOB', job.id),
        sourceTable: 'service_jobs',
        isLegacyRecord: true,
        timestampFallback: !job.completed_at && !job.verified_at,
        eventType: 'consumed',
        eventLabel: 'Completed (Legacy)',
        statusLabel: 'Consumed',
        category: 'consumption',
        filterTags: ['completed', 'consumption'],
        tone: 'success',
        quantityDelta: 1,
        eventTimestamp: compTs,
        eventDate: toIstDateStr(compTs || job.scheduled_date),
        scheduledDate: toIstDateStr(job.scheduled_date),
        scheduledTime: job.scheduled_time ? String(job.scheduled_time).slice(0, 5) : null,
        staffName: job.assigned_staff_name || null,
        actor: job.verified_by || 'staff',
        reason: null,
        visitStatus: job.status,
        metadata: {},
        _raw: { job, milestone: 'completed' },
      });
    } else if (st === 'cancelled') {
      const cancelTs = toIsoTimestamp(job.updated_at) || schedTs;
      timeline.push({
        eventId: `sj:${job.id}:cancelled`,
        eventRef: shortRef('JOB', job.id),
        visitRef: shortRef('JOB', job.id),
        sourceTable: 'service_jobs',
        isLegacyRecord: true,
        timestampFallback: !job.updated_at,
        eventType: 'released',
        eventLabel: 'Cancelled (Legacy)',
        statusLabel: 'Released',
        category: 'cancelled',
        filterTags: ['cancelled', 'reservation'],
        tone: 'warning',
        quantityDelta: 0,
        eventTimestamp: cancelTs,
        eventDate: toIstDateStr(cancelTs || job.scheduled_date),
        scheduledDate: toIstDateStr(job.scheduled_date),
        scheduledTime: job.scheduled_time ? String(job.scheduled_time).slice(0, 5) : null,
        staffName: job.assigned_staff_name || null,
        actor: null,
        reason: job.notes || null,
        visitStatus: job.status,
        metadata: {},
        _raw: { job, milestone: 'cancelled' },
      });
    }
  }

  // Admin adjustments / reschedules from audit_logs if not already in entitlement_visit_events
  for (const log of auditLogs) {
    if (log.action === 'ENTITLEMENT_ADJUSTMENT' || log.action === 'CONSUMABLE_ADJUSTED') {
      timeline.push({
        eventId: `audit:${log.id}`,
        eventRef: `AUD-${log.id}`,
        visitRef: null,
        sourceTable: 'audit_logs',
        isLegacyRecord: false,
        timestampFallback: !log.created_at,
        eventType: 'admin_adjustment',
        eventLabel: 'Admin Adjustment',
        statusLabel: 'Adjusted',
        category: 'adjustment',
        filterTags: ['adjustment'],
        tone: 'neutral',
        quantityDelta: 0,
        eventTimestamp: toIsoTimestamp(log.created_at),
        eventDate: toIstDateStr(log.created_at),
        scheduledDate: null,
        scheduledTime: null,
        staffName: null,
        actor: log.changed_by || 'admin',
        reason: log.after_state?.reason || null,
        visitStatus: null,
        metadata: { beforeState: log.before_state, afterState: log.after_state },
        _raw: { auditLog: log },
      });
    }
  }

  // Integrity checks (non-mutating)
  const linkedConsumedCount = consumedJobIds.size + legacyCompletedJobIds.size;
  const authoritativeConsumed = Number(consumable.consumed_qty || 0);
  if (authoritativeConsumed !== linkedConsumedCount) {
    integrityWarnings.push(
      `Authoritative consumed balance (${authoritativeConsumed}) differs from linked visit completion records (${linkedConsumedCount}). This may reflect legacy backfill balances or direct admin adjustments.`
    );
  }
  const authoritativeReserved = Number(consumable.reserved_qty || 0);
  if (authoritativeReserved !== activeOpenJobIds.size) {
    integrityWarnings.push(
      `Authoritative reserved balance (${authoritativeReserved}) differs from currently open scheduled visits (${activeOpenJobIds.size}).`
    );
  }

  return { timeline, integrityWarnings };
}

function assembleDccTimeline({ dccJobs = [] }) {
  const timeline = [];
  const stats = {
    totalJobs: dccJobs.length,
    completedJobs: 0,
    missedJobs: 0,
    carNotAvailableJobs: 0,
    autoGeneratedJobs: 0,
  };

  for (const job of dccJobs) {
    const st = String(job.status || '').toLowerCase();
    let eventLabel = 'Scheduled (Auto)';
    let statusLabel = 'Scheduled';
    let filterTags = ['scheduled'];
    let tone = 'info';

    if (st === 'completed') {
      stats.completedJobs += 1;
      eventLabel = 'Daily Clean Completed';
      statusLabel = 'Completed';
      filterTags = ['completed'];
      tone = 'success';
    } else if (st === 'missed') {
      stats.missedJobs += 1;
      eventLabel = 'Daily Clean Missed';
      statusLabel = 'Missed';
      filterTags = ['cancelled'];
      tone = 'warning';
    } else if (st === 'car_not_available') {
      stats.carNotAvailableJobs += 1;
      eventLabel = 'Car Not Available';
      statusLabel = 'Skipped';
      filterTags = ['cancelled'];
      tone = 'warning';
    } else {
      stats.autoGeneratedJobs += 1;
    }

    const ts = toIsoTimestamp(job.completed_at) || (job.job_date ? `${toIstDateStr(job.job_date)}T06:00:00+05:30` : toIsoTimestamp(job.created_at));
    const staffName = job.actual_staff_name || job.assigned_staff_name || null;

    timeline.push({
      eventId: `dcc:${job.id}`,
      eventRef: shortRef('DCC', job.id),
      visitRef: shortRef('DCC', job.id),
      sourceTable: 'dcc_daily_jobs',
      isLegacyRecord: false,
      timestampFallback: !job.completed_at,
      eventType: `dcc_${st || 'scheduled'}`,
      eventLabel,
      statusLabel,
      category: 'dcc',
      filterTags,
      tone,
      quantityDelta: null, // DCC is recurring, not unit-deducted
      eventTimestamp: ts,
      eventDate: toIstDateStr(job.job_date || job.completed_at || job.created_at),
      scheduledDate: toIstDateStr(job.job_date),
      scheduledTime: null,
      staffName,
      actor: staffName,
      reason: job.notes || job.admin_notes || null,
      visitStatus: job.status,
      verificationStatus: job.gps_verified ? 'GPS Verified' : (job.photo_url ? 'Photo Logged' : (st === 'completed' ? 'Completed' : 'Pending')),
      metadata: {
        routeName: job.route_name || null,
        hasPhoto: Boolean(job.photo_url),
        gpsVerified: Boolean(job.gps_verified),
      },
      _raw: { dccJob: job },
    });
  }

  return { timeline, stats, integrityWarnings: [] };
}

function sortFilterAndPaginateTimeline(timeline, { eventType = 'all', startDate = null, endDate = null, search = '', page = 1, pageSize = 25 } = {}) {
  const normFilter = String(eventType || 'all').toLowerCase();
  const normSearch = String(search || '').trim().toLowerCase();

  let filtered = timeline.filter((item) => {
    if (normFilter !== 'all') {
      if (!Array.isArray(item.filterTags) || !item.filterTags.includes(normFilter)) {
        return false;
      }
    }
    if (startDate && item.eventDate && item.eventDate < startDate) return false;
    if (endDate && item.eventDate && item.eventDate > endDate) return false;
    if (normSearch) {
      const hay = [
        item.eventLabel,
        item.statusLabel,
        item.staffName,
        item.actor,
        item.reason,
        item.eventRef,
        item.visitRef,
        item.eventDate,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(normSearch)) return false;
    }
    return true;
  });

  // Sort newest first; items missing exact timestamp use deterministic fallback ordering
  filtered.sort((a, b) => {
    const ta = a.eventTimestamp ? Date.parse(a.eventTimestamp) : 0;
    const tb = b.eventTimestamp ? Date.parse(b.eventTimestamp) : 0;
    if (tb !== ta) return tb - ta;
    return String(b.eventId).localeCompare(String(a.eventId));
  });

  const safePageSize = Math.min(100, Math.max(1, Number(pageSize) || 25));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / safePageSize));
  const safePage = Math.min(totalPages, Math.max(1, Number(page) || 1));
  const offset = (safePage - 1) * safePageSize;

  const events = filtered.slice(offset, offset + safePageSize).map(({ _raw, ...pub }) => pub);

  return {
    events,
    pagination: {
      page: safePage,
      pageSize: safePageSize,
      total,
      totalPages,
    },
  };
}

async function fetchRawRecordsForConsumable(db, booking, consumable) {
  const isDcc = consumable.service_category === 'dcc' || consumable.cadence_mode === 'dcc_recurring';
  if (isDcc) {
    const dccRes = await db.query(
      `SELECT dj.*,
              sa.name AS assigned_staff_name,
              sb.name AS actual_staff_name,
              r.name AS route_name
       FROM public.dcc_daily_jobs dj
       LEFT JOIN public.staff sa ON sa.id = dj.assigned_staff_id
       LEFT JOIN public.staff sb ON sb.id = dj.actual_staff_id
       LEFT JOIN public.routes r ON r.id = dj.route_id
       WHERE dj.booking_id = $1
       ORDER BY dj.job_date DESC, dj.created_at DESC
       LIMIT 500`,
      [booking.id]
    );
    return { isDcc: true, dccJobs: dccRes.rows, visitEvents: [], serviceJobs: [], auditLogs: [] };
  }

  const [evRes, sjRes] = await Promise.all([
    db.query(
      `SELECT eve.*,
              sr.slot_date,
              sr.slot_time,
              sr.duration_minutes AS slot_duration_minutes,
              sr.status AS slot_status
       FROM public.entitlement_visit_events eve
       LEFT JOIN public.slot_reservations sr ON sr.id = eve.slot_reservation_id
       WHERE eve.consumable_id = $1 AND eve.booking_id = $2
       ORDER BY eve.created_at DESC`,
      [consumable.id, booking.id]
    ),
    db.query(
      `SELECT sj.*,
              st.name AS assigned_staff_name,
              sr.slot_date,
              sr.slot_time,
              sr.duration_minutes AS slot_duration_minutes,
              sr.status AS slot_status
       FROM public.service_jobs sj
       LEFT JOIN public.staff st ON st.id = sj.assigned_staff_id
       LEFT JOIN public.slot_reservations sr ON sr.id = sj.slot_reservation_id
       WHERE sj.booking_id = $1
         AND sj.deleted_at IS NULL
         AND (
           sj.consumable_id = $2
           OR (
             sj.consumable_id IS NULL
             AND (
               sj.service_id = $3
               OR (sj.service_id IS NULL AND sj.service_category = $4)
             )
           )
         )
       ORDER BY sj.scheduled_date DESC, sj.created_at DESC`,
      [booking.id, consumable.id, consumable.service_id, consumable.service_category]
    ),
  ]);

  const entityIds = [String(consumable.id), ...sjRes.rows.map((j) => String(j.id))];
  const auditRes = entityIds.length
    ? await db.query(
        `SELECT *
         FROM public.audit_logs
         WHERE entity_type IN ('service_job', 'booking_consumable')
           AND entity_id = ANY($1::text[])
         ORDER BY created_at DESC
         LIMIT 200`,
        [entityIds]
      )
    : { rows: [] };

  return {
    isDcc: false,
    dccJobs: [],
    visitEvents: evRes.rows,
    serviceJobs: sjRes.rows,
    auditLogs: auditRes.rows,
  };
}

async function getConsumableHistory(db, { bookingId, consumableId, scope, filters = {} }) {
  const { booking, consumable } = await loadAuthorizedBookingAndConsumable(db, bookingId, consumableId, scope);
  const raw = await fetchRawRecordsForConsumable(db, booking, consumable);

  let assembled;
  let dccStats = null;
  if (raw.isDcc) {
    const dccResult = assembleDccTimeline({ dccJobs: raw.dccJobs });
    dccStats = dccResult.stats;
    assembled = { timeline: dccResult.timeline, integrityWarnings: dccResult.integrityWarnings };
  } else {
    assembled = assembleNonDccTimeline({
      consumable,
      visitEvents: raw.visitEvents,
      serviceJobs: raw.serviceJobs,
      auditLogs: raw.auditLogs,
    });
  }

  const summary = buildSummary(booking, consumable, dccStats);
  const { events, pagination } = sortFilterAndPaginateTimeline(assembled.timeline, filters);

  return {
    summary,
    events,
    pagination,
    integrityWarnings: assembled.integrityWarnings,
  };
}

async function getConsumableEventDetail(db, { bookingId, consumableId, eventId, scope }) {
  const { booking, consumable } = await loadAuthorizedBookingAndConsumable(db, bookingId, consumableId, scope);
  const raw = await fetchRawRecordsForConsumable(db, booking, consumable);

  const timeline = raw.isDcc
    ? assembleDccTimeline({ dccJobs: raw.dccJobs }).timeline
    : assembleNonDccTimeline({
        consumable,
        visitEvents: raw.visitEvents,
        serviceJobs: raw.serviceJobs,
        auditLogs: raw.auditLogs,
      }).timeline;

  const target = timeline.find((item) => item.eventId === eventId);
  if (!target) {
    const err = new Error('History event not found for this consumable');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const { _raw, ...eventSummary } = target;
  const job = _raw?.job || null;
  const ev = _raw?.ev || null;
  const dccJob = _raw?.dccJob || null;

  const detail = {
    event: eventSummary,
    bookingRef: shortRef('BK', booking.id),
    consumableRef: shortRef('ENT', consumable.id),
    serviceName: consumable.service_name,
    serviceVisitDetails: null,
    consumptionDetails: null,
    cancellationDetails: null,
    rescheduleDetails: null,
    dccDetails: null,
  };

  if (job) {
    detail.serviceVisitDetails = {
      visitRef: shortRef('JOB', job.id),
      bookingRef: shortRef('BK', booking.id),
      serviceName: consumable.service_name,
      scheduledDate: toIstDateStr(job.scheduled_date),
      scheduledTime: job.scheduled_time ? String(job.scheduled_time).slice(0, 5) : (job.slot_time ? String(job.slot_time).slice(0, 5) : null),
      actualStartTime: toIsoTimestamp(job.started_at),
      completionTime: toIsoTimestamp(job.completed_at || job.verified_at),
      assignedStaff: job.assigned_staff_name || null,
      visitStatus: job.status,
      durationMinutes: job.duration_minutes || job.slot_duration_minutes || consumable.duration_minutes || null,
      customerInstructions: booking.notes || null,
      operationalRemarks: job.notes || null,
      gpsVerified: job.complete_gps_verified ?? job.start_gps_verified ?? null,
    };
  }

  if (target.eventType === 'consumed' || target.eventType === 'completed') {
    detail.consumptionDetails = {
      consumableRef: shortRef('ENT', consumable.id),
      quantityConsumed: 1,
      consumptionEvent: target.eventLabel,
      ledgerEntryRef: target.eventRef,
      eventTimestamp: target.eventTimestamp,
      actor: target.actor,
      sourceVisitRef: target.visitRef,
    };
  }

  if (target.eventType === 'released' || target.eventType === 'cancelled') {
    detail.cancellationDetails = {
      cancellationReason: ev?.reason || job?.notes || null,
      cancelledBy: target.actor,
      cancellationTimestamp: target.eventTimestamp,
      reservationReleased: true,
      entitlementConsumed: false,
    };
  }

  if (target.eventType === 'rescheduled') {
    detail.rescheduleDetails = {
      originalScheduledTime: ev?.metadata?.previousDate
        ? `${ev.metadata.previousDate}${ev.metadata.previousTime ? ` ${ev.metadata.previousTime}` : ''}`
        : null,
      newScheduledTime: ev?.metadata?.newDate
        ? `${ev.metadata.newDate}${ev.metadata.newTime ? ` ${ev.metadata.newTime}` : ''}`
        : (job ? `${toIstDateStr(job.scheduled_date)}${job.scheduled_time ? ` ${String(job.scheduled_time).slice(0, 5)}` : ''}` : null),
      rescheduleReason: ev?.reason || null,
      actor: target.actor,
      slotReservationRef: ev?.slot_reservation_id ? shortRef('SLOT', ev.slot_reservation_id) : null,
      slotReservationStatus: ev?.slot_status || null,
    };
  }

  if (dccJob) {
    detail.dccDetails = {
      dccJobRef: shortRef('DCC', dccJob.id),
      entitlementRef: shortRef('ENT', consumable.id),
      serviceDate: toIstDateStr(dccJob.job_date),
      assignedStaff: dccJob.assigned_staff_name || null,
      actualStaff: dccJob.actual_staff_name || null,
      jobStatus: dccJob.status,
      completionTime: toIsoTimestamp(dccJob.completed_at),
      verificationStatus: target.verificationStatus,
      gpsVerified: Boolean(dccJob.gps_verified),
      hasPhoto: Boolean(dccJob.photo_url),
      missedOrSkippedStatus: ['missed', 'car_not_available'].includes(String(dccJob.status || '').toLowerCase()) ? dccJob.status : null,
      routeName: dccJob.route_name || null,
      notes: dccJob.notes || null,
      adminNotes: dccJob.admin_notes || null,
    };
  }

  return detail;
}

module.exports = {
  shortRef,
  buildSummary,
  assembleNonDccTimeline,
  assembleDccTimeline,
  sortFilterAndPaginateTimeline,
  getConsumableHistory,
  getConsumableEventDetail,
};
