/**
 * =========================================================================
 * CWP DATA APP - OFFLINE SYNCHRONIZATION SERVICE (BRD v1.0)
 * Resilient, idempotent field sync using dcc_daily_jobs and service_jobs.
 * =========================================================================
 */

'use strict';

const crypto = require('crypto');
const db = require('../db/index');
const repos = require('../db/repositories/index');
const staffCapabilityService = require('./staffCapabilityService');
const mediaSecurityService = require('./mediaSecurityService');

async function processCompletionBatch({ staffCodeOrId, completions = [], clientIp = null, uploadPhotoFn = null }) {
  if (!Array.isArray(completions) || completions.length === 0) {
    return { success: true, processed: 0, syncedCount: 0, results: [] };
  }

  let staff = null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(staffCodeOrId || ''))) {
    staff = await repos.staff.findById(staffCodeOrId);
  } else {
    staff = await repos.staff.findByStaffCode(staffCodeOrId);
  }

  if (!staff) {
    throw new Error(`Staff member '${staffCodeOrId}' not found.`);
  }
  if (!staffCapabilityService.isStaffActiveRecord(staff)) {
    throw new Error('Unauthorized: Staff account is inactive.');
  }

  const results = [];
  for (const item of completions) {
    const mutationId = item.clientMutationId || item.mutationId || crypto.randomUUID();
    const completedAtDevice = item.completedAtDevice || new Date().toISOString();
    const istServiceDate = repos.dccDailyJobs.computeIstServiceDate(completedAtDevice);
    const isCarNotPresent = Boolean(item.carNotPresent || item.tag === 'car_not_present');
    const targetStatus = isCarNotPresent ? 'car_not_available' : (item.status === 'car_not_present' ? 'car_not_available' : (item.status || 'completed'));

    try {
      const uploadedPhotoUrls = [];
      const acceptedEvidenceChecks = [];
      // Security: Never trust client-supplied external photo URLs on staff sync.
      const hasRawExternalUrl = Boolean(
        (typeof item.photoUrl === 'string' && /^(https?:\/\/|\/uploads\/)/i.test(item.photoUrl.trim())) ||
        (Array.isArray(item.afterPhotoUrls) && item.afterPhotoUrls.some((u) => typeof u === 'string' && /^(https?:\/\/|\/uploads\/)/i.test(u.trim())))
      );
      if (hasRawExternalUrl) {
        throw new Error('Arbitrary external photo URLs are not permitted. Capture a live photo inside the app.');
      }

      const rawPhotoObjects = [];
      if (Array.isArray(item.photos) && item.photos.length > 0) {
        for (const p of item.photos.slice(0, 2)) {
          if (typeof p === 'string') {
            if (/^(https?:\/\/|\/uploads\/)/i.test(p.trim())) {
              throw new Error('Arbitrary external photo URLs are not permitted.');
            } else if (p.trim()) {
              rawPhotoObjects.push({ base64: p });
            }
          } else if (p && typeof p === 'object' && p.base64) {
            rawPhotoObjects.push(p);
          }
        }
      } else if (item.photoData || item.photoFile || item.photoBase64) {
        rawPhotoObjects.push(
          item.photoData ||
          item.photoFile ||
          { base64: item.photoBase64, mimeType: item.mimeType || 'image/jpeg' }
        );
      }

      const evidenceSecurityService = require('./evidenceSecurityService');
      for (const pObj of rawPhotoObjects) {
        const photoCheck = mediaSecurityService.validateUploadPayload(pObj, { allowPdf: false });
        if (!photoCheck.valid) {
          throw new Error(photoCheck.error);
        }
        const serverAnalysis = await evidenceSecurityService.inspectEvidenceImageAsync(photoCheck, { requireMinDimensions: true });
        const dupCheck = await evidenceSecurityService.detectDuplicates({
          sha256Hash: serverAnalysis.strippedSha256,
          perceptualHash: serverAnalysis.serverPerceptualHash,
          businessUnitId: staff.business_unit_id || null,
          targetType: item.jobId ? 'service_job' : 'dcc_job',
          targetId: item.jobId || item.vehicleId,
          staffId: staff.id,
        }).catch(() => ({ isExactDuplicate: false, isNearDuplicate: false, flags: [] }));
        if (dupCheck.isExactDuplicate) {
          throw new Error('Duplicate photograph detected. Please capture a fresh live photo.');
        }
        if (typeof uploadPhotoFn === 'function') {
          const uploadedUrl = await uploadPhotoFn({
            base64: photoCheck.dataUri,
            mimeType: photoCheck.mimeType
          });
          if (!uploadedUrl) {
            throw new Error('Photo upload failed: storage did not return a valid URL.');
          }
          uploadedPhotoUrls.push(uploadedUrl);
          acceptedEvidenceChecks.push({ photoCheck, serverAnalysis, dupCheck, url: uploadedUrl });
        }
      }

      if (item.requirePhoto && uploadedPhotoUrls.length === 0) {
        throw new Error('Photo proof is strictly required before completing this job.');
      }

      if (item.jobId) {
        const executeJobCompletion = async (client = null) => {
          const job = (client && typeof repos.serviceJobs.findByIdForUpdate === 'function')
            ? await repos.serviceJobs.findByIdForUpdate(item.jobId, client)
            : await repos.serviceJobs.findById(item.jobId, client);
          if (!job) throw new Error(`Job '${item.jobId}' not found.`);
          if (String(job.assigned_staff_id || '') !== String(staff.id)) {
            throw new Error(`Forbidden: Job ${item.jobId} is not assigned to this staff member.`);
          }
          if (!staffCapabilityService.hasServiceCapability(staff, job.service_category)) {
            throw new Error(`Forbidden: Staff lacks required capability '${job.service_category}' for this job.`);
          }
          const curStatus = String(job.status || '').toLowerCase();
          if (curStatus === 'completed' || curStatus === 'verified') {
            return { job, idempotent: true };
          }
          if (curStatus !== 'in_progress') {
            throw new Error(`Invalid state: Job '${item.jobId}' must be in_progress to complete (current: '${job.status}').`);
          }
          const existingAfterPhotos = Array.isArray(job.after_photos) ? job.after_photos.filter(Boolean) : [];
          const finalAfterPhotos = [...new Set([...existingAfterPhotos, ...uploadedPhotoUrls])].slice(0, 2);
          const jobCat = String(job.service_category || '').trim().toLowerCase();
          if ((jobCat === 'car_wash' || jobCat === 'car_washing') && finalAfterPhotos.length < 1) {
            throw new Error('At least one after-service photo is required to complete the job.');
          }
          const completed = await repos.serviceJobs.completeJob(item.jobId, {
            afterPhotos: finalAfterPhotos,
            notes: item.notes || null,
            completedAt: completedAtDevice
          }, client);
          if (!completed) {
            throw new Error(`Job '${item.jobId}' could not be completed (invalid state).`);
          }
          if (job.booking_id && repos.bookingConsumables && typeof repos.bookingConsumables.consumeReservedCredit === 'function') {
            await repos.bookingConsumables.consumeReservedCredit(job.booking_id, job.service_id, completedAtDevice, client);
          }
          if (client && repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
            await repos.auditLogs.logChange({
              entityType: 'service_job',
              entityId: item.jobId,
              action: 'OFFLINE_JOB_COMPLETED',
              changedBy: staff.staff_code || staff.name || staff.id,
              afterState: {
                customerId: job.customer_id || null,
                status: 'completed',
                mutationId,
                afterPhotosCount: finalAfterPhotos.length,
                completedAt: completedAtDevice
              }
            }, client);
          }
          return { job: completed, idempotent: false };
        };

        const outcome = (typeof db.isConfigured === 'function' && db.isConfigured() && typeof db.withTransaction === 'function')
          ? await db.withTransaction((client) => executeJobCompletion(client))
          : await executeJobCompletion(null);

        if (!outcome.idempotent && repos.staffTracking && typeof repos.staffTracking.recordActionLocationSafe === 'function') {
          await repos.staffTracking.recordActionLocationSafe(staff.id, item, {
            triggerType: 'offline_job_complete',
            clientEventId: mutationId,
          });
        }

        results.push({
          status: 'synced',
          mutationId,
          jobId: item.jobId,
          logId: outcome.job.id || item.jobId,
          job: outcome.job,
          serviceDate: istServiceDate,
          idempotent: Boolean(outcome.idempotent)
        });
        continue;
      }

      const vehicleId = item.vehicleId;
      if (!vehicleId) {
        throw new Error('Either vehicleId or jobId is required for sync.');
      }

      if (!staffCapabilityService.isDccEligible(staff)) {
        throw new Error('Forbidden: Staff is not eligible for Daily Car Cleaning (DCC).');
      }

      const existingByMut = await repos.dccDailyJobs.findByClientMutationId(mutationId);
      if (existingByMut) {
        results.push({
          status: 'synced',
          mutationId,
          logId: existingByMut.id,
          job: existingByMut,
          serviceDate: istServiceDate,
          idempotent: true
        });
        continue;
      }

      const veh = await repos.vehicles.findById(vehicleId);
      if (!veh) throw new Error(`Vehicle '${vehicleId}' not found.`);

      const stop = await repos.routes.findActiveStopByVehicleId(vehicleId);
      const existingDaily = await repos.dccDailyJobs.findByDateAndVehicle(istServiceDate, veh.id);
      let authorizedDcc = false;
      if (existingDaily && String(existingDaily.assigned_staff_id || '') === String(staff.id)) {
        authorizedDcc = true;
      } else if (stop) {
        const routeOwnerId = stop.staff_id || stop.assigned_staff_id || null;
        if (String(routeOwnerId || '') === String(staff.id)) {
          authorizedDcc = true;
        } else if (repos.routes.findActiveTempAssignments) {
          const covers = await repos.routes.findActiveTempAssignments({ routeId: stop.route_id, istDate: istServiceDate });
          if (Array.isArray(covers) && covers.some(c => String(c.cover_staff_id || '') === String(staff.id))) {
            authorizedDcc = true;
          }
        }
      }
      if (!authorizedDcc) {
        throw new Error(`Forbidden: Vehicle ${vehicleId} is not assigned to your route or daily jobs.`);
      }

      const outcome = await repos.dccDailyJobs.punchDccJob({
        jobDate: istServiceDate,
        bookingId: stop ? stop.booking_id : null,
        routeId: stop ? stop.route_id : null,
        routeStopId: stop ? stop.id : null,
        vehicleId: veh.id,
        customerId: veh.customer_id,
        locationId: veh.location_id,
        assignedStaffId: staff.id,
        actualStaffId: staff.id,
        status: targetStatus,
        photoUrl: uploadedPhotoUrls[0] || item.photoUrl || null,
        clientMutationId: mutationId,
        notes: item.notes || null,
        completedAt: completedAtDevice
      });

      if (!outcome.idempotent && repos.staffTracking && typeof repos.staffTracking.recordActionLocationSafe === 'function') {
        await repos.staffTracking.recordActionLocationSafe(staff.id, item, {
          triggerType: isCarNotPresent ? 'offline_dcc_unavail' : 'offline_dcc_complete',
          clientEventId: mutationId,
        });
      }

      results.push({
        status: 'synced',
        mutationId,
        logId: outcome.job?.id,
        job: outcome.job,
        serviceDate: istServiceDate,
        idempotent: Boolean(outcome.idempotent)
      });
    } catch (err) {
      results.push({
        status: 'error',
        mutationId,
        error: err.message
      });
    }
  }

  const syncedCount = results.filter(r => r.status === 'synced').length;
  return {
    success: true,
    processed: results.length,
    syncedCount,
    results
  };
}

module.exports = {
  processCompletionBatch
};
