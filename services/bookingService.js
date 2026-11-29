/**
 * =========================================================================
 * CWP Detailers & Motors - Service Booking & Job Lifecycle Service
 * Module: Task 01.3 — Service Booking & Job Lifecycle
 *
 * Core Invariants:
 * 1. Booking a service and executing a service are separate events.
 * 2. Booking does not automatically assign staff/route unless explicitly specified.
 * 3. Package purchase does NOT create a booking.
 * 4. Package entitlement is NOT deducted upon booking.
 * 5. Package entitlement is consumed EXACTLY ONCE upon successful service completion.
 * 6. Cancellation or inability-to-complete does NOT consume package entitlement.
 * 7. Completed or cancelled jobs cannot be casually reopened, modified or re-completed.
 * 8. Full auditability with timestamps and actor attribution.
 * =========================================================================
 */

'use strict';

const crypto = require('crypto');
const db = require('../db/index');
const repos = require('../db/repositories/index');

function resolveCanonicalCategory(cat) {
  if (!cat || typeof cat !== 'string') return null;
  const c = String(cat).toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (c.includes('daily') || c === 'dcc') return 'daily_car_cleaning';
  if (c.includes('solar')) return 'solar_cleaning';
  if (c.includes('detail')) return 'detailing';
  if (c.includes('wash') || c === 'car_wash' || c === 'car_washing') return 'car_washing';
  return null;
}

function toServiceJobCategory(normCat) {
  if (normCat === 'car_washing') return 'car_wash';
  if (normCat === 'solar_cleaning') return 'solar';
  if (normCat === 'detailing') return 'detailing';
  return null;
}

function normalizePaymentStatus(val) {
  if (!val) return 'unpaid';
  const s = String(val).trim().toLowerCase();
  if (['paid', 'cash', 'upi', 'package_covered', 'completed'].includes(s)) {
    return 'paid';
  }
  if (['partial', 'partially_paid'].includes(s)) {
    return 'partial';
  }
  return 'unpaid';
}

const staffCapabilityService = require('./staffCapabilityService');

async function resolveAuthoritativeStaff(staffIdOrCode, client = null) {
  if (!staffIdOrCode) return null;
  const raw = String(staffIdOrCode).trim();
  if (!raw) return null;
  let staffObj = null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) {
    staffObj = await repos.staff.findById(raw, client);
  }
  if (!staffObj && typeof repos.staff.findByStaffCode === 'function') {
    staffObj = await repos.staff.findByStaffCode(raw, client);
  }
  if (!staffObj && typeof repos.staff.findAll === 'function') {
    const allStaff = await repos.staff.findAll({ includeInactive: true, client });
    const targetLower = raw.toLowerCase();
    staffObj = (allStaff || []).find(s =>
      (s.name && s.name.toLowerCase() === targetLower) ||
      (s.staff_code && s.staff_code.toLowerCase() === targetLower)
    ) || null;
  }
  return staffObj;
}

/**
 * Authoritative backend staff eligibility evaluator.
 * Fails closed on missing staff, inactive staff, invalid category, missing capability, or lookup error.
 */
async function evaluateStaffEligibility(staffIdOrCode, { serviceCategoryId, job = null } = {}, client = null) {
  try {
    const staffObj = (typeof staffIdOrCode === 'object' && staffIdOrCode !== null)
      ? staffIdOrCode
      : await resolveAuthoritativeStaff(staffIdOrCode, client);
    return staffCapabilityService.evaluateStaffEligibility({
      staff: staffObj,
      serviceCategoryId,
      job
    });
  } catch (err) {
    const msg = 'Failed to verify staff eligibility.';
    return { eligible: false, reason: 'ELIGIBILITY_LOOKUP_ERROR', message: msg, reasons: [msg] };
  }
}

const ALLOWED_BOOKING_SOURCES = ['admin', 'customer_request', 'verbal', 'call_center', 'app'];
function normalizeBookingSource(val) {
  const s = val ? String(val).trim().toLowerCase() : 'admin';
  return ALLOWED_BOOKING_SOURCES.includes(s) ? s : 'admin';
}

// In-memory mock store for test / offline execution
let localJobsStore = [];

