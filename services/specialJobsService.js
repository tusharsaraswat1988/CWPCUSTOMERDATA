/**
 * Canonical Special Jobs Lifecycle Service (B7-B1)
 *
 * Replaces dispatchPostApiAction handlers for:
 *   createServiceJob, getSpecialJobs, assignSpecialJob, reassignSpecialJob,
 *   rescheduleServiceJob, startSpecialJob, uploadSpecialJobProofPhotos,
 *   completeSpecialJob, verifySpecialJob, reopenSpecialJob,
 *   cancelSpecialJob, failServiceJob
 *
 * Preserves state machine, Staff IDOR, Admin RBAC/BU/City/Zone scope,
 * SELECT ... FOR UPDATE locking, entitlement consume/release/reverse,
 * proof-photo validation, audit_logs, and realtime SSE/push events.
 */
'use strict';

const db = require('../db/index');
const repos = require('../db/repositories/index');
const adminService = require('./adminService');
const bookingService = require('./bookingService');
const staffCapabilityService = require('./staffCapabilityService');
const mediaUploadService = require('./mediaUploadService');
const realtimeEventService = require('./realtimeEventService');
const schedulingPolicyService = require('./schedulingPolicyService');
const { createCatalogueEntitlementsPgRepo } = require('../db/repositories/catalogueEntitlementsPgRepo');

function createHttpError(message, statusCode = 400, code = 'VALIDATION_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function getCanonicalEntitlementsRepo(database = db) {
  return createCatalogueEntitlementsPgRepo({ db: database });
}

function assertRecordScope(scope, record) {
  if (!scope || scope.isSuperadmin || !record) return;
  const buId = record.business_unit_id || record.businessUnitId || null;
  const cityId = record.city_id || record.cityId || null;
  if (scope.businessUnitIds?.size > 0 && (!buId || !scope.businessUnitIds.has(String(buId)))) {
    throw createHttpError('Forbidden: Job is outside your assigned organizational scope', 403, 'ORG_SCOPE_DENIED');
  }
  if (scope.role === 'city_manager' && (!cityId || !scope.cityIds.has(String(cityId)))) {
    throw createHttpError('Forbidden: Job is outside your assigned city scope', 403, 'ORG_SCOPE_DENIED');
  }
}

function filterRecordsByScope(scope, records) {
  if (!Array.isArray(records)) return [];
  if (!scope || scope.isSuperadmin) return records;
  return records.filter((rec) => {
    const buId = rec.business_unit_id || rec.businessUnitId || null;
    const cityId = rec.city_id || rec.cityId || null;
    if (scope.businessUnitIds?.size > 0 && (!buId || !scope.businessUnitIds.has(String(buId)))) return false;
    if (scope.role === 'city_manager' && (!cityId || !scope.cityIds.has(String(cityId)))) return false;
    return true;
  });
}

