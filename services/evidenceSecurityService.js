/**
 * Canonical Service Evidence Security & Anti-Fraud Service
 *
 * Centralized backend enforcement for:
 *  - Short-lived, single-use, staff- and target-bound capture sessions
 *  - Fresh GPS acquisition & geofence evaluation (configurable thresholds)
 *  - Magic-byte image validation, SHA-256 exact duplicate detection,
 *    and perceptual hash (dHash) near-duplicate detection
 *  - Immutable service_evidence_records ledger & admin-only invalidation
 *  - Blocking arbitrary client-supplied external photo URLs
 *
 * NOTE: A browser/PWA capture session is a strong operational & API security control,
 * NOT cryptographic proof of physical camera provenance (residual PWA limitation).
 */
'use strict';

const crypto = require('crypto');
const db = require('../db/index');
const repos = require('../db/repositories/index');
const mediaSecurityService = require('./mediaSecurityService');
const imageIntegrityService = require('./imageIntegrityService');

const DEFAULT_POLICY = Object.freeze({
  captureSessionTtlSeconds: Number(process.env.EVIDENCE_SESSION_TTL_SECONDS || 600),
  preferredGpsAccuracyMeters: Number(process.env.EVIDENCE_GPS_PREFERRED_ACCURACY_M || 30),
  maxGpsAccuracyAcceptedMeters: Number(process.env.EVIDENCE_GPS_MAX_ACCURACY_M || 150),
  maxLocationAgeSeconds: Number(process.env.EVIDENCE_GPS_MAX_AGE_SECONDS || 45),
  maxGpsCaptureSkewSeconds: Number(process.env.EVIDENCE_GPS_CAPTURE_SKEW_SECONDS || 45),
  maxClientClockSkewSeconds: Number(process.env.EVIDENCE_CLIENT_CLOCK_SKEW_SECONDS || 120),
  maxOfflineSyncDelayHours: Number(process.env.EVIDENCE_MAX_OFFLINE_DELAY_HOURS || 24),
  geofenceRadiusMeters: Number(process.env.EVIDENCE_GEOFENCE_RADIUS_M || 100),
  nearDuplicateHammingThreshold: Number(process.env.EVIDENCE_NEAR_DUP_HAMMING || 6),
  minImageBytes: Number(process.env.EVIDENCE_MIN_IMAGE_BYTES || 4096),
  maxImageBytes: mediaSecurityService.MAX_DECODED_UPLOAD_BYTES,
  requireCaptureSession: String(process.env.EVIDENCE_REQUIRE_CAPTURE_SESSION || 'true').toLowerCase() !== 'false',
});

/**
 * Validates whether a missing-session submission qualifies for the controlled
 * offline live-camera pathway (flagged for review, never falsely marked verified).
 * Rejects unattributed or impossible-timestamp bypass attempts.
 */
function isControlledOfflineSubmission(payload = {}, nowMs = Date.now()) {
  const source = String(payload.evidenceSource || '').trim().toLowerCase();
  if (source !== 'offline_live_camera') return false;
  const mutationId = String(payload.clientMutationId || payload.mutationId || '').trim();
  if (mutationId.length < 8) return false;
  const rawTs = payload.clientCapturedAt || payload.capturedAt || payload.completedAtDevice || payload.startedAtDevice || null;
  if (!rawTs) return false;
  const tsMs = Date.parse(String(rawTs));
  if (!Number.isFinite(tsMs)) return false;
  const policy = getEvidencePolicy();
  const futureSkewSec = (tsMs - nowMs) / 1000;
  if (futureSkewSec > policy.maxClientClockSkewSeconds) return false;
  const delayHours = (nowMs - tsMs) / (1000 * 60 * 60);
  if (delayHours > policy.maxOfflineSyncDelayHours) return false;
  return true;
}

const VALID_TARGET_TYPES = new Set(['dcc_job', 'service_job', 'solar_visit', 'asset_verification']);
const VALID_EVIDENCE_TYPES = new Set([
  'dcc_after',
  'dcc_car_not_present',
  'job_before',
  'job_after',
  'solar_after',
  'vehicle_plate_proof',
  'vehicle_plate_exception',
  'solar_panel_proof',
]);

function getEvidencePolicy() {
  return { ...DEFAULT_POLICY };
}