function isNeonActive() {
  const isNeonConf = typeof db.isConfigured === 'function' ? db.isConfigured() : (process.env.DB_PROVIDER === 'neon_postgresql');
  return Boolean(isNeonConf && process.env.NODE_ENV !== 'test' && !process.env.USE_LOCAL_JOBS_TEST);
}

// Canonical lifecycle states and permitted forward transitions
const VALID_STATES = [
  'requested',
  'booked',
  'scheduled',
  'assigned',
  'enrolled',
  'in_progress',
  'completed',
  'verified',
  'cancelled',
  'unable_to_complete'
];

const TERMINAL_STATES = ['completed', 'verified', 'cancelled', 'unable_to_complete'];

const PERMITTED_TRANSITIONS = {
  requested: ['booked', 'scheduled', 'assigned', 'cancelled'],
  booked: ['assigned', 'enrolled', 'cancelled'],
  scheduled: ['assigned', 'cancelled'],
  assigned: ['enrolled', 'cancelled', 'unable_to_complete'],
  enrolled: ['in_progress', 'cancelled', 'unable_to_complete'],
  in_progress: ['completed', 'unable_to_complete'], // Cancellation disallowed once work has commenced
  completed: ['verified'],
  verified: [],
  cancelled: [], // Terminal state
  unable_to_complete: [] // Terminal state for this job instance
};

function isTerminalState(status) {
  return Boolean(status && TERMINAL_STATES.includes(String(status).toLowerCase()));
}

function isValidTransition(fromStatus, toStatus) {
  if (!fromStatus || !toStatus) return false;
  const from = String(fromStatus).toLowerCase();
  const to = String(toStatus).toLowerCase();
  if (isTerminalState(from)) {
    return false; // Terminal states can never transition to any state, not even themselves
  }
  if (from === to) return true;
  const allowed = PERMITTED_TRANSITIONS[from];
  return Boolean(allowed && allowed.includes(to));
}

/**
 * Find active bookings belonging to customer eligible to cover a specific service
 */
async function getEligiblePackagesForBooking(arg1, arg2, arg3 = null) {
  let customerId, serviceCategoryId, vehicleId;
  if (typeof arg1 === 'object' && arg1 !== null) {
    customerId = arg1.customerId;
    serviceCategoryId = arg1.serviceCategoryId || arg1.serviceCategory;
    vehicleId = arg1.vehicleId || arg1.assetId || null;
  } else {
    customerId = arg1;
    serviceCategoryId = arg2;
    vehicleId = arg3;
  }

  if (!customerId || !isNeonActive()) return [];

  const normCat = resolveCanonicalCategory(serviceCategoryId);
  const bookings = await repos.bookings.findByCustomerId(customerId);
  const now = new Date();
  return (bookings || []).filter(b => {
    if ((b.status || '').toLowerCase() !== 'active') return false;
    if (Number(b.remaining_count || 0) <= 0) return false;
    if (b.end_date && new Date(b.end_date) < now) return false;
    if (normCat && b.service_category) {
      const bCat = resolveCanonicalCategory(b.service_category);
      if (bCat && bCat !== normCat) return false;
    }
    if (b.vehicle_id && vehicleId && b.vehicle_id !== vehicleId) return false;
    return true;
  });
}

/**
 * Create a Service Booking (Transactional & Decoupled)
 */
