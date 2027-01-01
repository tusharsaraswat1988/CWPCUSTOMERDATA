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
      actor: staff.staff_code || staff.id || 'staff',
      captureSessionIssuedAt: validatedSession ? validatedSession.issued_at : null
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
      const photoSourceVal = isAdmin
        ? 'admin_uploaded'
        : (isControlledOffline ? 'offline_camera' : 'staff_camera');
      await client.query(
        `UPDATE public.dcc_daily_jobs
         SET active_evidence_id = $2,
             photo_source = $3,
             correction_source = CASE WHEN $4::boolean THEN correction_source ELSE NULL END,
             version = COALESCE(version, 1) + 1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [punchRes.job.id, evRecord?.id || null, photoSourceVal, Boolean(isAdmin)]
      ).catch(() => null);
      if (punchRes.job) {
        punchRes.job.active_evidence_id = evRecord?.id || null;
        punchRes.job.photo_source = photoSourceVal;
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

const ALLOWED_DCC_STATUSES = Object.freeze([
  'auto_generated',
  'completed',
  'car_not_available',
  'customer_skipped',
  'missed',
  'cancelled'
]);

const CORRECTION_REASONS = Object.freeze([
  { code: 'missed_registration', label: 'Cleaning performed, staff forgot to register' },
  { code: 'marked_completed_incorrectly', label: 'Vehicle not cleaned — marked completed incorrectly' },
  { code: 'wrong_image_uploaded', label: 'Incorrect vehicle/spot image uploaded' },
  { code: 'wrong_status_unavailable', label: 'Incorrectly marked unavailable or skipped' },
  { code: 'wrong_staff_attribution', label: 'Incorrect actual executing staff' },
  { code: 'missing_historical_entry', label: 'Missing historical cleaning entry' },
  { code: 'incorrect_remarks', label: 'Incorrect remarks or notes' },
  { code: 'sync_issue', label: 'Network or offline synchronization issue' },
  { code: 'admin_reversal', label: 'Correction of a previous admin entry' },
  { code: 'other', label: 'Other (remarks mandatory)' }
]);

const CORRECTION_REASON_MAP = new Map(CORRECTION_REASONS.map((r) => [r.code, r.label]));

function assertOrgScopeForDccRow(row, scope) {
  if (!scope || scope.isSuperadmin) return;
  const buId = row.business_unit_id || row.customer_business_unit_id || null;
  const cityId = row.city_id || row.location_city_id || null;
  if (scope.businessUnitIds?.size > 0 && (!buId || !scope.businessUnitIds.has(String(buId)))) {
    throw createHttpError('Forbidden: DCC job is outside your assigned organizational scope', 403, 'ORG_SCOPE_DENIED');
  }
  if (scope.role === 'city_manager' && (!cityId || !scope.cityIds.has(String(cityId)))) {
    throw createHttpError('Forbidden: DCC job is outside your assigned city scope', 403, 'ORG_SCOPE_DENIED');
  }
}

function resolveCorrectionReasonText({ reasonCode, reason, remarks }) {
  const cleanCode = reasonCode ? String(reasonCode).trim().toLowerCase() : null;
  const cleanReason = String(reason || '').trim();
  const cleanRemarks = String(remarks || '').trim();
  if (cleanCode && !CORRECTION_REASON_MAP.has(cleanCode)) {
    throw createHttpError(`Invalid correction reason code '${cleanCode}'.`, 400, 'INVALID_CORRECTION_REASON');
  }
  if (cleanCode === 'other' && !cleanRemarks && !cleanReason) {
    throw createHttpError('Additional remarks are mandatory when correction reason is "Other".', 400, 'REMARKS_REQUIRED');
  }
  if (cleanCode === 'other' && cleanReason === CORRECTION_REASON_MAP.get('other') && !cleanRemarks) {
    throw createHttpError('Additional remarks are mandatory when correction reason is "Other".', 400, 'REMARKS_REQUIRED');
  }
  const baseLabel = cleanCode ? CORRECTION_REASON_MAP.get(cleanCode) : '';
  const effectiveReason = cleanReason || baseLabel;
  if (!effectiveReason) {
    throw createHttpError('A mandatory reason is required for Admin DCC corrections.', 400, 'OVERRIDE_REASON_REQUIRED');
  }
  return {
    reasonCode: cleanCode || null,
    reasonLabel: effectiveReason,
    remarks: cleanRemarks || null,
    auditReason: cleanRemarks && cleanRemarks !== effectiveReason
      ? `${effectiveReason} — ${cleanRemarks}`
      : effectiveReason
  };
}

function toIstDateStringSafe(val) {
  if (!val) return null;
  if (val instanceof Date) return repos.dccDailyJobs.computeIstServiceDate(val);
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return repos.dccDailyJobs.computeIstServiceDate(new Date(s));
}

async function invalidateDccActiveEvidence(client, { jobRow, adminActor, reason }) {
  const jobDateIst = toIstDateStringSafe(jobRow.job_date);
  const candidateIds = new Set();
  if (jobRow.active_evidence_id) {
    candidateIds.add(String(jobRow.active_evidence_id));
  }
  const matchRes = await client.query(
    `SELECT id, storage_ref, audit_metadata
     FROM public.service_evidence_records
     WHERE target_type = 'dcc_job'
       AND target_id = $1
       AND is_invalidated = FALSE
       AND (
         id = $2::uuid
         OR (NULLIF($3, '') IS NOT NULL AND storage_ref = $3)
         OR (audit_metadata->>'serviceDate' = $4 AND audit_metadata->>'dccJobId' = $5)
         OR (audit_metadata->>'serviceDate' = $4 AND (audit_metadata->>'dccJobId') IS NULL)
       )`,
    [
      String(jobRow.vehicle_id),
      jobRow.active_evidence_id || null,
      jobRow.photo_url || '',
      jobDateIst || '',
      String(jobRow.id)
    ]
  );
  for (const row of matchRes.rows) {
    candidateIds.add(String(row.id));
  }
  const invalidatedIds = [];
  for (const evId of candidateIds) {
    const upd = await client.query(
      `UPDATE public.service_evidence_records
       SET is_invalidated = TRUE,
           invalidated_at = NOW(),
           invalidated_by = $2,
           invalidation_reason = $3,
           verification_status = 'rejected_evidence'
       WHERE id = $1::uuid AND is_invalidated = FALSE
       RETURNING id`,
      [evId, String(adminActor || 'admin'), String(reason || 'Invalidated by Admin DCC correction').slice(0, 500)]
    );
    if (upd.rows[0]) invalidatedIds.push(upd.rows[0].id);
  }
  return invalidatedIds;
}

/**
 * Canonical Unified Admin DCC Correction Service.
 * Supports:
 *  - Status corrections across all canonical DCC statuses
 *  - Optional Admin image upload, replacement, or removal
 *  - Automatic active evidence + GPS invalidation when reverting from 'completed'
 *  - Actual executing staff correction (without altering assigned_staff_id)
 *  - Remarks correction
 *  - Optimistic concurrency (expectedVersion) & idempotency (idempotencyKey)
 *  - Atomic entitlement reconciliation & immutable audit_logs trail
 */
async function correctDailyCleanJob({
  reportId,
  expectedVersion = null,
  idempotencyKey = null,
  status,
  actualStaffId = undefined,
  reasonCode = null,
  reason = '',
  remarks = '',
  photoAction = 'keep',
  photoData = null,
  actor = 'admin',
  scope = null,
  ipAddress = null,
  deps = {}
} = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const uploadFn = deps.uploadToCloudinary || mediaUploadService.uploadToCloudinary;
  const dccEntSvc = deps.dccEntitlementService || defaultDccEntitlementService;
  const rtSvc = deps.realtimeEventService || realtimeEventService;

  if (!reportId) {
    throw createHttpError('reportId is required', 400, 'VALIDATION_ERROR');
  }
  if (!ALLOWED_DCC_STATUSES.includes(status)) {
    throw createHttpError(`Invalid DCC status '${status}'.`, 400, 'INVALID_STATUS');
  }
  const normalizedPhotoAction = String(photoAction || 'keep').trim().toLowerCase();
  if (!['keep', 'upload', 'replace', 'remove'].includes(normalizedPhotoAction)) {
    throw createHttpError(`Invalid photoAction '${photoAction}'.`, 400, 'INVALID_PHOTO_ACTION');
  }
  const reasonInfo = resolveCorrectionReasonText({ reasonCode, reason, remarks });

  if (!database.isConfigured()) {
    throw createHttpError('PostgreSQL database is required for DCC correction.', 503, 'PG_REQUIRED');
  }

  // Validate & inspect optional Admin image BEFORE opening the transaction / uploading
  let validatedPhoto = null;
  let serverImageAnalysis = null;
  const hasPhotoPayload = Boolean(photoData && (photoData.base64 || typeof photoData === 'string'));
  if ((normalizedPhotoAction === 'upload' || normalizedPhotoAction === 'replace') && !hasPhotoPayload) {
    throw createHttpError('Image data is required when uploading or replacing evidence.', 400, 'IMAGE_DATA_REQUIRED');
  }
  if (hasPhotoPayload && (normalizedPhotoAction === 'upload' || normalizedPhotoAction === 'replace')) {
    const normalizedObj = typeof photoData === 'string'
      ? { base64: photoData, mimeType: 'image/jpeg' }
      : photoData;
    validatedPhoto = mediaSecurityService.validateUploadPayload(normalizedObj, { allowPdf: false });
    if (!validatedPhoto.valid) {
      throw createHttpError(validatedPhoto.error, 400, 'INVALID_IMAGE');
    }
    serverImageAnalysis = await evidenceSecurityService.inspectEvidenceImageAsync(validatedPhoto, { requireMinDimensions: false });
  }

  // Perform the upload outside the DB lock? If DB fails later we record the ref safely;
  // check cross-vehicle/customer duplicate BEFORE uploading so invalid/reused images fail fast.
  const preCheckRes = await database.query(
    `SELECT d.*, c.business_unit_id AS customer_business_unit_id, sl.city_id AS location_city_id
     FROM public.dcc_daily_jobs d
     JOIN public.customers c ON c.id = d.customer_id
     LEFT JOIN public.service_locations sl ON sl.id = d.location_id
     WHERE d.id = $1 LIMIT 1`,
    [reportId]
  );
  const preRow = preCheckRes.rows[0];
  if (!preRow) {
    throw createHttpError('DCC job not found', 404, 'NOT_FOUND');
  }
  assertOrgScopeForDccRow(preRow, scope);

  if (actualStaffId !== undefined && actualStaffId !== null && actualStaffId !== '') {
    const staffCheck = await r.staff.findById(actualStaffId);
    if (!staffCheck) {
      throw createHttpError(`Actual executing staff '${actualStaffId}' not found.`, 404, 'STAFF_NOT_FOUND');
    }
  }

  const evidenceBusinessUnitId = preRow.customer_business_unit_id
    ? String(preRow.customer_business_unit_id)
    : await evidenceSecurityService.resolveEvidenceBusinessUnitId(preRow.customer_id, r);

  // Guard against reusing an image belonging to another customer/vehicle as active evidence
  let duplicateCheck = { isExactDuplicate: false, isNearDuplicate: false, duplicateOfId: null, duplicateScope: null, flags: [] };
  if (validatedPhoto && serverImageAnalysis) {
    duplicateCheck = await evidenceSecurityService.detectDuplicates({
      sha256Hash: serverImageAnalysis.strippedSha256,
      perceptualHash: serverImageAnalysis.serverPerceptualHash,
      businessUnitId: evidenceBusinessUnitId,
      targetType: 'dcc_job',
      targetId: String(preRow.vehicle_id),
      customerId: preRow.customer_id || null,
      staffId: actualStaffId || preRow.actual_staff_id || preRow.assigned_staff_id || null
    }).catch(() => duplicateCheck);
    if (duplicateCheck.isExactDuplicate && duplicateCheck.duplicateScope !== 'same_job') {
      throw createHttpError(
        'This image has already been used as active evidence for another vehicle or customer.',
        409,
        'CROSS_VEHICLE_DUPLICATE_EVIDENCE'
      );
    }
  }

  let uploadedPhotoUrl = null;
  if (validatedPhoto && status === 'completed' && (normalizedPhotoAction === 'upload' || normalizedPhotoAction === 'replace')) {
    try {
      uploadedPhotoUrl = await uploadFn({ base64: validatedPhoto.dataUri, mimeType: validatedPhoto.mimeType });
    } catch (uErr) {
      const errStatus = uErr && uErr.statusCode === 400 ? 400 : 502;
      throw createHttpError('Photo upload failed: ' + uErr.message, errStatus, 'PHOTO_UPLOAD_FAILED');
    }
  }

  const correctionId = crypto.randomUUID();
  const cleanIdempotencyKey = idempotencyKey ? String(idempotencyKey).trim().slice(0, 128) : null;

  const txOutcome = await database.withTransaction(async (client) => {
    if (cleanIdempotencyKey) {
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, ['cwp:dcc-correct:' + cleanIdempotencyKey]);
      const replayRes = await client.query(
        `SELECT after_state FROM public.audit_logs
         WHERE entity_type = 'dcc_daily_job'
           AND entity_id = $1
           AND after_state->>'idempotencyKey' = $2
         ORDER BY created_at DESC LIMIT 1`,
        [String(reportId), cleanIdempotencyKey]
      );
      if (replayRes.rows[0]) {
        const current = await r.dccDailyJobs.findById(reportId, client);
        return {
          idempotent: true,
          correctionId: replayRes.rows[0].after_state?.correctionId || null,
          job: current,
          invalidatedEvidenceIds: replayRes.rows[0].after_state?.invalidatedEvidenceIds || [],
          newEvidenceId: replayRes.rows[0].after_state?.newEvidenceId || null,
          entitlementAction: replayRes.rows[0].after_state?.entitlementAction || null
        };
      }
    }

    const lockedRes = await client.query(
      `SELECT * FROM public.dcc_daily_jobs WHERE id = $1 FOR UPDATE`,
      [reportId]
    );
    const existingRow = lockedRes.rows[0];
    if (!existingRow) {
      throw createHttpError('DCC job not found', 404, 'NOT_FOUND');
    }

    if (expectedVersion !== null && expectedVersion !== undefined && expectedVersion !== '') {
      const currentVersion = Number(existingRow.version || 1);
      if (Number(expectedVersion) !== currentVersion) {
        throw createHttpError(
          `This DCC record was modified by another user (expected v${expectedVersion}, current v${currentVersion}). Refresh and try again.`,
          409,
          'CONCURRENT_MODIFICATION'
        );
      }
    }

    const beforeSnapshot = {
      status: existingRow.status,
      version: Number(existingRow.version || 1),
      assigned_staff_id: existingRow.assigned_staff_id,
      actual_staff_id: existingRow.actual_staff_id,
      photo_url: existingRow.photo_url,
      photo_source: existingRow.photo_source,
      active_evidence_id: existingRow.active_evidence_id,
      gps_lat: existingRow.gps_lat,
      gps_lng: existingRow.gps_lng,
      gps_accuracy: existingRow.gps_accuracy,
      gps_distance_meters: existingRow.gps_distance_meters,
      gps_verified: existingRow.gps_verified,
      completed_at: existingRow.completed_at,
      notes: existingRow.notes,
      admin_notes: existingRow.admin_notes,
      correction_source: existingRow.correction_source,
      corrected_at: existingRow.corrected_at,
      corrected_by: existingRow.corrected_by,
      entitlement_ledger_id: existingRow.entitlement_ledger_id
    };

    const prevStatus = existingRow.status;
    const isReversingCompletion = prevStatus === 'completed' && status !== 'completed';
    const isRemovingPhoto = normalizedPhotoAction === 'remove' || isReversingCompletion;
    const isUploadingNewPhoto = Boolean(uploadedPhotoUrl && status === 'completed' && (normalizedPhotoAction === 'upload' || normalizedPhotoAction === 'replace'));

    // 1. Apply status & entitlement reconciliation via canonical dccEntitlementService
    const overrideRes = await dccEntSvc.overrideDccJobStatusWithEntitlement(client, {
      jobId: reportId,
      targetStatus: status,
      reason: reasonInfo.auditReason,
      actor
    });

    // 2. Evidence invalidation (automatic on reversal from completed, or explicit remove/replace)
    let invalidatedEvidenceIds = [];
    if (isReversingCompletion || normalizedPhotoAction === 'remove' || isUploadingNewPhoto) {
      if (isReversingCompletion || normalizedPhotoAction === 'remove' || existingRow.photo_url || existingRow.active_evidence_id) {
        const invReason = isReversingCompletion
          ? `Completion invalidated by Admin correction (${prevStatus} → ${status}): ${reasonInfo.auditReason}`
          : (isUploadingNewPhoto
            ? `Replaced by Admin-uploaded evidence: ${reasonInfo.auditReason}`
            : `Removed by Admin correction: ${reasonInfo.auditReason}`);
        invalidatedEvidenceIds = await invalidateDccActiveEvidence(client, {
          jobRow: existingRow,
          adminActor: actor,
          reason: invReason
        });
      }
    }

    // 3. Optional Admin-uploaded supporting evidence (NEVER manufactures GPS or live-camera flags)
    let newEvidenceId = null;
    if (isUploadingNewPhoto && validatedPhoto) {
      const storageProvider = uploadedPhotoUrl.startsWith('http') ? 'cloudinary' : 'local_uploads';
      const canonicalHash = serverImageAnalysis?.strippedSha256 || validatedPhoto.sha256;
      const effectiveEvStaff = (actualStaffId !== undefined && actualStaffId !== null && actualStaffId !== '')
        ? actualStaffId
        : (existingRow.actual_staff_id || existingRow.assigned_staff_id || null);
      const evRecord = await evidenceSecurityService.recordEvidence({
        captureSessionId: null,
        targetType: 'dcc_job',
        targetId: String(existingRow.vehicle_id),
        jobId: existingRow.id,
        bookingId: existingRow.booking_id || null,
        staffId: effectiveEvStaff,
        customerId: existingRow.customer_id || null,
        vehicleId: existingRow.vehicle_id,
        businessUnitId: evidenceBusinessUnitId,
        evidenceType: 'dcc_after',
        storageProvider,
        storageRef: uploadedPhotoUrl,
        sha256Hash: canonicalHash,
        perceptualHash: serverImageAnalysis?.serverPerceptualHash || null,
        mimeType: validatedPhoto.mimeType,
        byteSize: validatedPhoto.byteSize,
        imageWidth: serverImageAnalysis?.width || null,
        imageHeight: serverImageAnalysis?.height || null,
        gpsEvaluation: null,
        evidenceSource: 'admin_exception',
        duplicateResult: { isExactDuplicate: false, isNearDuplicate: duplicateCheck.isNearDuplicate, duplicateOfId: duplicateCheck.duplicateOfId, duplicateScope: duplicateCheck.duplicateScope, flags: duplicateCheck.flags || [] },
        auditMetadata: {
          correctionId,
          dccJobId: existingRow.id,
          serviceDate: toIstDateStringSafe(existingRow.job_date),
          uploadedByAdmin: String(actor || 'admin'),
          reasonCode: reasonInfo.reasonCode,
          rawSha256: validatedPhoto.sha256,
          perceptualHashMethod: serverImageAnalysis?.perceptualHashMethod || 'none',
          isAdminSupportingEvidence: true
        },
        client
      });
      newEvidenceId = evRecord?.id || null;
    }

    // 4. Resolve actual_staff_id, photo fields, GPS clearing & notes
    let nextActualStaffId = existingRow.actual_staff_id;
    if (actualStaffId !== undefined) {
      nextActualStaffId = (actualStaffId === '' || actualStaffId === null) ? null : actualStaffId;
    } else if (isReversingCompletion && ['auto_generated', 'missed'].includes(status)) {
      nextActualStaffId = null;
    } else if (status === 'completed' && !nextActualStaffId) {
      nextActualStaffId = existingRow.assigned_staff_id;
    }

    let nextPhotoUrl = existingRow.photo_url;
    let nextPhotoSource = existingRow.photo_source;
    let nextActiveEvidenceId = existingRow.active_evidence_id;
    if (isUploadingNewPhoto) {
      nextPhotoUrl = uploadedPhotoUrl;
      nextPhotoSource = 'admin_uploaded';
      nextActiveEvidenceId = newEvidenceId;
    } else if (isRemovingPhoto) {
      nextPhotoUrl = null;
      nextPhotoSource = null;
      nextActiveEvidenceId = null;
    }

    const shouldClearGps = isReversingCompletion || (status === 'completed' && prevStatus !== 'completed' && !existingRow.gps_lat);
    const nextNotes = (remarks && String(remarks).trim())
      ? (String(remarks).trim())
      : existingRow.notes;

    const finalRes = await client.query(
      `UPDATE public.dcc_daily_jobs
       SET actual_staff_id = $2::uuid,
           photo_url = $3,
           photo_source = $4,
           active_evidence_id = $5::uuid,
           gps_lat = CASE WHEN $6::boolean THEN NULL ELSE gps_lat END,
           gps_lng = CASE WHEN $6::boolean THEN NULL ELSE gps_lng END,
           gps_accuracy = CASE WHEN $6::boolean THEN NULL ELSE gps_accuracy END,
           gps_distance_meters = CASE WHEN $6::boolean THEN NULL ELSE gps_distance_meters END,
           gps_verified = CASE WHEN $6::boolean THEN NULL ELSE gps_verified END,
           notes = $7,
           admin_notes = $8,
           correction_source = 'admin_corrected',
           corrected_at = NOW(),
           corrected_by = $9,
           version = COALESCE(version, 1) + 1,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [
        reportId,
        nextActualStaffId || null,
        nextPhotoUrl || null,
        nextPhotoSource || null,
        nextActiveEvidenceId || null,
        Boolean(shouldClearGps),
        nextNotes || null,
        reasonInfo.auditReason,
        String(actor || 'admin').slice(0, 160)
      ]
    );

    const finalJob = await r.dccDailyJobs.findById(reportId, client) || finalRes.rows[0];
    const entitlementAction = prevStatus === 'completed' && status !== 'completed'
      ? (beforeSnapshot.entitlement_ledger_id ? 'reversed' : 'none')
      : (prevStatus !== 'completed' && status === 'completed'
        ? (overrideRes?.ledgerEntry ? 'consumed' : 'none')
        : 'none');

    const afterSnapshot = {
      correctionId,
      idempotencyKey: cleanIdempotencyKey,
      status: finalJob.status,
      version: Number(finalJob.version || 1),
      assigned_staff_id: finalJob.assigned_staff_id,
      actual_staff_id: finalJob.actual_staff_id,
      photo_url: finalJob.photo_url,
      photo_source: finalJob.photo_source,
      active_evidence_id: finalJob.active_evidence_id,
      gps_verified: finalJob.gps_verified,
      completed_at: finalJob.completed_at,
      notes: finalJob.notes,
      admin_notes: finalJob.admin_notes,
      correction_source: finalJob.correction_source,
      corrected_at: finalJob.corrected_at,
      corrected_by: finalJob.corrected_by,
      reasonCode: reasonInfo.reasonCode,
      reason: reasonInfo.reasonLabel,
      remarks: reasonInfo.remarks,
      photoAction: isReversingCompletion ? 'auto_removed' : normalizedPhotoAction,
      invalidatedEvidenceIds,
      newEvidenceId,
      entitlementAction
    };

    await client.query(
      `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state, ip_address)
       VALUES ('dcc_daily_job', $1, 'dcc_admin_correction', $2, $3::jsonb, $4::jsonb, $5)`,
      [
        String(reportId),
        String(actor || 'admin').slice(0, 160),
        JSON.stringify(beforeSnapshot),
        JSON.stringify(afterSnapshot),
        ipAddress ? String(ipAddress).slice(0, 64) : null
      ]
    );

    return {
      idempotent: false,
      correctionId,
      job: finalJob,
      invalidatedEvidenceIds,
      newEvidenceId,
      entitlementAction,
      entitlementAccountId: finalJob.entitlement_account_id || null,
      entitlementRemainingUnits: overrideRes?.entitlementRemainingUnits ?? null
    };
  });

  if (!txOutcome.idempotent) {
    await rtSvc.broadcastAuthoritativeDailyCleanEvent('updated', {
      logId: reportId,
      status: txOutcome.job.status,
      isStaffAction: false,
      correctionId: txOutcome.correctionId
    });
  }

  return {
    success: true,
    ...txOutcome
  };
}

