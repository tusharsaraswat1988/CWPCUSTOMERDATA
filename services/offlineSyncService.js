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

  const results = [];
  for (const item of completions) {
    const mutationId = item.clientMutationId || item.mutationId || crypto.randomUUID();
    const completedAtDevice = item.completedAtDevice || new Date().toISOString();
    const istServiceDate = repos.dccDailyJobs.computeIstServiceDate(completedAtDevice);
    const isCarNotPresent = Boolean(item.carNotPresent || item.tag === 'car_not_present');
    const targetStatus = isCarNotPresent ? 'car_not_available' : (item.status === 'car_not_present' ? 'car_not_available' : (item.status || 'completed'));

    try {
      if (item.jobId) {
        const job = await repos.serviceJobs.findById(item.jobId);
        if (!job) throw new Error(`Job '${item.jobId}' not found.`);
        if (String(job.assigned_staff_id || '') !== String(staff.id)) {
          throw new Error(`Unauthorized: Job ${item.jobId} is not assigned to this staff member.`);
        }
        const completed = await repos.serviceJobs.completeJob(item.jobId, {
          afterPhotos: item.photoUrl ? [item.photoUrl] : [],
          notes: item.notes || null,
          completedAt: completedAtDevice
        });
        results.push({
          status: 'synced',
          mutationId,
          jobId: item.jobId,
          job: completed,
          serviceDate: istServiceDate,
          idempotent: false
        });
        continue;
      }

      const vehicleId = item.vehicleId;
      if (!vehicleId) {
        throw new Error('Either vehicleId or jobId is required for sync.');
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