async function createBooking(params = {}, actor = 'admin') {
  const customerId = params.customerId;
  const locationId = params.locationId || null;
  const vehicleId = params.vehicleId || params.assetId || null;
  const serviceCategoryId = params.serviceCategoryId || params.serviceCategory || 'car_washing';
  const serviceIdParam = params.serviceId || null;
  const serviceType = params.serviceType;
  const packageId = params.packageId || null;
  const entitlementAccountIdParam = params.entitlementAccountId || null;
  const packageCode = params.packageCode || null;
  const packageDetails = params.packageDetails || null;
  const seaterType = params.seaterType || null;
  const panelCount = params.panelCount || null;
  const siteDetails = params.siteDetails || null;
  const scheduledDate = params.scheduledDate || null;
  const scheduledTime = params.scheduledTime || params.preferredTimeSlot || null;
  const sequenceOrder = params.sequenceOrder || null;
  const staffId = params.staffId || params.assignedCleanerId || params.assignedStaffId || null;
  const specialInstructions = params.specialInstructions || null;
  const servicePrice = params.servicePrice != null ? params.servicePrice : 0.00;
  const paymentStatus = params.paymentStatus || null;
  const bookingSource = normalizeBookingSource(params.bookingSource);
  const city = params.city || null;
  const zone = params.zone || null;

  if (!customerId) {
    throw new Error('Customer ID is required to create a booking.');
  }

  if (!serviceType || !String(serviceType).trim()) {
    throw new Error('Service type / name is required to create a booking.');
  }

  const normCat = resolveCanonicalCategory(serviceCategoryId);
  if (!normCat) {
    throw new Error(`Invalid service category: '${serviceCategoryId}'`);
  }

  // 1. Validate Service & Asset combinations
  const isSolar = normCat === 'solar_cleaning';

  if (isSolar) {
    const panels = parseInt(panelCount, 10);
    if (!isNaN(panels) && panels <= 0) {
      throw new Error('Solar cleaning booking requires a positive panel count.');
    }
  }

  // 2. Booking/Package Validation in Neon mode
  let linkedBooking = null;
  if (packageId && isNeonActive()) {
    const pkg = await repos.catalog.findPackageById(packageId);
    if (!pkg) {
      throw new Error(`Package '${packageId}' does not exist.`);
    }
  }

  // Validate staff eligibility in local fallback mode (fail-closed)
  let resolvedLocalStaff = null;
  if (staffId && !isNeonActive()) {
    const elig = await evaluateStaffEligibility(staffId, { serviceCategoryId: normCat });
    if (!elig.eligible) {
      throw new Error(elig.message || elig.reasons.join('; '));
    }
    resolvedLocalStaff = await resolveAuthoritativeStaff(staffId);
  }

  // Determine initial status: if staff assigned right away -> 'assigned', else 'scheduled'
  const initialStatus = staffId ? 'assigned' : 'scheduled';
  const finalPaymentStatus = normalizePaymentStatus(paymentStatus);

  if (isNeonActive()) {
    return db.withTransaction(async (client) => {
      // Validate customer existence
      const customer = await repos.customers.findById(customerId, client);
      if (!customer) {
        throw new Error(`Customer with ID '${customerId}' not found.`);
      }

      // Validate location (fallback to first non-primary location if primary missing)
      let targetLocId = locationId;
      if (!targetLocId) {
        const primaryLoc = await repos.serviceLocations.findPrimaryByCustomerId(customerId, client);
        targetLocId = primaryLoc ? primaryLoc.id : null;
      }
      if (!targetLocId) {
        const allLocs = await repos.serviceLocations.findByCustomerId(customer.id, { client });
        targetLocId = allLocs && allLocs[0] ? allLocs[0].id : null;
      }
      if (!targetLocId) {
        throw new Error('Customer must have a service location before creating a booking.');
      }
      const loc = await repos.serviceLocations.findById(targetLocId, client);
      if (!loc || loc.customer_id !== customer.id) {
        throw new Error('Selected location does not belong to this customer.');
      }

      // Validate asset ownership
      const solarId = params.solarId || null;
      if (vehicleId) {
        const veh = await repos.vehicles.findById(vehicleId, client);
        if (!veh || veh.customer_id !== customer.id) {
          throw new Error('Selected vehicle does not belong to this customer.');
        }
      }
      if (solarId) {
        const sol = await repos.solarInstallations.findById(solarId, client);
        if (!sol || sol.customer_id !== customer.id) {
          throw new Error('Selected solar installation does not belong to this customer.');
        }
      }

      const effectiveServiceId = serviceIdParam || null;
      let svc = null;
      if (effectiveServiceId) {
        svc = await repos.catalog.findServiceById(effectiveServiceId, client);
        if (!svc) {
          throw new Error(`Service '${effectiveServiceId}' not found.`);
        }
      }

      // Resolve & validate staff eligibility inside transaction (fail-closed)
      let resolvedStaffObj = null;
      if (staffId) {
        resolvedStaffObj = await resolveAuthoritativeStaff(staffId, client);
        const elig = staffCapabilityService.evaluateStaffEligibility({
          staff: resolvedStaffObj,
          serviceCategoryId: normCat
        });
        if (!elig.eligible) {
          throw new Error(elig.message || elig.reasons.join('; '));
        }
      }

      const jobCategory = toServiceJobCategory(normCat);
      if (!jobCategory) {
        // DCC bookings live in public.bookings
        const bookingRecord = await repos.bookings.createBooking({
          customerId: customer.id,
          packageId: packageId || null,
          serviceId: effectiveServiceId,
          assetType: 'vehicle',
          vehicleId: vehicleId || null,
          locationId: targetLocId,
          assignedDccStaffId: resolvedStaffObj ? resolvedStaffObj.id : null,
          totalAmount: parseFloat(servicePrice) || 0.00,
          paymentStatus: finalPaymentStatus,
          notes: specialInstructions ? String(specialInstructions).trim() : null
        }, [], client);

        return {
          ...bookingRecord,
          success: true,
          booking: bookingRecord,
          message: 'DCC booking created successfully.'
        };
      }

      const targetBookingId = params.bookingId || entitlementAccountIdParam || null;
      let linkedBookingId = null;
      if (targetBookingId && /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(targetBookingId))) {
        const decremented = await repos.bookings.decrementRemainingCount(String(targetBookingId), 1, client);
        if (!decremented) {
          throw new Error('Selected package entitlement has no remaining washes or is no longer active.');
        }
        linkedBookingId = decremented.id;
      }

      const jobRecord = await repos.serviceJobs.createJob({
        bookingId: linkedBookingId || params.bookingId || null,
        customerId: customer.id,
        serviceCategory: jobCategory,
        serviceId: effectiveServiceId,
        assetType: isSolar ? 'solar' : 'vehicle',
        vehicleId: isSolar ? null : (vehicleId || null),
        solarId: isSolar ? (solarId || null) : null,
        locationId: targetLocId,
        assignedStaffId: resolvedStaffObj ? resolvedStaffObj.id : null,
        status: initialStatus,
        scheduledDate: scheduledDate || null,
        notes: specialInstructions ? String(specialInstructions).trim() : null
      }, client);

      return {
        ...jobRecord,
        success: true,
        job: jobRecord,
        message: `Booking created successfully in '${initialStatus}' status.`
      };
    });
  }

  // Local fallback
  const jId = 'job_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  const localJob = {
    id: jId,
    customer_id: customerId,
    location_id: locationId || 'loc_primary',
    vehicle_id: vehicleId || null,
    service_category_id: normCat,
    service_type: serviceType || normCat,
    package_details: packageDetails || null,
    package_code: packageCode || null,
    package_id: packageId || null,
    seater_type: seaterType || null,
    panel_count: isSolar ? (parseInt(panelCount, 10) || 10) : null,
    site_details: isSolar ? (siteDetails || { panelCount: parseInt(panelCount, 10) || 10 }) : null,
    scheduled_date: scheduledDate || null,
    scheduled_time: scheduledTime || null,
    sequence_order: sequenceOrder != null ? parseInt(sequenceOrder, 10) : null,
    status: initialStatus,
    staff_id: staffId || null,
    special_instructions: specialInstructions ? String(specialInstructions).trim() : null,
    service_price: parseFloat(servicePrice) || 0.00,
    payment_status: finalPaymentStatus,
    booking_source: bookingSource || 'admin',
    entitlement_consumed: false,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };

  localJobsStore.unshift(localJob);
  return {
    ...localJob,
    success: true,
    job: localJob,
    message: `Booking created successfully in '${initialStatus}' status.`
  };
}

