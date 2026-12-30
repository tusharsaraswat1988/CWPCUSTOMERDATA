/**
 * /api/v1/tracking Domain Router — Unified Staff Tracking & Intelligence API
 *
 * Platform-independent contract supporting:
 *   - Staff PWA (/api/v1/tracking/me/*)
 *   - Future Native Android & iOS apps (/api/v1/tracking/me/* with sourcePlatform: 'android' | 'ios')
 *   - Super Admin / BU Admin / City Manager / Supervisor (/api/v1/tracking/*)
 *   - Customer-scoped job tracking (/api/v1/tracking/customer/:customerId/jobs)
 *
 * Reuses existing tables:
 *   - staff_locations, staff_tracking_current, staff_stoppages,
 *     staff_location_pings, staff_tracking_events, staff_attendance_logs,
 *     app_settings (for tracking configuration without DDL migrations)
 */
'use strict';

const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const defaultDb = require('../../db');
const defaultTrackingRepo = require('../../db/repositories/staffTrackingRepo');

const ADMIN_TRACKING_PERMS = [
  'workforce.staff.read',
  'ops.work.verify',
  'ops.routes.manage',
  'ops.staff.progress.view',
];

function hasAnyAdminTrackingPerm(scope) {
  if (!scope) return false;
  if (scope.isSuperadmin) return true;
  return ADMIN_TRACKING_PERMS.some((perm) => orgScopeService.evaluatePermission(scope, perm).allowed);
}

function assertAdminTrackingRead(scope) {
  if (!hasAnyAdminTrackingPerm(scope)) {
    const err = new Error('Forbidden: Tracking read permission required');
    err.statusCode = 403;
    err.code = 'TRACKING_FORBIDDEN';
    throw err;
  }
}

function validateTimestamp(raw) {
  if (!raw) return new Date().toISOString();
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    const err = new Error('Invalid capturedAt timestamp');
    err.statusCode = 400;
    err.code = 'INVALID_TIMESTAMP';
    throw err;
  }
  const nowMs = Date.now();
  // Reject timestamps more than 10 minutes in the future or older than 30 days
  if (d.getTime() > nowMs + 10 * 60 * 1000) {
    const err = new Error('capturedAt timestamp cannot be in the future');
    err.statusCode = 400;
    err.code = 'INVALID_TIMESTAMP';
    throw err;
  }
  if (d.getTime() < nowMs - 30 * 24 * 60 * 60 * 1000) {
    const err = new Error('capturedAt timestamp is too old (> 30 days)');
    err.statusCode = 400;
    err.code = 'INVALID_TIMESTAMP';
    throw err;
  }
  return d.toISOString();
}

function sanitizeTrackingPayload(body = {}) {
  const lat = body.latitude ?? body.lat;
  const lng = body.longitude ?? body.lng;
  const accuracy = body.accuracyMeters ?? body.accuracy ?? null;
  const speed = body.speed ?? null;
  const heading = body.heading ?? null;
  const batteryLevel = body.batteryLevel ?? null;
  const isCharging = body.isCharging ?? null;
  const sourcePlatform = defaultTrackingRepo.normalizeSourcePlatform(body.sourcePlatform || body.source_platform);
  const permissionStatus = defaultTrackingRepo.normalizePermissionStatus(body.permissionStatus || body.permission_status);
  const connectivityStatus = body.connectivityStatus || body.connectivity_status || 'online';
  const networkType = body.networkType || body.network_type || null;
  const deviceId = body.deviceId || body.device_id || null;
  const appVersion = body.appVersion || body.app_version || null;
  const clientEventId = body.clientEventId || body.client_event_id || body.clientMutationId || null;
  const triggerType = body.triggerType || body.trigger_type || body.eventType || body.event_type || 'heartbeat';
  const capturedAt = validateTimestamp(body.capturedAt || body.captured_at);

  return {
    latitude: lat,
    longitude: lng,
    accuracy: accuracy !== null && accuracy !== '' ? Number(accuracy) : null,
    speed: speed !== null && speed !== '' ? Number(speed) : null,
    heading: heading !== null && heading !== '' ? Number(heading) : null,
    batteryLevel: batteryLevel !== null && batteryLevel !== '' ? Number(batteryLevel) : null,
    isCharging: isCharging !== null && isCharging !== undefined ? Boolean(isCharging) : null,
    sourcePlatform,
    permissionStatus,
    connectivityStatus: String(connectivityStatus).slice(0, 20),
    networkType: networkType ? String(networkType).slice(0, 30) : null,
    deviceId: deviceId ? String(deviceId).slice(0, 100) : null,
    appVersion: appVersion ? String(appVersion).slice(0, 40) : null,
    clientEventId: clientEventId ? String(clientEventId).slice(0, 100) : null,
    triggerType: String(triggerType).slice(0, 30),
    capturedAt,
  };
}

/**
 * Loads org scope metadata for staff so we can enforce BU/City/Zone/Supervisor containment.
 */
async function loadStaffScopeMap(db) {
  const res = await db.query(
    `SELECT s.id, s.staff_code, s.business_unit_id, s.city_id, s.zone_id, s.team_name, s.reports_to_id,
            bu.name AS business_unit_name, c.name AS city_name, z.name AS zone_name,
            sup.name AS supervisor_name, sup.staff_code AS supervisor_code
     FROM public.staff s
     LEFT JOIN public.business_units bu ON bu.id = s.business_unit_id
     LEFT JOIN public.cities c ON c.id = s.city_id
     LEFT JOIN public.zones z ON z.id = s.zone_id
     LEFT JOIN public.staff sup ON sup.id = s.reports_to_id
     WHERE s.deleted_at IS NULL`
  ).catch(() => ({ rows: [] }));

  const map = new Map();
  for (const r of res.rows) {
    map.set(String(r.id), r);
    if (r.staff_code) map.set(String(r.staff_code).toUpperCase(), r);
  }
  return map;
}

function isStaffInScope(scope, staffMeta) {
  if (!scope) return false;
  if (scope.isSuperadmin) return true;
  if (!staffMeta) return false;
  if (scope.businessUnitIds && scope.businessUnitIds.size > 0) {
    if (!staffMeta.business_unit_id || !scope.businessUnitIds.has(String(staffMeta.business_unit_id))) {
      return false;
    }
  }
  if (scope.role === 'city_manager') {
    if (!staffMeta.city_id || !scope.cityIds.has(String(staffMeta.city_id))) {
      return false;
    }
  }
  if (scope.role === 'supervisor') {
    const zoneMatch = staffMeta.zone_id && scope.zoneIds.has(String(staffMeta.zone_id));
    const supMatch = scope.staffId && String(staffMeta.reports_to_id || '') === String(scope.staffId);
    const selfMatch = scope.staffId && String(staffMeta.id) === String(scope.staffId);
    if (!zoneMatch && !supMatch && !selfMatch) return false;
  }
  return true;
}