function createEvidenceError(message, statusCode = 400, code = 'EVIDENCE_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

function normalizePerceptualHash(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase().replace(/[^0-9a-f]/g, '');
  if (cleaned.length < 8 || cleaned.length > 64) return null;
  return cleaned;
}

function computeHammingDistance(hexA, hexB) {
  if (!hexA || !hexB || hexA.length !== hexB.length) return null;
  let dist = 0;
  for (let i = 0; i < hexA.length; i++) {
    const x = parseInt(hexA[i], 16) ^ parseInt(hexB[i], 16);
    dist += ((x & 1) + ((x >> 1) & 1) + ((x >> 2) & 1) + ((x >> 3) & 1));
  }
  return dist;
}

/** Resolve evidence tenancy from the authoritative, server-side customer record. */
async function resolveEvidenceBusinessUnitId(customerId, r = repos, client = null) {
  if (!customerId) {
    throw createEvidenceError('Evidence target has no customer owner.', 409, 'EVIDENCE_CUSTOMER_REQUIRED');
  }
  const customer = await r.customers.findById(customerId, client);
  if (!customer || !customer.business_unit_id) {
    throw createEvidenceError('Evidence target has no business unit. Please contact an administrator.', 409, 'EVIDENCE_BUSINESS_UNIT_REQUIRED');
  }
  return String(customer.business_unit_id);
}

/**
 * Resolves and authorizes the target for a capture session request.
 */
async function resolveAuthorizedTarget({ staff, targetType, targetId, evidenceType, isAdmin = false }, r = repos) {
  if (!VALID_TARGET_TYPES.has(targetType)) {
    throw createEvidenceError(`Invalid targetType '${targetType}'.`, 400, 'INVALID_TARGET_TYPE');
  }
  if (!VALID_EVIDENCE_TYPES.has(evidenceType)) {
    throw createEvidenceError(`Invalid evidenceType '${evidenceType}'.`, 400, 'INVALID_EVIDENCE_TYPE');
  }
  const cleanTargetId = String(targetId || '').trim();
  if (!cleanTargetId) {
    throw createEvidenceError('targetId is required.', 400, 'TARGET_ID_REQUIRED');
  }

  if (targetType === 'dcc_job') {
    if (evidenceType !== 'dcc_after' && evidenceType !== 'dcc_car_not_present') {
      throw createEvidenceError('Invalid evidenceType for DCC job.', 400, 'EVIDENCE_TYPE_MISMATCH');
    }
    const vehicle = await r.vehicles.findById(cleanTargetId);
    if (!vehicle) {
      throw createEvidenceError('Vehicle not found.', 404, 'VEHICLE_NOT_FOUND');
    }
    const istDate = r.dccDailyJobs.computeIstServiceDate(new Date().toISOString());
    const existingDaily = await r.dccDailyJobs.findByDateAndVehicle(istDate, vehicle.id);
    const activeStop = r.routes && r.routes.findActiveStopByVehicleId
      ? await r.routes.findActiveStopByVehicleId(vehicle.id)
      : null;

    if (!isAdmin) {
      let authorized = false;
      if (existingDaily && String(existingDaily.assigned_staff_id) === String(staff.id)) {
        authorized = true;
      } else if (activeStop) {
        const ownerId = activeStop.assigned_staff_id || activeStop.staff_id || '';
        if (String(ownerId) === String(staff.id)) {
          authorized = true;
        } else if (r.routes.findActiveTempAssignments) {
          const covers = await r.routes.findActiveTempAssignments({ routeId: activeStop.route_id, istDate });
          if (covers.some((c) => String(c.cover_staff_id) === String(staff.id))) {
            authorized = true;
          }
        }
      }
      if (!authorized) {
        throw createEvidenceError('Forbidden: You are not assigned to this vehicle route.', 403, 'STAFF_IDOR_FORBIDDEN');
      }
    }

    return {
      targetType,
      targetId: String(vehicle.id),
      bookingId: existingDaily?.booking_id || activeStop?.booking_id || null,
      customerId: vehicle.customer_id || null,
      vehicleId: vehicle.id,
      solarId: null,
      serviceId: null,
      locationId: vehicle.location_id || activeStop?.location_id || null,
      businessUnitId: await resolveEvidenceBusinessUnitId(vehicle.customer_id, r),
      stage: 'complete',
    };
  }

  if (targetType === 'service_job') {
    if (evidenceType !== 'job_before' && evidenceType !== 'job_after') {
      throw createEvidenceError('Invalid evidenceType for service job.', 400, 'EVIDENCE_TYPE_MISMATCH');
    }
    const job = await r.serviceJobs.findById(cleanTargetId);
    if (!job || job.deleted_at) {
      throw createEvidenceError('Service job not found.', 404, 'JOB_NOT_FOUND');
    }
    if (!isAdmin && String(job.assigned_staff_id || '') !== String(staff.id)) {
      throw createEvidenceError('Forbidden: You are not assigned to this job.', 403, 'STAFF_IDOR_FORBIDDEN');
    }
    const status = String(job.status || '').toLowerCase();
    if (evidenceType === 'job_before' && status !== 'enrolled') {
      throw createEvidenceError(`Before-service evidence requires an enrolled job (current: '${status}').`, 409, 'INVALID_STATE');
    }
    if (evidenceType === 'job_after' && status !== 'in_progress') {
      throw createEvidenceError(`After-service evidence requires an in-progress job (current: '${status}').`, 409, 'INVALID_STATE');
    }
    return {
      targetType,
      targetId: String(job.id),
      bookingId: job.booking_id || null,
      customerId: job.customer_id || null,
      vehicleId: job.vehicle_id || null,
      solarId: job.solar_id || null,
      serviceId: job.service_id || null,
      locationId: job.location_id || null,
      businessUnitId: await resolveEvidenceBusinessUnitId(job.customer_id, r),
      stage: evidenceType === 'job_before' ? 'start' : 'complete',
    };
  }

  if (targetType === 'asset_verification') {
    if (!['vehicle_plate_proof', 'vehicle_plate_exception', 'solar_panel_proof'].includes(evidenceType)) {
      throw createEvidenceError('Invalid evidenceType for asset verification.', 400, 'EVIDENCE_TYPE_MISMATCH');
    }
    const isSolarEvidence = evidenceType === 'solar_panel_proof';
    if (isSolarEvidence) {
      const solar = await r.solarInstallations.findById(cleanTargetId);
      if (!solar || solar.deleted_at) throw createEvidenceError('Solar installation not found.', 404, 'SOLAR_NOT_FOUND');
      let authorizedBookingId = null;
      if (!isAdmin) {
        const sjRes = await db.query(
          `SELECT id, booking_id FROM public.service_jobs
           WHERE solar_id = $1::uuid AND assigned_staff_id = $2::uuid
             AND deleted_at IS NULL AND status NOT IN ('cancelled')
           ORDER BY scheduled_date DESC NULLS LAST, created_at DESC LIMIT 1`,
          [solar.id, staff.id]
        );
        const occRes = sjRes.rows.length ? { rows: [] } : await db.query(
          `SELECT id, booking_id FROM public.work_occurrences
           WHERE solar_installation_id = $1::uuid AND assigned_staff_id = $2::uuid
             AND COALESCE(work_status, '') <> 'cancelled'
           ORDER BY scheduled_date DESC NULLS LAST, created_at DESC LIMIT 1`,
          [solar.id, staff.id]
        );
        const match = sjRes.rows[0] || occRes.rows[0];
        if (!match) {
          throw createEvidenceError('Forbidden: You are not assigned to any job for this solar installation.', 403, 'STAFF_IDOR_FORBIDDEN');
        }
        authorizedBookingId = match.booking_id || null;
      }
      return {
        targetType,
        targetId: String(solar.id),
        bookingId: authorizedBookingId,
        customerId: solar.customer_id || null,
        vehicleId: null,
        solarId: solar.id,
        serviceId: null,
        locationId: solar.location_id || null,
        businessUnitId: await resolveEvidenceBusinessUnitId(solar.customer_id, r),
        stage: 'verify',
      };
    }
    const vehicle = await r.vehicles.findById(cleanTargetId);
    if (!vehicle || vehicle.deleted_at) throw createEvidenceError('Vehicle not found.', 404, 'VEHICLE_NOT_FOUND');
    let authorizedBookingId = null;
    if (!isAdmin) {
      const sjRes = await db.query(
        `SELECT id, booking_id FROM public.service_jobs
         WHERE vehicle_id = $1::uuid AND assigned_staff_id = $2::uuid
           AND deleted_at IS NULL AND status NOT IN ('cancelled')
         ORDER BY scheduled_date DESC NULLS LAST, created_at DESC LIMIT 1`,
        [vehicle.id, staff.id]
      );
      if (sjRes.rows[0]) {
        authorizedBookingId = sjRes.rows[0].booking_id || null;
      } else {
        const istDate = r.dccDailyJobs.computeIstServiceDate(new Date().toISOString());
        const existingDaily = await r.dccDailyJobs.findByDateAndVehicle(istDate, vehicle.id);
        const activeStop = r.routes && r.routes.findActiveStopByVehicleId
          ? await r.routes.findActiveStopByVehicleId(vehicle.id)
          : null;
        let authorized = false;
        if (existingDaily && String(existingDaily.assigned_staff_id) === String(staff.id)) {
          authorized = true;
          authorizedBookingId = existingDaily.booking_id || null;
        } else if (activeStop) {
          const ownerId = activeStop.assigned_staff_id || activeStop.staff_id || '';
          if (String(ownerId) === String(staff.id)) {
            authorized = true;
            authorizedBookingId = activeStop.booking_id || null;
          } else if (r.routes.findActiveTempAssignments) {
            const covers = await r.routes.findActiveTempAssignments({ routeId: activeStop.route_id, istDate });
            if (covers.some((c) => String(c.cover_staff_id) === String(staff.id))) {
              authorized = true;
              authorizedBookingId = activeStop.booking_id || null;
            }
          }
        }
        if (!authorized) {
          throw createEvidenceError('Forbidden: You are not assigned to any job or route for this vehicle.', 403, 'STAFF_IDOR_FORBIDDEN');
        }
      }
    }
    return {
      targetType,
      targetId: String(vehicle.id),
      bookingId: authorizedBookingId,
      customerId: vehicle.customer_id || null,
      vehicleId: vehicle.id,
      solarId: null,
      serviceId: null,
      locationId: vehicle.location_id || null,
      businessUnitId: await resolveEvidenceBusinessUnitId(vehicle.customer_id, r),
      stage: 'verify',
    };
  }

  // solar_visit
  if (evidenceType !== 'solar_after') {
    throw createEvidenceError('Invalid evidenceType for solar visit.', 400, 'EVIDENCE_TYPE_MISMATCH');
  }
  const occRes = await db.query(
    `SELECT * FROM public.work_occurrences WHERE id = $1 LIMIT 1`,
    [cleanTargetId]
  );
  const occ = occRes.rows[0];
  if (!occ) {
    throw createEvidenceError('Solar visit not found.', 404, 'VISIT_NOT_FOUND');
  }
  if (!isAdmin && String(occ.assigned_staff_id || '') !== String(staff.id)) {
    throw createEvidenceError('Forbidden: You are not assigned to this solar visit.', 403, 'STAFF_IDOR_FORBIDDEN');
  }
  if (String(occ.work_status || '').toLowerCase() === 'cancelled') {
    throw createEvidenceError('Cannot capture evidence for a cancelled solar visit.', 409, 'INVALID_STATE');
  }
  return {
    targetType,
    targetId: String(occ.id),
    bookingId: occ.booking_id || null,
    customerId: occ.customer_id || null,
    vehicleId: null,
    solarId: occ.solar_asset_id || occ.solar_id || null,
    serviceId: occ.service_id || null,
    locationId: occ.location_id || null,
    businessUnitId: await resolveEvidenceBusinessUnitId(occ.customer_id, r),
    stage: 'complete',
  };
}

/**
 * Issues a cryptographically secure, short-lived, single-use capture session.
 */
async function issueCaptureSession({
  staffCodeOrId,
  targetType,
  targetId,
  evidenceType,
  isAdmin = false,
  clientIp = null,
  userAgent = null,
  deps = {},
} = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const policy = getEvidencePolicy();

  if (!database.isConfigured()) {
    throw createEvidenceError('PostgreSQL database is required for capture sessions.', 503, 'PG_REQUIRED');
  }

  const staff = /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(staffCodeOrId || ''))
    ? await r.staff.findById(staffCodeOrId)
    : await r.staff.findByStaffCode(staffCodeOrId);
  if (!staff) {
    throw createEvidenceError('Authenticated staff record not found.', 404, 'STAFF_NOT_FOUND');
  }

  const target = await resolveAuthorizedTarget({ staff, targetType, targetId, evidenceType, isAdmin }, r);

  const rawToken = `cap_${crypto.randomBytes(24).toString('base64url')}`;
  const tokenHash = hashToken(rawToken);
  const nonce = crypto.randomBytes(16).toString('hex');
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + policy.captureSessionTtlSeconds * 1000);

  const ins = await database.query(
    `INSERT INTO public.evidence_capture_sessions (
       session_token_hash, nonce, staff_id, business_unit_id,
       target_type, target_id, booking_id, customer_id, vehicle_id, solar_id, service_id,
       evidence_type, stage, status, issued_at, expires_at, client_ip, user_agent
     ) VALUES (
       $1, $2, $3, $4,
       $5, $6, $7, $8, $9, $10, $11,
       $12, $13, 'issued', $14, $15, $16, $17
     )
     RETURNING id, nonce, issued_at, expires_at, status, target_type, target_id, evidence_type, stage`,
    [
      tokenHash, nonce, staff.id, target.businessUnitId,
      target.targetType, target.targetId, target.bookingId, target.customerId,
      target.vehicleId, target.solarId, target.serviceId,
      evidenceType, target.stage, issuedAt.toISOString(), expiresAt.toISOString(),
      clientIp ? String(clientIp).slice(0, 64) : null,
      userAgent ? String(userAgent).slice(0, 256) : null,
    ]
  );

  const session = ins.rows[0];
  return {
    captureSessionId: session.id,
    captureSessionToken: rawToken,
    nonce: session.nonce,
    targetType: session.target_type,
    targetId: session.target_id,
    evidenceType: session.evidence_type,
    stage: session.stage,
    issuedAt: session.issued_at,
    expiresAt: session.expires_at,
    ttlSeconds: policy.captureSessionTtlSeconds,
    gpsPolicy: {
      preferredAccuracyMeters: policy.preferredGpsAccuracyMeters,
      maxLocationAgeSeconds: policy.maxLocationAgeSeconds,
      geofenceRadiusMeters: policy.geofenceRadiusMeters,
    },
  };
}