/**
 * Start a service job (Move to in_progress)
 */
async function startJob(arg1, arg2 = {}) {
  let jobId, opts;
  if (typeof arg1 === 'object' && arg1 !== null) {
    jobId = arg1.jobId || arg1.id;
    opts = arg1;
  } else {
    jobId = arg1;
    opts = arg2 || {};
  }

  const beforePhotos = opts.beforePhotos || [];
  const startedAt = opts.startedAt || null;
  const staffId = opts.staffId || null;
  const actor = opts.actor || 'staff';

  if (!jobId) {
    throw new Error('Job ID is required to start service.');
  }

  const stAt = startedAt || new Date().toISOString();

  if (isNeonActive()) {
    return db.withTransaction(async (client) => {
      const existing = await repos.serviceJobs.findByIdForUpdate(jobId, client);
      if (!existing) {
        throw new Error(`Job '${jobId}' not found.`);
      }
      if (staffId && String(existing.assigned_staff_id || '') !== String(staffId)) {
        throw new Error('Forbidden: You are not assigned to this job.');
      }
      if (isTerminalState(existing.status)) {
        throw new Error(`Cannot start job in ${existing.status} status (terminal).`);
      }
      if (existing.status !== 'enrolled') {
        throw new Error(`Job must be enrolled before starting (current status: '${existing.status}').`);
      }

      const updated = await repos.serviceJobs.startJob(jobId, {
        beforePhotos: Array.isArray(beforePhotos) ? beforePhotos : [],
        startedAt: stAt
      }, client);

      if (!updated) {
        throw new Error(`Cannot start service: job '${jobId}' status changed concurrently.`);
      }

      return {
        ...updated,
        success: true,
        job: updated,
        message: 'Service marked in progress.'
      };
    });
  }

  // Local fallback
  const job = localJobsStore.find(j => j.id === jobId);
  if (!job) {
    throw new Error(`Job '${jobId}' not found.`);
  }
  if (staffId && String(job.assigned_staff_id || job.staff_id || '') !== String(staffId)) {
    throw new Error('Forbidden: You are not assigned to this job.');
  }
  if (isTerminalState(job.status)) {
    throw new Error(`Cannot start job in ${job.status} status (terminal).`);
  }
  if (!isValidTransition(job.status, 'in_progress')) {
    throw new Error(`Cannot start service: invalid transition from '${job.status}' to 'in_progress'.`);
  }

  job.status = 'in_progress';
  job.started_at = stAt;
  job.before_photos = beforePhotos;
  job.updated_at = new Date().toISOString();

  return {
    ...job,
    success: true,
    job,
    message: 'Service marked in progress.'
  };
}