async function computePunchLocationMetrics(payload, { locationId = null, customerId = null } = {}) {
  const rawLat = payload && payload.punchLatitude;
  const rawLng = payload && payload.punchLongitude;
  const rawAcc = payload && payload.punchAccuracyMeters;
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
      // F-05 / F-11: Use immutable booked address_snapshot coords first; never fall back to unrelated primary address
      const snap = payload.addressSnapshot || payload.address_snapshot || null;
      const snapLat = snap && snap.latitude != null ? Number(snap.latitude) : NaN;
      const snapLng = snap && snap.longitude != null ? Number(snap.longitude) : NaN;
      let targetLat = Number.isFinite(snapLat) && Number.isFinite(snapLng) ? snapLat : NaN;
      let targetLng = Number.isFinite(snapLat) && Number.isFinite(snapLng) ? snapLng : NaN;
      if (!Number.isFinite(targetLat) && locationId) {
        const custLoc = await repos.serviceLocations.findById(locationId);
        if (custLoc && custLoc.latitude != null && custLoc.longitude != null) {
          targetLat = Number(custLoc.latitude);
          targetLng = Number(custLoc.longitude);
        }
      }
      if (Number.isFinite(targetLat) && Number.isFinite(targetLng)) {
        gpsDistanceMeters = repos.staffTracking.calculateHaversineDistanceMeters(
          targetLat, targetLng, lat, lng
        );
        gpsVerified = gpsDistanceMeters <= 200;
        punchStatus = gpsVerified ? 'verified' : 'out_of_range';
      } else {
        punchStatus = 'no_booked_coords';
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

function enrichJobForApi(j) {
  if (!j || typeof j !== 'object') return j;
  const assignedAt = j.assigned_at || j.assignedAt || j.created_at || j.createdAt || null;
  let actualDurationSeconds = null;
  let elapsedMinutes = j.elapsedMinutes ?? null;
  if (j.started_at && j.completed_at) {
    const sMs = Date.parse(j.started_at);
    const eMs = Date.parse(j.completed_at);
    if (Number.isFinite(sMs) && Number.isFinite(eMs) && eMs >= sMs) {
      actualDurationSeconds = Math.floor((eMs - sMs) / 1000);
      elapsedMinutes = Math.floor(actualDurationSeconds / 60);
    }
  } else if (j.started_at && elapsedMinutes === null) {
    const sMs = Date.parse(j.started_at);
    if (Number.isFinite(sMs)) {
      elapsedMinutes = Math.max(0, Math.floor((Date.now() - sMs) / 60000));
    }
  }
  const timeSinceAssignmentMinutes = assignedAt
    ? Math.max(0, Math.floor((Date.now() - Date.parse(assignedAt)) / 60000))
    : null;
  return {
    ...j,
    assignedAt,
    actualDurationSeconds,
    elapsedMinutes,
    timeSinceAssignmentMinutes,
  };
}

function resolveServiceCategoryValue(rawCat, entKind = null) {
  const c = String(rawCat || '').trim().toLowerCase();
  if (c === 'car_wash' || c === 'car_washing') return 'car_wash';
  if (c === 'solar' || c === 'solar_cleaning') return 'solar';
  if (c === 'detailing' || c === 'interior_detailing' || c === 'exterior_detailing') return 'detailing';
  const k = String(entKind || '').trim().toLowerCase();
  if (k === 'wash_credit') return 'car_wash';
  if (k === 'detailing_visit') return 'detailing';
  if (k === 'solar_visit') return 'solar';
  return null;
}

function getIstTodayStr() {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function toIstYmd(val) {
  if (!val) return null;
  if (val instanceof Date) {
    return new Date(val.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s.slice(0, 10);
  return new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function toMinutesFromTime(val) {
  if (!val) return null;
  const m = String(val).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

async function assertNoStaffTimeOverlap(database, {
  staffId,
  scheduledDate,
  scheduledTime,
  durationMinutes = 60,
  serviceId = null,
  serviceCategory = null,
  excludeJobId = null,
  excludeWorkOccurrenceId = null,
  checkLeave = true,
}) {
  if (!staffId || !scheduledDate) return;
  if (!database || typeof database.isConfigured !== 'function' || !database.isConfigured() || typeof database.query !== 'function') return;
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(staffId));
  if (!isUuid) return;
  const dateYmd = toIstYmd(scheduledDate);
  if (!dateYmd) return;

  const runGuard = async (client) => {
    const timing = await schedulingPolicyService.resolveServiceTiming(client, {
      serviceId,
      serviceCategory,
      fallbackDuration: Number(durationMinutes) || 60,
    });
    await schedulingPolicyService.acquireSchedulingLocks(client, {
      staffId,
      scheduledDate: dateYmd,
      lockArea: false,
    });
    await schedulingPolicyService.assertStaffEligibleAndAvailable(client, {
      staffId,
      serviceCategory: timing.category || serviceCategory,
      scheduledDate: dateYmd,
      scheduledTime: scheduledTime || null,
      durationMinutes: Number(durationMinutes) || timing.effectiveDurationMinutes,
      bufferBeforeMinutes: timing.bufferBeforeMinutes,
      bufferAfterMinutes: timing.bufferAfterMinutes,
      excludeJobId,
      excludeWorkOccurrenceId,
      checkLeave,
      checkOverlap: Boolean(scheduledTime),
    });
  };

  if (typeof database.withTransaction === 'function') {
    await database.withTransaction(runGuard);
  } else {
    await runGuard(database);
  }
}

async function createServiceJob(payload = {}, { actor = 'admin', scope = null, deps = {} } = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const rtSvc = deps.realtimeEventService || realtimeEventService;

  const cust = await r.customers.findById(payload.customerId);
  if (!cust) throw createHttpError('Customer not found', 404, 'NOT_FOUND');
  assertRecordScope(scope, cust);

  let entAccount = null;
  if (payload.entitlementAccountId) {
    const eaRes = await database.query(
      `SELECT ea.*,
              s.name AS service_name,
              s.category AS service_category,
              ps.sale_reference,
              ps.location_id AS snapshot_location_id,
              ps.vehicle_id AS snapshot_vehicle_id,
              ps.package_name AS snapshot_package_name
       FROM public.entitlement_accounts ea
       LEFT JOIN public.services s ON s.id = ea.service_id
       LEFT JOIN public.purchase_snapshots ps ON ps.id = ea.purchase_snapshot_id
       WHERE ea.id = $1
       LIMIT 1`,
      [payload.entitlementAccountId]
    );
    entAccount = eaRes.rows[0] || null;
    if (!entAccount || String(entAccount.customer_id) !== String(cust.id)) {
      throw createHttpError('Entitlement account not found for this customer', 404, 'NOT_FOUND');
    }
    if (String(entAccount.entitlement_kind || '').toLowerCase() === 'dcc_daily') {
      throw createHttpError('Daily Car Cleaning (DCC) recurring cycles cannot be assigned as a one-time service job.', 400, 'RECURRING_ENTITLEMENT_NOT_ASSIGNABLE');
    }
    if (String(entAccount.status || '').toLowerCase() !== 'active') {
      throw createHttpError(`Entitlement is not active (status: ${entAccount.status}).`, 409, 'ENTITLEMENT_NOT_ACTIVE');
    }
    if (Number(entAccount.remaining_qty || 0) < 1) {
      throw createHttpError(
        Number(entAccount.reserved_qty || 0) > 0
          ? 'All remaining credits for this entitlement are currently reserved by open visits.'
          : 'No remaining credits left on this entitlement.',
        409,
        'NO_REMAINING_CREDITS'
      );
    }
  }

  let booking = null;
  if (payload.bookingId && !entAccount) {
    booking = await r.bookings.findById(payload.bookingId);
    if (!booking || String(booking.customer_id) !== String(cust.id) || booking.status !== 'active') {
      throw createHttpError('Active booking not found for customer', 400, 'VALIDATION_ERROR');
    }
    if (booking.remaining_count <= 0) {
      throw createHttpError('No remaining services left on this booking', 409, 'NO_REMAINING_CREDITS');
    }
  }

  const bookingCat = booking && (booking.asset_type === 'solar' || booking.resolved_category === 'solar')
    ? 'solar'
    : (booking && ['car_wash', 'solar', 'detailing'].includes(booking.resolved_category) ? booking.resolved_category : null);
  const entCat = entAccount ? resolveServiceCategoryValue(entAccount.service_category, entAccount.entitlement_kind) : null;
  const cat = bookingCat === 'solar'
    ? 'solar'
    : (resolveServiceCategoryValue(payload.serviceCategory || payload.service_category, null) || entCat || bookingCat);
  if (!['car_wash', 'solar', 'detailing'].includes(cat)) {
    throw createHttpError('Non-DCC serviceCategory must be car_wash, solar, or detailing', 400, 'VALIDATION_ERROR');
  }

  const scheduledDate = payload.scheduledDate || (r.routes && typeof r.routes.getTodayIstDate === 'function' ? r.routes.getTodayIstDate() : getIstTodayStr());
  if (entAccount) {
    const validFromYmd = toIstYmd(entAccount.valid_from);
    const validToYmd = toIstYmd(entAccount.valid_to);
    if (validFromYmd && scheduledDate < validFromYmd) {
      throw createHttpError(`Entitlement is valid from ${validFromYmd}. Choose a date on or after that.`, 409, 'ENTITLEMENT_NOT_YET_VALID');
    }
    if (validToYmd && scheduledDate > validToYmd) {
      throw createHttpError(`Entitlement expires on ${validToYmd}. Choose a date on or before that.`, 409, 'ENTITLEMENT_EXPIRED');
    }
  }

  const locId = payload.locationId
    || (entAccount && (entAccount.location_id || entAccount.snapshot_location_id))
    || (booking && booking.location_id);
  if (!locId) throw createHttpError('Valid locationId is required', 400, 'VALIDATION_ERROR');

  let initialStatus = 'scheduled';
  let assignedStaffId = null;
  const requestedStaffId = payload.staffId || payload.assignedStaffId || null;
  if (requestedStaffId) {
    let stf = await r.staff.findById(requestedStaffId);
    if (!stf) stf = await r.staff.findByStaffCode(requestedStaffId);
    const capField = { car_wash: 'can_car_wash', solar: 'can_solar', detailing: 'can_detailing' }[cat];
    if (!stf || !stf.is_active || !stf[capField]) {
      throw createHttpError(`Staff lacks required ${cat} capability`, 403, 'STAFF_INELIGIBLE');
    }
    initialStatus = 'assigned';
    assignedStaffId = stf.id;
    if (payload.scheduledTime) {
      let svcDur = Number(payload.durationMinutes) || 60;
      const effSvcId = (entAccount && entAccount.service_id) || payload.serviceId || null;
      if (!payload.durationMinutes && effSvcId && database.isConfigured?.()) {
        const dRes = await database.query('SELECT duration_minutes FROM public.services WHERE id = $1 LIMIT 1', [effSvcId]).catch(() => ({ rows: [] }));
        if (dRes.rows[0]?.duration_minutes) svcDur = Number(dRes.rows[0].duration_minutes);
      }
      await assertNoStaffTimeOverlap(database, {
        staffId: assignedStaffId,
        scheduledDate,
        scheduledTime: payload.scheduledTime,
        durationMinutes: svcDur,
      });
    }
  }

  const locObj = await r.serviceLocations.findById(locId);
  if (!locObj || String(locObj.customer_id) !== String(cust.id)) {
    throw createHttpError('locationId does not belong to customer', 400, 'VALIDATION_ERROR');
  }
  const effVehicleId = cat === 'solar'
    ? null
    : (payload.vehicleId
      || (entAccount && (entAccount.vehicle_id || entAccount.asset_id || entAccount.snapshot_vehicle_id))
      || (booking && booking.vehicle_id)
      || null);
  const effSolarId = cat === 'solar'
    ? (payload.solarId || (entAccount && entAccount.asset_id) || (booking && booking.solar_id) || null)
    : null;
  if (effVehicleId) {
    const vObj = await r.vehicles.findById(effVehicleId);
    if (!vObj || String(vObj.customer_id) !== String(cust.id)) {
      throw createHttpError('vehicleId does not belong to customer', 400, 'VALIDATION_ERROR');
    }
    if (entAccount && entAccount.contract_id && !entAccount.vehicle_id) {
      const { createMultiAssetPackageService } = require('./multiAssetPackageService');
      const maSvc = createMultiAssetPackageService({ db: database });
      await maSvc.validateAssetOwnershipAndEligibility(database, {
        customerId: cust.id,
        entitlementAccount: entAccount,
        assetType: 'vehicle',
        assetId: effVehicleId,
        onDate: scheduledDate,
      });
    }
  }
  if (effSolarId) {
    const sObj = await r.solarInstallations.findById(effSolarId);
    if (!sObj || String(sObj.customer_id) !== String(cust.id)) {
      throw createHttpError('solarId does not belong to customer', 400, 'VALIDATION_ERROR');
    }
  }

  let updatedEntitlementAccount = null;
  const job = await database.withTransaction(async (client) => {
    if (assignedStaffId && payload.scheduledTime) {
      const effSvcId = (entAccount && entAccount.service_id) || payload.serviceId || null;
      const policyRes = await schedulingPolicyService.validateAndLockSchedule(client, {
        businessUnitId: cust.business_unit_id || null,
        cityId: locObj.city_id || cust.city_id || null,
        zoneId: locObj.zone_id || cust.zone_id || null,
        serviceId: effSvcId,
        serviceCategory: cat,
        scheduledDate,
        scheduledTime: String(payload.scheduledTime).slice(0, 5),
        durationMinutes: Number(payload.durationMinutes) || null,
        staffId: assignedStaffId,
        checkCalendar: false,
        checkSlotCapacity: false,
        checkLeave: true,
        checkOverlap: true,
        allowMissingDuration: true,
      });
      assignedStaffId = policyRes.staffRow ? policyRes.staffRow.id : assignedStaffId;
    }
    if (entAccount) {
      const eaLockRes = await client.query(
        'SELECT * FROM public.entitlement_accounts WHERE id = $1 FOR UPDATE',
        [entAccount.id]
      );
      const lockedEa = eaLockRes.rows[0];
      if (!lockedEa || String(lockedEa.customer_id) !== String(cust.id) || String(lockedEa.status || '').toLowerCase() !== 'active') {
        throw createHttpError('Active entitlement account not found for customer', 409, 'ENTITLEMENT_NOT_ACTIVE');
      }
      if (Number(lockedEa.remaining_qty || 0) < 1) {
        throw createHttpError('No remaining credits left on this entitlement.', 409, 'NO_REMAINING_CREDITS');
      }
      const createdJob = await r.serviceJobs.createJob({
        bookingId: null,
        customerId: cust.id,
        serviceCategory: cat,
        serviceId: lockedEa.service_id || payload.serviceId || null,
        serviceNameSnapshot: entAccount.service_name || payload.serviceName || null,
        entitlementAccountId: lockedEa.id,
        purchaseSnapshotId: lockedEa.purchase_snapshot_id || null,
        assetType: cat === 'solar' ? 'solar' : 'vehicle',
        vehicleId: effVehicleId,
        solarId: effSolarId,
        locationId: locId,
        assignedStaffId,
        status: initialStatus,
        scheduledDate,
        scheduledTime: payload.scheduledTime || null,
        notes: payload.notes || null
      }, client);
      if (assignedStaffId && payload.scheduledTime) {
        await schedulingPolicyService.syncStaffTimeReservation(client, {
          staffId: assignedStaffId,
          sourceType: 'service_job',
          sourceId: createdJob.id,
          bookingId: null,
          businessUnitId: cust.business_unit_id || null,
          cityId: locObj.city_id || cust.city_id || null,
          zoneId: locObj.zone_id || cust.zone_id || null,
          scheduledDate,
          scheduledTime: String(payload.scheduledTime).slice(0, 5),
          durationMinutes: Number(payload.durationMinutes) || 60,
          status: 'confirmed',
        });
      }

      const entRepo = getCanonicalEntitlementsRepo(database);
      const reserveRes = await entRepo.applyEntitlementEvent({
        entitlementAccountId: lockedEa.id,
        eventType: 'reserve',
        quantity: 1,
        referenceType: 'service_job',
        referenceId: createdJob.id,
        saleReference: entAccount.sale_reference || null,
        workOccurrenceId: createdJob.id,
        idempotencyKey: `reserve:job:${createdJob.id}`,
        actor,
        reason: payload.notes
          ? `Assigned ${entAccount.service_name || cat} from package entitlement: ${String(payload.notes).trim()}`
          : `Assigned ${entAccount.service_name || cat} from package entitlement`,
        client
      });
      updatedEntitlementAccount = reserveRes.account || null;

      if (r.auditLogs && typeof r.auditLogs.logChange === 'function') {
        await r.auditLogs.logChange({
          entityType: 'service_job',
          entityId: createdJob.id,
          action: 'ENTITLEMENT_JOB_ASSIGNED',
          changedBy: actor,
          afterState: {
            customerId: cust.id,
            entitlementAccountId: lockedEa.id,
            saleReference: entAccount.sale_reference || null,
            serviceCategory: cat,
            serviceName: entAccount.service_name || null,
            assignedStaffId,
            scheduledDate,
            scheduledTime: payload.scheduledTime || null,
            status: initialStatus
          }
        }, client);
      }
      return createdJob;
    }

    if (payload.bookingId) {
      const locked = await r.bookings.findByIdForUpdate(payload.bookingId, client);
      if (!locked || String(locked.customer_id) !== String(cust.id) || locked.status !== 'active') {
        throw createHttpError('Active booking not found for customer', 400, 'VALIDATION_ERROR');
      }
      if (locked.remaining_count <= 0) {
        throw createHttpError('No remaining services left on this booking', 409, 'NO_REMAINING_CREDITS');
      }
      const decremented = await r.bookings.decrementRemainingCount(locked.id, 1, client);
      if (!decremented) {
        throw createHttpError('No remaining services left on this booking', 409, 'NO_REMAINING_CREDITS');
      }
    }
    const createdJob = await r.serviceJobs.createJob({
      bookingId: booking ? booking.id : null,
      customerId: cust.id,
      serviceCategory: cat,
      serviceId: payload.serviceId || null,
      assetType: cat === 'solar' ? 'solar' : 'vehicle',
      vehicleId: effVehicleId,
      solarId: effSolarId,
      locationId: locId,
      assignedStaffId,
      status: initialStatus,
      scheduledDate,
      scheduledTime: payload.scheduledTime || null,
      notes: payload.notes || null
    }, client);
    if (assignedStaffId && payload.scheduledTime) {
      await schedulingPolicyService.syncStaffTimeReservation(client, {
        staffId: assignedStaffId,
        sourceType: 'service_job',
        sourceId: createdJob.id,
        bookingId: booking ? booking.id : null,
        businessUnitId: cust.business_unit_id || null,
        cityId: locObj.city_id || cust.city_id || null,
        zoneId: locObj.zone_id || cust.zone_id || null,
        scheduledDate,
        scheduledTime: String(payload.scheduledTime).slice(0, 5),
        durationMinutes: Number(payload.durationMinutes) || 60,
        status: 'confirmed',
      });
    }
    return createdJob;
  });

  rtSvc.broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { jobId: job.id, status: job.status });
  if (assignedStaffId && typeof rtSvc.emitStaffNewBookingNotification === 'function') {
    rtSvc.emitStaffNewBookingNotification({
      staffId: assignedStaffId,
      jobId: job.id,
      serviceCategory: cat,
      customerName: cust.name,
      scheduledDate: job.scheduled_date,
    });
  }
  return { success: true, job, entitlementAccount: updatedEntitlementAccount };
}

async function listSpecialJobs(filters = {}, { scope = null, deps = {} } = {}) {
  const admSvc = deps.adminService || adminService;
  const result = await admSvc.getSpecialJobsAdmin(filters);
  const normalizedJobs = Array.isArray(result && result.jobs)
    ? filterRecordsByScope(scope, result.jobs).map((j) => enrichJobForApi(j))
    : [];
  return { ...(result || { success: true }), jobs: normalizedJobs, persistenceMode: 'postgresql' };
}

async function assignSpecialJob(payload = {}, { actor = 'admin', scope = null, deps = {} } = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const admSvc = deps.adminService || adminService;
  const rtSvc = deps.realtimeEventService || realtimeEventService;

  const jd = payload.jobData || payload;
  if (scope && !scope.isSuperadmin && (jd.customerId || jd.customer_id)) {
    const scCust = await r.customers.findById(jd.customerId || jd.customer_id);
    assertRecordScope(scope, scCust);
  }
  const targetJobId = jd.jobId || jd.id;
  const targetStaffId = jd.staffId || jd.toStaffId || jd.newStaffId || null;
  if (targetJobId && targetStaffId && r.serviceJobs?.findById) {
    const exJob = await r.serviceJobs.findById(targetJobId).catch(() => null);
    const effTime = jd.scheduledTime || exJob?.scheduled_time || null;
    const effDate = jd.scheduledDate || exJob?.scheduled_date || null;
    if (effTime && effDate) {
      let resolvedStaffUuid = /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(targetStaffId)) ? targetStaffId : null;
      if (!resolvedStaffUuid && r.staff?.findByStaffCode) {
        const stf = await r.staff.findByStaffCode(targetStaffId).catch(() => null);
        resolvedStaffUuid = stf?.id || null;
      }
      await assertNoStaffTimeOverlap(database, {
        staffId: resolvedStaffUuid,
        scheduledDate: effDate,
        scheduledTime: effTime,
        durationMinutes: exJob?.duration_minutes || jd.durationMinutes || 60,
        excludeJobId: targetJobId,
      });
    }
  }
  const result = await admSvc.assignSpecialJob(jd, actor);
  if (!result || result.success === false) {
    throw createHttpError((result && result.error) || 'Failed to assign special job.', (result && result.statusCode) || 400, 'ASSIGN_FAILED');
  }
  rtSvc.broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: 'assigned', jobId: result.job?.id });
  if (result.job && result.job.assigned_staff_id && typeof rtSvc.emitStaffNewBookingNotification === 'function') {
    rtSvc.emitStaffNewBookingNotification({
      staffId: result.job.assigned_staff_id,
      staffCode: result.job.assigned_staff_code || null,
      jobId: result.job.id,
      serviceCategory: result.job.service_category || jd.serviceCategory,
      customerName: result.job.customer_name || null,
      scheduledDate: result.job.scheduled_date || null,
    });
  }
  return result;
}

async function reassignSpecialJob(payload = {}, { actor = 'admin', scope = null, deps = {} } = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const admSvc = deps.adminService || adminService;
  const rtSvc = deps.realtimeEventService || realtimeEventService;

  const jd = payload.jobData || payload;
  const targetJobId = jd.jobId || jd.id;
  let existingJobForOverlap = null;
  if (targetJobId && r.serviceJobs?.findById) {
    existingJobForOverlap = await r.serviceJobs.findById(targetJobId).catch(() => null);
    if (scope && !scope.isSuperadmin) {
      assertRecordScope(scope, existingJobForOverlap);
    }
  }
  const isUnassign = Boolean(jd.unassign === true || jd.toStaffId === 'unassigned' || jd.newStaffId === 'unassigned' || jd.targetStaffId === 'unassigned');
  const nextStaffRaw = jd.newStaffId || jd.toStaffId || jd.targetStaffId || jd.staffId || null;
  if (!isUnassign && nextStaffRaw && existingJobForOverlap?.scheduled_time && existingJobForOverlap?.scheduled_date) {
    let resolvedStaffUuid = /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(nextStaffRaw)) ? nextStaffRaw : null;
    if (!resolvedStaffUuid && r.staff?.findByStaffCode) {
      const stf = await r.staff.findByStaffCode(nextStaffRaw).catch(() => null);
      resolvedStaffUuid = stf?.id || null;
    }
    await assertNoStaffTimeOverlap(database, {
      staffId: resolvedStaffUuid,
      scheduledDate: existingJobForOverlap.scheduled_date,
      scheduledTime: existingJobForOverlap.scheduled_time,
      durationMinutes: existingJobForOverlap.duration_minutes || 60,
      excludeJobId: targetJobId,
    });
  }
  const result = await admSvc.reassignSpecialJob(jd, actor);
  if (!result || result.success === false) {
    throw createHttpError((result && result.error) || 'Failed to reassign job.', (result && result.statusCode) || 400, 'REASSIGN_FAILED');
  }
  rtSvc.broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', {
    action: isUnassign ? 'unassigned' : 'reassigned',
    jobId: result.job?.id || result.jobId || targetJobId
  });
  if (existingJobForOverlap?.assigned_staff_id && (isUnassign || (result.job?.assigned_staff_id && String(result.job.assigned_staff_id)!==String(existingJobForOverlap.assigned_staff_id)))) {
    rtSvc.emitStaffEvent?.({staffId:existingJobForOverlap.assigned_staff_id,type:'STAFF_JOB_REMOVED',data:{jobId:targetJobId}});
  }
  if (!isUnassign && result.job && result.job.assigned_staff_id && typeof rtSvc.emitStaffNewBookingNotification === 'function') {
    rtSvc.emitStaffNewBookingNotification({
      staffId: result.job.assigned_staff_id,
      staffCode: result.job.assigned_staff_code || null,
      jobId: result.job.id || targetJobId,
      serviceCategory: result.job.service_category || jd.serviceCategory,
      customerName: result.job.customer_name || null,
      scheduledDate: result.job.scheduled_date || null,
    });
  }
  return result;
}

