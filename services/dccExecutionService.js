/**
 * Canonical DCC Execution Service (B7-B1)
 *
 * Replaces dispatchPostApiAction('recordDailyCleanWithPhoto') and
 * dispatchPostApiAction('updateDailyCleanReportStatus') in server.js.
 */
'use strict';

const crypto = require('crypto');
const db = require('../db/index');
const repos = require('../db/repositories/index');
const staffCapabilityService = require('./staffCapabilityService');
const mediaUploadService = require('./mediaUploadService');
const mediaSecurityService = require('./mediaSecurityService');
const evidenceSecurityService = require('./evidenceSecurityService');
const realtimeEventService = require('./realtimeEventService');
const { createDccEntitlementService } = require('./dccEntitlementService');

const defaultDccEntitlementService = createDccEntitlementService({ db });

function createHttpError(message, statusCode = 400, code = 'VALIDATION_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

async function computePunchLocationMetrics(payload, { locationId = null, customerId = null } = {}) {
  const rawLat = payload && (payload.punchLatitude ?? payload.latitude);
  const rawLng = payload && (payload.punchLongitude ?? payload.longitude);
  const rawAcc = payload && (payload.punchAccuracyMeters ?? payload.accuracyMeters);
  const clientStatus = payload && payload.punchLocationStatus
    ? String(payload.punchLocationStatus).slice(0, 30)
    : null;

  const lat = (rawLat !== undefined && rawLat !== null && rawLat !== '') ? Number(rawLat) : NaN;
  const lng = (rawLng !== undefined && rawLng !== null && rawLng !== '') ? Number(rawLng) : NaN;
  const acc = (rawAcc !== undefined && rawAcc !== null && rawAcc !== '') ? Number(rawAcc) : null;

  const hasValidCoords = Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 && !(lat === 0 && lng === 0);

  if (!hasValidCoords) {
    return {
      gpsLat: null,
      gpsLng: null,
      gpsAccuracy: null,
      gpsDistanceMeters: null,
      gpsVerified: null,
      punchStatus: clientStatus || 'pending'
    };
  }

  let gpsDistanceMeters = null;
  let gpsVerified = null;
  let punchStatus = clientStatus || 'unverified';

  if (db.isConfigured()) {
    try {
      const custLoc = locationId
        ? await repos.serviceLocations.findById(locationId)
        : (customerId ? await repos.serviceLocations.findPrimaryByCustomerId(customerId) : null);
      if (custLoc && custLoc.latitude && custLoc.longitude) {
        gpsDistanceMeters = repos.staffTracking.calculateHaversineDistanceMeters(
          custLoc.latitude, custLoc.longitude, lat, lng
        );
        gpsVerified = gpsDistanceMeters <= 200;
        punchStatus = gpsVerified ? 'verified' : 'out_of_range';
      } else {
        punchStatus = 'no_customer_coords';
      }
    } catch (_) {
      punchStatus = 'unverified';
    }
  }

  return {
    gpsLat: lat,
    gpsLng: lng,
    gpsAccuracy: Number.isFinite(acc) ? acc : null,
    gpsDistanceMeters,
    gpsVerified,
    punchStatus
  };
}

async function recordDailyCleanWithPhoto({
  payload = {},
  staffCode,
  isAdmin = false,
  deps = {}
} = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const uploadFn = deps.uploadToCloudinary || mediaUploadService.uploadToCloudinary;
  const dccEntSvc = deps.dccEntitlementService || defaultDccEntitlementService;
  const rtSvc = deps.realtimeEventService || realtimeEventService;

  if (!database.isConfigured()) {
    throw createHttpError('PostgreSQL database is required for DCC recording.', 503, 'PG_REQUIRED');
  }
  if (payload.jobId) {
    throw createHttpError('Daily clean endpoint does not accept service jobId; use the canonical job completion flow.', 400, 'INVALID_JOB_TARGET');
  }
  if (!payload.vehicleId) {
    throw createHttpError('vehicleId is required for Daily Clean recording.', 400, 'VEHICLE_ID_REQUIRED');
  }

  let uploadedPhotoUrl = isAdmin ? (payload.photoUrl || null) : null;
  if (!isAdmin && payload.photoUrl && /^(https?:\/\/|\/uploads\/)/i.test(String(payload.photoUrl).trim())) {
    throw createHttpError(
      'External photo URLs are not permitted. Please capture a live photo inside the app.',
      400,
      'EXTERNAL_PHOTO_URL_FORBIDDEN'
    );
  }
  const photoObj = payload.photoData || payload.photoFile || (payload.photoBase64 ? { base64: payload.photoBase64, mimeType: payload.mimeType || 'image/jpeg' } : null);

  const isCarNotPresent = Boolean(payload.carNotPresent || payload.tag === 'car_not_present');
  const effectiveStatus = payload.status || (isCarNotPresent ? 'car_not_present' : 'completed');
  const effectiveNotes = payload.notes || (isCarNotPresent ? 'Car not present (गाड़ी पार्किंग में मौजूद नहीं थी - खाली स्पॉट फोटो)' : 'Daily clean verified with photo proof');
  const expectedEvidenceType = isCarNotPresent ? 'dcc_car_not_present' : 'dcc_after';

  if (!isAdmin && effectiveStatus === 'completed' && !(photoObj && photoObj.base64)) {
    throw createHttpError('Photo proof is strictly required for daily clean completion.', 400, 'PHOTO_REQUIRED');
  }

  const completedAt = payload.completedAtDevice || new Date().toISOString();
  const mutationId = payload.clientMutationId || crypto.randomUUID();
  const mappedDccStatus = effectiveStatus === 'car_not_present' ? 'car_not_available' : effectiveStatus;

  const staff = /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(staffCode))
    ? await r.staff.findById(staffCode)
    : await r.staff.findByStaffCode(staffCode);
  if (!staff) {
    throw createHttpError(`Staff '${staffCode}' not found`, 404, 'STAFF_NOT_FOUND');
  }
  if (!isAdmin && !staffCapabilityService.isDccEligible(staff)) {
    throw createHttpError('Forbidden: Staff member is not authorized for Daily Car Cleaning (DCC).', 403, 'DCC_FORBIDDEN');
  }

  const vehicle = await r.vehicles.findById(payload.vehicleId);
  if (!vehicle) {
    throw createHttpError(`Vehicle '${payload.vehicleId}' not found`, 404, 'VEHICLE_NOT_FOUND');
  }
  if (payload.customerId && String(vehicle.customer_id) !== String(payload.customerId)) {
    throw createHttpError('Vehicle does not belong to specified customer.', 400, 'VEHICLE_CUSTOMER_MISMATCH');
  }

  const istDate = r.dccDailyJobs.computeIstServiceDate(completedAt);
  const existingDaily = await r.dccDailyJobs.findByDateAndVehicle(istDate, vehicle.id);
  const isPhotoRetake = Boolean(existingDaily && existingDaily.status === 'completed' && mappedDccStatus === 'completed');
  if (!isAdmin && isPhotoRetake) {
    throw createHttpError(
      'Accepted DCC evidence is immutable and cannot be replaced by staff. Contact an administrator if correction is required.',
      409,
      'EVIDENCE_IMMUTABLE'
    );
  }
  const activeStop = r.routes.findActiveStopByVehicleId
    ? await r.routes.findActiveStopByVehicleId(vehicle.id)
    : null;

  if (!isAdmin) {
    let authorized = false;
    if (existingDaily && String(existingDaily.assigned_staff_id) === String(staff.id)) {
      authorized = true;
    } else if (activeStop) {
      const stopOwnerId = activeStop.assigned_staff_id || activeStop.staff_id || '';
      if (String(stopOwnerId) === String(staff.id)) {
        authorized = true;
      } else if (r.routes.findActiveTempAssignments) {
        const covers = await r.routes.findActiveTempAssignments({ routeId: activeStop.route_id, istDate });
        if (covers.some((c) => String(c.cover_staff_id) === String(staff.id))) {
          authorized = true;
        }
      }
    }
    if (!authorized) {
      throw createHttpError('Forbidden: You are not assigned to this vehicle route or daily job.', 403, 'STAFF_IDOR_FORBIDDEN');
    }
  }

  const evidenceBusinessUnitId = await evidenceSecurityService.resolveEvidenceBusinessUnitId(vehicle.customer_id, r);

  // Enforce server-issued single-use capture session for non-admin staff submissions.
  // Controlled offline live-camera submissions (with valid clientMutationId & sane clientCapturedAt)
  // are accepted for operational continuity and explicitly flagged for admin review.
  let validatedSession = null;
  let isControlledOffline = false;
  const evPolicy = evidenceSecurityService.getEvidencePolicy();
  if (!isAdmin && evPolicy.requireCaptureSession) {
    if (payload.captureSessionToken) {
      validatedSession = await evidenceSecurityService.validateCaptureSession({
        captureSessionToken: payload.captureSessionToken,
        staffId: staff.id,
        targetType: 'dcc_job',
        targetId: String(vehicle.id),
        evidenceType: expectedEvidenceType,
      });
    } else if (evidenceSecurityService.isControlledOfflineSubmission(payload)) {
      isControlledOffline = true;
    } else {
      validatedSession = await evidenceSecurityService.validateCaptureSession({
        captureSessionToken: payload.captureSessionToken,
        staffId: staff.id,
        targetType: 'dcc_job',
        targetId: String(vehicle.id),
        evidenceType: expectedEvidenceType,
      });
    }
  }

  if (validatedSession && String(validatedSession.business_unit_id || '') !== evidenceBusinessUnitId) {
    throw createHttpError('Capture session business unit does not match the customer. Take a fresh photo.', 403, 'CAPTURE_SESSION_BUSINESS_UNIT_MISMATCH');
  }

  // Validate magic bytes, dimensions, server-side hashes & detect exact/near duplicates before upload
  // Note: Client-supplied perceptualHash / imageWidth / imageHeight are strictly ignored.
  let validatedPhoto = null;
  let serverImageAnalysis = null;
  let duplicateCheck = { isExactDuplicate: false, isNearDuplicate: false, duplicateOfId: null, duplicateScope: null, flags: [] };
  if (photoObj && photoObj.base64) {
    validatedPhoto = mediaSecurityService.validateUploadPayload(photoObj, { allowPdf: false });
    if (!validatedPhoto.valid) {
      throw createHttpError(validatedPhoto.error, 400, 'INVALID_IMAGE');
    }
    serverImageAnalysis = await evidenceSecurityService.inspectEvidenceImageAsync(validatedPhoto, { requireMinDimensions: !isAdmin });
    if (!isAdmin) {
      duplicateCheck = await evidenceSecurityService.detectDuplicates({
        sha256Hash: serverImageAnalysis.strippedSha256,
        perceptualHash: serverImageAnalysis.serverPerceptualHash,
        businessUnitId: evidenceBusinessUnitId,
        targetType: 'dcc_job',
        targetId: String(vehicle.id),
        customerId: vehicle.customer_id || null,
        staffId: staff.id,
      }).catch(() => duplicateCheck);
      if (duplicateCheck.isExactDuplicate) {
        throw createHttpError(
          'This photograph has already been used as service evidence. Please capture a fresh live photo.',
          409,
          'DUPLICATE_EVIDENCE_DETECTED'
        );
      }
    }
    try {
      uploadedPhotoUrl = await uploadFn({ base64: validatedPhoto.dataUri, mimeType: validatedPhoto.mimeType });
    } catch (uErr) {
      const errStatus = uErr && uErr.statusCode === 400 ? 400 : 502;
      throw createHttpError('Photo upload failed: ' + uErr.message, errStatus, 'PHOTO_UPLOAD_FAILED');
    }
  }

  const punchLoc = await evidenceSecurityService.evaluateGpsEvidence(payload, {
    locationId: vehicle.location_id,
    customerId: vehicle.customer_id
  }, { repos: r });

  const outcome = await database.withTransaction(async (client) => {
    const punchRes = await dccEntSvc.punchDccJobWithEntitlement(client, {
      jobDateIst: istDate,
      completedAt,
      mutationId,
      bookingId: payload.bookingId || existingDaily?.booking_id || null,
      routeId: activeStop?.route_id || existingDaily?.route_id || null,
      routeStopId: activeStop?.id || existingDaily?.route_stop_id || null,
      vehicleId: vehicle.id,
      customerId: vehicle.customer_id,
      locationId: vehicle.location_id || activeStop?.location_id,
      assignedStaffId: existingDaily?.assigned_staff_id || staff.id,
      actualStaffId: staff.id,
      frequency: existingDaily?.frequency || 'daily',
      status: mappedDccStatus,
      photoUrl: uploadedPhotoUrl,
      gpsLat: punchLoc.gpsLat,
      gpsLng: punchLoc.gpsLng,
      gpsAccuracy: punchLoc.gpsAccuracy,
      gpsDistanceMeters: punchLoc.gpsDistanceMeters,
      gpsVerified: punchLoc.gpsVerified,
      notes: effectiveNotes,
      isAdmin: Boolean(isAdmin),
      actor: staff.staff_code || staff.id || 'staff'
    });

    if (!punchRes.idempotent && uploadedPhotoUrl && validatedPhoto) {
      const storageProvider = uploadedPhotoUrl.startsWith('http') ? 'cloudinary' : 'local_uploads';
      const canonicalHash = serverImageAnalysis?.strippedSha256 || validatedPhoto.sha256;
      const serverDup = !isAdmin
        ? await evidenceSecurityService.detectDuplicates({
            sha256Hash: canonicalHash,
            perceptualHash: serverImageAnalysis?.serverPerceptualHash || null,
            businessUnitId: evidenceBusinessUnitId,
            targetType: 'dcc_job',
            targetId: String(vehicle.id),
            customerId: vehicle.customer_id || null,
            staffId: staff.id,
            client,
          })
        : duplicateCheck;
      if (!isAdmin && serverDup.isExactDuplicate) {
        throw createHttpError(
          'This photograph has already been used as service evidence. Please capture a fresh live photo.',
          409,
          'DUPLICATE_EVIDENCE_DETECTED'
        );
      }
      const evRecord = await evidenceSecurityService.recordEvidence({
        captureSessionId: validatedSession ? validatedSession.id : null,
        targetType: 'dcc_job',
        targetId: String(vehicle.id),
        jobId: punchRes.job?.id || null,
        bookingId: payload.bookingId || existingDaily?.booking_id || null,
        staffId: staff.id,
        customerId: vehicle.customer_id || null,
        vehicleId: vehicle.id,
        businessUnitId: evidenceBusinessUnitId,
        evidenceType: expectedEvidenceType,
        storageProvider,
        storageRef: uploadedPhotoUrl,
        sha256Hash: canonicalHash,
        perceptualHash: serverImageAnalysis?.serverPerceptualHash || null,
        mimeType: validatedPhoto.mimeType,
        byteSize: validatedPhoto.byteSize,
        imageWidth: serverImageAnalysis?.width || null,
        imageHeight: serverImageAnalysis?.height || null,
        gpsEvaluation: punchLoc,
        evidenceSource: isAdmin ? 'admin_exception' : (isControlledOffline ? 'offline_live_camera' : 'live_camera_pwa'),
        duplicateResult: serverDup,
        auditMetadata: {
          mutationId,
          serviceDate: istDate,
          rawSha256: validatedPhoto.sha256,
          perceptualHashMethod: serverImageAnalysis?.perceptualHashMethod || 'none',
          pendingReview: isControlledOffline,
        },
        client,
      });
      if (validatedSession) {
        await evidenceSecurityService.consumeCaptureSession(validatedSession.id, evRecord?.id || null, client);
      }
      punchRes.evidenceRecord = evRecord;
    } else if (validatedSession && punchRes.idempotent) {
      await evidenceSecurityService.consumeCaptureSession(validatedSession.id, null, client).catch(() => null);
    }

    return punchRes;
  });

  if (!outcome.idempotent) {
    await rtSvc.broadcastAuthoritativeDailyCleanEvent(isCarNotPresent ? 'car_not_present' : outcome.log.status, {
      logId: outcome.log?.id,
      log: outcome.log,
      serviceDate: istDate,
      isCarNotPresent,
      clientMutationId: mutationId,
      staffName: staff.name,
      staffCode: staff.staff_code || staff.id,
      isStaffAction: !isAdmin,
      isPhotoRetake
    });
  } else {
    rtSvc.broadcastAdminRealtimeEvent('DAILY_CLEAN_CHANGED', { action: 'recorded', log: outcome.log, serviceDate: istDate, idempotent: true });
  }

  if (!outcome.idempotent && !isAdmin && r.staffTracking && typeof r.staffTracking.recordActionLocationSafe === 'function') {
    await r.staffTracking.recordActionLocationSafe(staff.id, payload, {
      triggerType: isCarNotPresent ? 'dcc_unavailable' : 'dcc_complete',
      clientEventId: mutationId,
    });
  }

  return {
    success: true,
    log: outcome.log,
    job: outcome.job,
    photoUrl: uploadedPhotoUrl,
    photoReplaced: isPhotoRetake,
    serviceDate: istDate,
    idempotent: Boolean(outcome.idempotent),
    entitlementConsumed: Boolean(outcome.entitlementConsumed),
    entitlementAccountId: outcome.entitlementAccountId || null,
    entitlementRemainingUnits: outcome.entitlementRemainingUnits ?? null,
    entitlementWarning: outcome.entitlementWarning || null
  };
}