/**
 * Validates a client-supplied capture session token against staff, target, evidenceType,
 * expiration, and replay status. Does NOT consume yet; call consumeCaptureSession inside
 * the DB transaction after evidence insert succeeds.
 */
async function validateCaptureSession({
  captureSessionToken,
  staffId,
  targetType,
  targetId,
  evidenceType = null,
  client = null,
} = {}) {
  const executor = client || db;
  if (!captureSessionToken || typeof captureSessionToken !== 'string' || captureSessionToken.trim().length < 16) {
    throw createEvidenceError(
      'A valid live camera capture session is required to submit service evidence.',
      403,
      'CAPTURE_SESSION_REQUIRED'
    );
  }
  const tokenHash = hashToken(captureSessionToken.trim());
  const sql = `SELECT * FROM public.evidence_capture_sessions WHERE session_token_hash = $1 LIMIT 1 ${client ? 'FOR UPDATE' : ''}`;
  const res = await executor.query(sql, [tokenHash]);
  const session = res.rows[0];
  if (!session) {
    throw createEvidenceError('Invalid or unrecognized capture session.', 403, 'CAPTURE_SESSION_INVALID');
  }
  if (session.status === 'consumed') {
    throw createEvidenceError('Capture session has already been used (replay rejected).', 409, 'CAPTURE_SESSION_REPLAYED');
  }
  if (session.status === 'revoked') {
    throw createEvidenceError('Capture session has been revoked.', 403, 'CAPTURE_SESSION_REVOKED');
  }
  if (new Date(session.expires_at).getTime() < Date.now()) {
    await executor.query(
      `UPDATE public.evidence_capture_sessions SET status = 'expired' WHERE id = $1 AND status = 'issued'`,
      [session.id]
    ).catch(() => null);
    throw createEvidenceError('Capture session expired. Please take a fresh photo.', 403, 'CAPTURE_SESSION_EXPIRED');
  }
  if (staffId && String(session.staff_id) !== String(staffId)) {
    throw createEvidenceError('Capture session does not belong to this staff member.', 403, 'CAPTURE_SESSION_STAFF_MISMATCH');
  }
  if (targetType && session.target_type !== targetType) {
    throw createEvidenceError('Capture session target type mismatch.', 403, 'CAPTURE_SESSION_TARGET_MISMATCH');
  }
  if (targetId && String(session.target_id) !== String(targetId)) {
    throw createEvidenceError('Capture session does not match this job or vehicle.', 403, 'CAPTURE_SESSION_TARGET_MISMATCH');
  }
  if (evidenceType && session.evidence_type !== evidenceType) {
    throw createEvidenceError('Capture session evidence type mismatch.', 403, 'CAPTURE_SESSION_TYPE_MISMATCH');
  }
  return session;
}