/**
 * Records a genuinely missing historical DCC job strictly from valid existing
 * vehicle/customer/contract/booking eligibility on the target service date.
 */
async function recordHistoricalDccJob({
  vehicleId,
  jobDate,
  status = 'completed',
  actualStaffId = null,
  reasonCode = 'missing_historical_entry',
  reason = '',
  remarks = '',
  photoData = null,
  idempotencyKey = null,
  actor = 'admin',
  scope = null,
  ipAddress = null,
  deps = {}
} = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const uploadFn = deps.uploadToCloudinary || mediaUploadService.uploadToCloudinary;
  const dccEntSvc = deps.dccEntitlementService || defaultDccEntitlementService;
  const rtSvc = deps.realtimeEventService || realtimeEventService;

  if (!vehicleId || !jobDate) {
    throw createHttpError('vehicleId and jobDate are required.', 400, 'VALIDATION_ERROR');
  }
  const targetDate = toIstDateStringSafe(jobDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(targetDate || ''))) {
    throw createHttpError('jobDate must be a valid YYYY-MM-DD date.', 400, 'INVALID_DATE');
  }
  const todayIst = r.dccDailyJobs.getTodayIstDate();
  if (targetDate > todayIst) {
    throw createHttpError('Cannot record historical DCC completion for a future date.', 400, 'FUTURE_DATE_FORBIDDEN');
  }
  if (!ALLOWED_DCC_STATUSES.includes(status)) {
    throw createHttpError(`Invalid DCC status '${status}'.`, 400, 'INVALID_STATUS');
  }
  const reasonInfo = resolveCorrectionReasonText({ reasonCode, reason, remarks });

  const vehicle = await r.vehicles.findById(vehicleId);
  if (!vehicle || vehicle.deleted_at) {
    throw createHttpError('Vehicle not found or inactive.', 404, 'VEHICLE_NOT_FOUND');
  }
  const customer = await r.customers.findById(vehicle.customer_id);
  if (!customer || customer.deleted_at) {
    throw createHttpError('Customer not found.', 404, 'CUSTOMER_NOT_FOUND');
  }
  assertOrgScopeForDccRow({ business_unit_id: customer.business_unit_id, city_id: null }, scope);

  const existing = await r.dccDailyJobs.findByDateAndVehicle(targetDate, vehicle.id);
  if (existing) {
    return correctDailyCleanJob({
      reportId: existing.id,
      status,
      actualStaffId: actualStaffId || undefined,
      reasonCode,
      reason: reasonInfo.reasonLabel,
      remarks: reasonInfo.remarks || '',
      photoAction: photoData ? 'upload' : 'keep',
      photoData,
      idempotencyKey,
      actor,
      scope,
      ipAddress,
      deps
    });
  }

  // Verify legitimate eligibility from contract or booking on targetDate
  const eligRes = await database.query(
    `SELECT c2.id AS contract_id, c2.service_frequency, ea.id AS entitlement_account_id
     FROM public.contracts c2
     LEFT JOIN public.entitlement_accounts ea
       ON ea.contract_id = c2.id
      AND ea.entitlement_kind = 'dcc_daily'
     WHERE c2.asset_id = $1::uuid
       AND c2.contract_type = 'dcc'
       AND c2.start_date <= $2::date
       AND c2.end_date >= $2::date
       AND c2.status IN ('active', 'expired', 'completed')
     ORDER BY c2.cycle_number DESC, c2.created_at DESC
     LIMIT 1`,
    [vehicle.id, targetDate]
  );
  const eligContract = eligRes.rows[0] || null;
  let eligBooking = null;
  if (!eligContract) {
    const bRes = await database.query(
      `SELECT b.id, b.frequency, b.assigned_dcc_staff_id AS assigned_staff_id
       FROM public.bookings b
       WHERE b.vehicle_id = $1::uuid
         AND b.start_date <= $2::date
         AND (b.end_date IS NULL OR b.end_date >= $2::date)
         AND b.status IN ('active', 'completed', 'expired')
       ORDER BY b.created_at DESC LIMIT 1`,
      [vehicle.id, targetDate]
    );
    eligBooking = bRes.rows[0] || null;
  }
  if (!eligContract && !eligBooking) {
    throw createHttpError(
      `No eligible DCC contract or booking exists for this vehicle on ${targetDate}.`,
      409,
      'INELIGIBLE_SERVICE_DATE'
    );
  }

  const activeStop = r.routes.findActiveStopByVehicleId
    ? await r.routes.findActiveStopByVehicleId(vehicle.id)
    : null;
  const assignedStaffId = activeStop?.assigned_staff_id || activeStop?.staff_id || eligBooking?.assigned_staff_id || actualStaffId;
  if (!assignedStaffId) {
    throw createHttpError('An executing or assigned staff member is required to record this historical entry.', 400, 'STAFF_REQUIRED');
  }
  if (actualStaffId) {
    const sCheck = await r.staff.findById(actualStaffId);
    if (!sCheck) throw createHttpError(`Staff '${actualStaffId}' not found.`, 404, 'STAFF_NOT_FOUND');
  }

  let validatedPhoto = null;
  let serverImageAnalysis = null;
  let uploadedPhotoUrl = null;
  if (photoData && status === 'completed') {
    const normalizedObj = typeof photoData === 'string'
      ? { base64: photoData, mimeType: 'image/jpeg' }
      : photoData;
    validatedPhoto = mediaSecurityService.validateUploadPayload(normalizedObj, { allowPdf: false });
    if (!validatedPhoto.valid) {
      throw createHttpError(validatedPhoto.error, 400, 'INVALID_IMAGE');
    }
    serverImageAnalysis = await evidenceSecurityService.inspectEvidenceImageAsync(validatedPhoto, { requireMinDimensions: false });
    uploadedPhotoUrl = await uploadFn({ base64: validatedPhoto.dataUri, mimeType: validatedPhoto.mimeType });
  }

  const correctionId = crypto.randomUUID();
  const outcome = await database.withTransaction(async (client) => {
    const locId = vehicle.location_id || activeStop?.location_id;
    const completedAtIst = status === 'completed' ? `${targetDate}T09:00:00+05:30` : null;

    const punchRes = await dccEntSvc.punchDccJobWithEntitlement(client, {
      jobDateIst: targetDate,
      completedAt: completedAtIst || new Date().toISOString(),
      mutationId: idempotencyKey || crypto.randomUUID(),
      bookingId: eligBooking?.id || activeStop?.booking_id || null,
      contractId: eligContract?.contract_id || null,
      routeId: activeStop?.route_id || null,
      routeStopId: activeStop?.id || null,
      vehicleId: vehicle.id,
      customerId: vehicle.customer_id,
      locationId: locId,
      assignedStaffId,
      actualStaffId: actualStaffId || assignedStaffId,
      frequency: eligContract?.service_frequency || eligBooking?.frequency || 'daily',
      status,
      photoUrl: uploadedPhotoUrl,
      notes: reasonInfo.remarks || reasonInfo.reasonLabel,
      isAdmin: true,
      actor
    });

    let newEvidenceId = null;
    if (uploadedPhotoUrl && validatedPhoto) {
      const storageProvider = uploadedPhotoUrl.startsWith('http') ? 'cloudinary' : 'local_uploads';
      const evRecord = await evidenceSecurityService.recordEvidence({
        captureSessionId: null,
        targetType: 'dcc_job',
        targetId: String(vehicle.id),
        jobId: punchRes.job.id,
        bookingId: eligBooking?.id || null,
        staffId: actualStaffId || assignedStaffId,
        customerId: vehicle.customer_id,
        vehicleId: vehicle.id,
        businessUnitId: String(customer.business_unit_id),
        evidenceType: 'dcc_after',
        storageProvider,
        storageRef: uploadedPhotoUrl,
        sha256Hash: serverImageAnalysis?.strippedSha256 || validatedPhoto.sha256,
        perceptualHash: serverImageAnalysis?.serverPerceptualHash || null,
        mimeType: validatedPhoto.mimeType,
        byteSize: validatedPhoto.byteSize,
        imageWidth: serverImageAnalysis?.width || null,
        imageHeight: serverImageAnalysis?.height || null,
        gpsEvaluation: null,
        evidenceSource: 'admin_exception',
        auditMetadata: {
          correctionId,
          dccJobId: punchRes.job.id,
          serviceDate: targetDate,
          uploadedByAdmin: String(actor || 'admin'),
          reasonCode: reasonInfo.reasonCode,
          isAdminHistoricalEntry: true
        },
        client
      });
      newEvidenceId = evRecord?.id || null;
    }

    await client.query(
      `UPDATE public.dcc_daily_jobs
       SET admin_notes = $2,
           correction_source = 'admin_recorded',
           photo_source = $3,
           active_evidence_id = $4::uuid,
           corrected_at = NOW(),
           corrected_by = $5,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [
        punchRes.job.id,
        reasonInfo.auditReason,
        uploadedPhotoUrl ? 'admin_uploaded' : null,
        newEvidenceId,
        String(actor || 'admin').slice(0, 160)
      ]
    );

    const finalJob = await r.dccDailyJobs.findById(punchRes.job.id, client) || punchRes.job;

    await client.query(
      `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state, ip_address)
       VALUES ('dcc_daily_job', $1, 'dcc_admin_record', $2, NULL, $3::jsonb, $4)`,
      [
        String(finalJob.id),
        String(actor || 'admin').slice(0, 160),
        JSON.stringify({
          correctionId,
          idempotencyKey: idempotencyKey || null,
          serviceDate: targetDate,
          status: finalJob.status,
          actual_staff_id: finalJob.actual_staff_id,
          photo_url: finalJob.photo_url,
          photo_source: finalJob.photo_source,
          newEvidenceId,
          reasonCode: reasonInfo.reasonCode,
          reason: reasonInfo.reasonLabel,
          remarks: reasonInfo.remarks,
          correction_source: 'admin_recorded'
        }),
        ipAddress ? String(ipAddress).slice(0, 64) : null
      ]
    );

    return { correctionId, job: finalJob, newEvidenceId };
  });

  await rtSvc.broadcastAuthoritativeDailyCleanEvent('updated', {
    logId: outcome.job.id,
    status: outcome.job.status,
    isStaffAction: false,
    correctionId: outcome.correctionId
  });

  return { success: true, ...outcome };
}

/**
 * Returns immutable correction audit history & evidence history (including invalidated evidence)
 * strictly for authorized Admin users.
 */
async function getDccCorrectionHistory({ reportId, scope = null, deps = {} } = {}) {
  const database = deps.db || db;
  if (!reportId) throw createHttpError('reportId is required', 400, 'VALIDATION_ERROR');

  const jobRes = await database.query(
    `SELECT d.id, d.vehicle_id, d.job_date, d.photo_url, d.active_evidence_id,
            c.business_unit_id AS customer_business_unit_id, sl.city_id AS location_city_id
     FROM public.dcc_daily_jobs d
     JOIN public.customers c ON c.id = d.customer_id
     LEFT JOIN public.service_locations sl ON sl.id = d.location_id
     WHERE d.id = $1 LIMIT 1`,
    [reportId]
  );
  const jobRow = jobRes.rows[0];
  if (!jobRow) throw createHttpError('DCC job not found', 404, 'NOT_FOUND');
  assertOrgScopeForDccRow(jobRow, scope);

  const jobDateIst = toIstDateStringSafe(jobRow.job_date);
  const auditRes = await database.query(
    `SELECT id, action, changed_by, before_state, after_state, created_at
     FROM public.audit_logs
     WHERE entity_type = 'dcc_daily_job' AND entity_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT 50`,
    [String(reportId)]
  );

  const evRes = await database.query(
    `SELECT id, evidence_type, storage_provider, storage_ref, sha256_hash,
            mime_type, byte_size, image_width, image_height,
            gps_lat, gps_lng, gps_distance_meters, geofence_result,
            evidence_source, verification_status, fraud_flags,
            is_invalidated, invalidated_at, invalidated_by, invalidation_reason,
            audit_metadata, created_at
     FROM public.service_evidence_records
     WHERE target_type = 'dcc_job'
       AND target_id = $1
       AND (
         id = $2::uuid
         OR audit_metadata->>'dccJobId' = $3
         OR audit_metadata->>'serviceDate' = $4
         OR (NULLIF($5, '') IS NOT NULL AND storage_ref = $5)
       )
     ORDER BY created_at DESC, id DESC
     LIMIT 50`,
    [
      String(jobRow.vehicle_id),
      jobRow.active_evidence_id || null,
      String(reportId),
      jobDateIst || '',
      jobRow.photo_url || ''
    ]
  );

  return {
    success: true,
    reportId,
    corrections: auditRes.rows,
    evidenceHistory: evRes.rows,
    reasonOptions: CORRECTION_REASONS
  };
}

/**
 * Backward-compatible alias that delegates directly to the unified correctDailyCleanJob flow.
 */
async function overrideDailyCleanReportStatus({
  reportId,
  status,
  reason,
  actor = 'admin',
  scope = null,
  deps = {}
} = {}) {
  return correctDailyCleanJob({
    reportId,
    status,
    reason,
    actor,
    scope,
    deps
  });
}

module.exports = {
  ALLOWED_DCC_STATUSES,
  CORRECTION_REASONS,
  recordDailyCleanWithPhoto,
  correctDailyCleanJob,
  recordHistoricalDccJob,
  getDccCorrectionHistory,
  overrideDailyCleanReportStatus
};