async function rescheduleServiceJob(payload = {}, { actor = 'admin', scope = null, deps = {} } = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const bkgSvc = deps.bookingService || bookingService;
  const rtSvc = deps.realtimeEventService || realtimeEventService;

  const jobId = payload.jobId || payload.id;
  let existingJob = null;
  if (jobId && r.serviceJobs?.findById) {
    existingJob = await r.serviceJobs.findById(jobId).catch(() => null);
    if (scope && !scope.isSuperadmin) {
      assertRecordScope(scope, existingJob);
    }
  }
  const effStaffId = payload.staffId !== undefined ? (payload.staffId || null) : (existingJob?.assigned_staff_id || null);
  const effDate = payload.scheduledDate || payload.date || existingJob?.scheduled_date || null;
  const effTime = payload.scheduledTime !== undefined ? (payload.scheduledTime || null) : (existingJob?.scheduled_time || null);

  // Single atomic transaction: policy validation + slot_reservations sync + service_jobs reschedule + audit log
  if (database?.isConfigured?.() && typeof database.withTransaction === 'function' && existingJob) {
    const updatedJob = await database.withTransaction(async (client) => {
      const lockRes = await client.query(`SELECT * FROM public.service_jobs WHERE id = $1 FOR UPDATE`, [jobId]);
      const lockedJob = lockRes.rows[0];
      if (!lockedJob) throw createHttpError(`Job '${jobId}' not found.`, 404, 'NOT_FOUND');
      if (['completed', 'verified', 'in_progress'].includes(String(lockedJob.status || '').toLowerCase())) {
        throw createHttpError(`Cannot reschedule job in '${lockedJob.status}' status.`, 409, 'INVALID_STATE');
      }

      const locRes = lockedJob.location_id
        ? await client.query('SELECT city_id, zone_id FROM public.service_locations WHERE id = $1 LIMIT 1', [lockedJob.location_id])
        : { rows: [] };
      const custRes = lockedJob.customer_id
        ? await client.query('SELECT business_unit_id, city_id, zone_id FROM public.customers WHERE id = $1 LIMIT 1', [lockedJob.customer_id])
        : { rows: [] };
      const buId = custRes.rows[0]?.business_unit_id || null;
      const cityId = locRes.rows[0]?.city_id || custRes.rows[0]?.city_id || null;
      const zoneId = locRes.rows[0]?.zone_id || custRes.rows[0]?.zone_id || null;

      const policyRes = await schedulingPolicyService.validateAndLockSchedule(client, {
        businessUnitId: buId,
        cityId,
        zoneId,
        serviceId: lockedJob.service_id || null,
        serviceCategory: lockedJob.service_category || null,
        scheduledDate: effDate,
        scheduledTime: effTime ? String(effTime).slice(0, 5) : null,
        durationMinutes: lockedJob.duration_minutes || payload.durationMinutes || null,
        staffId: effStaffId || null,
        excludeJobId: jobId,
        excludeReservationId: lockedJob.slot_reservation_id || null,
        checkCalendar: true,
        checkSlotCapacity: Boolean(effTime),
        checkLeave: Boolean(effStaffId),
        checkOverlap: Boolean(effStaffId && effTime),
        allowMissingDuration: true,
      });

      const resolvedStaffId = policyRes.staffRow ? policyRes.staffRow.id : (effStaffId ? null : (payload.staffId !== undefined ? null : lockedJob.assigned_staff_id));
      let newSlotResId = lockedJob.slot_reservation_id || null;
      if (lockedJob.slot_reservation_id) {
        await schedulingPolicyService.releaseSlotReservation(client, lockedJob.slot_reservation_id);
        newSlotResId = null;
      }
      if (policyRes.timeHhmm) {
        const newSlot = await schedulingPolicyService.createConfirmedSlotReservation(client, {
          businessUnitId: buId,
          cityId,
          zoneId,
          bookingId: lockedJob.booking_id || null,
          serviceId: lockedJob.service_id || null,
          scheduledDate: policyRes.dateYmd,
          scheduledTime: policyRes.timeHhmm,
          durationMinutes: policyRes.durationMinutes,
          bufferBeforeMinutes: policyRes.bufferBeforeMinutes,
          bufferAfterMinutes: policyRes.bufferAfterMinutes,
        });
        newSlotResId = newSlot.id;
      }

      const nextStatus = resolvedStaffId ? 'assigned' : 'scheduled';
      const fromDate = toIstYmd(lockedJob.scheduled_date) || 'Unscheduled';
      const cleanReason = String(payload.reason || payload.notes || 'Rescheduled by admin').trim();
      const reschedLine = `[Rescheduled ${fromDate} → ${policyRes.dateYmd}${policyRes.timeHhmm ? ` (${policyRes.timeHhmm})` : ''}: ${cleanReason}]`;
      const combinedNotes = [lockedJob.notes, reschedLine].filter(Boolean).join('\n');

      await client.query(
        `UPDATE public.service_jobs
         SET scheduled_date = $2::date,
             scheduled_time = $3::time,
             duration_minutes = COALESCE($4, duration_minutes),
             slot_reservation_id = $5,
             assigned_staff_id = $6,
             status = $7,
             notes = $8,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [
          jobId,
          policyRes.dateYmd,
          policyRes.timeHhmm || null,
          policyRes.durationMinutes || null,
          newSlotResId,
          resolvedStaffId || null,
          nextStatus,
          combinedNotes,
        ]
      );

      if (resolvedStaffId && policyRes.timeHhmm) {
        await schedulingPolicyService.syncStaffTimeReservation(client, {
          staffId: resolvedStaffId,
          sourceType: 'service_job',
          sourceId: jobId,
          bookingId: lockedJob.booking_id || null,
          businessUnitId: buId,
          cityId,
          zoneId,
          scheduledDate: policyRes.dateYmd,
          scheduledTime: policyRes.timeHhmm,
          durationMinutes: policyRes.durationMinutes || lockedJob.duration_minutes || 60,
          bufferBeforeMinutes: policyRes.bufferBeforeMinutes || 0,
          bufferAfterMinutes: policyRes.bufferAfterMinutes || 0,
          status: 'confirmed',
        });
      } else {
        await schedulingPolicyService.releaseStaffTimeReservation(client, {
          sourceType: 'service_job',
          sourceId: jobId,
          status: 'released',
        });
      }

      if (r.auditLogs && typeof r.auditLogs.logChange === 'function') {
        await r.auditLogs.logChange({
          entityType: 'service_job',
          entityId: jobId,
          action: 'BOOKING_RESCHEDULED',
          changedBy: actor || 'admin',
          beforeState: {
            customerId: lockedJob.customer_id,
            status: lockedJob.status,
            scheduledDate: fromDate,
            scheduledTime: lockedJob.scheduled_time || null,
            assignedStaffId: lockedJob.assigned_staff_id,
            slotReservationId: lockedJob.slot_reservation_id || null,
          },
          afterState: {
            customerId: lockedJob.customer_id,
            status: nextStatus,
            scheduledDate: policyRes.dateYmd,
            scheduledTime: policyRes.timeHhmm || null,
            assignedStaffId: resolvedStaffId || null,
            slotReservationId: newSlotResId,
            reason: cleanReason,
          },
        }, client);
      }

      const hydrated = r.serviceJobs?.findById ? await r.serviceJobs.findById(jobId, client) : null;
      return hydrated || (await client.query(`SELECT * FROM public.service_jobs WHERE id = $1`, [jobId])).rows[0];
    });

    const enrichedJob = enrichJobForApi(updatedJob);
    rtSvc.broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: 'rescheduled', jobId: enrichedJob?.id || jobId });
    const prevStaffId = existingJob?.assigned_staff_id || null;
    const nextStaffId = enrichedJob?.assigned_staff_id || null;
    if (prevStaffId && (!nextStaffId || String(prevStaffId) !== String(nextStaffId))) {
      rtSvc.emitStaffEvent?.({ staffId: prevStaffId, type: 'STAFF_JOB_REMOVED', data: { jobId: enrichedJob?.id || jobId } });
    }
    if (nextStaffId) {
      if (!prevStaffId || String(prevStaffId) !== String(nextStaffId)) {
        if (typeof rtSvc.emitStaffNewBookingNotification === 'function') {
          rtSvc.emitStaffNewBookingNotification({
            staffId: nextStaffId,
            staffCode: enrichedJob?.assigned_staff_code || null,
            jobId: enrichedJob?.id || jobId,
            serviceCategory: enrichedJob?.service_category || existingJob?.service_category,
            customerName: enrichedJob?.customer_name || existingJob?.customer_name || null,
            scheduledDate: enrichedJob?.scheduled_date || null,
          });
        }
      } else {
        rtSvc.emitStaffEvent?.({
          staffId: nextStaffId,
          staffCode: enrichedJob?.assigned_staff_code || null,
          type: 'STAFF_JOB_RESCHEDULED',
          data: {
            jobId: enrichedJob?.id || jobId,
            scheduledDate: enrichedJob?.scheduled_date || null,
            scheduledTime: enrichedJob?.scheduled_time || null,
            customerName: enrichedJob?.customer_name || existingJob?.customer_name || null,
          },
        });
      }
    }
    return { success: true, job: enrichedJob, message: 'Booking rescheduled successfully.' };
  }

  const result = await bkgSvc.rescheduleJob({
    jobId,
    scheduledDate: payload.scheduledDate || payload.date,
    scheduledTime: payload.scheduledTime !== undefined ? payload.scheduledTime : null,
    staffId: payload.staffId !== undefined ? payload.staffId : undefined,
    reason: payload.reason || payload.notes || null,
    actor
  });
  const enrichedJob = enrichJobForApi(result.job);
  rtSvc.broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: 'rescheduled', jobId: enrichedJob?.id || jobId });
  const prevStaff = existingJob?.assigned_staff_id || null;
  const nextStaff = enrichedJob?.assigned_staff_id || null;
  if (prevStaff && (!nextStaff || String(prevStaff) !== String(nextStaff))) {
    rtSvc.emitStaffEvent?.({ staffId: prevStaff, type: 'STAFF_JOB_REMOVED', data: { jobId: enrichedJob?.id || jobId } });
  }
  if (nextStaff) {
    if (!prevStaff || String(prevStaff) !== String(nextStaff)) {
      if (typeof rtSvc.emitStaffNewBookingNotification === 'function') {
        rtSvc.emitStaffNewBookingNotification({
          staffId: nextStaff,
          staffCode: enrichedJob?.assigned_staff_code || null,
          jobId: enrichedJob?.id || jobId,
          serviceCategory: enrichedJob?.service_category || existingJob?.service_category,
          customerName: enrichedJob?.customer_name || existingJob?.customer_name || null,
          scheduledDate: enrichedJob?.scheduled_date || null,
        });
      }
    } else {
      rtSvc.emitStaffEvent?.({
        staffId: nextStaff,
        staffCode: enrichedJob?.assigned_staff_code || null,
        type: 'STAFF_JOB_RESCHEDULED',
        data: {
          jobId: enrichedJob?.id || jobId,
          scheduledDate: enrichedJob?.scheduled_date || null,
          scheduledTime: enrichedJob?.scheduled_time || null,
        },
      });
    }
  }
  return { success: true, job: enrichedJob, message: result.message };
}

async function enrollSpecialJob(jobId, payload = {}, { actor = 'staff', isStaff = false, staffId = null, scope = null, deps = {} } = {}) {
  const r = deps.repos || repos;
  const rtSvc = deps.realtimeEventService || realtimeEventService;

  if (!jobId) throw createHttpError('Job ID is required', 400, 'VALIDATION_ERROR');
  const existingJob = await r.serviceJobs.findById(jobId);
  if (!existingJob) throw createHttpError('Job not found', 404, 'NOT_FOUND');

  if (isStaff && String(existingJob.assigned_staff_id || existingJob.staffId || '') !== String(staffId || '')) {
    throw createHttpError('Forbidden: You are not assigned to this job', 403, 'STAFF_IDOR_FORBIDDEN');
  }
  if (!isStaff) {
    assertRecordScope(scope, existingJob);
  }

  if (existingJob.status === 'enrolled') {
    return {
      success: true,
      idempotent: true,
      job: existingJob,
      message: 'Job already enrolled (idempotent replay)'
    };
  }
  if (existingJob.status !== 'assigned') {
    throw createHttpError(`Job must be assigned before enrolling (current status: '${existingJob.status}')`, 409, 'INVALID_STATE');
  }

  const enrolledJob = await r.serviceJobs.enrollJob(jobId, isStaff ? staffId : null);
  if (!enrolledJob) {
    throw createHttpError('Job could not be enrolled (invalid state or ownership)', 409, 'INVALID_STATE');
  }

  if (r.auditLogs && typeof r.auditLogs.logChange === 'function') {
    await r.auditLogs.logChange({
      entityType: 'service_job',
      entityId: jobId,
      action: 'JOB_ENROLLED',
      changedBy: actor,
      afterState: { customerId: existingJob.customer_id, status: 'enrolled' }
    }).catch(() => null);
  }

  await rtSvc.broadcastAuthoritativeSpecialJobEvent('enrolled', {
    jobId,
    status: 'enrolled',
    actor,
    isStaffAction: Boolean(isStaff)
  });

  return {
    success: true,
    idempotent: false,
    job: enrolledJob,
    message: 'Job enrolled successfully'
  };
}

async function startSpecialJob(jobId, payload = {}, { actor = 'staff', isStaff = false, staffId = null, scope = null, deps = {} } = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const rtSvc = deps.realtimeEventService || realtimeEventService;
  const uploadListFn = deps.uploadJobProofPhotoList || mediaUploadService.uploadJobProofPhotoList;

  if (!jobId) throw createHttpError('Job ID is required', 400, 'VALIDATION_ERROR');
  const existingJob = await r.serviceJobs.findById(jobId);
  if (!existingJob) throw createHttpError('Job not found', 404, 'NOT_FOUND');

  if (isStaff && String(existingJob.assigned_staff_id || existingJob.staffId || '') !== String(staffId || '')) {
    throw createHttpError('Forbidden: You are not assigned to this job', 403, 'STAFF_IDOR_FORBIDDEN');
  }
  if (!isStaff) {
    assertRecordScope(scope, existingJob);
  }

  if (existingJob.status === 'in_progress' && payload.clientMutationId) {
    return {
      success: true,
      idempotent: true,
      job: existingJob,
      beforePhotos: existingJob.before_photos || [],
      startedAt: existingJob.started_at || payload.startedAtDevice || null,
      message: 'Job already started (idempotent replay)'
    };
  }
  if (existingJob.status !== 'enrolled') {
    throw createHttpError(`Job must be enrolled before starting (current status: '${existingJob.status}')`, 409, 'INVALID_STATE');
  }

  // Server-side Asset Verification & Disputed Quote Guard (cannot be bypassed by direct API or stale offline client)
  if (isStaff && database.isConfigured?.()) {
    if (existingJob.vehicle_id) {
      const vSt = String(existingJob.vehicle_verification_status || '').toLowerCase();
      if (!existingJob.registration_no || ['pending_registration', 'recheck_required'].includes(vSt)) {
        throw createHttpError(
          'Vehicle registration must be verified before starting this service job.',
          409,
          'ASSET_VERIFICATION_REQUIRED'
        );
      }
    }
    if (existingJob.solar_id) {
      const avrRes = await database.query(
        `SELECT status, customer_ack_status, requires_negotiated_quote
         FROM public.asset_verification_requests
         WHERE asset_type = 'solar'
           AND (service_job_id = $1::uuid OR solar_installation_id = $2::uuid)
         ORDER BY created_at DESC LIMIT 1`,
        [String(jobId), String(existingJob.solar_id)]
      );
      const latestAvr = avrRes.rows[0] || null;
      const ackSt = String(latestAvr?.customer_ack_status || '').toLowerCase();
      const reqSt = String(latestAvr?.status || '').toLowerCase();
      if (
        latestAvr &&
        !['approved', 'corrected_and_approved', 'cancelled'].includes(reqSt) &&
        (['disputed', 'refused'].includes(ackSt) || latestAvr.requires_negotiated_quote === true)
      ) {
        throw createHttpError(
          'Revised solar quote is disputed/refused or requires negotiated quote approval before starting work.',
          409,
          'QUOTE_DISPUTED_HOLD'
        );
      }
      const sSt = String(existingJob.solar_verification_status || '').toLowerCase();
      const needsSolarVerify = Boolean(existingJob.solar_is_estimated) || ['estimated', 'recheck_required'].includes(sSt);
      const hasSubmittedForJob = latestAvr && ['pending_review', 'approved', 'corrected_and_approved'].includes(reqSt);
      if (needsSolarVerify && !hasSubmittedForJob) {
        throw createHttpError(
          'Solar panel count must be verified on site before starting this service job.',
          409,
          'ASSET_VERIFICATION_REQUIRED'
        );
      }
    }
  }

  const assignedStaffForGuard = existingJob.assigned_staff_id || staffId || null;
  if (assignedStaffForGuard && typeof r.serviceJobs.findActiveInProgressForStaff === 'function') {
    const activeOpen = await r.serviceJobs.findActiveInProgressForStaff(assignedStaffForGuard, { excludeJobId: jobId });
    if (activeOpen) {
      const custName = activeOpen.customerName || 'Customer';
      const activeErr = createHttpError(
        `First close your previous job of ${custName}`,
        409,
        'ACTIVE_JOB_ALREADY_OPEN'
      );
      activeErr.details = { activeJob: activeOpen };
      throw activeErr;
    }
  }

  let beforePhotoUrls = [];
  let startCaptureSession = null;
  if (isStaff) {
    const evidenceSecurityService = deps.evidenceSecurityService || require('./evidenceSecurityService');
    const evPolicy = evidenceSecurityService.getEvidencePolicy();
    if (evidenceSecurityService.hasArbitraryExternalUrl(payload.beforePhotoUrls || [])) {
      throw createHttpError('External photo URLs are not permitted. Capture a live photo inside the app.', 400, 'EXTERNAL_PHOTO_URL_FORBIDDEN');
    }
    if (evPolicy.requireCaptureSession) {
      if (payload.captureSessionToken || !evidenceSecurityService.isControlledOfflineSubmission(payload)) {
        startCaptureSession = await evidenceSecurityService.validateCaptureSession({
          captureSessionToken: payload.captureSessionToken,
          staffId: staffId || existingJob.assigned_staff_id,
          targetType: 'service_job',
          targetId: String(jobId),
          evidenceType: 'job_before',
        });
      }
    }
  }
  try {
    beforePhotoUrls = await uploadListFn(payload, isStaff ? [] : payload.beforePhotoUrls, 2);
  } catch (uErr) {
    const errStatus = uErr && (uErr.statusCode === 400 || uErr.statusCode === 503) ? uErr.statusCode : 502;
    const errCode = (uErr && uErr.statusCode === 503 && uErr.code) ? uErr.code : 'PHOTO_UPLOAD_FAILED'; throw createHttpError('Photo upload failed: ' + uErr.message, errStatus, errCode);
  }
  const jobCatStart = String(existingJob.service_category || existingJob.service_category_id || '').trim().toLowerCase();
  const isCarWashStart = jobCatStart === 'car_wash' || jobCatStart === 'car_washing';
  if (isCarWashStart && beforePhotoUrls.length === 0 && Array.isArray(existingJob.before_photos) && existingJob.before_photos.length > 0) {
    beforePhotoUrls = existingJob.before_photos.slice(0, 2);
  }
  if (isCarWashStart && beforePhotoUrls.length < 1) {
    throw createHttpError('At least 1 before-service photo is required to start a car wash job.', 400, 'PHOTO_REQUIRED');
  }

  const startedAt = payload.startedAtDevice || new Date().toISOString();
  const startPunchLoc = await computePunchLocationMetrics(payload, {
    locationId: existingJob.location_id,
    customerId: existingJob.customer_id
  });

  const startedJob = await r.serviceJobs.startJob(jobId, {
    beforePhotos: beforePhotoUrls,
    startedAt,
    gpsLat: startPunchLoc.gpsLat,
    gpsLng: startPunchLoc.gpsLng,
    gpsAccuracy: startPunchLoc.gpsAccuracy,
    gpsDistanceMeters: startPunchLoc.gpsDistanceMeters,
    gpsVerified: startPunchLoc.gpsVerified,
    punchLocationStatus: startPunchLoc.punchStatus
  });
  if (!startedJob) {
    throw createHttpError('Job could not be started (invalid state)', 409, 'INVALID_STATE');
  }

  if (r.auditLogs && typeof r.auditLogs.logChange === 'function') {
    await r.auditLogs.logChange({
      entityType: 'service_job',
      entityId: jobId,
      action: 'JOB_STARTED',
      changedBy: actor,
      afterState: { customerId: existingJob.customer_id, status: 'in_progress', beforePhotosCount: beforePhotoUrls.length }
    }).catch(() => null);
  }

  await rtSvc.broadcastAuthoritativeSpecialJobEvent('started', {
    jobId,
    status: 'in_progress',
    actor,
    isStaffAction: Boolean(isStaff)
  });

  if (isStaff && r.staffTracking && typeof r.staffTracking.recordActionLocationSafe === 'function') {
    await r.staffTracking.recordActionLocationSafe(staffId || existingJob.assigned_staff_id, payload, {
      triggerType: 'job_start',
      clientEventId: payload.clientMutationId || jobId,
      logEvent: false,
    });
  }

  if (startCaptureSession) {
    const evidenceSecurityService = deps.evidenceSecurityService || require('./evidenceSecurityService');
    await evidenceSecurityService.consumeCaptureSession(startCaptureSession.id, null).catch(() => null);
  }

  return {
    success: true,
    job: startedJob,
    beforePhotos: beforePhotoUrls,
    startedAt,
    message: 'Job started successfully'
  };
}

async function uploadSpecialJobProofPhotos(jobId, payload = {}, { isStaff = false, staffId = null, scope = null, deps = {} } = {}) {
  const r = deps.repos || repos;
  const uploadFn = deps.uploadToCloudinary || mediaUploadService.uploadToCloudinary;

  if (!jobId) throw createHttpError('Job ID is required', 400, 'VALIDATION_ERROR');
  const job = await r.serviceJobs.findById(jobId);
  if (!job) throw createHttpError('Job not found', 404, 'NOT_FOUND');

  if (isStaff && String(job.assigned_staff_id || job.staffId || '') !== String(staffId || '')) {
    throw createHttpError('Forbidden: You are not assigned to this job', 403, 'STAFF_IDOR_FORBIDDEN');
  }
  if (!isStaff) {
    assertRecordScope(scope, job);
  }
  const jobStatus = String(job.status || job.job_status || '').toLowerCase();
  if (jobStatus !== 'in_progress') {
    throw createHttpError('Only an in-progress job can upload completion photos.', 409, 'INVALID_STATE');
  }

  const rawPhotos = Array.isArray(payload.photos) ? payload.photos : [];
  if (rawPhotos.length < 1 || rawPhotos.length > 2 || rawPhotos.some((p) => !p || (typeof p !== 'string' && !p.base64))) {
    throw createHttpError('Upload one or two completion photos.', 400, 'VALIDATION_ERROR');
  }

  const afterPhotoUrls = [];
  for (const photo of rawPhotos) {
    if (typeof photo === 'string' && (photo.startsWith('http') || photo.startsWith('/uploads/'))) {
      if (isStaff) {
        throw createHttpError('External photo URLs are not permitted. Capture a live photo inside the app.', 400, 'EXTERNAL_PHOTO_URL_FORBIDDEN');
      }
      afterPhotoUrls.push(photo);
    } else {
      const norm = typeof photo === 'string' ? { base64: photo } : photo;
      const url = await uploadFn(norm);
      if (!url) throw createHttpError('Photo storage did not return a URL.', 502, 'PHOTO_UPLOAD_FAILED');
      afterPhotoUrls.push(url);
    }
  }
  const updatedJob = await r.serviceJobs.appendProofPhotos(jobId, { afterPhotos: afterPhotoUrls });
  return { success: true, job: updatedJob, afterPhotos: afterPhotoUrls, message: 'Completion photos uploaded; job is still in progress.' };
}

async function completeSpecialJob(jobId, payload = {}, { actor = 'staff', isStaff = false, staffId = null, scope = null, deps = {} } = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const rtSvc = deps.realtimeEventService || realtimeEventService;
  const uploadListFn = deps.uploadJobProofPhotoList || mediaUploadService.uploadJobProofPhotoList;

  if (!jobId) throw createHttpError('Job ID is required', 400, 'VALIDATION_ERROR');
  const existingJob = await r.serviceJobs.findById(jobId);
  if (!existingJob) throw createHttpError('Job not found', 404, 'NOT_FOUND');

  if (isStaff && String(existingJob.assigned_staff_id || existingJob.staffId || '') !== String(staffId || '')) {
    throw createHttpError('Forbidden: You are not assigned to this job', 403, 'STAFF_IDOR_FORBIDDEN');
  }
  if (!isStaff) {
    assertRecordScope(scope, existingJob);
  }

  const isAdminManual = Boolean(!isStaff && (payload.adminManualOverride || payload.manualAdminEntry));
  const overrideReason = String(payload.overrideReason || payload.reason || '').trim();
  if (isAdminManual) {
    if (!overrideReason) {
      throw createHttpError('A mandatory reason is required for Admin manual job completion.', 400, 'OVERRIDE_REASON_REQUIRED');
    }
    if (['completed', 'verified', 'cancelled'].includes(existingJob.status)) {
      throw createHttpError(`Job is already in terminal status '${existingJob.status}'.`, 409, 'JOB_ALREADY_COMPLETED');
    }
  } else if (existingJob.status !== 'in_progress') {
    throw createHttpError(`Only an in-progress job can be completed (current status: '${existingJob.status}')`, 409, 'INVALID_STATE');
  }

  let afterPhotoUrls = [];
  let completeCaptureSession = null;
  if (isStaff) {
    const evidenceSecurityService = deps.evidenceSecurityService || require('./evidenceSecurityService');
    const evPolicy = evidenceSecurityService.getEvidencePolicy();
    if (evidenceSecurityService.hasArbitraryExternalUrl(payload.afterPhotoUrls || [])) {
      throw createHttpError('External photo URLs are not permitted. Capture a live photo inside the app.', 400, 'EXTERNAL_PHOTO_URL_FORBIDDEN');
    }
    if (evPolicy.requireCaptureSession) {
      if (payload.captureSessionToken || !evidenceSecurityService.isControlledOfflineSubmission(payload)) {
        completeCaptureSession = await evidenceSecurityService.validateCaptureSession({
          captureSessionToken: payload.captureSessionToken,
          staffId: staffId || existingJob.assigned_staff_id,
          targetType: 'service_job',
          targetId: String(jobId),
          evidenceType: 'job_after',
        });
      }
    }
  }
  try {
    afterPhotoUrls = await uploadListFn(payload, isStaff ? [] : payload.afterPhotoUrls, 2);
  } catch (uErr) {
    const errStatus = uErr && (uErr.statusCode === 400 || uErr.statusCode === 503) ? uErr.statusCode : 502;
    const errCode = (uErr && uErr.statusCode === 503 && uErr.code) ? uErr.code : 'PHOTO_UPLOAD_FAILED'; throw createHttpError('Photo upload failed: ' + uErr.message, errStatus, errCode);
  }
  const existingAfterPhotos = Array.isArray(existingJob.after_photos) ? existingJob.after_photos.filter(Boolean) : [];
  afterPhotoUrls = [...new Set([...existingAfterPhotos, ...afterPhotoUrls])].slice(0, 2);
  if (afterPhotoUrls.length === 0 && !isAdminManual) {
    throw createHttpError('At least one after-service photo is required to complete the job.', 400, 'PHOTO_REQUIRED');
  }

  const completedAt = payload.completedAt || payload.completedAtDevice || new Date().toISOString();
  const rawNotes = String(payload.notes || payload.completionNotes || '').trim();
  const notes = isAdminManual
    ? `[ADMIN OVERRIDE: ${overrideReason}]${payload.customerConfirmed ? ' [Customer Confirmed]' : ''}${rawNotes ? ' ' + rawNotes : ''}`
    : rawNotes;
  const manualStaffId = isAdminManual ? (payload.staffId || payload.assignedStaffId || null) : null;

  let resolvedManualStaffUuid = null;
  if (isAdminManual && manualStaffId) {
    const sRec = /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(manualStaffId))
      ? await r.staff.findById(manualStaffId)
      : await r.staff.findByStaffCode(manualStaffId);
    if (!sRec) throw createHttpError('Selected staff member was not found.', 400, 'STAFF_NOT_FOUND');
    const stfActive = sRec.is_active !== undefined ? Boolean(sRec.is_active) : String(sRec.status || '').toLowerCase() === 'active';
    if (!stfActive) throw createHttpError(`Cannot assign inactive staff member '${sRec.name || manualStaffId}'.`, 400, 'STAFF_INACTIVE');
    const elig = staffCapabilityService.evaluateStaffEligibility({
      staff: sRec,
      serviceCategoryId: existingJob.service_category || existingJob.service_category_id || 'car_wash'
    });
    if (!elig.eligible) {
      throw createHttpError(elig.message || elig.reasons?.join('; ') || 'Selected staff lacks capability for this service.', 403, 'STAFF_INELIGIBLE');
    }
    resolvedManualStaffUuid = sRec.id;
  }

  const rawSetting = await r.settings.get('auto_verify_hours').catch(() => 24);
  const autoVerifyHours = Number((rawSetting && typeof rawSetting === 'object') ? (rawSetting.value ?? rawSetting.hours ?? 24) : (rawSetting ?? 24)) || 24;
  const completePunchLoc = await computePunchLocationMetrics(payload, {
    locationId: existingJob.location_id,
    customerId: existingJob.customer_id
  });

  const hydratedJob = await database.withTransaction(async (client) => {
    const lockedJob = await r.serviceJobs.findByIdForUpdate(jobId, client);
    if (!lockedJob) throw createHttpError('Job not found', 404, 'NOT_FOUND');
    if (isAdminManual) {
      if (['completed', 'verified', 'cancelled'].includes(lockedJob.status)) {
        throw createHttpError(`Job is already in terminal status '${lockedJob.status}'.`, 409, 'JOB_ALREADY_COMPLETED');
      }
    } else if (lockedJob.status !== 'in_progress') {
      throw createHttpError(`Only an in-progress job can be completed (current status: '${lockedJob.status}')`, 409, 'INVALID_STATE');
    }

    const completionKey = `consume:job:${jobId}:${new Date(lockedJob.updated_at || lockedJob.created_at || 0).getTime()}`;
    const completedRow = await r.serviceJobs.completeJob(jobId, {
      checklistResults: payload.checklistResults && typeof payload.checklistResults === 'object' ? payload.checklistResults : null,
      afterPhotos: afterPhotoUrls,
      completedAt,
      notes: notes || null,
      autoVerifyHours,
      allowAdminOverride: isAdminManual,
      assignedStaffId: resolvedManualStaffUuid,
      gpsLat: completePunchLoc.gpsLat,
      gpsLng: completePunchLoc.gpsLng,
      gpsAccuracy: completePunchLoc.gpsAccuracy,
      gpsDistanceMeters: completePunchLoc.gpsDistanceMeters,
      gpsVerified: completePunchLoc.gpsVerified,
      punchLocationStatus: completePunchLoc.punchStatus
    }, client);
    if (!completedRow) throw createHttpError('Job could not be completed (invalid state)', 409, 'INVALID_STATE');

    // Record visit-specific cleaned panel count & access exception WITHOUT altering installed panel_count
    if (payload.cleanedPanelCount !== undefined && payload.cleanedPanelCount !== null && payload.cleanedPanelCount !== '') {
      const cleanedCnt = Math.max(0, parseInt(payload.cleanedPanelCount, 10));
      if (Number.isFinite(cleanedCnt)) {
        await client.query(
          `UPDATE public.service_jobs
           SET cleaned_panel_count = $2,
               panel_access_exception = $3,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [jobId, cleanedCnt, payload.panelAccessException ? String(payload.panelAccessException).trim() : null]
        );
        completedRow.cleaned_panel_count = cleanedCnt;
        completedRow.panel_access_exception = payload.panelAccessException ? String(payload.panelAccessException).trim() : null;
      }
    }

    if (lockedJob.booking_id && r.bookingConsumables && typeof r.bookingConsumables.consumeReservedCredit === 'function') {
      await r.bookingConsumables.consumeReservedCredit(lockedJob.booking_id, lockedJob.service_id, completedAt, client);
    }
    if (lockedJob.entitlement_account_id) {
      const entRepo = getCanonicalEntitlementsRepo(database);
      await entRepo.applyEntitlementEvent({
        entitlementAccountId: lockedJob.entitlement_account_id,
        eventType: 'consume',
        quantity: 1,
        referenceType: 'service_job',
        referenceId: jobId,
        workOccurrenceId: jobId,
        idempotencyKey: completionKey,
        actor,
        reason: isAdminManual ? `Manual completion override (${overrideReason})` : 'Special job completed',
        consumeFromReserved: true,
        client
      });
      if (lockedJob.entry_source === 'admin_exception_scheduled') {
        await client.query(
          `UPDATE public.entitlement_accounts SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [lockedJob.entitlement_account_id]
        );
      }
    } else if (lockedJob.booking_id) {
      const entRepo = getCanonicalEntitlementsRepo(database);
      await entRepo.syncBookingEntitlementEvent({
        bookingId: lockedJob.booking_id,
        serviceId: lockedJob.service_id || null,
        eventType: 'consume',
        quantity: 1,
        workOccurrenceId: jobId,
        idempotencyKey: completionKey,
        actor,
        reason: isAdminManual ? `Manual completion override (${overrideReason})` : 'Special job completed',
        client
      });
    }

    const performedAddonIds = Array.isArray(payload.performedAddonIds)
      ? payload.performedAddonIds.filter(Boolean)
      : [];
    if (performedAddonIds.length > 0 && lockedJob.booking_id) {
      const entRepo = getCanonicalEntitlementsRepo(database);
      for (const rawAddonId of performedAddonIds) {
        const addonId = String(rawAddonId).trim();
        const existingJobAddon = await client.query(
          `SELECT id, status FROM public.service_job_addons WHERE job_id = $1 AND addon_id = $2 LIMIT 1`,
          [jobId, addonId]
        );
        if (existingJobAddon.rows[0]?.status === 'completed') continue;
        const addonMeta = await client.query(`SELECT id, name, execution_mode FROM public.addons WHERE id = $1 LIMIT 1`, [addonId]);
        if (!addonMeta.rows[0]) throw createHttpError(`Invalid addonId '${addonId}'`, 400, 'VALIDATION_ERROR');
        const addonConsumeRes = await entRepo.syncBookingEntitlementEvent({
          bookingId: lockedJob.booking_id,
          addonId,
          eventType: 'consume',
          quantity: 1,
          workOccurrenceId: jobId,
          idempotencyKey: `consume:job-addon:${jobId}:${addonId}`,
          actor,
          reason: `Add-on '${addonMeta.rows[0].name}' performed on visit`,
          client
        });
        if (existingJobAddon.rows[0]) {
          await client.query(
            `UPDATE public.service_job_addons SET status = 'completed', completed_by = $2, completed_at = $3::timestamptz, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
            [existingJobAddon.rows[0].id, actor, completedAt]
          );
        } else {
          await client.query(
            `INSERT INTO public.service_job_addons (job_id, addon_id, addon_name_snapshot, execution_mode, entitlement_account_id, is_required, status, completed_by, completed_at) VALUES ($1, $2, $3, $4, $5, FALSE, 'completed', $6, $7::timestamptz)`,
            [jobId, addonId, addonMeta.rows[0].name, addonMeta.rows[0].execution_mode || 'per_main_service', addonConsumeRes?.event?.account?.id || null, actor, completedAt]
          );
        }
      }
    }

    await schedulingPolicyService.releaseStaffTimeReservation(client, {
      sourceType: 'service_job',
      sourceId: jobId,
      status: 'completed',
    });

    const freshJob = (await r.serviceJobs.findById(jobId, client)) || completedRow;
    if (r.auditLogs && typeof r.auditLogs.logChange === 'function') {
      await r.auditLogs.logChange({
        entityType: 'service_job',
        entityId: jobId,
        action: isAdminManual ? 'JOB_MANUAL_OVERRIDE_COMPLETED' : 'JOB_COMPLETED',
        changedBy: actor,
        beforeState: { status: lockedJob.status, assignedStaffId: lockedJob.assigned_staff_id || null },
        afterState: {
          customerId: lockedJob.customer_id,
          status: 'completed',
          staffId: resolvedManualStaffUuid || lockedJob.assigned_staff_id || null,
          actualPerformerStaffId: resolvedManualStaffUuid || lockedJob.assigned_staff_id || null,
          overrideActor: isAdminManual ? actor : null,
          overrideReason: isAdminManual ? overrideReason : null,
          isManualOverride: isAdminManual,
          customerConfirmed: Boolean(payload.customerConfirmed),
          afterPhotosCount: afterPhotoUrls.length,
          notes: notes || null
        }
      }, client);
    }
    return freshJob;
  });

  const enrichedUpdatedJob = enrichJobForApi(hydratedJob);
  await rtSvc.broadcastAuthoritativeSpecialJobEvent('completed', {
    jobId,
    status: 'completed',
    clientMutationId: payload.clientMutationId,
    actor,
    isStaffAction: Boolean(isStaff)
  });

  if (isStaff && r.staffTracking && typeof r.staffTracking.recordActionLocationSafe === 'function') {
    await r.staffTracking.recordActionLocationSafe(staffId || existingJob.assigned_staff_id, payload, {
      triggerType: 'job_complete',
      clientEventId: payload.clientMutationId || jobId,
      logEvent: false,
    });
  }

  if (completeCaptureSession) {
    const evidenceSecurityService = deps.evidenceSecurityService || require('./evidenceSecurityService');
    await evidenceSecurityService.consumeCaptureSession(completeCaptureSession.id, null).catch(() => null);
  }

  return {
    success: true,
    job: enrichedUpdatedJob,
    afterPhotos: afterPhotoUrls,
    completedAt,
    message: isAdminManual ? 'Service job manually completed with override audit.' : 'Job completed successfully'
  };
}