async function consumeCaptureSession(sessionId, evidenceId = null, client = null) {
  const executor = client || db;
  const res = await executor.query(
    `UPDATE public.evidence_capture_sessions
     SET status = 'consumed', consumed_at = NOW(), consumed_evidence_id = COALESCE($2, consumed_evidence_id)
     WHERE id = $1 AND status = 'issued'
     RETURNING id, status, consumed_at`,
    [sessionId, evidenceId]
  );
  if (!res.rows[0]) {
    throw createEvidenceError('Capture session could not be consumed (already used or expired).', 409, 'CAPTURE_SESSION_REPLAYED');
  }
  return res.rows[0];
}

/**
 * Evaluates GPS coordinates, freshness, accuracy, and geofence distance.
 * Never trusts client-provided verification flags or statuses.
 */
async function evaluateGpsEvidence(payload = {}, { locationId = null, customerId = null } = {}, deps = {}) {
  const policy = getEvidencePolicy();
  const r = deps.repos || repos;
  const serverNow = Date.now();

  const rawLat = payload.punchLatitude ?? payload.latitude ?? payload.gpsLat;
  const rawLng = payload.punchLongitude ?? payload.longitude ?? payload.gpsLng;
  const rawAcc = payload.punchAccuracyMeters ?? payload.accuracyMeters ?? payload.gpsAccuracy;
  const rawGpsTs = payload.gpsCapturedAt ?? payload.locationCapturedAt ?? null;
  const rawClientCaptureTs = payload.clientCapturedAt ?? payload.capturedAt ?? payload.completedAtDevice ?? payload.startedAtDevice ?? null;

  const lat = (rawLat !== undefined && rawLat !== null && rawLat !== '') ? Number(rawLat) : NaN;
  const lng = (rawLng !== undefined && rawLng !== null && rawLng !== '') ? Number(rawLng) : NaN;
  const acc = (rawAcc !== undefined && rawAcc !== null && rawAcc !== '') ? Number(rawAcc) : null;
  const gpsCapturedAtDate = rawGpsTs ? new Date(rawGpsTs) : null;
  const clientCapturedAtDate = rawClientCaptureTs ? new Date(rawClientCaptureTs) : null;

  const hasValidCoords = Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 && !(lat === 0 && lng === 0);

  const flags = [];
  if (!hasValidCoords) {
    flags.push('missing_gps');
    return {
      gpsLat: null,
      gpsLng: null,
      gpsAccuracy: null,
      gpsCapturedAt: null,
      clientCapturedAt: clientCapturedAtDate && !Number.isNaN(clientCapturedAtDate.getTime()) ? clientCapturedAtDate.toISOString() : null,
      gpsDistanceMeters: null,
      geofenceRadiusMeters: policy.geofenceRadiusMeters,
      geofenceResult: 'missing_gps',
      gpsVerified: false,
      punchStatus: 'missing_gps',
      flags,
    };
  }

  let isStale = false;
  const hasValidClientCaptureTs = Boolean(clientCapturedAtDate && !Number.isNaN(clientCapturedAtDate.getTime()));
  const hasValidGpsTs = Boolean(gpsCapturedAtDate && !Number.isNaN(gpsCapturedAtDate.getTime()));

  // Separate check 1: Client timestamp clock skew & offline delay sanity (against serverNow)
  let isClockSkewed = false;
  if (hasValidClientCaptureTs) {
    const clientAgeSeconds = (serverNow - clientCapturedAtDate.getTime()) / 1000;
    if (clientAgeSeconds < -policy.maxClientClockSkewSeconds) {
      isClockSkewed = true;
      isStale = true;
      flags.push('future_client_timestamp');
    } else if (clientAgeSeconds > policy.maxOfflineSyncDelayHours * 3600) {
      isStale = true;
      flags.push('excessive_offline_delay');
    } else if (clientAgeSeconds > 300) {
      flags.push('delayed_offline_sync');
    }
  }

  // Separate check 2: GPS acquisition time vs actual photograph capture time
  // (immune to slow 3G/4G upload latency when clientCapturedAt is sane)
  if (hasValidGpsTs) {
    if (hasValidClientCaptureTs && !isClockSkewed) {
      const gpsToShutterSeconds = Math.abs(clientCapturedAtDate.getTime() - gpsCapturedAtDate.getTime()) / 1000;
      if (gpsToShutterSeconds > policy.maxGpsCaptureSkewSeconds) {
        isStale = true;
        flags.push('stale_gps');
      }
      if ((serverNow - gpsCapturedAtDate.getTime()) / 1000 < -policy.maxClientClockSkewSeconds) {
        isStale = true;
        flags.push('future_gps_timestamp');
      }
    } else {
      // Fallback when clientCapturedAt is missing or skewed: evaluate against serverNow
      const ageSeconds = (serverNow - gpsCapturedAtDate.getTime()) / 1000;
      if (ageSeconds > policy.maxLocationAgeSeconds) {
        isStale = true;
        flags.push('stale_gps');
      } else if (ageSeconds < -policy.maxClientClockSkewSeconds) {
        isStale = true;
        flags.push('future_gps_timestamp');
      }
    }
  } else {
    flags.push('missing_gps_timestamp');
  }

  const validAcc = Number.isFinite(acc) && acc >= 0 ? Math.round(acc * 100) / 100 : null;
  let lowAccuracy = false;
  if (validAcc === null) {
    flags.push('missing_gps_accuracy');
  } else if (validAcc > policy.maxGpsAccuracyAcceptedMeters) {
    lowAccuracy = true;
    flags.push('poor_gps_accuracy');
  } else if (validAcc > policy.preferredGpsAccuracyMeters) {
    flags.push('moderate_gps_accuracy');
  }

  let distanceMeters = null;
  let geofenceResult = 'no_reference_location';
  let gpsVerified = false;
  let punchStatus = 'no_customer_coords';

  if (db.isConfigured()) {
    try {
      const custLoc = locationId
        ? await r.serviceLocations.findById(locationId)
        : (customerId ? await r.serviceLocations.findPrimaryByCustomerId(customerId) : null);
      if (custLoc && custLoc.latitude != null && custLoc.longitude != null) {
        const refLat = Number(custLoc.latitude);
        const refLng = Number(custLoc.longitude);
        if (Number.isFinite(refLat) && Number.isFinite(refLng) && !(refLat === 0 && refLng === 0)) {
          distanceMeters = r.staffTracking.calculateHaversineDistanceMeters(refLat, refLng, lat, lng);
          if (distanceMeters <= policy.geofenceRadiusMeters) {
            geofenceResult = 'within_geofence';
            gpsVerified = !isStale && !lowAccuracy;
            punchStatus = gpsVerified ? 'verified' : (isStale ? 'stale_gps' : 'low_accuracy');
          } else {
            geofenceResult = 'outside_geofence';
            gpsVerified = false;
            punchStatus = 'out_of_range';
            flags.push('outside_geofence');
          }
        }
      }
    } catch (_) {
      geofenceResult = 'unknown';
      punchStatus = 'unverified';
    }
  }

  if (isStale && geofenceResult === 'no_reference_location') {
    geofenceResult = 'stale_gps';
  } else if (lowAccuracy && geofenceResult === 'no_reference_location') {
    geofenceResult = 'low_accuracy';
  }

  return {
    gpsLat: lat,
    gpsLng: lng,
    gpsAccuracy: validAcc,
    gpsCapturedAt: gpsCapturedAtDate && !Number.isNaN(gpsCapturedAtDate.getTime()) ? gpsCapturedAtDate.toISOString() : null,
    clientCapturedAt: clientCapturedAtDate && !Number.isNaN(clientCapturedAtDate.getTime()) ? clientCapturedAtDate.toISOString() : null,
    gpsDistanceMeters: distanceMeters != null ? Math.round(distanceMeters * 100) / 100 : null,
    geofenceRadiusMeters: policy.geofenceRadiusMeters,
    geofenceResult,
    gpsVerified,
    punchStatus,
    flags,
  };
}