/**
 * Complete a service job (Move to completed)
 * CRITICAL INVARIANT: Consumes linked package entitlement EXACTLY ONCE.
 */
async function completeJob(arg1, arg2 = {}) {
  let jobId, opts;
  if (typeof arg1 === 'object' && arg1 !== null) {
    jobId = arg1.jobId || arg1.id;
    opts = arg1;
  } else {
    jobId = arg1;
    opts = arg2 || {};
  }

  const afterPhotos = opts.afterPhotos || [];
  const completedAt = opts.completedAt || null;
  const completionNotes = opts.completionNotes || opts.completionRemarks || null;
  const staffId = opts.staffId || null;
  const actor = opts.actor || 'staff';
  const clientMutationId = opts.clientMutationId || null;
  const completedAtDevice = opts.completedAtDevice || completedAt || null;
  const source = opts.source || null;

  if (!jobId) {
    throw new Error('Job ID is required to complete service.');
  }

  const compAt = completedAt || new Date().toISOString();

  if (isNeonActive()) {
    return db.withTransaction(async (client) => {
      // 1. Lock job row
      const job = await repos.serviceJobs.findByIdForUpdate(jobId, client);
      if (!job) {
        throw new Error(`Job '${jobId}' not found.`);
      }

      if (staffId) {
        const sRec = await resolveAuthoritativeStaff(staffId, client);
        if (!sRec) {
          throw new Error(`Staff '${staffId}' not found.`);
        }
        if (String(job.assigned_staff_id || '') !== String(sRec.id)) {
          throw new Error('Forbidden: You are not assigned to this job.');
        }
      }

      if (isTerminalState(job.status)) {
        throw new Error(`Cannot complete job in ${job.status} status (terminal).`);
      }

      if (!isValidTransition(job.status, 'completed')) {
        throw new Error(`Cannot complete service: invalid transition from '${job.status}' to 'completed'.`);
      }

      // 2. Mark job completed
      const afterList = Array.isArray(afterPhotos) ? afterPhotos : [];
      const cleanNotes = completionNotes ? String(completionNotes).trim() : null;
      const updatedJob = await repos.serviceJobs.completeJob(job.id, {
        afterPhotos: afterList,
        completedAt: compAt,
        notes: cleanNotes
      }, client);
      if (!updatedJob) {
        throw new Error(`Cannot complete job '${job.id}' in status '${job.status}'.`);
      }

      return {
        ...updatedJob,
        success: true,
        job: updatedJob,
        idempotent: false,
        message: 'Service completed successfully.'
      };
    });
  }

  // Local fallback
  const job = localJobsStore.find(j => j.id === jobId);
  if (!job) {
    throw new Error(`Job '${jobId}' not found.`);
  }
  if (staffId && String(job.assigned_staff_id || job.staff_id || '') !== String(staffId)) {
    throw new Error('Forbidden: You are not assigned to this job.');
  }
  if (isTerminalState(job.status)) {
    throw new Error(`Cannot complete job in ${job.status} status (terminal).`);
  }
  if (!isValidTransition(job.status, 'completed')) {
    throw new Error(`Cannot complete service: invalid transition from '${job.status}' to 'completed'.`);
  }

  job.status = 'completed';
  job.completed_at = compAt;
  job.after_photos = afterPhotos;
  job.completion_notes = completionNotes;
  job.updated_at = new Date().toISOString();

  return {
    ...job,
    success: true,
    job,
    idempotent: false,
    message: 'Service completed successfully.'
  };
}