async function verifySpecialJob(jobId, payload = {}, { actor = 'admin', scope = null, deps = {} } = {}) {
  const r = deps.repos || repos;
  const rtSvc = deps.realtimeEventService || realtimeEventService;

  const existing = jobId ? await r.serviceJobs.findById(jobId) : null;
  if (!existing) throw createHttpError('Job not found', 404, 'NOT_FOUND');
  assertRecordScope(scope, existing);
  if (existing.status !== 'completed') {
    throw createHttpError(`Cannot verify job in status '${existing.status}'`, 409, 'INVALID_STATE');
  }
  const job = await r.serviceJobs.verifyJob(jobId, { verifiedBy: actor, notes: payload.notes });
  if (r.auditLogs && typeof r.auditLogs.logChange === 'function') {
    await r.auditLogs.logChange({
      entityType: 'service_job',
      entityId: job.id,
      action: 'JOB_VERIFIED',
      changedBy: actor,
      afterState: { customerId: existing.customer_id, status: 'verified', notes: payload.notes || null }
    }).catch(() => null);
  }
  rtSvc.broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: 'verified', jobId: job.id, status: job.status });
  return { success: true, job };
}

async function reopenSpecialJob(jobId, payload = {}, { actor = 'admin', scope = null, deps = {} } = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const rtSvc = deps.realtimeEventService || realtimeEventService;

  const reopenReason = String(payload.reason || '').trim();
  if (!jobId || !reopenReason) {
    throw createHttpError('jobId and mandatory reopen reason are required.', 400, 'OVERRIDE_REASON_REQUIRED');
  }

  const updated = await database.withTransaction(async (client) => {
    const lockedJob = await r.serviceJobs.findByIdForUpdate(jobId, client);
    if (!lockedJob) throw createHttpError('Job not found', 404, 'NOT_FOUND');
    assertRecordScope(scope, lockedJob);
    if (!['completed', 'verified'].includes(lockedJob.status)) {
      throw createHttpError(`Only completed or verified jobs can be reopened (current: '${lockedJob.status}').`, 409, 'INVALID_STATE');
    }
    const updRes = await client.query(
      `UPDATE public.service_jobs
       SET status = 'scheduled',
           started_at = NULL,
           enrolled_at = NULL,
           before_photos = '[]'::jsonb,
           after_photos = '[]'::jsonb,
           checklist_results = NULL,
           completion_notes = NULL,
           start_gps_lat = NULL, start_gps_lng = NULL, start_gps_accuracy = NULL,
           start_gps_distance_meters = NULL, start_gps_verified = NULL,
           complete_gps_lat = NULL, complete_gps_lng = NULL, complete_gps_accuracy = NULL,
           complete_gps_distance_meters = NULL, complete_gps_verified = NULL,
           punch_location_status = NULL,
           completed_at = NULL,
           verified_at = NULL,
           verified_by = NULL,
           auto_verify_at = NULL,
           notes = COALESCE(NULLIF($2, ''), notes),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [jobId, `[REOPENED by ${actor}: ${reopenReason}]`]
    );
    if (lockedJob.booking_id && r.bookingConsumables && typeof r.bookingConsumables.restoreConsumedToReservedCredit === 'function') {
      await r.bookingConsumables.restoreConsumedToReservedCredit(lockedJob.booking_id, lockedJob.service_id, client);
    }
    if (lockedJob.entitlement_account_id) {
      const entRepo = getCanonicalEntitlementsRepo(database);
      const revEpoch = lockedJob.updated_at ? new Date(lockedJob.updated_at).getTime() : Date.now();
      await entRepo.applyEntitlementEvent({
        entitlementAccountId: lockedJob.entitlement_account_id,
        eventType: 'reverse',
        quantity: 1,
        referenceType: 'service_job',
        referenceId: jobId,
        workOccurrenceId: jobId,
        idempotencyKey: `reopen:job:${jobId}:${revEpoch}`,
        actor,
        reason: reopenReason,
        reverseToReserved: true,
        client
      });
    } else if (lockedJob.booking_id) {
      const entRepo = getCanonicalEntitlementsRepo(database);
      const revEpoch = lockedJob.updated_at ? new Date(lockedJob.updated_at).getTime() : Date.now();
      await entRepo.syncBookingEntitlementEvent({
        bookingId: lockedJob.booking_id,
        serviceId: lockedJob.service_id || null,
        eventType: 'reverse',
        quantity: 1,
        workOccurrenceId: jobId,
        idempotencyKey: `reopen:job:${jobId}:${revEpoch}`,
        actor,
        reason: reopenReason,
        reverseToReserved: true,
        client
      });
    }
    if (lockedJob.booking_id) {
      const completedAddons = await client.query(
        `SELECT id, addon_id FROM public.service_job_addons WHERE job_id = $1 AND status = 'completed'`,
        [jobId]
      );
      if (completedAddons.rows.length > 0) {
        const entRepo = getCanonicalEntitlementsRepo(database);
        const revEpoch = lockedJob.updated_at ? new Date(lockedJob.updated_at).getTime() : Date.now();
        for (const sja of completedAddons.rows) {
          await entRepo.syncBookingEntitlementEvent({
            bookingId: lockedJob.booking_id,
            addonId: sja.addon_id,
            eventType: 'reverse',
            quantity: 1,
            workOccurrenceId: jobId,
            idempotencyKey: `reopen:job-addon:${jobId}:${sja.addon_id}:${revEpoch}`,
            actor,
            reason: reopenReason,
            reverseToReserved: false,
            client
          });
          await client.query(
            `UPDATE public.service_job_addons SET status = 'pending', completed_by = NULL, completed_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
            [sja.id]
          );
        }
      }
    }
    if (r.auditLogs && typeof r.auditLogs.logChange === 'function') {
      await r.auditLogs.logChange({
        entityType: 'service_job',
        entityId: jobId,
        action: 'JOB_REOPENED',
        changedBy: actor,
        beforeState: { status: lockedJob.status, startedAt: lockedJob.started_at, completedAt: lockedJob.completed_at, verifiedAt: lockedJob.verified_at, beforePhotos: lockedJob.before_photos, afterPhotos: lockedJob.after_photos, checklistResults: lockedJob.checklist_results, startGps: {lat: lockedJob.start_gps_lat, lng: lockedJob.start_gps_lng, verified: lockedJob.start_gps_verified}, completionGps: {lat: lockedJob.complete_gps_lat, lng: lockedJob.complete_gps_lng, verified: lockedJob.complete_gps_verified} },
        afterState: { status: 'scheduled', reason: reopenReason, overrideActor: actor }
      }, client);
    }
    return (await r.serviceJobs.findById(jobId, client)) || updRes.rows[0];
  });

  const enrichedReopened = enrichJobForApi(updated);
  await rtSvc.broadcastAuthoritativeSpecialJobEvent('reopened', { jobId, status: 'scheduled', actor });
  return { success: true, job: enrichedReopened, message: 'Service job reopened and audited.' };
}