/**
 * Checks for exact SHA-256 duplicates and perceptual-hash near duplicates
 * within the authorized business unit boundary.
 */
async function detectDuplicates({
  sha256Hash,
  perceptualHash = null,
  businessUnitId = null,
  targetType,
  targetId,
  customerId = null,
  staffId = null,
  client = null,
} = {}) {
  const executor = client || db;
  const policy = getEvidencePolicy();
  const flags = [];
  let duplicateOfId = null;
  let duplicateScope = null;
  let isExactDuplicate = false;
  let isNearDuplicate = false;

  if (!sha256Hash || !db.isConfigured()) {
    return { isExactDuplicate, isNearDuplicate, duplicateOfId, duplicateScope, flags };
  }

  // Acquire transaction-scoped advisory lock on sha256Hash when inside a DB transaction
  // to make exact duplicate rejection concurrency-safe across simultaneous uploads.
  if (client && typeof executor.query === 'function') {
    await executor.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`cwp_ev_${sha256Hash}`]);
  }

  // 1. Exact SHA-256 match (scoped by business unit when present)
  const exactRes = await executor.query(
    `SELECT id, target_type, target_id, customer_id, staff_id, created_at
     FROM public.service_evidence_records
     WHERE sha256_hash = $1
       AND is_invalidated = FALSE
       AND ($2::uuid IS NULL OR business_unit_id = $2::uuid OR business_unit_id IS NULL)
     ORDER BY created_at DESC
     LIMIT 1`,
    [sha256Hash, businessUnitId || null]
  );

  if (exactRes.rows[0]) {
    const match = exactRes.rows[0];
    isExactDuplicate = true;
    duplicateOfId = match.id;
    if (match.target_type === targetType && String(match.target_id) === String(targetId)) {
      duplicateScope = 'same_job';
    } else if (customerId && match.customer_id && String(match.customer_id) !== String(customerId)) {
      duplicateScope = 'different_customer';
    } else if (staffId && match.staff_id && String(match.staff_id) !== String(staffId)) {
      duplicateScope = 'different_staff';
    } else {
      duplicateScope = 'different_job';
    }
    flags.push(`exact_duplicate:${duplicateScope}`);
    return { isExactDuplicate, isNearDuplicate, duplicateOfId, duplicateScope, flags };
  }

  // 2. Near-duplicate perceptual hash check (recent 30 days, same BU)
  const cleanPhash = normalizePerceptualHash(perceptualHash);
  if (cleanPhash) {
    const recentRes = await executor.query(
      `SELECT id, perceptual_hash, target_type, target_id, customer_id, staff_id, created_at
       FROM public.service_evidence_records
       WHERE perceptual_hash IS NOT NULL
         AND is_invalidated = FALSE
         AND created_at >= NOW() - INTERVAL '30 days'
         AND ($1::uuid IS NULL OR business_unit_id = $1::uuid OR business_unit_id IS NULL)
       ORDER BY created_at DESC
       LIMIT 200`,
      [businessUnitId || null]
    );
    for (const row of recentRes.rows) {
      const dist = computeHammingDistance(cleanPhash, row.perceptual_hash);
      if (dist !== null && dist <= policy.nearDuplicateHammingThreshold) {
        // Don't flag same customer+target on a different day as strongly, but still record scope
        const sameTarget = row.target_type === targetType && String(row.target_id) === String(targetId);
        const diffCustomer = customerId && row.customer_id && String(row.customer_id) !== String(customerId);
        isNearDuplicate = true;
        duplicateOfId = row.id;
        duplicateScope = sameTarget ? 'same_job' : (diffCustomer ? 'different_customer' : 'different_job');
        flags.push(`near_duplicate:${duplicateScope}:dist_${dist}`);
        break;
      }
    }
  }

  return { isExactDuplicate, isNearDuplicate, duplicateOfId, duplicateScope, flags };
}