async function overrideDailyCleanReportStatus({
  reportId,
  status,
  reason,
  actor = 'admin',
  scope = null,
  deps = {}
} = {}) {
  const database = deps.db || db;
  const dccEntSvc = deps.dccEntitlementService || defaultDccEntitlementService;
  const rtSvc = deps.realtimeEventService || realtimeEventService;

  if (!reportId) {
    throw createHttpError('reportId is required', 400, 'VALIDATION_ERROR');
  }
  const allowed = ['auto_generated', 'completed', 'car_not_available', 'customer_skipped', 'missed', 'cancelled'];
  if (!allowed.includes(status)) {
    throw createHttpError(`Invalid DCC status '${status}'.`, 400, 'INVALID_STATUS');
  }
  const overrideReason = String(reason || '').trim();
  if (!overrideReason) {
    throw createHttpError('A mandatory reason is required for Admin DCC status overrides.', 400, 'OVERRIDE_REASON_REQUIRED');
  }
  if (!database.isConfigured()) {
    throw createHttpError('PostgreSQL database is required for DCC override.', 503, 'PG_REQUIRED');
  }

  const existingRes = await database.query(
    `SELECT d.* FROM public.dcc_daily_jobs d WHERE d.id = $1 LIMIT 1`,
    [reportId]
  );
  const existingRow = existingRes.rows[0];
  if (!existingRow) {
    throw createHttpError('DCC job not found', 404, 'NOT_FOUND');
  }
  if (scope && !scope.isSuperadmin) {
    const buId = existingRow.business_unit_id || null;
    const cityId = existingRow.city_id || null;
    if (scope.businessUnitIds?.size > 0 && (!buId || !scope.businessUnitIds.has(String(buId)))) {
      throw createHttpError('Forbidden: DCC job is outside your assigned organizational scope', 403, 'ORG_SCOPE_DENIED');
    }
    if (scope.role === 'city_manager' && (!cityId || !scope.cityIds.has(String(cityId)))) {
      throw createHttpError('Forbidden: DCC job is outside your assigned city scope', 403, 'ORG_SCOPE_DENIED');
    }
  }

  const overrideOutcome = await database.withTransaction(async (client) => {
    return dccEntSvc.overrideDccJobStatusWithEntitlement(client, {
      jobId: reportId,
      targetStatus: status,
      reason: overrideReason,
      actor
    });
  });

  await rtSvc.broadcastAuthoritativeDailyCleanEvent('updated', {
    logId: reportId,
    status: overrideOutcome.job.status,
    isStaffAction: false
  });

  return {
    success: true,
    job: overrideOutcome.job,
    entitlementAction: overrideOutcome.entitlementAction,
    entitlementAccountId: overrideOutcome.entitlementAccountId,
    entitlementRemainingUnits: overrideOutcome.entitlementRemainingUnits
  };
}

module.exports = {
  recordDailyCleanWithPhoto,
  overrideDailyCleanReportStatus
};