async function cancelSpecialJob(jobId, payload = {}, { actor = 'staff', isStaff = false, staffId = null, scope = null, deps = {} } = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const rtSvc = deps.realtimeEventService || realtimeEventService;

  if (!jobId) throw createHttpError('Job ID is required', 400, 'VALIDATION_ERROR');
  const existingJob = await r.serviceJobs.findById(jobId);
  if (!existingJob) throw createHttpError('Job not found', 404, 'NOT_FOUND');

  if (isStaff && String(existingJob.assigned_staff_id || existingJob.staffId || '') !== String(staffId || '')) {
    throw createHttpError('Forbidden: You are not assigned to this job', 403, 'STAFF_IDOR_FORBIDDEN');
  }
  if (!isStaff) {
    assertRecordScope(scope, existingJob);
  }

  const reason = String(payload.reason || payload.cancellationReason || '').trim();
  if (!reason) throw createHttpError('Cancellation reason is required', 400, 'VALIDATION_ERROR');
  if (['verified', 'cancelled'].includes(existingJob.status)) {
    throw createHttpError(`Cannot cancel job in status '${existingJob.status}'`, 409, 'INVALID_STATE');
  }

  const remarks = String(payload.remarks || payload.cancellationRemarks || '').trim();
  const settlementMode = String(payload.settlementMode || '').trim().toLowerCase();
  const settledAmount = payload.settledAmount !== undefined && payload.settledAmount !== null && payload.settledAmount !== ''
    ? Number(payload.settledAmount)
    : null;
  const cancelledAt = payload.cancelledAt || new Date().toISOString();
  const settlementSuffix = settlementMode === 'payment_denied'
    ? ` [PAYMENT DENIED${Number.isFinite(settledAmount) ? `: ₹${settledAmount}` : ''}]`
    : '';
  const combinedNote = (remarks ? `${reason} (${remarks})` : reason) + settlementSuffix;

  const cancelledJob = await database.withTransaction(async (client) => {
    const lockedBefore = await r.serviceJobs.findByIdForUpdate(jobId, client);
    if (!lockedBefore || ['verified', 'cancelled'].includes(lockedBefore.status)) {
      throw createHttpError(`Cannot cancel job in status '${lockedBefore?.status || existingJob.status}'`, 409, 'INVALID_STATE');
    }
    const jobRow = await r.serviceJobs.cancelJob(jobId, { notes: combinedNote }, client);
    if (!jobRow) throw createHttpError(`Cannot cancel job in status '${lockedBefore.status}'`, 409, 'INVALID_STATE');
    if (lockedBefore.slot_reservation_id) {
      await schedulingPolicyService.releaseSlotReservation(client, lockedBefore.slot_reservation_id);
    }
    await schedulingPolicyService.releaseStaffTimeReservation(client, {
      sourceType: 'service_job',
      sourceId: jobId,
      status: 'cancelled',
    });
    if (lockedBefore.entitlement_account_id) {
      if (['admin_exception_scheduled', 'admin_exception_completed'].includes(String(lockedBefore.entry_source || ''))) {
        // Exception jobs return credits strictly to expired_qty (NEVER active remaining_qty)
        const eaRes = await client.query(
          `SELECT * FROM public.entitlement_accounts WHERE id = $1 FOR UPDATE`,
          [lockedBefore.entitlement_account_id]
        );
        const ea = eaRes.rows[0];
        if (ea) {
          const isConsumed = Boolean(lockedBefore.entitlement_consumed) || lockedBefore.status === 'completed';
          const nextConsumed = isConsumed ? Math.max(0, Number(ea.consumed_qty || 0) - 1) : Number(ea.consumed_qty || 0);
          const nextReserved = !isConsumed ? Math.max(0, Number(ea.reserved_qty || 0) - 1) : Number(ea.reserved_qty || 0);
          const nextExpired = Number(ea.expired_qty || 0) + 1;
          const nextRemaining = Number(ea.purchased_qty || 0) + Number(ea.adjusted_qty || 0) - nextReserved - nextConsumed - nextExpired - Number(ea.refunded_qty || 0);
          if (nextRemaining >= 0) {
            await client.query(
              `UPDATE public.entitlement_accounts
               SET reserved_qty = $2, consumed_qty = $3, expired_qty = $4, remaining_qty = $5,
                   status = 'expired', updated_at = CURRENT_TIMESTAMP
               WHERE id = $1`,
              [ea.id, nextReserved, nextConsumed, nextExpired, nextRemaining]
            );
            await client.query(
              `INSERT INTO public.entitlement_ledger (
                 entitlement_account_id, entry_type, event_type, quantity, balance_after,
                 reference_type, reference_id, work_occurrence_id, idempotency_key, actor, reason,
                 exception_reason, entry_source, metadata
               ) VALUES ($1, 'reverse', 'reverse', 1, $2, 'service_job', $3::text, $3::uuid, $4, $5, $6, $6, $7, $8::jsonb)
               ON CONFLICT (idempotency_key) DO NOTHING`,
              [
                ea.id,
                nextRemaining,
                jobId,
                `exc-cancel-rev:${jobId}`,
                actor,
                reason,
                lockedBefore.entry_source,
                JSON.stringify({ returnedTo: 'expired', reversedFrom: isConsumed ? 'consumed' : 'reserved' }),
              ]
            );
          }
        }
      } else {
        const entRepo = getCanonicalEntitlementsRepo(database);
        const isConsumed = lockedBefore.status === 'completed';
        await entRepo.applyEntitlementEvent({
          entitlementAccountId: lockedBefore.entitlement_account_id,
          eventType: isConsumed ? 'reverse' : 'release',
          quantity: 1,
          referenceType: 'service_job',
          referenceId: jobId,
          workOccurrenceId: jobId,
          idempotencyKey: `${isConsumed ? 'reverse' : 'release'}:cancel:job:${jobId}`,
          actor,
          reason,
          reverseToReserved: false,
          client
        });
      }
    } else if (existingJob.booking_id) {
      await r.bookings.restoreRemainingCount(existingJob.booking_id, 1, client);
      if (r.bookingConsumables && typeof r.bookingConsumables.releaseReservedCredit === 'function') {
        await r.bookingConsumables.releaseReservedCredit(existingJob.booking_id, existingJob.service_id, client);
      }
      const entRepo = getCanonicalEntitlementsRepo(database);
      await entRepo.syncBookingEntitlementEvent({
        bookingId: existingJob.booking_id,
        serviceId: existingJob.service_id || null,
        eventType: 'release',
        quantity: 1,
        workOccurrenceId: jobId,
        idempotencyKey: `release:cancel:job:${jobId}`,
        actor,
        reason,
        client
      });
    }
    if (settlementMode === 'payment_denied' && existingJob.customer_id) {
      const istToday = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
      const amtTxt = Number.isFinite(settledAmount) ? `₹${settledAmount}` : 'unpaid';
      const denyTag = `[PAYMENT DENIED: ${amtTxt} on ${istToday} - ${reason}]`;
      await client.query(
        `UPDATE public.customers
         SET notes = CASE
           WHEN notes IS NULL OR BTRIM(notes) = '' THEN $2
           WHEN POSITION($2 IN notes) > 0 THEN notes
           ELSE notes || E'\n' || $2
         END,
         updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [existingJob.customer_id, denyTag]
      );
    }
    return jobRow;
  });

  if (r.auditLogs && r.auditLogs.logChange) {
    await r.auditLogs.logChange({
      user: actor,
      entityType: 'service_jobs',
      entityId: jobId,
      action: 'CANCEL',
      oldValues: { status: 'prior' },
      newValues: { status: 'cancelled', cancellation_reason: reason, cancellation_remarks: remarks }
    }).catch(() => null);
  }

  if (cancelledJob?.assigned_staff_id) rtSvc.emitStaffEvent?.({staffId:cancelledJob.assigned_staff_id,type:'STAFF_JOB_CANCELLED',data:{jobId}});
  await rtSvc.broadcastAuthoritativeSpecialJobEvent('cancelled', {
    jobId,
    status: 'cancelled',
    reason,
    actor,
    isStaffAction: Boolean(isStaff)
  });

  return {
    success: true,
    jobId,
    status: 'cancelled',
    cancellationReason: reason,
    cancellationRemarks: remarks,
    cancelledAt,
    job: cancelledJob,
    message: 'Job cancelled successfully'
  };
}

async function failServiceJob(jobId, payload = {}, { actor = 'staff', isStaff = false, staffId = null, scope = null, deps = {} } = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const rtSvc = deps.realtimeEventService || realtimeEventService;

  if (!jobId) throw createHttpError('Job ID is required', 400, 'VALIDATION_ERROR');
  const failNote = payload.failureReason || payload.reason || payload.failureRemarks || payload.remarks || 'Unable to complete';

  const updatedJob = await database.withTransaction(async (client) => {
    const locked = await r.serviceJobs.findByIdForUpdate(jobId, client);
    if (!locked) throw createHttpError('Job not found', 404, 'NOT_FOUND');
    if (isStaff && String(locked.assigned_staff_id || '') !== String(staffId || '')) {
      throw createHttpError('Forbidden: You are not assigned to this job', 403, 'STAFF_IDOR_FORBIDDEN');
    }
    if (!isStaff) {
      assertRecordScope(scope, locked);
    }

    const failPunchLoc = await computePunchLocationMetrics(payload, {
      locationId: locked.location_id,
      customerId: locked.customer_id
    });
    const cancelledRow = await r.serviceJobs.cancelJob(jobId, {
      notes: failNote,
      punchLocationStatus: failPunchLoc.punchStatus
    }, client);
    if (!cancelledRow) {
      throw createHttpError(`Cannot fail job in status '${locked.status}'`, 409, 'INVALID_STATE');
    }
    if (locked.slot_reservation_id) {
      await schedulingPolicyService.releaseSlotReservation(client, locked.slot_reservation_id);
    }
    await schedulingPolicyService.releaseStaffTimeReservation(client, {
      sourceType: 'service_job',
      sourceId: jobId,
      status: 'cancelled',
    });
    if (locked.entitlement_account_id) {
      const entRepo = getCanonicalEntitlementsRepo(database);
      const isConsumed = locked.status === 'completed';
      await entRepo.applyEntitlementEvent({
        entitlementAccountId: locked.entitlement_account_id,
        eventType: isConsumed ? 'reverse' : 'release',
        quantity: 1,
        referenceType: 'service_job',
        referenceId: jobId,
        workOccurrenceId: jobId,
        idempotencyKey: `${isConsumed ? 'reverse' : 'release'}:fail:job:${jobId}`,
        actor,
        reason: failNote,
        reverseToReserved: false,
        client
      });
    } else if (locked.booking_id) {
      await r.bookings.restoreRemainingCount(locked.booking_id, 1, client);
      if (r.bookingConsumables && typeof r.bookingConsumables.releaseReservedCredit === 'function') {
        await r.bookingConsumables.releaseReservedCredit(locked.booking_id, locked.service_id, client);
      }
      const entRepo = getCanonicalEntitlementsRepo(database);
      await entRepo.syncBookingEntitlementEvent({
        bookingId: locked.booking_id,
        serviceId: locked.service_id || null,
        eventType: 'release',
        quantity: 1,
        workOccurrenceId: jobId,
        idempotencyKey: `release:fail:job:${jobId}`,
        actor,
        reason: failNote,
        client
      });
    }
    if (r.auditLogs && typeof r.auditLogs.logChange === 'function') {
      await r.auditLogs.logChange({
        entityType: 'service_job',
        entityId: jobId,
        action: 'JOB_EXCEPTION_FAILED',
        changedBy: actor,
        beforeState: { customerId: locked.customer_id, status: locked.status, assignedStaffId: locked.assigned_staff_id, scheduledDate: locked.scheduled_date },
        afterState: {
          customerId: locked.customer_id,
          status: 'unable_to_complete',
          reason: payload.failureReason || payload.reason || failNote,
          remarks: payload.failureRemarks || payload.remarks || null
        }
      }, client);
    }
    return (await r.serviceJobs.findById(jobId, client)) || cancelledRow;
  });

  rtSvc.emitAdminNotification({
    category: 'work_exception',
    severity: 'high',
    title: 'Service job unable to complete',
    message: `Job marked unable to complete: ${failNote}`,
    targetRoles: ['superadmin', 'business_unit_admin', 'city_manager', 'supervisor'],
    dedupeKey: `job_failed:${jobId}`,
    entityType: 'service_job',
    entityId: jobId
  });
  if (updatedJob?.assigned_staff_id) {
    rtSvc.emitStaffEvent?.({
      staffId: updatedJob.assigned_staff_id,
      staffCode: updatedJob.assigned_staff_code || null,
      type: 'STAFF_JOB_CANCELLED',
      data: { jobId, reason: failNote },
    });
  }
  await rtSvc.broadcastAuthoritativeSpecialJobEvent('failed', {
    jobId,
    status: updatedJob.status,
    reason: failNote,
    actor,
    isStaffAction: Boolean(isStaff)
  });

  if (isStaff && r.staffTracking && typeof r.staffTracking.recordActionLocationSafe === 'function') {
    await r.staffTracking.recordActionLocationSafe(staffId || updatedJob.assigned_staff_id, payload, {
      triggerType: 'job_fail',
      clientEventId: payload.clientMutationId || jobId,
      logEvent: true,
      eventType: 'job_failed',
      severity: 'warning',
      title: 'Job marked unable to complete',
      details: failNote,
      jobId,
    });
  }

  return { success: true, job: updatedJob, message: 'Service marked unable to complete' };
}

const VALID_MISMATCH_TYPES = new Set([
  'different_vehicle',
  'vehicle_unavailable',
  'incorrect_address',
  'different_service_requested',
  'site_inaccessible',
  'outside_geofence',
  'cannot_perform_service',
  'other',
]);

async function reportMismatchException(jobId, payload = {}, { actor = 'staff', isStaff = false, staffId = null, scope = null, deps = {} } = {}) {
  const database = deps.db || db;
  const r = deps.repos || repos;
  const rtSvc = deps.realtimeEventService || realtimeEventService;
  const rawType = String(payload.exceptionType || payload.mismatchType || 'other').trim().toLowerCase();
  const exceptionType = VALID_MISMATCH_TYPES.has(rawType) ? rawType : 'other';
  const notes = String(payload.notes || payload.reason || '').trim();
  if (!notes) {
    throw createHttpError('Please describe the mismatch or operational issue.', 400, 'VALIDATION_ERROR');
  }

  return database.withTransaction(async (client) => {
    const jobRes = await client.query('SELECT * FROM public.service_jobs WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [jobId]);
    const job = jobRes.rows[0];
    if (!job) throw createHttpError('Service job not found.', 404, 'NOT_FOUND');
    if (isStaff && staffId && job.assigned_staff_id) {
      let effStaffUuid = /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(staffId)) ? staffId : null;
      if (!effStaffUuid && r.staff?.findByStaffCode) {
        const stf = await r.staff.findByStaffCode(staffId, client).catch(() => null);
        effStaffUuid = stf?.id || null;
      }
      if (effStaffUuid && String(job.assigned_staff_id) !== String(effStaffUuid)) {
        throw createHttpError('Forbidden: you are not assigned to this job.', 403, 'FORBIDDEN');
      }
    }
    if (!isStaff && scope && !scope.isSuperadmin) {
      const hydrated = await r.serviceJobs.findById(jobId, client).catch(() => job);
      assertRecordScope(scope, hydrated);
    }
    if (['verified', 'cancelled'].includes(job.status)) {
      throw createHttpError('Cannot report a mismatch on a verified or cancelled job.', 409, 'INVALID_STATE');
    }
    const upd = await client.query(
      `UPDATE public.service_jobs
       SET mismatch_exception_type = $2,
           mismatch_exception_notes = $3,
           mismatch_reported_at = CURRENT_TIMESTAMP,
           mismatch_reported_by = $4,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [jobId, exceptionType, notes.slice(0, 1000), actor]
    );
    await client.query(
      `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, after_state)
       VALUES ('service_job', $1, 'MISMATCH_EXCEPTION_REPORTED', $2, $3::jsonb)`,
      [jobId, actor, JSON.stringify({ exceptionType, notes: notes.slice(0, 500) })]
    ).catch(() => null);
    return upd.rows[0];
  }).then((updatedJob) => {
    if (typeof rtSvc.emitAdminNotification === 'function') {
      rtSvc.emitAdminNotification({
        category: 'job_exception',
        severity: 'warning',
        title: 'Job mismatch / site issue reported',
        message: `Staff reported "${exceptionType.replace(/_/g, ' ')}" on job ${String(jobId).slice(0, 8)} — review required before execution.`,
        targetRoles: ['superadmin', 'business_unit_admin', 'city_manager', 'supervisor'],
        dedupeKey: `job_mismatch:${jobId}:${exceptionType}`,
        entityType: 'service_job',
        entityId: jobId,
      });
    }
    rtSvc.broadcastAdminRealtimeEvent?.('SPECIAL_JOB_CHANGED', { action: 'mismatch_reported', jobId, exceptionType });
    return { success: true, job: updatedJob };
  });
}

module.exports = {
  createServiceJob,
  listSpecialJobs,
  assignSpecialJob,
  reassignSpecialJob,
  rescheduleServiceJob,
  enrollSpecialJob,
  startSpecialJob,
  uploadSpecialJobProofPhotos,
  completeSpecialJob,
  verifySpecialJob,
  reopenSpecialJob,
  cancelSpecialJob,
  failServiceJob,
  reportMismatchException
};