/**
 * Rejects arbitrary client-supplied external image URLs on staff mutation endpoints.
 */
function hasArbitraryExternalUrl(values = []) {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) {
      const s = v.trim();
      if (/^https?:\/\//i.test(s) || s.startsWith('/uploads/')) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Determines final canonical verification_status for an evidence record.
 */
function computeVerificationStatus({
  evidenceSource = 'live_camera_pwa',
  isExactDuplicate = false,
  isNearDuplicate = false,
  gpsEvaluation = null,
  fraudFlags = [],
} = {}) {
  if (evidenceSource === 'admin_exception') return 'admin_exception';
  if (evidenceSource === 'legacy_migrated') return 'legacy_evidence';
  if (isExactDuplicate) return 'rejected_evidence';
  if (isNearDuplicate) return 'suspicious_evidence';
  if (evidenceSource === 'offline_live_camera') return 'offline_evidence';

  const flags = Array.isArray(fraudFlags) ? fraudFlags : [];
  if (flags.some((f) => /future_gps|outside_geofence|suspicious/i.test(f))) {
    return 'suspicious_evidence';
  }
  if (!gpsEvaluation || gpsEvaluation.geofenceResult === 'missing_gps' || gpsEvaluation.geofenceResult === 'stale_gps' || gpsEvaluation.geofenceResult === 'low_accuracy' || gpsEvaluation.geofenceResult === 'no_reference_location') {
    return 'location_unverified';
  }
  if (gpsEvaluation.geofenceResult === 'within_geofence' && gpsEvaluation.gpsVerified) {
    return 'checks_passed';
  }
  return 'pending_verification';
}

/**
 * Persists an immutable record in public.service_evidence_records.
 */
async function recordEvidence({
  captureSessionId = null,
  targetType,
  targetId,
  jobId = null,
  bookingId = null,
  staffId = null,
  customerId = null,
  vehicleId = null,
  solarId = null,
  serviceId = null,
  businessUnitId = null,
  evidenceType,
  storageProvider = 'local_uploads',
  storageRef,
  sha256Hash,
  perceptualHash = null,
  mimeType = null,
  byteSize = null,
  imageWidth = null,
  imageHeight = null,
  gpsEvaluation = null,
  evidenceSource = 'live_camera_pwa',
  duplicateResult = null,
  auditMetadata = {},
  client = null,
} = {}) {
  const executor = client || db;
  // Re-resolve within the evidence write transaction; never persist a null or foreign scope.
  const canonicalBusinessUnitId = await resolveEvidenceBusinessUnitId(customerId, repos, client);
  if (businessUnitId != null && String(businessUnitId) !== canonicalBusinessUnitId) {
    throw createEvidenceError('Evidence business unit does not match the customer owner.', 403, 'EVIDENCE_BUSINESS_UNIT_MISMATCH');
  }
  const combinedFlags = [
    ...(Array.isArray(gpsEvaluation?.flags) ? gpsEvaluation.flags : []),
    ...(Array.isArray(duplicateResult?.flags) ? duplicateResult.flags : []),
  ];
  const verificationStatus = computeVerificationStatus({
    evidenceSource,
    isExactDuplicate: Boolean(duplicateResult?.isExactDuplicate),
    isNearDuplicate: Boolean(duplicateResult?.isNearDuplicate),
    gpsEvaluation,
    fraudFlags: combinedFlags,
  });

  const res = await executor.query(
    `INSERT INTO public.service_evidence_records (
       capture_session_id, target_type, target_id, job_id, booking_id, staff_id,
       customer_id, vehicle_id, solar_id, service_id, business_unit_id,
       evidence_type, storage_provider, storage_ref, sha256_hash, perceptual_hash,
       mime_type, byte_size, image_width, image_height,
       gps_lat, gps_lng, gps_accuracy_meters, gps_captured_at, client_captured_at,
       gps_distance_meters, geofence_radius_meters, geofence_result,
       evidence_source, verification_status, fraud_flags,
       duplicate_of_evidence_id, duplicate_scope, audit_metadata
     ) VALUES (
       $1,$2,$3,$4,$5,$6,
       $7,$8,$9,$10,$11,
       $12,$13,$14,$15,$16,
       $17,$18,$19,$20,
       $21,$22,$23,$24,$25,
       $26,$27,$28,
       $29,$30,$31::jsonb,
       $32,$33,$34::jsonb
     )
     RETURNING *`,
    [
      captureSessionId || null,
      targetType,
      String(targetId),
      jobId || null,
      bookingId || null,
      staffId || null,
      customerId || null,
      vehicleId || null,
      solarId || null,
      serviceId || null,
      canonicalBusinessUnitId,
      evidenceType,
      storageProvider,
      storageRef,
      sha256Hash,
      normalizePerceptualHash(perceptualHash),
      mimeType || null,
      byteSize != null ? Number(byteSize) : null,
      imageWidth != null ? Number(imageWidth) : null,
      imageHeight != null ? Number(imageHeight) : null,
      gpsEvaluation?.gpsLat ?? null,
      gpsEvaluation?.gpsLng ?? null,
      gpsEvaluation?.gpsAccuracy ?? null,
      gpsEvaluation?.gpsCapturedAt ?? null,
      gpsEvaluation?.clientCapturedAt ?? null,
      gpsEvaluation?.gpsDistanceMeters ?? null,
      gpsEvaluation?.geofenceRadiusMeters ?? null,
      gpsEvaluation?.geofenceResult || 'unknown',
      evidenceSource,
      verificationStatus,
      JSON.stringify(combinedFlags),
      duplicateResult?.duplicateOfId || null,
      duplicateResult?.duplicateScope || null,
      JSON.stringify(auditMetadata || {}),
    ]
  );

  return res.rows[0];
}

/**
 * Queries immutable evidence records for a target (used by Admin Job Report & DCC Report).
 */
async function getEvidenceRecordsForTarget(targetType, targetId, client = null) {
  const executor = client || db;
  if (!db.isConfigured()) return [];
  try {
    const res = await executor.query(
      `SELECT id, capture_session_id, evidence_type, storage_provider, storage_ref,
              sha256_hash, perceptual_hash, mime_type, byte_size, image_width, image_height,
              gps_lat, gps_lng, gps_accuracy_meters, gps_captured_at, client_captured_at,
              server_received_at, gps_distance_meters, geofence_radius_meters, geofence_result,
              evidence_source, verification_status, fraud_flags,
              duplicate_of_evidence_id, duplicate_scope,
              is_invalidated, invalidated_at, invalidated_by, invalidation_reason, created_at
       FROM public.service_evidence_records
       WHERE target_type = $1 AND target_id = $2
       ORDER BY created_at ASC, id ASC`,
      [targetType, String(targetId)]
    );
    return res.rows;
  } catch (err) {
    // Graceful fallback if migration 113 not yet applied in an environment
    if (err && (err.code === '42P01' || /does not exist/i.test(err.message))) {
      return [];
    }
    throw err;
  }
}

/**
 * Admin-only invalidation of an accepted evidence record (never deletes the original).
 */
async function invalidateEvidence({ evidenceId, adminActor, reason, client = null } = {}) {
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    throw createEvidenceError('A mandatory reason is required to invalidate evidence.', 400, 'INVALIDATION_REASON_REQUIRED');
  }
  const executor = client || db;
  const res = await executor.query(
    `UPDATE public.service_evidence_records
     SET is_invalidated = TRUE,
         invalidated_at = NOW(),
         invalidated_by = $2,
         invalidation_reason = $3,
         verification_status = 'rejected_evidence'
     WHERE id = $1 AND is_invalidated = FALSE
     RETURNING *`,
    [evidenceId, String(adminActor || 'admin'), cleanReason]
  );
  if (!res.rows[0]) {
    throw createEvidenceError('Evidence record not found or already invalidated.', 404, 'EVIDENCE_NOT_FOUND');
  }
  return res.rows[0];
}

/**
 * Validates and inspects an image buffer server-side (magic bytes, dimensions,
 * decompression bomb guard, metadata-stripped SHA-256, and server fingerprint).
 * Never trusts client-provided perceptual hashes or dimensions.
 */
function inspectEvidenceImage(validatedPayload, opts = {}) {
  if (!validatedPayload || !validatedPayload.buffer || !validatedPayload.mimeType) {
    throw createEvidenceError('Valid decoded image buffer is required.', 400, 'INVALID_IMAGE');
  }
  const analysis = imageIntegrityService.inspectValidatedImage(
    validatedPayload.buffer,
    validatedPayload.mimeType,
    opts
  );
  if (!analysis.valid) {
    throw createEvidenceError(analysis.error, 400, analysis.code || 'INVALID_IMAGE');
  }
  return analysis;
}

async function inspectEvidenceImageAsync(validatedPayload, opts = {}) {
  if (!validatedPayload || !validatedPayload.buffer || !validatedPayload.mimeType) {
    throw createEvidenceError('Valid decoded image buffer is required.', 400, 'INVALID_IMAGE');
  }
  const analysis = await imageIntegrityService.inspectValidatedImageAsync(
    validatedPayload.buffer,
    validatedPayload.mimeType,
    opts
  );
  if (!analysis.valid) {
    throw createEvidenceError(analysis.error, 400, analysis.code || 'INVALID_IMAGE');
  }
  return analysis;
}

module.exports = {
  getEvidencePolicy,
  isControlledOfflineSubmission,
  createEvidenceError,
  hashToken,
  normalizePerceptualHash,
  computeHammingDistance,
  inspectEvidenceImage,
  inspectEvidenceImageAsync,
  resolveEvidenceBusinessUnitId,
  issueCaptureSession,
  validateCaptureSession,
  consumeCaptureSession,
  evaluateGpsEvidence,
  detectDuplicates,
  hasArbitraryExternalUrl,
  computeVerificationStatus,
  recordEvidence,
  getEvidenceRecordsForTarget,
  invalidateEvidence,
};