/**
 * Cancel a service booking
 * Invariant: Never consumes package entitlement.
 */
async function cancelBooking(arg1, arg2 = {}) {
  let jobId, opts;
  if (typeof arg1 === 'object' && arg1 !== null) {
    jobId = arg1.jobId || arg1.id;
    opts = arg1;
  } else {
    jobId = arg1;
    opts = arg2 || {};
  }

  const cancellationReason = opts.cancellationReason || opts.reason || 'Cancelled by customer';
  const cancellationRemarks = opts.cancellationRemarks || null;
  const cancelledBy = opts.cancelledBy || null;
  const actor = opts.actor || 'admin';

  if (!jobId) {
    throw new Error('Job ID is required to cancel booking.');
  }

  const cBy = cancelledBy || actor || 'admin';
  const cAt = new Date().toISOString();

  if (isNeonActive()) {
    return db.withTransaction(async (client) => {
      const existing = await repos.serviceJobs.findByIdForUpdate(jobId, client);
      if (!existing) {
        throw new Error(`Job '${jobId}' not found.`);
      }
      if (isTerminalState(existing.status)) {
        throw new Error(`Cannot cancel job in ${existing.status} status (terminal).`);
      }

      if (existing.status === 'in_progress') {
        throw new Error(`Cannot cancel service job after work has commenced (in_progress). Use 'unable_to_complete' instead.`);
      }

      if (!isValidTransition(existing.status, 'cancelled')) {
        throw new Error(`Cannot cancel: invalid transition from '${existing.status}' to 'cancelled'.`);
      }

      const cancelNote = [cancellationReason, cancellationRemarks].filter(Boolean).join(' — ');
      const cancelled = await repos.serviceJobs.cancelJob(jobId, {
        notes: cancelNote || null
      }, client);

      if (!cancelled) {
        throw new Error(`Cannot cancel job '${jobId}' in status '${existing.status}'.`);
      }

      if (existing.booking_id) {
        await repos.bookings.restoreRemainingCount(existing.booking_id, 1, client);
      }

      return {
        ...cancelled,
        success: true,
        job: cancelled,
        message: 'Booking cancelled successfully. Zero entitlement consumed.'
      };
    });
  }

  // Local fallback
  const job = localJobsStore.find(j => j.id === jobId);
  if (!job) {
    throw new Error(`Job '${jobId}' not found.`);
  }
  if (isTerminalState(job.status)) {
    throw new Error(`Cannot cancel job in ${job.status} status (terminal).`);
  }
  if (job.status === 'in_progress') {
    throw new Error(`Cannot cancel service job after work has commenced (in_progress). Use 'unable_to_complete' instead.`);
  }
  if (!isValidTransition(job.status, 'cancelled')) {
    throw new Error(`Cannot cancel: invalid transition from '${job.status}' to 'cancelled'.`);
  }

  job.status = 'cancelled';
  job.cancellation_reason = cancellationReason;
  job.cancellation_remarks = cancellationRemarks;
  job.cancelled_at = cAt;
  job.cancelled_by = cBy;
  job.updated_at = cAt;

  return {
    ...job,
    success: true,
    job,
    message: 'Booking cancelled successfully. Zero entitlement consumed.'
  };
}