async function assertAdminCanViewStaff(scope, db, staffIdentifier) {
  assertAdminTrackingRead(scope);
  const trackingRepo = defaultTrackingRepo;
  const resolved = await trackingRepo.resolveStaffId(staffIdentifier, db);
  if (!resolved) {
    const err = new Error('Staff member not found');
    err.statusCode = 404;
    err.code = 'STAFF_NOT_FOUND';
    throw err;
  }
  if (!scope.isSuperadmin) {
    const res = await db.query(
      `SELECT id, staff_code, business_unit_id, city_id, zone_id, reports_to_id
       FROM public.staff WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
      [resolved]
    );
    const meta = res.rows[0] || null;
    if (!isStaffInScope(scope, meta)) {
      const err = new Error('Forbidden: Staff member is outside your authorized scope');
      err.statusCode = 403;
      err.code = 'ORG_SCOPE_DENIED';
      throw err;
    }
  }
  return resolved;
}

/**
 * Computes GPS gaps from chronologically sorted breadcrumbs without fabricating movement.
 */
function detectGpsGaps(breadcrumbs = [], gapThresholdMinutes = 45) {
  const gaps = [];
  for (let i = 1; i < breadcrumbs.length; i += 1) {
    const prev = breadcrumbs[i - 1];
    const curr = breadcrumbs[i];
    const prevMs = new Date(prev.time).getTime();
    const currMs = new Date(curr.time).getTime();
    if (!Number.isFinite(prevMs) || !Number.isFinite(currMs)) continue;
    const diffMin = (currMs - prevMs) / 60000;
    if (diffMin >= gapThresholdMinutes) {
      gaps.push({
        fromTime: prev.time,
        toTime: curr.time,
        durationMinutes: Math.round(diffMin * 10) / 10,
        fromLat: prev.lat,
        fromLng: prev.lng,
        toLat: curr.lat,
        toLng: curr.lng,
      });
    }
  }
  return gaps;
}

async function handleTrackingRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const actorName = scope.username || scope.staffId || scope.actorId || 'system';
  const db = deps.db || defaultDb;
  const trackingRepo = deps.staffTrackingRepo || defaultTrackingRepo;

  // =========================================================================
  // 1. STAFF SELF-SCOPE (/api/v1/tracking/me/*) — PWA & Native Android / iOS
  // =========================================================================
  if (method === 'GET' && subPath === '/me/config') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const cfg = await trackingRepo.getTrackingConfig({}, db);
    return sendSuccess(res, {
      config: {
        workHourStartIst: cfg.workHourStartIst,
        workHourEndIst: cfg.workHourEndIst,
        heartbeatIntervalSec: cfg.heartbeatIntervalSec,
        minAcceptableAccuracyMeters: cfg.minAcceptableAccuracyMeters,
        stoppageRadiusMeters: cfg.stoppageRadiusMeters,
        pingExpirySeconds: cfg.pingExpirySeconds,
      },
    });
  }

  if (method === 'POST' && subPath === '/me/location') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = authContext.actor.staffId || scope.staffId || authContext.actor.staffCode;
    if (!staffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    const body = await readJsonBody(req);
    const payload = sanitizeTrackingPayload(body);

    // Handle permission denied telemetry honestly without fabricating coordinates
    if (payload.permissionStatus === 'denied' && !trackingRepo.isValidCoordinate(payload.latitude, payload.longitude)) {
      const resolvedId = await trackingRepo.resolveStaffId(staffId, db);
      if (resolvedId) {
        await db.query(
          `INSERT INTO public.staff_tracking_events (
             staff_id, event_type, severity, title, details, is_active, event_date, occurred_at, metadata
           ) VALUES ($1, 'permission_denied', 'warning', 'Location permission denied', $2, TRUE, $3, $4, $5::jsonb)`,
          [
            resolvedId,
            `GPS permission denied on ${payload.sourcePlatform.toUpperCase()} (${payload.deviceId || 'unknown device'}).`,
            trackingRepo.getTodayIstDate(),
            payload.capturedAt,
            JSON.stringify({ sourcePlatform: payload.sourcePlatform, deviceId: payload.deviceId, appVersion: payload.appVersion }),
          ]
        ).catch(() => null);
      }
      return sendSuccess(res, {
        recorded: false,
        reason: 'permission_denied',
        permissionStatus: 'denied',
      });
    }

    if (!trackingRepo.isValidCoordinate(payload.latitude, payload.longitude)) {
      return sendError(res, 'Valid latitude and longitude are required', 400, 'INVALID_COORDINATES');
    }

    // Enforce duty-session boundary for automatic live heartbeats
    if (payload.triggerType === 'heartbeat' && typeof trackingRepo.isStaffOnDutyToday === 'function') {
      const duty = await trackingRepo.isStaffOnDutyToday(staffId, db);
      if (!duty.onDuty) {
        return sendSuccess(res, {
          recorded: false,
          onDuty: false,
          reason: duty.reason || 'off_duty',
          sourcePlatform: payload.sourcePlatform,
        }, 200);
      }
    }

    const result = await trackingRepo.recordLocation(staffId, payload, db);
    return sendSuccess(res, {
      ...result,
      sourcePlatform: payload.sourcePlatform,
    }, result.duplicate ? 200 : 201);
  }

  if (method === 'POST' && subPath === '/me/locations/batch') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = authContext.actor.staffId || scope.staffId || authContext.actor.staffCode;
    if (!staffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    const body = await readJsonBody(req);
    const items = Array.isArray(body.locations) ? body.locations.slice(0, 100) : [];
    const sorted = [...items].sort((a, b) => {
      const ta = new Date(a?.capturedAt || a?.captured_at || 0).getTime();
      const tb = new Date(b?.capturedAt || b?.captured_at || 0).getTime();
      return ta - tb;
    });
    const results = [];
    for (const item of sorted) {
      try {
        const payload = sanitizeTrackingPayload(item);
        if (!trackingRepo.isValidCoordinate(payload.latitude, payload.longitude)) {
          results.push({ clientEventId: payload.clientEventId, status: 'rejected', error: 'Invalid coordinates' });
          continue;
        }
        const rec = await trackingRepo.recordLocation(staffId, payload, db);
        results.push({
          clientEventId: payload.clientEventId,
          status: rec.duplicate ? 'duplicate' : 'recorded',
          historical: Boolean(rec.historical),
          glitchRejected: Boolean(rec.glitchRejected),
        });
      } catch (e) {
        results.push({ clientEventId: item?.clientEventId || null, status: 'error', error: e.message });
      }
    }
    return sendSuccess(res, { processed: results.length, results });
  }

  if (method === 'GET' && subPath === '/me/pings/pending') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = authContext.actor.staffId || scope.staffId || authContext.actor.staffCode;
    if (!staffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    if (typeof trackingRepo.isStaffOnDutyToday === 'function') {
      const duty = await trackingRepo.isStaffOnDutyToday(staffId, db);
      if (!duty.onDuty) {
        return sendSuccess(res, { pings: [], onDuty: false, reason: duty.reason || 'off_duty' });
      }
    }
    await trackingRepo.expireStalePings(db);
    const pings = await trackingRepo.getPendingPings(staffId, db);
    return sendSuccess(res, { pings, onDuty: true });
  }

  const pingRespondMatch = subPath.match(/^\/me\/pings\/([^/]+)\/respond$/);
  if (method === 'POST' && pingRespondMatch) {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = authContext.actor.staffId || scope.staffId || authContext.actor.staffCode;
    if (!staffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    const pingId = decodeURIComponent(pingRespondMatch[1]);
    const body = await readJsonBody(req);
    const resolvedStaffId = await trackingRepo.resolveStaffId(staffId, db);
    if (!resolvedStaffId) {
      return sendError(res, 'Staff not found', 404, 'STAFF_NOT_FOUND');
    }

    // Handle explicit failure / permission denied from device
    if (body.status === 'failed' || body.permissionStatus === 'denied') {
      const checkRes = await db.query(
        `SELECT staff_id, status FROM public.staff_location_pings WHERE id = $1 LIMIT 1`,
        [pingId]
      );
      if (!checkRes.rows[0]) return sendError(res, 'Ping request not found', 404, 'NOT_FOUND');
      if (String(checkRes.rows[0].staff_id) !== String(resolvedStaffId)) {
        return sendError(res, 'Forbidden: Ping belongs to another staff member', 403, 'STAFF_IDOR_FORBIDDEN');
      }
      await db.query(
        `UPDATE public.staff_location_pings SET status = 'failed', responded_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [pingId]
      );
      return sendSuccess(res, { success: true, pingId, status: 'failed', reason: body.reason || body.permissionStatus || 'gps_unavailable' });
    }

    const payload = sanitizeTrackingPayload({ ...body, triggerType: 'ping_response' });
    if (!trackingRepo.isValidCoordinate(payload.latitude, payload.longitude)) {
      return sendError(res, 'Fresh valid GPS coordinates are required to fulfill a location ping', 400, 'INVALID_COORDINATES');
    }

    // Security ordering: check ping ownership (IDOR 403) before duty state (409)
    const ownerCheckRes = await db.query(
      `SELECT * FROM public.staff_location_pings WHERE id = $1 LIMIT 1`,
      [pingId]
    ).catch(() => ({ rows: [] }));
    if (ownerCheckRes.rows[0] && String(ownerCheckRes.rows[0].staff_id || '') !== String(resolvedStaffId)) {
      return sendError(res, 'Forbidden: Ping belongs to another staff member', 403, 'STAFF_IDOR_FORBIDDEN');
    }

    if (typeof trackingRepo.isStaffOnDutyToday === 'function') {
      const duty = await trackingRepo.isStaffOnDutyToday(resolvedStaffId, db);
      if (!duty.onDuty) {
        return sendError(res, 'Cannot respond to location ping while off duty.', 409, 'STAFF_OFF_DUTY', { reason: duty.reason });
      }
    }

    const result = await trackingRepo.fulfillLocationPing(pingId, {
      ...payload,
      expectedStaffId: resolvedStaffId,
    }, db);

    if (result.forbidden) {
      return sendError(res, result.message, 403, 'STAFF_IDOR_FORBIDDEN');
    }
    if (!result.success) {
      return sendError(res, result.message || 'Ping fulfillment failed', 404, 'NOT_FOUND');
    }
    return sendSuccess(res, { ...result, status: 'fulfilled' });
  }

  // =========================================================================
  // 2. ADMIN LIVE TRACKING & INTELLIGENCE (/api/v1/tracking/*)
  // =========================================================================
  if (method === 'GET' && subPath === '/map-config') {
    assertAdminTrackingRead(scope);
    const apiKey = String(process.env.GOOGLE_MAPS_API_KEY || '').trim();
    return sendSuccess(res, {
      provider: apiKey ? 'google_maps' : 'unconfigured',
      googleMapsEnabled: Boolean(apiKey),
      googleMapsApiKey: apiKey || null,
    });
  }

  if (method === 'GET' && subPath === '/stoppages') {
    assertAdminTrackingRead(scope);
    const date = (query && query.get('date')) || trackingRepo.getTodayIstDate();
    const staffFilter = query && query.get('staffId') ? String(query.get('staffId')).trim() : '';
    const [summary, staffMetaMap, jobsRes] = await Promise.all([
      trackingRepo.getCurrentTrackingSummary(date, db),
      loadStaffScopeMap(db),
      db.query(
        `SELECT j.id, j.assigned_staff_id, j.service_category, j.service_name_snapshot, j.status,
                c.name AS customer_name, loc.latitude, loc.longitude, loc.address_text, loc.label AS location_label
         FROM public.service_jobs j
         LEFT JOIN public.customers c ON c.id = j.customer_id
         LEFT JOIN public.service_locations loc ON loc.id = j.location_id
         WHERE j.scheduled_date = $1::date AND j.status <> 'cancelled'`,
        [date]
      ).catch(() => ({ rows: [] })),
    ]);

    const jobsByStaff = new Map();
    for (const j of jobsRes.rows) {
      if (!j.assigned_staff_id) continue;
      const key = String(j.assigned_staff_id);
      if (!jobsByStaff.has(key)) jobsByStaff.set(key, []);
      jobsByStaff.get(key).push(j);
    }

    const nowMs = Date.now();
    const stoppages = (summary.stoppages || [])
      .filter((st) => {
        const meta = staffMetaMap.get(String(st.staffId));
        if (!isStaffInScope(scope, meta)) return false;
        if (staffFilter && String(st.staffId) !== staffFilter) return false;
        return true;
      })
      .map((st) => {
        const isActive = Boolean(st.isActive && !st.departedAt);
        const arrivedMs = st.arrivedAt ? new Date(st.arrivedAt).getTime() : NaN;
        const departedMs = st.departedAt ? new Date(st.departedAt).getTime() : NaN;
        const computedDwell = isActive && Number.isFinite(arrivedMs)
          ? Math.max(Number(st.dwellMinutes || 0), Math.round(((nowMs - arrivedMs) / 60000) * 10) / 10)
          : (Number.isFinite(arrivedMs) && Number.isFinite(departedMs)
              ? Math.max(0, Math.round(((departedMs - arrivedMs) / 60000) * 10) / 10)
              : Number(st.dwellMinutes || 0));

        // Reliably match to an assigned job within 120m
        let relatedJob = null;
        const staffJobs = jobsByStaff.get(String(st.staffId)) || [];
        for (const j of staffJobs) {
          if (trackingRepo.isValidCoordinate(st.latitude, st.longitude) && trackingRepo.isValidCoordinate(j.latitude, j.longitude)) {
            const dist = trackingRepo.calculateHaversineDistanceMeters(st.latitude, st.longitude, j.latitude, j.longitude);
            if (dist <= 120) {
              relatedJob = {
                jobId: j.id,
                serviceName: j.service_name_snapshot || String(j.service_category || 'Service').replace(/_/g, ' '),
                customerName: j.customer_name || null,
                status: j.status,
                distanceMeters: Math.round(dist),
              };
              break;
            }
          }
        }

        const isCustomerVisit = Boolean(st.customerName || relatedJob?.customerName);
        const locationLabel = isCustomerVisit
          ? (relatedJob?.customerName || st.customerName)
          : 'General Stop';

        return {
          ...st,
          lat: Number.isFinite(Number(st.latitude)) ? Number(st.latitude) : null,
          lng: Number.isFinite(Number(st.longitude)) ? Number(st.longitude) : null,
          isActive,
          dwellMinutes: computedDwell,
          isCustomerVisit,
          stopType: isCustomerVisit ? 'customer_visit' : 'general_stop',
          displayLocation: locationLabel,
          relatedJob,
        };
      });

    return sendSuccess(res, { date, stoppages });
  }

  if (method === 'GET' && subPath === '/live') {
    assertAdminTrackingRead(scope);
    const date = (query && query.get('date')) || trackingRepo.getTodayIstDate();
    const filterBu = query && query.get('businessUnitId');
    const filterCity = query && query.get('cityId');
    const filterZone = query && query.get('zoneId');
    const filterTeam = query && query.get('team');
    const filterRoute = query && query.get('routeId');
    const filterWorkStatus = query && query.get('workStatus') ? String(query.get('workStatus')).trim().toLowerCase() : '';
    const filterSearch = query && query.get('search') ? String(query.get('search')).trim().toLowerCase() : '';

    await trackingRepo.expireStalePings(db);
    let jobDataUnavailable = false;
    const [summary, staffMetaMap, attRes, routeRes, cfg, serviceJobsRes, dccJobsRes, solarVisitsRes] = await Promise.all([
      trackingRepo.getCurrentTrackingSummary(date, db),
      loadStaffScopeMap(db),
      db.query(
        `SELECT staff_id, checkin_at, checkout_at, checkin_geofence_status, checkout_geofence_status
         FROM public.staff_attendance_logs
         WHERE attendance_date = $1::date`,
        [date]
      ).catch(() => ({ rows: [] })),
      db.query(
        `SELECT DISTINCT ON (r.staff_id) r.staff_id, r.id AS route_id, r.name AS route_name
         FROM public.routes r
         WHERE r.is_active = TRUE AND r.staff_id IS NOT NULL
         ORDER BY r.staff_id, r.created_at ASC`
      ).catch(() => ({ rows: [] })),
      trackingRepo.getTrackingConfig({}, db),
      db.query(
        `SELECT j.id AS job_id, j.assigned_staff_id AS staff_id, j.service_category, j.service_name_snapshot,
                j.status, j.scheduled_date, j.scheduled_time, j.started_at, j.completed_at,
                j.start_gps_verified, j.complete_gps_verified,
                c.name AS customer_name, loc.building_society, loc.locality, loc.address_text, loc.label AS location_label
         FROM public.service_jobs j
         LEFT JOIN public.customers c ON c.id = j.customer_id
         LEFT JOIN public.service_locations loc ON loc.id = j.location_id
         WHERE j.assigned_staff_id IS NOT NULL
           AND j.scheduled_date = $1::date
           AND j.status <> 'cancelled'
         ORDER BY CASE WHEN j.status = 'in_progress' THEN 0 WHEN j.status IN ('enrolled', 'assigned', 'scheduled') THEN 1 ELSE 2 END,
                  j.scheduled_time ASC NULLS LAST, j.created_at ASC`,
        [date]
      ).catch(() => { jobDataUnavailable = true; return { rows: [] }; }),
      db.query(
        `SELECT COALESCE(dj.actual_staff_id, dj.assigned_staff_id) AS staff_id,
                COUNT(*)::int AS total_count,
                COUNT(*) FILTER (WHERE dj.status IN ('completed', 'car_not_available'))::int AS done_count,
                MAX(dj.completed_at) AS last_completed_at
         FROM public.dcc_daily_jobs dj
         WHERE (dj.assigned_staff_id IS NOT NULL OR dj.actual_staff_id IS NOT NULL)
           AND dj.job_date = $1::date
           AND dj.status <> 'cancelled'
         GROUP BY COALESCE(dj.actual_staff_id, dj.assigned_staff_id)`,
        [date]
      ).catch(() => { jobDataUnavailable = true; return { rows: [] }; }),
      db.query(
        `SELECT wo.id AS job_id, wo.assigned_staff_id AS staff_id, wo.work_status AS status,
                wo.scheduled_date, wo.completed_at, wo.contract_visit_number,
                c.name AS customer_name, loc.building_society, loc.locality, loc.address_text
         FROM public.work_occurrences wo
         LEFT JOIN public.customers c ON c.id = wo.customer_id
         LEFT JOIN public.solar_installations si ON si.id = wo.solar_installation_id
         LEFT JOIN public.service_locations loc ON loc.id = si.location_id
         WHERE wo.assigned_staff_id IS NOT NULL
           AND wo.scheduled_date = $1::date
           AND wo.work_status <> 'cancelled'
         ORDER BY CASE WHEN wo.work_status = 'in_progress' THEN 0 WHEN wo.work_status IN ('assigned', 'rescheduled') THEN 1 ELSE 2 END`,
        [date]
      ).catch(() => { jobDataUnavailable = true; return { rows: [] }; }),
    ]);

    const attByStaff = new Map(attRes.rows.map((r) => [String(r.staff_id), r]));
    const routeByStaff = new Map(routeRes.rows.map((r) => [String(r.staff_id), r]));

    const serviceJobsByStaff = new Map();
    for (const j of serviceJobsRes.rows) {
      const k = String(j.staff_id);
      if (!serviceJobsByStaff.has(k)) serviceJobsByStaff.set(k, []);
      serviceJobsByStaff.get(k).push(j);
    }
    const dccByStaff = new Map(dccJobsRes.rows.map((r) => [String(r.staff_id), r]));
    const solarByStaff = new Map();
    for (const sv of solarVisitsRes.rows) {
      const k = String(sv.staff_id);
      if (!solarByStaff.has(k)) solarByStaff.set(k, []);
      solarByStaff.get(k).push(sv);
    }

    function formatStatusLabel(rawStatus) {
      const map = {
        in_progress: 'In Progress',
        assigned: 'Assigned',
        enrolled: 'Accepted',
        scheduled: 'Scheduled',
        completed: 'Completed',
        verified: 'Verified',
        car_not_available: 'Car Not Available',
        customer_unavailable: 'Customer Unavailable',
        company_missed: 'Missed',
      };
      return map[String(rawStatus || '').toLowerCase()] || String(rawStatus || 'Assigned').replace(/_/g, ' ');
    }

    function resolveBusinessJobContext(staffId, hasCoords, displayStatus, rawStatus) {
      const sJobs = serviceJobsByStaff.get(String(staffId)) || [];
      const dcc = dccByStaff.get(String(staffId)) || null;
      const solar = solarByStaff.get(String(staffId)) || [];

      const activeSvcJob = sJobs.find((j) => j.status === 'in_progress');
      const activeSolar = solar.find((j) => j.status === 'in_progress');
      const nextSvcJob = activeSvcJob || sJobs.find((j) => ['assigned', 'enrolled', 'scheduled'].includes(j.status)) || sJobs[0] || null;
      const nextSolar = activeSolar || solar.find((j) => ['assigned', 'rescheduled'].includes(j.status)) || solar[0] || null;

      let currentJob = null;
      if (activeSvcJob || (!activeSolar && nextSvcJob && nextSvcJob.status !== 'completed' && nextSvcJob.status !== 'verified')) {
        const j = activeSvcJob || nextSvcJob;
        const soc = [j.building_society, j.locality].filter(Boolean).join(', ') || j.address_text || j.location_label || null;
        currentJob = {
          jobId: j.job_id,
          source: 'service_jobs',
          customerName: j.customer_name || null,
          societyOrLocation: soc,
          serviceName: j.service_name_snapshot || String(j.service_category || 'Service').replace(/_/g, ' '),
          scheduledDate: j.scheduled_date,
          startedAt: j.started_at || null,
          completedAt: j.completed_at || null,
          status: j.status,
          statusLabel: formatStatusLabel(j.status),
          progressText: j.status === 'in_progress'
            ? (j.started_at ? `In progress (started ${new Date(j.started_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })})` : 'In progress')
            : j.status === 'completed' || j.status === 'verified'
              ? 'Job completed'
              : 'Scheduled — not started yet',
          locationVerified: j.complete_gps_verified ?? j.start_gps_verified ?? null,
        };
      } else if (activeSolar || (nextSolar && nextSolar.status !== 'completed')) {
        const sv = activeSolar || nextSolar;
        const soc = [sv.building_society, sv.locality].filter(Boolean).join(', ') || sv.address_text || null;
        currentJob = {
          jobId: sv.job_id,
          source: 'work_occurrences',
          customerName: sv.customer_name || null,
          societyOrLocation: soc,
          serviceName: `Solar AMC Visit #${sv.contract_visit_number || 1}`,
          scheduledDate: sv.scheduled_date,
          startedAt: null,
          completedAt: sv.completed_at || null,
          status: sv.status,
          statusLabel: formatStatusLabel(sv.status),
          progressText: sv.status === 'in_progress' ? 'Visit in progress' : sv.status === 'completed' ? 'Visit completed' : 'Scheduled visit',
          locationVerified: null,
        };
      } else if (dcc && dcc.total_count > 0) {
        currentJob = {
          jobId: null,
          source: 'dcc_daily_jobs',
          customerName: 'Daily Car Cleaning Route',
          societyOrLocation: null,
          serviceName: 'Daily Car Cleaning',
          scheduledDate: date,
          startedAt: null,
          completedAt: dcc.last_completed_at || null,
          status: dcc.done_count >= dcc.total_count ? 'completed' : dcc.done_count > 0 ? 'in_progress' : 'assigned',
          statusLabel: dcc.done_count >= dcc.total_count ? 'Completed' : dcc.done_count > 0 ? 'In Progress' : 'Not Started',
          progressText: `${dcc.done_count} of ${dcc.total_count} daily cleans done`,
          locationVerified: null,
        };
      } else if (nextSvcJob) {
        const j = nextSvcJob;
        const soc = [j.building_society, j.locality].filter(Boolean).join(', ') || j.address_text || j.location_label || null;
        currentJob = {
          jobId: j.job_id,
          source: 'service_jobs',
          customerName: j.customer_name || null,
          societyOrLocation: soc,
          serviceName: j.service_name_snapshot || String(j.service_category || 'Service').replace(/_/g, ' '),
          scheduledDate: j.scheduled_date,
          startedAt: j.started_at || null,
          completedAt: j.completed_at || null,
          status: j.status,
          statusLabel: formatStatusLabel(j.status),
          progressText: 'Job completed',
          locationVerified: j.complete_gps_verified ?? j.start_gps_verified ?? null,
        };
      } else if (nextSolar) {
        const sv = nextSolar;
        currentJob = {
          jobId: sv.job_id,
          source: 'work_occurrences',
          customerName: sv.customer_name || null,
          societyOrLocation: [sv.building_society, sv.locality].filter(Boolean).join(', ') || sv.address_text || null,
          serviceName: `Solar AMC Visit #${sv.contract_visit_number || 1}`,
          scheduledDate: sv.scheduled_date,
          startedAt: null,
          completedAt: sv.completed_at || null,
          status: sv.status,
          statusLabel: formatStatusLabel(sv.status),
          progressText: 'Visit completed',
          locationVerified: null,
        };
      }

      const totalAssigned = sJobs.length + solar.length + (dcc ? Number(dcc.total_count || 0) : 0);
      const totalCompleted = sJobs.filter((j) => j.status === 'completed' || j.status === 'verified').length
        + solar.filter((j) => j.status === 'completed').length
        + (dcc ? Number(dcc.done_count || 0) : 0);

      let workStatus = 'not_started';
      if (activeSvcJob || activeSolar || (dcc && dcc.done_count > 0 && dcc.done_count < dcc.total_count)) {
        workStatus = 'working';
      } else if (totalAssigned > 0 && totalCompleted >= totalAssigned) {
        workStatus = 'job_completed';
      } else if (hasCoords && displayStatus === 'live' && rawStatus === 'moving') {
        workStatus = 'on_the_way';
      } else if (!hasCoords || displayStatus === 'unavailable' || displayStatus === 'permission_denied') {
        workStatus = 'location_unavailable';
      }

      const workStatusLabels = {
        working: 'Working',
        on_the_way: 'On the Way',
        job_completed: 'Job Completed',
        not_started: 'Not Started',
        location_unavailable: 'Location Unavailable',
      };

      return {
        currentJob,
        jobDataUnavailable,
        workStatus,
        workStatusLabel: workStatusLabels[workStatus],
        jobsAssignedCount: totalAssigned,
        jobsCompletedCount: totalCompleted,
        pendingJobsCount: Math.max(0, totalAssigned - totalCompleted),
      };
    }

    let scopedStaff = summary.staff.map((st) => {
      const meta = staffMetaMap.get(String(st.staffId)) || staffMetaMap.get(String(st.staffCode || '').toUpperCase()) || null;
      const att = attByStaff.get(String(st.staffId)) || null;
      const rt = routeByStaff.get(String(st.staffId)) || null;
      const hasCoords = trackingRepo.isValidCoordinate(st.latitude, st.longitude);
      const displayStatus = trackingRepo.resolveDisplayStatus({
        hasCoords,
        freshnessTier: st.freshnessTier,
        accuracyTier: st.accuracyTier,
        permissionStatus: st.permissionStatus,
        connectivityStatus: st.connectivityStatus,
        currentStatus: st.status,
      });

      const jobCtx = resolveBusinessJobContext(st.staffId, hasCoords, displayStatus, st.status);

      return {
        ...st,
        displayStatus,
        workStatus: jobCtx.workStatus,
        workStatusLabel: jobCtx.workStatusLabel,
        currentJob: jobCtx.currentJob,
        jobDataUnavailable: jobCtx.jobDataUnavailable,
        businessUnitId: meta?.business_unit_id || null,
        businessUnitName: meta?.business_unit_name || '',
        cityId: meta?.city_id || null,
        cityName: meta?.city_name || '',
        zoneId: meta?.zone_id || null,
        zoneName: meta?.zone_name || '',
        teamName: meta?.team_name || '',
        supervisorName: meta?.supervisor_name || '',
        supervisorCode: meta?.supervisor_code || '',
        routeId: rt?.route_id || null,
        routeName: rt?.route_name || '',
        checkInAt: att?.checkin_at || null,
        checkOutAt: att?.checkout_at || null,
        checkInStatus: att?.checkin_geofence_status || null,
        checkOutStatus: att?.checkout_geofence_status || null,
        pendingJobsCount: jobCtx.pendingJobsCount,
        analytics: {
          ...(st.analytics || {}),
          jobsAssignedCount: jobCtx.jobsAssignedCount,
          jobsCompletedCount: jobCtx.jobsCompletedCount,
        },
      };
    }).filter((st) => {
      const meta = staffMetaMap.get(String(st.staffId));
      if (!isStaffInScope(scope, meta)) return false;
      if (filterBu && String(st.businessUnitId || '') !== String(filterBu)) return false;
      if (filterCity && String(st.cityId || '') !== String(filterCity)) return false;
      if (filterZone && String(st.zoneId || '') !== String(filterZone)) return false;
      if (filterTeam && String(st.teamName || '').toLowerCase() !== String(filterTeam).toLowerCase()) return false;
      if (filterRoute && String(st.routeId || '') !== String(filterRoute)) return false;
      if (filterWorkStatus && st.workStatus !== filterWorkStatus) return false;
      if (filterSearch) {
        const hay = `${st.name || ''} ${st.staffCode || ''} ${st.phone || ''} ${st.teamName || ''} ${st.routeName || ''} ${st.currentJob?.customerName || ''} ${st.currentJob?.serviceName || ''}`.toLowerCase();
        if (!hay.includes(filterSearch)) return false;
      }
      return true;
    });

    const allowedIds = new Set(scopedStaff.map((s) => String(s.staffId)));
    const stoppages = (summary.stoppages || []).filter((s) => allowedIds.has(String(s.staffId)));
    const alerts = (summary.alerts || []).filter((a) => allowedIds.has(String(a.staffId)));

    // Standardized KPI strip from scoped set
    const movingCount = scopedStaff.filter((s) => s.displayStatus === 'live' && s.status === 'moving').length;
    const stationaryCount = scopedStaff.filter((s) => s.displayStatus === 'stopped' || (s.displayStatus === 'live' && s.status !== 'moving')).length;
    const activeCount = scopedStaff.filter((s) => ['live', 'recent', 'stopped'].includes(s.displayStatus)).length;
    const noRecentLocationCount = scopedStaff.filter((s) => ['stale', 'unavailable', 'permission_denied', 'offline'].includes(s.displayStatus)).length;
    const activeAlertCount = alerts.filter((a) => a.isActive && !a.acknowledgedAt).length;

    return sendSuccess(res, {
      date,
      timezone: 'Asia/Kolkata',
      thresholds: cfg,
      kpis: {
        totalStaffCount: scopedStaff.length,
        activeStaffCount: activeCount,
        movingCount,
        stationaryCount,
        noRecentLocationCount,
        activeAlertCount,
        workingCount: scopedStaff.filter((s) => s.workStatus === 'working').length,
        onTheWayCount: scopedStaff.filter((s) => s.workStatus === 'on_the_way').length,
        completedCount: scopedStaff.filter((s) => s.workStatus === 'job_completed').length,
        notStartedCount: scopedStaff.filter((s) => s.workStatus === 'not_started').length,
        locationUnavailableCount: scopedStaff.filter((s) => s.workStatus === 'location_unavailable').length,
        fleetDistanceKm: Math.round(scopedStaff.reduce((acc, s) => acc + (s.todayDistanceKm || 0), 0) * 100) / 100,
        totalStoppages: stoppages.length,
      },
      staff: scopedStaff,
      stoppages,
      alerts,
    });
  }

  const historyMatch = subPath.match(/^\/staff\/([^/]+)\/history$/);
  if (method === 'GET' && historyMatch) {
    const staffIdentifier = decodeURIComponent(historyMatch[1]);
    const resolvedId = await assertAdminCanViewStaff(scope, db, staffIdentifier);
    const date = (query && query.get('date')) || trackingRepo.getTodayIstDate();
    const cfg = await trackingRepo.getTrackingConfig({}, db);
    const history = await trackingRepo.getMovementHistory(resolvedId, date, db);
    const breadcrumbs = [...(history.breadcrumbs || [])]
      .filter((pt) => pt && trackingRepo.isValidCoordinate(pt.lat, pt.lng))
      .sort((a, b) => new Date(a.time || 0).getTime() - new Date(b.time || 0).getTime());

    const gapThresholdMin = cfg.gpsGapMinutes || 45;
    const gaps = detectGpsGaps(breadcrumbs, gapThresholdMin);
    const gapSet = new Set(gaps.map((g) => `${g.fromTime}|${g.toTime}`));

    // Fetch assigned job/customer destinations for that staff on that date (kept distinct from breadcrumbs)
    const destRes = await db.query(
      `SELECT j.id AS job_id, j.service_category, j.service_name_snapshot, j.status,
              j.started_at, j.completed_at, c.name AS customer_name,
              loc.building_society, loc.locality, loc.address_text, loc.latitude, loc.longitude
       FROM public.service_jobs j
       LEFT JOIN public.customers c ON c.id = j.customer_id
       LEFT JOIN public.service_locations loc ON loc.id = j.location_id
       WHERE j.assigned_staff_id = $1 AND j.scheduled_date = $2::date AND j.status <> 'cancelled'
         AND loc.latitude IS NOT NULL AND loc.longitude IS NOT NULL`,
      [resolvedId, date]
    ).catch(() => ({ rows: [] }));

    const jobDestinations = destRes.rows.map((d) => ({
      jobId: d.job_id,
      serviceCategory: d.service_category,
      serviceName: d.service_name_snapshot || String(d.service_category || 'Service').replace(/_/g, ' '),
      status: d.status,
      startedAt: d.started_at || null,
      completedAt: d.completed_at || null,
      customerName: d.customer_name || 'Customer',
      societyOrLocation: [d.building_society, d.locality].filter(Boolean).join(', ') || d.address_text || '',
      addressText: d.address_text || '',
      lat: parseFloat(d.latitude),
      lng: parseFloat(d.longitude),
    }));

    const findMatchedJob = (lat, lng) => {
      for (const jd of jobDestinations) {
        if (!trackingRepo.isValidCoordinate(jd.lat, jd.lng)) continue;
        const dist = trackingRepo.calculateHaversineDistanceMeters(lat, lng, jd.lat, jd.lng);
        if (dist <= (cfg.jobArrivalRadiusMeters || 120)) {
          return {
            jobId: jd.jobId,
            customerName: jd.customerName,
            serviceName: jd.serviceName,
            status: jd.status,
            distanceMeters: Math.round(dist),
          };
        }
      }
      return null;
    };

    const enrichedBreadcrumbs = breadcrumbs.map((pt) => ({
      ...pt,
      matchedJob: findMatchedJob(pt.lat, pt.lng),
    }));

    // Build chronological segments between consecutive recorded GPS points (never fabricating across gaps)
    let movingMinutes = 0;
    let stationaryMinutes = 0;
    const routeSegments = [];
    for (let i = 1; i < enrichedBreadcrumbs.length; i += 1) {
      const prev = enrichedBreadcrumbs[i - 1];
      const curr = enrichedBreadcrumbs[i];
      const prevMs = new Date(prev.time).getTime();
      const currMs = new Date(curr.time).getTime();
      const durationSeconds = Number.isFinite(prevMs) && Number.isFinite(currMs) ? Math.max(0, Math.round((currMs - prevMs) / 1000)) : null;
      const diffMin = durationSeconds !== null ? durationSeconds / 60 : 0;
      const isGap = gapSet.has(`${prev.time}|${curr.time}`);
      const distMeters = trackingRepo.calculateHaversineDistanceMeters(prev.lat, prev.lng, curr.lat, curr.lng);
      if (!isGap && diffMin > 0) {
        if (distMeters >= 15) movingMinutes += diffMin;
        else stationaryMinutes += diffMin;
      }
      routeSegments.push({
        index: i - 1,
        fromLat: prev.lat,
        fromLng: prev.lng,
        toLat: curr.lat,
        toLng: curr.lng,
        prevTime: prev.time,
        nextTime: curr.time,
        durationSeconds,
        distanceMeters: isGap ? null : Math.round(distMeters),
        isGap,
      });
    }

    // Enrich stoppages with customer visit vs general stop distinction
    const nowMs = Date.now();
    const enrichedStoppages = (history.stoppages || []).map((st) => {
      const isActive = Boolean(st.isActive && !st.departedAt);
      const arrivedMs = st.arrivedAt ? new Date(st.arrivedAt).getTime() : NaN;
      const departedMs = st.departedAt ? new Date(st.departedAt).getTime() : NaN;
      const computedDwell = isActive && Number.isFinite(arrivedMs)
        ? Math.max(Number(st.dwellMinutes || 0), Math.round(((nowMs - arrivedMs) / 60000) * 10) / 10)
        : (Number.isFinite(arrivedMs) && Number.isFinite(departedMs)
            ? Math.max(0, Math.round(((departedMs - arrivedMs) / 60000) * 10) / 10)
            : Number(st.dwellMinutes || 0));
      const relatedJob = trackingRepo.isValidCoordinate(st.lat, st.lng) ? findMatchedJob(st.lat, st.lng) : null;
      const rawLoc = String(st.locationText || '');
      const hasCustomerHint = Boolean(relatedJob?.customerName) || (rawLoc && !rawLoc.startsWith('Location (') && rawLoc !== 'Field Stop');
      return {
        ...st,
        isActive,
        dwellMinutes: computedDwell,
        isCustomerVisit: hasCustomerHint,
        stopType: hasCustomerHint ? 'customer_visit' : 'general_stop',
        displayLocation: relatedJob?.customerName || (hasCustomerHint ? rawLoc : 'General Stop'),
        relatedJob,
      };
    });

    return sendSuccess(res, {
      ...history,
      breadcrumbs: enrichedBreadcrumbs,
      breadcrumbCount: enrichedBreadcrumbs.length,
      startPoint: enrichedBreadcrumbs[0] || null,
      endPoint: enrichedBreadcrumbs.length > 0 ? enrichedBreadcrumbs[enrichedBreadcrumbs.length - 1] : null,
      routeSegments,
      stoppages: enrichedStoppages,
      gaps,
      movingMinutes: Math.round(movingMinutes * 10) / 10,
      stationaryMinutes: Math.round(stationaryMinutes * 10) / 10,
      jobDestinations,
    });
  }

  const timelineMatch = subPath.match(/^\/staff\/([^/]+)\/timeline$/);
  if (method === 'GET' && timelineMatch) {
    const staffIdentifier = decodeURIComponent(timelineMatch[1]);
    const resolvedId = await assertAdminCanViewStaff(scope, db, staffIdentifier);
    const date = (query && query.get('date')) || trackingRepo.getTodayIstDate();
    const timeline = await trackingRepo.getActivityTimeline(resolvedId, date, db);
    return sendSuccess(res, timeline);
  }

  const pingCreateMatch = subPath.match(/^\/staff\/([^/]+)\/ping$/);
  if (method === 'POST' && pingCreateMatch) {
    const staffIdentifier = decodeURIComponent(pingCreateMatch[1]);
    const resolvedId = await assertAdminCanViewStaff(scope, db, staffIdentifier);
    try {
      const result = await trackingRepo.createLocationPing(resolvedId, actorName, db, { requireOnDuty: true });
      return sendSuccess(res, result, 201);
    } catch (err) {
      if (err && err.code === 'STAFF_OFF_DUTY') {
        return sendError(res, err.message, 409, 'STAFF_OFF_DUTY', { reason: err.reason });
      }
      throw err;
    }
  }

  const pingsListMatch = subPath.match(/^\/staff\/([^/]+)\/pings$/);
  if (method === 'GET' && pingsListMatch) {
    const staffIdentifier = decodeURIComponent(pingsListMatch[1]);
    const resolvedId = await assertAdminCanViewStaff(scope, db, staffIdentifier);
    const pings = await trackingRepo.listLocationPings({ staffId: resolvedId, limit: 15 }, db);
    return sendSuccess(res, { pings });
  }

  if (method === 'GET' && subPath === '/alerts') {
    assertAdminTrackingRead(scope);
    const date = (query && query.get('date')) || trackingRepo.getTodayIstDate();
    const activeOnly = query && query.get('activeOnly') === 'true';
    const [eventsRes, staffMetaMap] = await Promise.all([
      trackingRepo.getStaffTrackingEvents(null, date, db),
      loadStaffScopeMap(db),
    ]);
    const alerts = (eventsRes.events || [])
      .filter((e) => {
        const meta = staffMetaMap.get(String(e.staff_id));
        if (!isStaffInScope(scope, meta)) return false;
        if (activeOnly && (!e.is_active || e.acknowledged_at)) return false;
        return true;
      })
      .map((e) => ({
        id: e.id,
        staffId: e.staff_id,
        staffCode: e.staff_code,
        staffName: e.staff_name,
        jobId: e.job_id || null,
        eventType: e.event_type,
        severity: e.severity,
        title: e.title,
        details: e.details,
        latitude: e.latitude !== null ? parseFloat(e.latitude) : null,
        longitude: e.longitude !== null ? parseFloat(e.longitude) : null,
        distanceMeters: e.distance_meters !== null ? parseFloat(e.distance_meters) : null,
        accuracyMeters: e.accuracy_meters !== null ? parseFloat(e.accuracy_meters) : null,
        durationMinutes: e.duration_minutes !== null ? parseFloat(e.duration_minutes) : null,
        isActive: Boolean(e.is_active),
        acknowledgedAt: e.acknowledged_at || null,
        acknowledgedBy: e.acknowledged_by || null,
        occurredAt: e.occurred_at,
        resolvedAt: e.resolved_at || null,
      }));
    return sendSuccess(res, { date, alerts });
  }

  const ackMatch = subPath.match(/^\/alerts\/([^/]+)\/acknowledge$/);
  if (method === 'POST' && ackMatch) {
    assertAdminTrackingRead(scope);
    const eventId = decodeURIComponent(ackMatch[1]);
    const evCheck = await db.query(`SELECT staff_id FROM public.staff_tracking_events WHERE id = $1 LIMIT 1`, [eventId]);
    if (!evCheck.rows[0]) {
      return sendError(res, 'Tracking alert not found', 404, 'NOT_FOUND');
    }
    await assertAdminCanViewStaff(scope, db, evCheck.rows[0].staff_id);
    const ack = await trackingRepo.acknowledgeTrackingAlert(eventId, actorName, db);
    return sendSuccess(res, ack);
  }

  // Tracking Configuration (Super Admin writes, Authorized Admins read)
  if (method === 'GET' && subPath === '/config') {
    assertAdminTrackingRead(scope);
    const buId = query && query.get('businessUnitId');
    const cityId = query && query.get('cityId');
    const config = await trackingRepo.getTrackingConfig({ businessUnitId: buId || null, cityId: cityId || null }, db);
    return sendSuccess(res, { config, canEdit: Boolean(scope.isSuperadmin) });
  }

  if (method === 'PUT' && subPath === '/config') {
    if (!scope.isSuperadmin) {
      return sendError(res, 'Forbidden: Only Super Admin can modify tracking configuration', 403, 'SUPERADMIN_REQUIRED');
    }
    const body = await readJsonBody(req);
    const config = await trackingRepo.saveTrackingConfig(body.config || body, actorName, db);
    return sendSuccess(res, { config });
  }

  // =========================================================================
  // 3. CUSTOMER / BU-SCOPED JOB TRACKING (/api/v1/tracking/customer/:id/jobs)
  // =========================================================================
  const custJobsMatch = subPath.match(/^\/customer\/([^/]+)\/jobs$/);
  if (method === 'GET' && custJobsMatch) {
    const customerId = decodeURIComponent(custJobsMatch[1]);
    // Either self-customer or scoped admin
    if (scope.role === 'customer') {
      if (!scope.customerId || String(scope.customerId) !== String(customerId)) {
        return sendError(res, 'Forbidden: Access limited to your own jobs', 403, 'CUSTOMER_SCOPE_DENIED');
      }
    } else {
      assertAdminTrackingRead(scope);
      const custRes = await db.query(
        `SELECT id, business_unit_id, city_id FROM public.customers WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
        [customerId]
      );
      if (!custRes.rows[0]) {
        return sendError(res, 'Customer not found', 404, 'NOT_FOUND');
      }
      if (!scope.isSuperadmin) {
        const cust = custRes.rows[0];
        if (cust.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, cust.business_unit_id);
        if (scope.role === 'city_manager') orgScopeService.assertCityAccess(scope, cust.city_id, cust.business_unit_id || null);
      }
    }

    const date = (query && query.get('date')) || trackingRepo.getTodayIstDate();
    const jobsRes = await db.query(
      `SELECT j.id AS job_id, j.service_category, j.status, j.scheduled_date, j.started_at, j.completed_at,
              j.punch_location_status, j.start_gps_verified, j.complete_gps_verified,
              s.id AS staff_id, s.staff_code, s.name AS staff_name,
              stc.last_latitude, stc.last_longitude, stc.last_accuracy, stc.last_seen_at,
              stc.current_status, stc.permission_status, stc.connectivity_status, stc.accuracy_tier,
              loc.latitude AS job_lat, loc.longitude AS job_lng, loc.address_text
       FROM public.service_jobs j
       LEFT JOIN public.staff s ON s.id = j.assigned_staff_id
       LEFT JOIN public.staff_tracking_current stc ON stc.staff_id = s.id
       LEFT JOIN public.service_locations loc ON loc.id = j.location_id
       WHERE j.customer_id = $1 AND j.scheduled_date = $2::date AND j.status <> 'cancelled'
       ORDER BY j.created_at ASC`,
      [customerId, date]
    );

    const jobs = jobsRes.rows.map((r) => {
      const hasCoords = trackingRepo.isValidCoordinate(r.last_latitude, r.last_longitude);
      const freshnessTier = hasCoords ? trackingRepo.classifyFreshness(r.last_seen_at) : 'unavailable';
      const displayStatus = trackingRepo.resolveDisplayStatus({
        hasCoords,
        freshnessTier,
        accuracyTier: r.accuracy_tier,
        permissionStatus: r.permission_status,
        connectivityStatus: r.connectivity_status,
        currentStatus: r.current_status,
      });
      const dist = hasCoords && trackingRepo.isValidCoordinate(r.job_lat, r.job_lng)
        ? Math.round(trackingRepo.calculateHaversineDistanceMeters(r.last_latitude, r.last_longitude, r.job_lat, r.job_lng))
        : null;
      return {
        jobId: r.job_id,
        serviceCategory: r.service_category,
        status: r.status,
        scheduledDate: r.scheduled_date,
        startedAt: r.started_at,
        completedAt: r.completed_at,
        assignedStaff: r.staff_id ? {
          staffId: r.staff_id,
          staffCode: r.staff_code,
          name: r.staff_name,
          displayStatus,
          freshnessTier,
          lastSeenAt: r.last_seen_at,
          lastLatitude: hasCoords ? parseFloat(r.last_latitude) : null,
          lastLongitude: hasCoords ? parseFloat(r.last_longitude) : null,
          accuracy: r.last_accuracy !== null ? parseFloat(r.last_accuracy) : null,
          distanceFromJobMeters: dist,
        } : null,
        verification: {
          punchLocationStatus: r.punch_location_status || 'pending',
          startVerified: r.start_gps_verified,
          completeVerified: r.complete_gps_verified,
        },
        jobLocation: trackingRepo.isValidCoordinate(r.job_lat, r.job_lng) ? {
          lat: parseFloat(r.job_lat),
          lng: parseFloat(r.job_lng),
          addressText: r.address_text || '',
        } : null,
      };
    });

    return sendSuccess(res, { customerId, date, jobs });
  }

  return false;
}

module.exports = {
  handleTrackingRoute,
  sanitizeTrackingPayload,
  detectGpsGaps,
  validateTimestamp,
};
