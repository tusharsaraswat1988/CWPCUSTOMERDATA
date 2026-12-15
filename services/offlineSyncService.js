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

async function processCompletionBatch({ staffCodeOrId, completions = [], clientIp = null }) {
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
      if (item.photoBase64 || item.photoData || item.photoFile) {
        const photoCheck = mediaSecurityService.validateUploadPayload(
          item.photoData || item.photoFile || { base64: item.photoBase64, mimeType: item.mimeType || 'image/jpeg' },
          { allowPdf: false }
        );
        if (!photoCheck.valid) {
          throw new Error(photoCheck.error);
        }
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
          const completed = await repos.serviceJobs.completeJob(item.jobId, {
            afterPhotos: item.photoUrl ? [item.photoUrl] : [],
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
                completedAt: completedAtDevice
              }
            }, client);
          }
          return { job: completed, idempotent: false };
        };

        const outcome = (typeof db.isConfigured === 'function' && db.isConfigured() && typeof db.withTransaction === 'function')
          ? await db.withTransaction((client) => executeJobCompletion(client))
          : await executeJobCompletion(null);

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
        photoUrl: item.photoUrl || null,
        clientMutationId: mutationId,
        notes: item.notes || null,
        completedAt: completedAtDevice
      });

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