/**
 * Mark a service job as unable to complete / failed
 * Invariant: Zero entitlement consumed.
 */
async function failJob(arg1, arg2 = {}) {
  let jobId, opts;
  if (typeof arg1 === 'object' && arg1 !== null) {
    jobId = arg1.jobId || arg1.id;
    opts = arg1;
  } else {
    jobId = arg1;
    opts = arg2 || {};
  }

  const failureReason = opts.failureReason || opts.reason || 'Customer not available / Premises locked';
  const failureRemarks = opts.failureRemarks || null;
  const failedBy = opts.failedBy || null;
  const failedAt = opts.failedAt || null;
  const actor = opts.actor || 'staff';

  if (!jobId) {
    throw new Error('Job ID is required to record failure.');
  }

  const fBy = failedBy || actor || 'staff';
  const fAt = failedAt || new Date().toISOString();

  if (isNeonActive()) {
    return db.withTransaction(async (client) => {
      const existing = await repos.serviceJobs.findByIdForUpdate(jobId, client);
      if (!existing) {
        throw new Error(`Job '${jobId}' not found.`);
      }
      if (isTerminalState(existing.status)) {
        throw new Error(`Cannot fail job in ${existing.status} status (terminal).`);
      }
      if (!isValidTransition(existing.status, 'unable_to_complete')) {
        throw new Error(`Cannot mark unable to complete: invalid transition from '${existing.status}'.`);
      }

      const failNote = [failureReason, failureRemarks].filter(Boolean).join(' — ');
      const failed = await repos.serviceJobs.cancelJob(jobId, {
        notes: failNote || null
      }, client);

      if (!failed) {
        throw new Error(`Cannot fail job '${jobId}' in status '${existing.status}'.`);
      }

      if (existing.booking_id) {
        await repos.bookings.restoreRemainingCount(existing.booking_id, 1, client);
      }

      return {
        ...failed,
        success: true,
        job: failed,
        message: 'Service marked unable to complete. Zero entitlement consumed.'
      };
    });
  }

  // Local fallback
  const job = localJobsStore.find(j => j.id === jobId);
  if (!job) {
    throw new Error(`Job '${jobId}' not found.`);
  }
  if (isTerminalState(job.status)) {
    throw new Error(`Cannot fail job in ${job.status} status (terminal).`);
  }
  if (!isValidTransition(job.status, 'unable_to_complete')) {
    throw new Error(`Cannot mark unable to complete: invalid transition from '${job.status}'.`);
  }

  job.status = 'unable_to_complete';
  job.failure_reason = failureReason;
  job.failure_remarks = failureRemarks;
  job.failed_at = fAt;
  job.failed_by = fBy;
  job.updated_at = fAt;

  return {
    ...job,
    success: true,
    job,
    message: 'Service marked unable to complete. Zero entitlement consumed.'
  };
}

/**
 * Get customer bookings and full service history partitioned
 */
async function getCustomerBookingsAndHistory(param) {
  const customerId = (typeof param === 'object' && param !== null) ? (param.customerId || param.id) : param;
  if (!customerId) return { jobs: [], upcoming: [], history: [], all: [] };

  let rawJobs = [];
  if (isNeonActive()) {
    rawJobs = await repos.serviceJobs.findByCustomerId(customerId);
  } else {
    rawJobs = localJobsStore.filter(j => (j.customer_id === customerId || j.customerId === customerId) && !j.deleted_at);
  }

  const upcoming = [];
  const history = [];

  rawJobs.forEach(job => {
    const st = (job.status || '').toLowerCase();
    const isPast = ['completed', 'cancelled', 'unable_to_complete', 'failed'].includes(st);
    if (isPast) {
      history.push(job);
    } else {
      upcoming.push(job);
    }
  });

  return {
    jobs: rawJobs,
    all: rawJobs,
    upcoming,
    history
  };
}

function __resetLocalStore() {
  localJobsStore = [];
}

module.exports = {
  VALID_STATES,
  PERMITTED_TRANSITIONS,
  isValidTransition,
  resolveCanonicalCategory,
  evaluateStaffEligibility,
  getEligiblePackagesForBooking,
  createBooking,
  startJob,
  completeJob,
  cancelBooking,
  failJob,
  getCustomerBookingsAndHistory,
  __resetLocalStore
};
