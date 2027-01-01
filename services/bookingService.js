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
const { createCatalogueEntitlementsPgRepo } = require('../db/repositories/catalogueEntitlementsPgRepo');
const schedulingPolicyService = require('./schedulingPolicyService');
const realtimeEventService = require('./realtimeEventService');

function getCanonicalEntitlementsRepo() {
  return createCatalogueEntitlementsPgRepo({ db });
}

function resolveCanonicalCategory(cat) {
  if (!cat || typeof cat !== 'string') return null;
  const c = String(cat).toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (c.includes('daily') || c === 'dcc') return 'daily_car_cleaning';
  if (c.includes('solar')) return 'solar_cleaning';
  if (c.includes('detail')) return 'detailing';
  if (c.includes('wash') || c === 'car_wash' || c === 'car_washing') return 'car_washing';
  return null;
}

async function runOptionalInTx(client, label, fn) {
  if (!client || typeof client.query !== 'function') {
    try {
      return await fn();
    } catch (err) {
      console.warn(`[BookingService] Optional op '${label}' failed:`, err.message);
      return null;
    }
  }
  const spName = `sp_${String(label || 'opt').replace(/[^a-z0-9_]/gi, '_').slice(0, 40)}`;
  try {
    await client.query(`SAVEPOINT ${spName}`);
    const res = await fn();
    await client.query(`RELEASE SAVEPOINT ${spName}`);
    return res;
  } catch (err) {
    console.warn(`[BookingService] Optional in-tx op '${label}' failed (rolled back to savepoint):`, err.message);
    try {
      await client.query(`ROLLBACK TO SAVEPOINT ${spName}`);
      await client.query(`RELEASE SAVEPOINT ${spName}`);
    } catch (rbErr) {
      console.warn(`[BookingService] Savepoint rollback '${spName}' error:`, rbErr.message);
    }
    return null;
  }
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
  let customerId, serviceCategoryId, vehicleId, solarId;
  if (typeof arg1 === 'object' && arg1 !== null) {
    customerId = arg1.customerId;
    serviceCategoryId = arg1.serviceCategoryId || arg1.serviceCategory;
    vehicleId = arg1.vehicleId || arg1.assetId || null;
    solarId = arg1.solarId || null;
  } else {
    customerId = arg1;
    serviceCategoryId = arg2;
    vehicleId = arg3;
    solarId = null;
  }

  if (!customerId || !isNeonActive()) return [];

  const normCat = resolveCanonicalCategory(serviceCategoryId);
  const bookings = await repos.bookings.findByCustomerId(customerId);
  const todayIst = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
  return (bookings || []).filter(b => {
    if ((b.status || '').toLowerCase() !== 'active') return false;
    if (Number(b.remaining_count || 0) <= 0) return false;
    if (b.end_date) {
      const endStr = toYmdDate(b.end_date);
      if (endStr && endStr < todayIst) return false;
    }
    const rawBookingCat = b.resolved_category || b.service_category || (b.asset_type === 'solar' ? 'solar' : '');
    const bCat = resolveCanonicalCategory(rawBookingCat);
    const isSolarBooking = b.asset_type === 'solar' || bCat === 'solar_cleaning';
    if (normCat === 'solar_cleaning') {
      if (!isSolarBooking) return false;
      if (b.solar_id && solarId && String(b.solar_id) !== String(solarId)) return false;
      return true;
    }
    if (normCat && isSolarBooking) return false;
    if (normCat && bCat && bCat !== normCat) return false;
    if (b.vehicle_id && vehicleId && b.vehicle_id !== vehicleId) return false;
    return true;
  });
}

function inferAuthoritativeBookingCategory({ initialNormCat, params = {}, linkedBooking = null, svc = null, pkg = null }) {
  let normCat = initialNormCat || 'car_washing';
  if (params.assetType === 'solar' || (params.solarId && !params.vehicleId)) {
    return 'solar_cleaning';
  }
  if (linkedBooking) {
    const linkedRawCat = linkedBooking.resolved_category || linkedBooking.service_category || '';
    const linkedCat = resolveCanonicalCategory(linkedRawCat);
    if (linkedBooking.asset_type === 'solar' || linkedCat === 'solar_cleaning' || linkedBooking.solar_id) {
      return 'solar_cleaning';
    }
    if (linkedCat && linkedCat !== 'daily_car_cleaning') {
      normCat = linkedCat;
    }
  }
  if (svc && svc.category) {
    const svcCat = resolveCanonicalCategory(svc.category);
    if (svcCat === 'solar_cleaning') return 'solar_cleaning';
    if (svcCat && svcCat !== 'daily_car_cleaning') {
      normCat = svcCat;
    }
  }
  if (pkg) {
    if (pkg.includes_solar && !pkg.includes_car) return 'solar_cleaning';
    const isCatalogPackageEcho = Boolean(params.entitlementAccountId && String(params.entitlementAccountId) === String(pkg.id) && !params.bookingId);
    if (pkg.includes_dcc && !linkedBooking && !params.bookingId && (!params.entitlementAccountId || isCatalogPackageEcho)) {
      return 'daily_car_cleaning';
    }
  }
  return normCat;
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
  // Financial authority: new bookings always start unpaid until a confirmed payment is allocated
  const finalPaymentStatus = 'unpaid';

  if (isNeonActive()) {
    return db.withTransaction(async (client) => {
      // Validate customer existence
      const customer = await repos.customers.findById(customerId, client);
      if (!customer) {
        throw new Error(`Customer with ID '${customerId}' not found.`);
      }

      const rawTargetBookingId = params.bookingId || entitlementAccountIdParam || null;
      const isCatalogPackageEcho = Boolean(
        rawTargetBookingId &&
        packageId &&
        String(rawTargetBookingId) === String(packageId) &&
        !params.bookingId
      );
      const targetBookingId = isCatalogPackageEcho ? null : rawTargetBookingId;
      const preLinkedBooking = (targetBookingId && /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(targetBookingId)))
        ? await repos.bookings.findById(String(targetBookingId), client)
        : null;

      if (preLinkedBooking && String(preLinkedBooking.customer_id) !== String(customer.id)) {
        throw Object.assign(new Error('Linked booking does not belong to this customer.'), { statusCode: 409, code: 'BOOKING_CUSTOMER_MISMATCH' });
      }
      let effectiveServiceId = serviceIdParam || (preLinkedBooking && preLinkedBooking.service_id) || null;
      if (effectiveServiceId && (effectiveServiceId === packageId || effectiveServiceId === entitlementAccountIdParam)) {
        effectiveServiceId = null;
      }
      let svc = null;
      if (effectiveServiceId) {
        svc = await repos.catalog.findServiceById(effectiveServiceId, client);
        if (!svc) {
          throw new Error(`Service '${effectiveServiceId}' not found.`);
        }
      }

      const resolvedPkgObj = packageId
        ? await repos.catalog.findPackageById(packageId, client)
        : (preLinkedBooking && preLinkedBooking.package_id
          ? await repos.catalog.findPackageById(preLinkedBooking.package_id, client)
          : null);

      const effectiveNormCat = inferAuthoritativeBookingCategory({
        initialNormCat: normCat,
        params,
        linkedBooking: preLinkedBooking,
        svc,
        pkg: resolvedPkgObj
      });
      const effectiveIsSolar = effectiveNormCat === 'solar_cleaning';

      if (!effectiveServiceId && resolvedPkgObj && Array.isArray(resolvedPkgObj.items)) {
        const jobCatKey = effectiveNormCat === 'daily_car_cleaning' ? 'dcc' : toServiceJobCategory(effectiveNormCat);
        const matchingItem = resolvedPkgObj.items.find(it => !jobCatKey || it.service_category === jobCatKey) || resolvedPkgObj.items[0];
        if (matchingItem && matchingItem.service_id) {
          effectiveServiceId = matchingItem.service_id;
        }
      }

      // Validate location (fallback to linked booking location or first active location)
      let targetLocId = locationId || (preLinkedBooking && preLinkedBooking.location_id) || null;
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

      // Resolve & validate asset ownership cleanly by authoritative service category
      let effectiveVehicleId = effectiveIsSolar ? null : (vehicleId || (preLinkedBooking && preLinkedBooking.vehicle_id) || null);
      let effectiveSolarId = effectiveIsSolar ? (params.solarId || (preLinkedBooking && preLinkedBooking.solar_id) || null) : null;

      let resolvedVehObj = null;
      if (effectiveVehicleId) {
        resolvedVehObj = await repos.vehicles.findById(effectiveVehicleId, client);
        if (!resolvedVehObj || resolvedVehObj.customer_id !== customer.id) {
          throw new Error('Selected vehicle does not belong to this customer.');
        }
      }
      if (effectiveIsSolar) {
        if (!effectiveSolarId && typeof repos.solarInstallations.findByCustomerId === 'function') {
          const customerSolars = await repos.solarInstallations.findByCustomerId(customer.id, { client }).catch(() => []);
          const activeSolar = (customerSolars || []).find(s => s.is_active !== false && Number(s.panel_count) > 0) || (customerSolars || [])[0] || null;
          if (activeSolar) effectiveSolarId = activeSolar.id;
        }
        if (effectiveSolarId) {
          const sol = await repos.solarInstallations.findById(effectiveSolarId, client);
          if (!sol || sol.customer_id !== customer.id) {
            throw new Error('Selected solar installation does not belong to this customer.');
          }
        }
      }

      // Resolve & validate staff eligibility inside transaction (fail-closed)
      let resolvedStaffObj = null;
      if (staffId) {
        resolvedStaffObj = await resolveAuthoritativeStaff(staffId, client);
        const elig = staffCapabilityService.evaluateStaffEligibility({
          staff: resolvedStaffObj,
          serviceCategoryId: effectiveNormCat
        });
        if (!elig.eligible) {
          throw new Error(elig.message || elig.reasons.join('; '));
        }
      }

      const jobCategory = toServiceJobCategory(effectiveNormCat);
      if (!jobCategory) {
        // DCC bookings live in public.bookings — resolve price strictly from server-side catalog
        const isPlusSeater = resolvedVehObj && resolvedVehObj.seater_type === '5_plus_seater';
        let authoritativeTotalAmount = 0;
        if (resolvedPkgObj) {
          authoritativeTotalAmount = isPlusSeater
            ? Number(resolvedPkgObj.price_5_plus_seater ?? resolvedPkgObj.price_5_seater ?? 0)
            : Number(resolvedPkgObj.price_5_seater ?? 0);
        } else if (svc) {
          authoritativeTotalAmount = isPlusSeater
            ? Number(svc.price_5_plus_seater ?? svc.price_5_seater ?? 0)
            : Number(svc.price_5_seater ?? 0);
        }

        const bookingRecord = await repos.bookings.createBooking({
          customerId: customer.id,
          packageId: packageId || null,
          serviceId: effectiveServiceId,
          assetType: 'vehicle',
          vehicleId: effectiveVehicleId || null,
          locationId: targetLocId,
          assignedDccStaffId: resolvedStaffObj ? resolvedStaffObj.id : null,
          totalAmount: authoritativeTotalAmount,
          paymentStatus: 'unpaid',
          notes: specialInstructions ? String(specialInstructions).trim() : null
        }, [], client);

        return {
          ...bookingRecord,
          success: true,
          booking: bookingRecord,
          message: 'DCC booking created successfully.'
        };
      }

      const markCompleted = Boolean(params.markCompleted);
      let linkedBookingId = null;
      if (targetBookingId && /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(targetBookingId))) {
        const decremented = await repos.bookings.decrementRemainingCount(String(targetBookingId), 1, client, {
          allowAfterEndDate: markCompleted
        });
        if (!decremented) {
          throw new Error('Selected package entitlement has no remaining visits or is no longer active.');
        }
        linkedBookingId = decremented.id;
        if (repos.bookingConsumables && typeof repos.bookingConsumables.reserveCredit === 'function') {
          await repos.bookingConsumables.reserveCredit(linkedBookingId, effectiveServiceId || null, client, {
            allowAfterValidity: markCompleted
          });
        }
      }

      const rawAfterPhotos = Array.isArray(params.afterPhotos) ? params.afterPhotos : [];
      const compAt = params.completedAt
        ? new Date(params.completedAt).toISOString()
        : (scheduledDate ? new Date(`${scheduledDate}T12:00:00+05:30`).toISOString() : new Date().toISOString());
      const completionNotes = params.completionNotes
        ? String(params.completionNotes).trim()
        : (specialInstructions ? String(specialInstructions).trim() : null);

      let jobRecord = await repos.serviceJobs.createJob({
        bookingId: linkedBookingId || params.bookingId || null,
        customerId: customer.id,
        serviceCategory: jobCategory,
        serviceId: effectiveServiceId,
        assetType: effectiveIsSolar ? 'solar' : 'vehicle',
        vehicleId: effectiveIsSolar ? null : (effectiveVehicleId || null),
        solarId: effectiveIsSolar ? (effectiveSolarId || null) : null,
        locationId: targetLocId,
        assignedStaffId: resolvedStaffObj ? resolvedStaffObj.id : null,
        status: initialStatus,
        scheduledDate: scheduledDate || null,
        scheduledTime: scheduledTime || null,
        notes: specialInstructions ? String(specialInstructions).trim() : null
      }, client);

      if (linkedBookingId) {
        await getCanonicalEntitlementsRepo().syncBookingEntitlementEvent({
          bookingId: linkedBookingId,
          serviceId: effectiveServiceId || null,
          eventType: 'reserve',
          quantity: 1,
          workOccurrenceId: jobRecord.id,
          idempotencyKey: `reserve:job:${jobRecord.id}`,
          actor: actor || 'admin',
          reason: 'Service job reserved booking entitlement',
          client,
        });
      }

      if (markCompleted) {
        const completedRecord = await repos.serviceJobs.completeJob(jobRecord.id, {
          allowAdminOverride: true,
          afterPhotos: rawAfterPhotos,
          completedAt: compAt,
          notes: completionNotes
        }, client);
        if (completedRecord) {
          jobRecord = completedRecord;
        }
        if (linkedBookingId && repos.bookingConsumables && typeof repos.bookingConsumables.consumeReservedCredit === 'function') {
          await repos.bookingConsumables.consumeReservedCredit(linkedBookingId, effectiveServiceId, compAt, client);
        }
        if (linkedBookingId) {
          await getCanonicalEntitlementsRepo().syncBookingEntitlementEvent({
            bookingId: linkedBookingId,
            serviceId: effectiveServiceId || null,
            eventType: 'consume',
            quantity: 1,
            workOccurrenceId: jobRecord.id,
            idempotencyKey: `consume:job:${jobRecord.id}`,
            actor: actor || 'admin',
            reason: 'Service job created and manually completed',
            client,
          });
        }
      }

      if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
        await repos.auditLogs.logChange({
          entityType: 'service_job',
          entityId: jobRecord.id,
          action: markCompleted
            ? 'BOOKING_CREATED_AND_COMPLETED_MANUAL'
            : (resolvedStaffObj ? 'BOOKING_CREATED_AND_ASSIGNED' : 'BOOKING_CREATED'),
          changedBy: actor || 'admin',
          afterState: {
            customerId: customer.id,
            serviceCategory: jobCategory,
            serviceType: serviceType || jobCategory,
            scheduledDate: scheduledDate || null,
            scheduledTime: scheduledTime || null,
            staffId: resolvedStaffObj ? resolvedStaffObj.id : null,
            staffName: resolvedStaffObj ? resolvedStaffObj.name : null,
            status: jobRecord.status
          }
        }, client);
      }

      return {
        ...jobRecord,
        success: true,
        job: jobRecord,
        message: markCompleted
          ? 'Manual completed entry recorded successfully.'
          : `Booking created successfully in '${initialStatus}' status.`
      };
    });
  }

  // Local fallback
  const markCompletedLocal = Boolean(params.markCompleted);
  const localCompAt = params.completedAt
    ? new Date(params.completedAt).toISOString()
    : (scheduledDate ? new Date(`${scheduledDate}T12:00:00+05:30`).toISOString() : new Date().toISOString());
  const jId = 'job_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  const localJob = {
    id: jId,
    customer_id: customerId,
    location_id: locationId || 'loc_primary',
    asset_type: isSolar ? 'solar' : 'vehicle',
    vehicle_id: isSolar ? null : (vehicleId || null),
    solar_id: isSolar ? (params.solarId || null) : null,
    service_category_id: normCat,
    service_type: serviceType || normCat,
    package_details: packageDetails || null,
    package_code: packageCode || null,
    package_id: packageId || null,
    seater_type: isSolar ? null : (seaterType || null),
    panel_count: isSolar ? (parseInt(panelCount, 10) || 10) : null,
    site_details: isSolar ? (siteDetails || { panelCount: parseInt(panelCount, 10) || 10 }) : null,
    scheduled_date: scheduledDate || null,
    scheduled_time: scheduledTime || null,
    sequence_order: sequenceOrder != null ? parseInt(sequenceOrder, 10) : null,
    status: markCompletedLocal ? 'completed' : initialStatus,
    staff_id: staffId || null,
    special_instructions: specialInstructions ? String(specialInstructions).trim() : null,
    service_price: 0.00,
    payment_status: finalPaymentStatus,
    booking_source: bookingSource || 'admin',
    entitlement_consumed: markCompletedLocal,
    completed_at: markCompletedLocal ? localCompAt : null,
    after_photos: markCompletedLocal && Array.isArray(params.afterPhotos) ? params.afterPhotos : [],
    completion_notes: markCompletedLocal ? (params.completionNotes || specialInstructions || null) : null,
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
      if (staffId) {
        const assignedActor = await resolveAuthoritativeStaff(staffId, client);
        if (!assignedActor || assignedActor.is_active === false || String(existing.assigned_staff_id || '') !== String(assignedActor.id)) {
          throw new Error('Forbidden: You are not assigned to this job.');
        }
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
        if (!sRec || sRec.is_active === false) {
          throw new Error(`Active staff '${staffId}' not found.`);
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

      if (job.booking_id && repos.bookingConsumables && typeof repos.bookingConsumables.consumeReservedCredit === 'function') {
        await repos.bookingConsumables.consumeReservedCredit(job.booking_id, job.service_id, compAt, client);
      }
      if (job.booking_id) {
        await getCanonicalEntitlementsRepo().syncBookingEntitlementEvent({
          bookingId: job.booking_id,
          serviceId: job.service_id || null,
          eventType: 'consume',
          quantity: 1,
          workOccurrenceId: job.id,
          idempotencyKey: `consume:job:${job.id}:${new Date(job.updated_at || job.created_at || 0).getTime()}`,
          actor: staffId ? String(staffId) : (actor || 'staff'),
          reason: 'Service job completed',
          client,
        });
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
        if (repos.bookingConsumables && typeof repos.bookingConsumables.releaseReservedCredit === 'function') {
          await repos.bookingConsumables.releaseReservedCredit(existing.booking_id, existing.service_id, client);
        }
        await getCanonicalEntitlementsRepo().syncBookingEntitlementEvent({
          bookingId: existing.booking_id,
          serviceId: existing.service_id || null,
          eventType: 'release',
          quantity: 1,
          workOccurrenceId: jobId,
          idempotencyKey: `release:cancel:job:${jobId}`,
          actor: cBy,
          reason: cancellationReason,
          client,
        });
      }

      if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
        await runOptionalInTx(client, 'audit_job_cancelled', () =>
          repos.auditLogs.logChange({
            entityType: 'service_job',
            entityId: jobId,
            action: 'JOB_CANCELLED',
            changedBy: cBy,
            beforeState: { customerId: existing.customer_id, status: existing.status, scheduledDate: existing.scheduled_date },
            afterState: { customerId: existing.customer_id, status: 'cancelled', reason: cancellationReason, remarks: cancellationRemarks }
          }, client)
        );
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
        if (repos.bookingConsumables && typeof repos.bookingConsumables.releaseReservedCredit === 'function') {
          await repos.bookingConsumables.releaseReservedCredit(existing.booking_id, existing.service_id, client);
        }
        await getCanonicalEntitlementsRepo().syncBookingEntitlementEvent({
          bookingId: existing.booking_id,
          serviceId: existing.service_id || null,
          eventType: 'release',
          quantity: 1,
          workOccurrenceId: jobId,
          idempotencyKey: `release:fail:job:${jobId}`,
          actor: fBy,
          reason: failureReason,
          client,
        });
      }

      if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
        await runOptionalInTx(client, 'audit_job_failed', () =>
          repos.auditLogs.logChange({
            entityType: 'service_job',
            entityId: jobId,
            action: 'JOB_EXCEPTION_FAILED',
            changedBy: fBy,
            beforeState: { customerId: existing.customer_id, status: existing.status, assignedStaffId: existing.assigned_staff_id, scheduledDate: existing.scheduled_date },
            afterState: { customerId: existing.customer_id, status: 'unable_to_complete', reason: failureReason, remarks: failureRemarks }
          }, client)
        );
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

  const consumables = isNeonActive() && repos.bookingConsumables
    ? await repos.bookingConsumables.findByCustomerId(customerId).catch(() => [])
    : [];

  return {
    jobs: rawJobs,
    all: rawJobs,
    upcoming,
    history,
    consumables
  };
}

function getIstDateStr() {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * Safely format a PostgreSQL DATE (which pg returns as a local-midnight Date),
 * ISO date string, or Date.toString() string into YYYY-MM-DD without UTC shift.
 */
function toYmdDate(val) {
  if (!val) return null;
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return null;
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(val).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return null;
}

/**
 * Pure helper to compute pro-rata settlement for recurring/DCC bookings.
 */
function computeProRataSettlement({ totalAmount = 0, startDate = null, endDate = null, totalCount = null, daysServed = 0, totalDays = null } = {}) {
  const amt = Math.max(0, Number(totalAmount) || 0);
  const served = Math.max(0, Math.floor(Number(daysServed) || 0));

  let planDays = Number(totalDays);
  if (!Number.isFinite(planDays) || planDays <= 0) {
    const sYmd = toYmdDate(startDate);
    const eYmd = toYmdDate(endDate);
    if (sYmd && eYmd) {
      const s = new Date(`${sYmd}T00:00:00Z`);
      const e = new Date(`${eYmd}T00:00:00Z`);
      if (!Number.isNaN(s.getTime()) && !Number.isNaN(e.getTime()) && e >= s) {
        planDays = Math.round((e - s) / 86400000) + 1;
      }
    }
    if ((!Number.isFinite(planDays) || planDays <= 0) && Number(totalCount) > 1) {
      planDays = Number(totalCount);
    }
    if (!Number.isFinite(planDays) || planDays <= 0) {
      planDays = 30;
    }
  }

  const perDayRate = Math.round((amt / planDays) * 100) / 100;
  const rawSuggested = served <= 0 ? 0 : Math.round((amt / planDays) * served);
  const suggestedAmount = Math.min(amt, Math.max(0, rawSuggested));

  return {
    totalAmount: amt,
    totalDays: planDays,
    daysServed: served,
    perDayRate,
    suggestedAmount
  };
}

/**
 * Preview cancellation & pro-rata details for a central booking row.
 * For standalone legacy DCC bookings, also returns the unified settlement preview contract
 * (matching ContractsPage's DccCancellationModal) while keeping all legacy fields intact.
 */
async function getBookingCancellationPreview({ bookingId, actorScope = null } = {}) {
  if (!bookingId) throw new Error('Booking ID is required.');
  if (!isNeonActive()) {
    return { success: true, bookingId, daysServed: 0, totalDays: 30, totalAmount: 0, suggestedAmount: 0, perDayRate: 0 };
  }

  const booking = await repos.bookings.findById(bookingId);
  if (!booking) throw new Error(`Booking '${bookingId}' not found.`);

  const { createHash } = require('crypto');
  const settlementSvc = require('./dccCancellationSettlementService');

  let daysServed = 0;
  let completedWashes = 0;
  let pendingDccJobsCount = 0;
  let routeStopsCount = 0;
  let linkedAddons = [];
  let nonDccConsumables = [];
  let linkedDocs = [];
  let confirmedPaid = 0;
  let contractInfo = null;
  let isDccPlan = Boolean(!booking.service_id && booking.package_id);

  try {
    const startStr = toYmdDate(booking.start_date) || getIstDateStr();
    const endStr = toYmdDate(booking.end_date) || '2099-12-31';

    if (booking.contract_id) {
      const cRes = await db.query(
        `SELECT id, contract_number, contract_type, status FROM public.contracts WHERE id = $1 LIMIT 1`,
        [booking.contract_id]
      );
      contractInfo = cRes.rows[0] || null;
      if (contractInfo && contractInfo.contract_type === 'dcc') isDccPlan = true;
    }

    if (booking.frequency === 'daily' || booking.frequency === 'alternate' || String(booking.resolved_category || booking.service_category || '').toLowerCase() === 'dcc') {
      isDccPlan = true;
    }

    if (booking.vehicle_id) {
      const res = await db.query(
        `SELECT COUNT(DISTINCT job_date)::int AS cnt
         FROM public.dcc_daily_jobs
         WHERE vehicle_id = $1
           AND job_date >= $2::date
           AND job_date <= $3::date
           AND (booking_id = $4 OR booking_id IS NULL)
           AND status IN ('completed', 'done', 'cleaned')`,
        [booking.vehicle_id, startStr, endStr, booking.id]
      );
      daysServed = Number(res.rows[0]?.cnt || 0);
      const pendRes = await db.query(
        `SELECT COUNT(*)::int AS cnt FROM public.dcc_daily_jobs
         WHERE vehicle_id = $1 AND job_date >= $2::date AND status = 'auto_generated'
           AND actual_staff_id IS NULL AND photo_url IS NULL
           AND (booking_id = $3 OR booking_id IS NULL)`,
        [booking.vehicle_id, getIstDateStr(), booking.id]
      ).catch(() => ({ rows: [{ cnt: 0 }] }));
      pendingDccJobsCount = Number(pendRes.rows[0]?.cnt || 0);
      const stopRes = await db.query(
        `SELECT COUNT(*)::int AS cnt FROM public.route_stops
         WHERE vehicle_id = $1 AND is_active = TRUE AND (booking_id = $2 OR booking_id IS NULL)`,
        [booking.vehicle_id, booking.id]
      ).catch(() => ({ rows: [{ cnt: 0 }] }));
      routeStopsCount = Number(stopRes.rows[0]?.cnt || 0);
    } else if (booking.customer_id) {
      const res = await db.query(
        `SELECT COUNT(DISTINCT job_date)::int AS cnt
         FROM public.dcc_daily_jobs
         WHERE customer_id = $1
           AND job_date >= $2::date
           AND status IN ('completed', 'done', 'cleaned')`,
        [booking.customer_id, startStr]
      );
      daysServed = Number(res.rows[0]?.cnt || 0);
    }

    const washRes = await db.query(
      `SELECT COUNT(*)::int AS cnt FROM public.service_jobs
       WHERE booking_id = $1 AND deleted_at IS NULL AND status IN ('completed', 'verified')`,
      [booking.id]
    ).catch(() => ({ rows: [{ cnt: 0 }] }));
    completedWashes = Number(washRes.rows[0]?.cnt || 0);

    const addonRes = await db.query(
      `SELECT ba.quantity, a.name AS addon_name FROM public.booking_addons ba
       LEFT JOIN public.addons a ON a.id = ba.addon_id
       WHERE ba.booking_id = $1`,
      [booking.id]
    ).catch(() => ({ rows: [] }));
    linkedAddons = addonRes.rows;

    const consRes = await db.query(
      `SELECT bc.service_category, bc.total_qty, bc.consumed_qty, s.name AS service_name
       FROM public.booking_consumables bc
       LEFT JOIN public.services s ON s.id = bc.service_id
       WHERE bc.booking_id = $1 AND COALESCE(bc.service_category, '') <> 'dcc'`,
      [booking.id]
    ).catch(() => ({ rows: [] }));
    nonDccConsumables = consRes.rows;

    const paidRes = await db.query(
      `SELECT COALESCE(SUM(pa.allocated_amount), 0)::NUMERIC(12,2) AS confirmed_paid
       FROM public.payment_allocations pa
       JOIN public.payments p ON pa.payment_id = p.id
       WHERE pa.booking_id = $1 AND pa.status = 'active' AND p.verification_status = 'confirmed'`,
      [booking.id]
    ).catch(() => ({ rows: [{ confirmed_paid: 0 }] }));
    confirmedPaid = Math.max(0, Number(paidRes.rows[0]?.confirmed_paid || booking.paid_amount || 0));

    const docsRes = await db.query(
      `SELECT d.id, d.contract_id, d.booking_id, d.business_unit_id, d.city_id, d.customer_id,
              d.document_number, d.doc_type, d.document_status, d.settlement_status, d.billing_trigger,
              d.total_amount, d.allocated_amount, d.credited_amount, d.total_credited_issued,
              d.external_credit_applied_amount, d.written_off_amount, d.outstanding_balance,
              d.cgst_amount, d.sgst_amount, d.igst_amount, d.tax_policy_snapshot, d.supplier_gst_registration_id
       FROM public.billing_documents d
       WHERE d.booking_id = $1 AND d.document_status = 'issued'
       ORDER BY d.id`,
      [booking.id]
    ).catch(() => ({ rows: [] }));
    linkedDocs = docsRes.rows;
  } catch (err) {
    console.warn('getBookingCancellationPreview lookup failed:', err.message);
  }

  const calc = computeProRataSettlement({
    totalAmount: booking.total_amount,
    startDate: booking.start_date,
    endDate: booking.end_date,
    totalCount: booking.total_count,
    daysServed
  });

  const isBundled = linkedAddons.length > 0 || nonDccConsumables.length > 0;
  const totalBill = Math.max(0, Number(booking.total_amount || 0));
  const dueAmount = Math.max(0, Number((totalBill - confirmedPaid).toFixed(2)));
  const pkgQuota = Number(booking.total_count || calc.totalDays || 26);

  const suggestionInfo = settlementSvc.computeSuggestedCharge({
    originalAmount: totalBill,
    purchasedQty: pkgQuota > 1 ? pkgQuota : calc.totalDays,
    usedQty: daysServed,
    hasTax: linkedDocs.some((d) => Number(d.cgst_amount || 0) + Number(d.sgst_amount || 0) + Number(d.igst_amount || 0) > 0),
    isBundled,
    hasAddons: linkedAddons.length > 0,
    hasPriorCredits: linkedDocs.some((d) => Number(d.total_credited_issued || 0) > 0),
    hasWriteOff: linkedDocs.some((d) => Number(d.written_off_amount || 0) > 0),
  });

  const optionPerms = settlementSvc.evaluateBookingSettlementOptions({
    booking,
    confirmedPaid,
    isBundled,
    suggestedCharge: suggestionInfo.suggestedCharge,
    actorScope,
  });

  const includedComponents = [
    { kind: 'dcc_daily', label: 'Daily Car Cleaning', purchasedQty: pkgQuota > 1 ? pkgQuota : calc.totalDays, consumedQty: daysServed, remainingQty: Math.max(0, (pkgQuota > 1 ? pkgQuota : calc.totalDays) - daysServed) },
    ...nonDccConsumables.map((c) => ({
      kind: c.service_category || 'included_service',
      label: c.service_name || 'Included Service',
      purchasedQty: Number(c.total_qty || 0),
      consumedQty: Number(c.consumed_qty || 0),
      remainingQty: Math.max(0, Number(c.total_qty || 0) - Number(c.consumed_qty || 0)),
    })),
    ...linkedAddons.map((a) => ({
      kind: 'addon',
      label: a.addon_name || 'Add-on',
      purchasedQty: Number(a.quantity || 1),
      consumedQty: null,
      remainingQty: null,
    })),
  ];

  const previewVersion = createHash('sha256')
    .update(JSON.stringify({
      bookingId: String(booking.id),
      status: String(booking.status),
      totalBill,
      confirmedPaid,
      daysServed,
      completedWashes,
      docs: linkedDocs.map((d) => ({ id: d.id, status: d.document_status, out: Number(d.outstanding_balance || 0), alloc: Number(d.allocated_amount || 0) })),
    }))
    .digest('hex')
    .slice(0, 24);

  const syntheticDocument = linkedDocs.length > 0 ? null : {
    id: `booking:${booking.id}`,
    documentNumber: booking.package_name || booking.service_name || 'Legacy DCC Booking',
    docType: 'legacy_booking',
    documentStatus: booking.status === 'cancelled' ? 'cancelled' : 'issued',
    cycleRole: 'current_cycle',
    originalAmount: totalBill,
    netBillable: totalBill,
    alreadyPaid: confirmedPaid,
    alreadyCredited: 0,
    externalCreditApplied: 0,
    writtenOff: 0,
    outstandingBalance: dueAmount,
    hasAllocatedPayment: confirmedPaid > 0,
    suggestedCharge: suggestionInfo.suggestedCharge,
    unitRate: suggestionInfo.unitRate,
    suggestedChargeUnavailableReason: suggestionInfo.suggestedChargeUnavailableReason,
    includedComponents,
    isBundled,
    hasAddons: linkedAddons.length > 0,
    allowedDecisions: optionPerms.allowedDecisions,
    restrictedDecisions: optionPerms.restrictedDecisions,
  };

  const docPreviews = [];
  for (const d of linkedDocs) {
    docPreviews.push(await settlementSvc.buildDocumentSettlementPreview(db, {
      doc: { ...d, cycleRole: 'current_cycle', has_issued_adjustment: false, has_replacement_bill: false },
      contract: { id: booking.contract_id || booking.id, start_date: booking.start_date, end_date: booking.end_date, cycle_number: 1 },
      impact: {
        dccPurchasedQty: pkgQuota > 1 ? pkgQuota : calc.totalDays,
        dccConsumedQty: daysServed,
        dccRemainingQty: Math.max(0, (pkgQuota > 1 ? pkgQuota : calc.totalDays) - daysServed),
        nonDccAccounts: nonDccConsumables.map((c) => ({ entitlement_kind: c.service_category, service_name: c.service_name, purchased_qty: c.total_qty, consumed_qty: c.consumed_qty, remaining_qty: Math.max(0, Number(c.total_qty || 0) - Number(c.consumed_qty || 0)) })),
        linkedAddons,
        totalLinkedBookingPaid: confirmedPaid,
      },
      actorScope,
      todayIst: getIstDateStr(),
    }));
  }

  return {
    success: true,
    bookingId: booking.id,
    contractId: booking.contract_id || null,
    contractStatus: contractInfo?.status || null,
    contractType: contractInfo?.contract_type || null,
    managedByContract: Boolean(contractInfo && contractInfo.contract_type === 'dcc' && contractInfo.status === 'active'),
    status: booking.status,
    paymentStatus: booking.payment_status,
    isDcc: isDccPlan,
    paidAmount: confirmedPaid,
    dueAmount,
    ...calc,
    previewVersion,
    effectiveDate: getIstDateStr(),
    alreadyCancelled: booking.status === 'cancelled',
    customer: {
      id: booking.customer_id,
      name: booking.customer_name || null,
      phone: booking.customer_phone || null,
    },
    vehicle: {
      id: booking.vehicle_id,
      registrationNo: booking.registration_no || null,
    },
    packageName: booking.package_name || booking.service_name || 'Daily Car Cleaning',
    usage: {
      usedQty: daysServed,
      dccPurchasedQty: pkgQuota > 1 ? pkgQuota : calc.totalDays,
      dccConsumedQty: daysServed,
      dccRemainingQty: Math.max(0, (pkgQuota > 1 ? pkgQuota : calc.totalDays) - daysServed),
      completedCleanings: daysServed,
      completedServices: completedWashes,
      isBundled,
      hasAddons: linkedAddons.length > 0,
      includedComponents,
    },
    operations: {
      bookingCount: 1,
      pendingJobsCount: pendingDccJobsCount,
      routeStopsCount,
      independentCoverage: false,
      upcomingRenewalsCount: 0,
      upcomingRenewals: [],
    },
    financialSummary: {
      originalBill: totalBill,
      alreadyPaid: confirmedPaid,
      alreadyCredited: 0,
      writtenOff: 0,
      currentOutstanding: dueAmount,
    },
    currentCycleDocuments: docPreviews.length > 0 ? docPreviews : (syntheticDocument ? [syntheticDocument] : []),
    upcomingRenewalDocuments: [],
    documents: docPreviews,
  };
}

const ACTIVE_DCC_BOOKING_PREDICATE = `
  (
    EXISTS (
      SELECT 1 FROM public.services s
      WHERE s.id = b2.service_id AND (s.category = 'dcc' OR s.name ILIKE '%Daily Car Cleaning%')
    )
    OR EXISTS (
      SELECT 1 FROM public.packages p
      WHERE p.id = b2.package_id AND (p.name ILIKE '%DCC%' OR p.name ILIKE '%Daily Car Cleaning%')
    )
    OR EXISTS (
      SELECT 1 FROM public.package_items pi
      JOIN public.services s2 ON pi.service_id = s2.id
      WHERE pi.package_id = b2.package_id AND (s2.category = 'dcc' OR s2.name ILIKE '%Daily Car Cleaning%')
    )
    OR (
      b2.service_id IS NULL
      AND b2.package_id IS NULL
      AND b2.frequency IN ('daily', 'alternate')
    )
  )
`;

/**
 * Canonical operational de-allocation when a booking leaves 'active' status
 * (cancelled, expired, completed, paused).
 * Atomically:
 * - Cancels open linked service_jobs (unless paused)
 * - Re-links route_stops & dcc_daily_jobs if the vehicle has another active DCC booking
 * - Otherwise stops matching subscriptions, purges future/today auto_generated dcc_daily_jobs,
 *   and removes active route_stops (preserving historical completed/missed logs).
 */
async function deallocateBookingOperationalState({
  bookingId,
  vehicleId = null,
  customerId = null,
  reason = 'Booking inactive',
  actor = 'admin',
  effectiveEndDate = null,
  targetStatus = 'cancelled',
  cancelNoteLine = null
} = {}, client = null) {
  if (!bookingId || !isNeonActive()) {
    return { cancelledJobs: 0, stoppedSubscriptions: 0, cancelledDccDailyJobs: 0, removedRouteStops: 0, relinkedToBookingId: null };
  }

  const execute = async (runner) => {
    let resolvedVehicleId = vehicleId;
    let resolvedCustomerId = customerId;
    if (!resolvedVehicleId || !resolvedCustomerId) {
      const bRow = await repos.bookings.findByIdForUpdate(bookingId, runner).catch(() => null);
      if (bRow) {
        resolvedVehicleId = resolvedVehicleId || bRow.vehicle_id || null;
        resolvedCustomerId = resolvedCustomerId || bRow.customer_id || null;
      }
    }

    const istToday = getIstDateStr();
    const effDate = (effectiveEndDate && /^\d{4}-\d{2}-\d{2}$/.test(String(effectiveEndDate).trim()))
      ? String(effectiveEndDate).trim()
      : istToday;
    const noteLine = cancelNoteLine || `[${String(targetStatus || 'cancelled').toUpperCase()} | ${reason}]`;

    if (['cancelled', 'expired'].includes(String(targetStatus || '').toLowerCase())) {
      await runner.query(
        `UPDATE public.bookings
         SET assigned_dcc_staff_id = NULL, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND assigned_dcc_staff_id IS NOT NULL`,
        [bookingId]
      );
    }

    // 1. Cancel open linked service_jobs (unless booking is merely paused)
    let cancelledJobs = 0;
    if (String(targetStatus || '').toLowerCase() !== 'paused') {
      const openJobsRes = await runner.query(
        `SELECT id, slot_reservation_id FROM public.service_jobs
         WHERE booking_id = $1 AND deleted_at IS NULL
           AND status IN ('scheduled', 'assigned', 'enrolled', 'pending', 'requested', 'booked')
         FOR UPDATE`,
        [bookingId]
      );
      if (openJobsRes.rows.length > 0) {
        const slotIds = openJobsRes.rows.map((r) => r.slot_reservation_id).filter(Boolean);
        for (const openJob of openJobsRes.rows) {
          await schedulingPolicyService.releaseStaffTimeReservation(runner, {
            sourceType: 'service_job',
            sourceId: openJob.id,
            status: 'cancelled',
          });
        }
        if (slotIds.length > 0) {
          await runner.query(
            `UPDATE public.slot_reservations SET status = 'released' WHERE id = ANY($1::uuid[])`,
            [slotIds]
          );
        }
        await runner.query(
          `UPDATE public.service_jobs
           SET status = 'cancelled',
               assigned_staff_id = NULL,
               notes = COALESCE(notes || E'\\n', '') || $2,
               updated_at = CURRENT_TIMESTAMP
           WHERE booking_id = $1 AND deleted_at IS NULL
             AND status IN ('scheduled', 'assigned', 'enrolled', 'pending', 'requested', 'booked')`,
          [bookingId, noteLine]
        );
        cancelledJobs = openJobsRes.rows.length;
      }
    }

    // 2. Check if the same vehicle has ANOTHER active DCC booking (e.g., renewal/replacement)
    let otherActiveDccBookingId = null;
    if (resolvedVehicleId) {
      const otherActiveRes = await runner.query(
        `SELECT b2.id
         FROM public.bookings b2
         WHERE b2.id <> $1
           AND b2.vehicle_id = $2
           AND b2.status = 'active'
           AND ${ACTIVE_DCC_BOOKING_PREDICATE}
         ORDER BY b2.created_at DESC
         LIMIT 1`,
        [bookingId, resolvedVehicleId]
      );
      otherActiveDccBookingId = otherActiveRes.rows[0]?.id || null;
    }

    const survivingContract = !otherActiveDccBookingId && resolvedVehicleId ? (await runner.query(`SELECT id FROM public.contracts WHERE asset_id=$1 AND contract_type='dcc' AND status='active' AND start_date<=$2::date AND end_date>=$2::date LIMIT 1`,[resolvedVehicleId,istToday])).rows[0] : null;

    let stoppedSubscriptions = 0;
    let cancelledDccDailyJobs = 0;
    let removedRouteStops = 0;

    if (otherActiveDccBookingId) {
      // Re-link any active route_stops & pending dcc_daily_jobs onto the surviving active DCC booking
      await runner.query(
        `UPDATE public.route_stops
         SET booking_id = $2, updated_at = CURRENT_TIMESTAMP
         WHERE booking_id = $1 AND is_active = TRUE`,
        [bookingId, otherActiveDccBookingId]
      );
      await runner.query(
        `UPDATE public.dcc_daily_jobs
         SET booking_id = $2, updated_at = CURRENT_TIMESTAMP
         WHERE booking_id = $1
           AND status = 'auto_generated'
           AND job_date >= $3::date`,
        [bookingId, otherActiveDccBookingId, istToday]
      );
    } else if (survivingContract) {
      await runner.query(`UPDATE public.route_stops SET booking_id=NULL,updated_at=CURRENT_TIMESTAMP WHERE booking_id=$1 AND is_active=TRUE`,[bookingId]);
      await runner.query(`UPDATE public.dcc_daily_jobs SET booking_id=NULL,contract_id=$2,updated_at=CURRENT_TIMESTAMP WHERE booking_id=$1 AND (contract_id IS NULL OR contract_id=$2) AND status='auto_generated' AND actual_staff_id IS NULL AND photo_url IS NULL AND job_date>=$3::date`,[bookingId,survivingContract.id,istToday]);
    } else {
      // Cancel uncompleted auto_generated DCC daily jobs, preserving audit history. (never deletes completed/missed/car_not_available history)
      const purgeConditionDate = effDate > istToday ? effDate : istToday;
      const dateOp = effDate > istToday ? '>' : '>=';
      if (resolvedVehicleId) {
        const delDccRes = await runner.query(
          `UPDATE public.dcc_daily_jobs SET status='cancelled',cancelled_at=CURRENT_TIMESTAMP,cancelled_by=$4,cancellation_reason=$5,updated_at=CURRENT_TIMESTAMP
           WHERE status = 'auto_generated'
             AND actual_staff_id IS NULL
             AND photo_url IS NULL
             AND job_date ${dateOp} $2::date
             AND (booking_id = $1 OR (vehicle_id = $3 AND booking_id IS NULL))`,
          [bookingId, purgeConditionDate, resolvedVehicleId, actor, reason]
        );
        cancelledDccDailyJobs = delDccRes.rowCount || 0;
      } else {
        const delDccRes = await runner.query(
          `UPDATE public.dcc_daily_jobs SET status='cancelled',cancelled_at=CURRENT_TIMESTAMP,cancelled_by=$3,cancellation_reason=$4,updated_at=CURRENT_TIMESTAMP
           WHERE booking_id = $1
             AND status = 'auto_generated'
             AND actual_staff_id IS NULL
             AND photo_url IS NULL
             AND job_date ${dateOp} $2::date`,
          [bookingId, purgeConditionDate, actor, reason]
        );
        cancelledDccDailyJobs = delDccRes.rowCount || 0;
      }

      // Remove active route_stops when termination is effective today or earlier
      if (!effDate || effDate <= istToday) {
        const stopQuery = resolvedVehicleId
          ? await runner.query(
              `SELECT id FROM public.route_stops
               WHERE is_active = TRUE
                 AND (booking_id = $1 OR (vehicle_id = $2 AND booking_id IS NULL))`,
              [bookingId, resolvedVehicleId]
            )
          : await runner.query(
              `SELECT id FROM public.route_stops
               WHERE is_active = TRUE
                 AND booking_id = $1`,
              [bookingId]
            );
        if(['cancelled','expired'].includes(String(targetStatus||'').toLowerCase()) && stopQuery.rows.length) {
          const {DCC_BOOKING}=require('./dccCancellationImpactService');
          const dcc=(await runner.query(`SELECT 1 FROM public.bookings b WHERE b.id=$1 AND ${DCC_BOOKING}`,[bookingId])).rows.length;
          if(dcc)await require('./dccStopNoticeService').captureStopNotices(runner,{sourceType:'booking',sourceId:bookingId,routeStopIds:stopQuery.rows.map(r=>r.id),effectiveDate:istToday,reasonType:targetStatus==='expired'?'expired':'cancelled'});
        }
        for (const st of stopQuery.rows) {
          const stopped=await runner.query('UPDATE public.route_stops SET is_active=FALSE,updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND is_active=TRUE RETURNING id',[st.id]);
          removedRouteStops += stopped.rowCount||0;
        }
      }
    }

    return {
      cancelledJobs,
      stoppedSubscriptions,
      cancelledDccDailyJobs,
      removedRouteStops,
      relinkedToBookingId: otherActiveDccBookingId,
      survivingContractId: survivingContract?.id || null
    };
  };

  return client ? execute(client) : db.withTransaction(execute);
}

/**
 * De-allocate DCC route stops & pending daily jobs for a vehicle (or customer)
 * when a legacy subscription or customer service is stopped/cancelled directly.
 */
async function deallocateDccVehicleOperationalState({
  vehicleId = null,
  customerId = null
} = {}, client = null) {
  if ((!vehicleId && !customerId) || !isNeonActive()) {
    return { cancelledDccDailyJobs: 0, removedRouteStops: 0 };
  }
  const execute = async (runner) => {
    const istToday = getIstDateStr();
    let vehicleIds = [];
    if (vehicleId) {
      vehicleIds = [vehicleId];
    } else if (customerId) {
      const vRes = await runner.query(
        'SELECT id FROM public.vehicles WHERE customer_id = $1',
        [customerId]
      );
      vehicleIds = vRes.rows.map(r => r.id);
    }
    if (vehicleIds.length === 0) {
      return { cancelledDccDailyJobs: 0, removedRouteStops: 0 };
    }

    let cancelledDccDailyJobs = 0;
    let removedRouteStops = 0;
    for (const vId of vehicleIds) {
      const activeRes = await runner.query(
        `SELECT 1 FROM public.bookings b2
         WHERE b2.vehicle_id = $1 AND b2.status = 'active' AND ${ACTIVE_DCC_BOOKING_PREDICATE}
         LIMIT 1`,
        [vId]
      );
      if (activeRes.rows.length > 0) continue;

      const delRes = await runner.query(
        `DELETE FROM public.dcc_daily_jobs
         WHERE vehicle_id = $1
           AND status = 'auto_generated'
           AND actual_staff_id IS NULL
           AND photo_url IS NULL
           AND job_date >= $2::date`,
        [vId, istToday]
      );
      cancelledDccDailyJobs += delRes.rowCount || 0;

      const stopsRes = await runner.query(
        `SELECT id FROM public.route_stops WHERE vehicle_id = $1 AND is_active = TRUE`,
        [vId]
      );
      for (const st of stopsRes.rows) {
        if (repos.routes && typeof repos.routes.removeStopFromRoute === 'function') {
          await repos.routes.removeStopFromRoute(st.id, runner);
          removedRouteStops += 1;
        }
      }
    }
    return { cancelledDccDailyJobs, removedRouteStops };
  };
  return client ? execute(client) : db.withTransaction(execute);
}

/**
 * Idempotent reconciliation that cleans up any orphaned route_stops and pending
 * auto_generated dcc_daily_jobs left behind by previously cancelled/expired/deleted
 * bookings, vehicles, or customers.
 */
async function reconcileInactiveDccOperationalState(client = null) {
  if (!isNeonActive()) {
    return { relinkedStops: 0, removedStops: 0, purgedDailyJobs: 0, clearedBookingStaff: 0 };
  }
  const execute = async (runner) => {
    const istToday = getIstDateStr();

    // 1. Re-link active route_stops pointing to an inactive booking onto a newer active DCC booking for the same vehicle
    const relinkRes = await runner.query(
      `WITH active_match AS (
         SELECT DISTINCT ON (b2.vehicle_id) b2.vehicle_id, b2.id AS active_booking_id
         FROM public.bookings b2
         WHERE b2.status = 'active'
           AND b2.vehicle_id IS NOT NULL
           AND ${ACTIVE_DCC_BOOKING_PREDICATE}
         ORDER BY b2.vehicle_id, b2.created_at DESC
       )
       UPDATE public.route_stops rs
       SET booking_id = am.active_booking_id,
           updated_at = CURRENT_TIMESTAMP
       FROM active_match am, public.bookings old_b
       WHERE rs.is_active = TRUE
         AND rs.vehicle_id = am.vehicle_id
         AND rs.booking_id = old_b.id
         AND old_b.status <> 'active'`
    );

    // 2. Remove active route_stops whose vehicle/customer is deleted OR whose booking is inactive OR has no active DCC booking/subscription
    const orphanStopsRes = await runner.query(
      `SELECT rs.id
       FROM public.route_stops rs
       LEFT JOIN public.vehicles v ON rs.vehicle_id = v.id
       LEFT JOIN public.customers c ON v.customer_id = c.id
       LEFT JOIN public.bookings b ON rs.booking_id = b.id
       WHERE rs.is_active = TRUE
         AND (
           v.id IS NULL
           OR v.deleted_at IS NOT NULL
           OR v.is_active = FALSE
           OR c.id IS NULL
           OR c.deleted_at IS NOT NULL
           OR (
             (b.id IS NOT NULL AND b.status <> 'active')
             AND NOT EXISTS (
               SELECT 1 FROM public.contracts cnt
               WHERE cnt.asset_id = rs.vehicle_id
                 AND cnt.contract_type = 'dcc'
                 AND cnt.status = 'active'
                 AND cnt.end_date >= $1::date
             )
           )
           OR (
             b.id IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM public.contracts cnt
               WHERE cnt.asset_id = rs.vehicle_id
                 AND cnt.contract_type = 'dcc'
                 AND cnt.status = 'active'
                 AND cnt.end_date >= $1::date
             )
             AND NOT EXISTS (
               SELECT 1 FROM public.bookings b2
               WHERE b2.vehicle_id = rs.vehicle_id
                 AND b2.status = 'active'
                 AND ${ACTIVE_DCC_BOOKING_PREDICATE}
             )
           )
         )`
    , [istToday]);
    let removedStops = 0;
    for (const st of orphanStopsRes.rows) {
      if (repos.routes && typeof repos.routes.removeStopFromRoute === 'function') {
        await repos.routes.removeStopFromRoute(st.id, runner);
        removedStops += 1;
      }
    }

    // 3. Purge orphaned pending auto_generated dcc_daily_jobs from today onward
    const purgeRes = await runner.query(
      `DELETE FROM public.dcc_daily_jobs dj
       WHERE dj.status = 'auto_generated'
         AND dj.actual_staff_id IS NULL
         AND dj.photo_url IS NULL
         AND dj.job_date >= $1::date
         AND (
           EXISTS (
             SELECT 1 FROM public.vehicles v
             JOIN public.customers c ON v.customer_id = c.id
             WHERE v.id = dj.vehicle_id
               AND (v.deleted_at IS NOT NULL OR v.is_active = FALSE OR c.deleted_at IS NOT NULL)
           )
           OR (
             EXISTS (
               SELECT 1 FROM public.bookings b
               WHERE b.id = dj.booking_id
                 AND (
                   b.status <> 'active'
                   OR b.start_date > dj.job_date
                   OR (b.end_date IS NOT NULL AND b.end_date < dj.job_date)
                 )
             )
             AND NOT EXISTS (
               SELECT 1 FROM public.contracts cnt
               WHERE cnt.asset_id = dj.vehicle_id
                 AND cnt.contract_type = 'dcc'
                 AND cnt.status = 'active'
                 AND cnt.start_date <= dj.job_date
                 AND cnt.end_date >= dj.job_date
             )
           )
           OR (
             dj.booking_id IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM public.contracts cnt
               WHERE cnt.asset_id = dj.vehicle_id
                 AND cnt.contract_type = 'dcc'
                 AND cnt.status = 'active'
                 AND cnt.start_date <= dj.job_date
                 AND cnt.end_date >= dj.job_date
             )
             AND NOT EXISTS (
               SELECT 1 FROM public.bookings b2
               WHERE b2.vehicle_id = dj.vehicle_id
                 AND b2.status = 'active'
                 AND b2.start_date <= dj.job_date
                 AND (b2.end_date IS NULL OR b2.end_date >= dj.job_date)
                 AND ${ACTIVE_DCC_BOOKING_PREDICATE}
             )
           )
         )`,
      [istToday]
    );

    // 4. Clear stale assigned_dcc_staff_id on cancelled/expired bookings
    const clearStaffRes = await runner.query(
      `UPDATE public.bookings
       SET assigned_dcc_staff_id = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE status IN ('cancelled', 'expired')
         AND assigned_dcc_staff_id IS NOT NULL`
    );

    return {
      relinkedStops: relinkRes.rowCount || 0,
      removedStops,
      purgedDailyJobs: purgeRes.rowCount || 0,
      clearedBookingStaff: clearStaffRes.rowCount || 0
    };
  };
  return client ? execute(client) : db.withTransaction(execute);
}

/**
 * Cancel & Settle a central booking (DCC plan or package booking) atomically:
 * - Cancels booking, clears assigned_dcc_staff_id, sets end_date, updates amount & payment_status
 * - Cascades operational de-allocation (service_jobs, subscriptions, dcc_daily_jobs, route_stops)
 * - Flags customer notes if settlementMode === 'payment_denied'
 */
async function cancelAndSettleCentralBooking(opts = {}, actor = 'admin') {
  const bookingId = opts.bookingId || opts.id;
  if (!bookingId) throw new Error('Booking ID is required.');

  const reason = String(opts.reason || opts.cancellationReason || 'Cancelled by admin').trim();
  const remarks = String(opts.remarks || opts.cancellationRemarks || '').trim();
  const actorScope = opts.actorScope || null;
  const previewVersion = opts.previewVersion || null;
  const idempotencyKey = opts.idempotencyKey || null;
  const settlementSvc = require('./dccCancellationSettlementService');

  // Map unified decision -> legacy settlementMode when caller passes decision/settlements
  const primarySel = Array.isArray(opts.settlements) && opts.settlements.length > 0 ? opts.settlements[0] : null;
  const explicitDecision = opts.decision || primarySel?.decision || null;
  let settlementMode = String(opts.settlementMode || 'keep').trim().toLowerCase();
  let effectiveFinalCharge = opts.finalCharge !== undefined ? opts.finalCharge : primarySel?.finalCharge;
  if (explicitDecision) {
    if (explicitDecision === 'cancel_full') {
      settlementMode = 'waive';
      effectiveFinalCharge = 0;
    } else if (explicitDecision === 'charge_used' || explicitDecision === 'custom_amount') {
      settlementMode = 'prorata_pending';
    } else if (explicitDecision === 'keep_bill' || explicitDecision === 'defer_review') {
      settlementMode = 'keep';
    } else {
      throw Object.assign(new Error(`Invalid settlement decision '${explicitDecision}'.`), { statusCode: 400, code: 'INVALID_SETTLEMENT_DECISION' });
    }
  }

  const validModes = ['keep', 'waive', 'prorata_paid', 'prorata_pending', 'payment_denied'];
  if (!validModes.includes(settlementMode)) {
    throw new Error(`Invalid settlementMode '${settlementMode}'.`);
  }

  const istToday = getIstDateStr();
  const effectiveEndDate = (opts.effectiveEndDate && /^\d{4}-\d{2}-\d{2}$/.test(String(opts.effectiveEndDate).trim()))
    ? String(opts.effectiveEndDate).trim()
    : istToday;

  if (!isNeonActive()) {
    throw new Error('Central booking cancellation requires active database.');
  }

  return db.withTransaction(async (client) => {
    const existing = await repos.bookings.findByIdForUpdate(bookingId, client);
    if (!existing) {
      throw new Error(`Booking '${bookingId}' not found.`);
    }
    if(existing.contract_id) {
      const linked=(await client.query('SELECT contract_type,status FROM public.contracts WHERE id=$1',[existing.contract_id])).rows[0];
      if(linked?.contract_type==='dcc' && linked.status==='active') {
        throw Object.assign(new Error('Cancel the linked DCC contract in DCC Lifecycle before using Finance settlement.'),{statusCode:409,code:'DCC_USE_CONTRACT_LIFECYCLE'});
      }
    }
    const curStatus = String(existing.status || '').toLowerCase();
    if (['cancelled', 'expired', 'completed'].includes(curStatus)) {
      throw new Error(`Cannot cancel booking in '${curStatus}' status.`);
    }

    const paidRes = await client.query(
      `SELECT COALESCE(SUM(pa.allocated_amount), 0)::NUMERIC(12,2) AS confirmed_paid
       FROM public.payment_allocations pa
       JOIN public.payments p ON pa.payment_id = p.id
       WHERE pa.booking_id = $1 AND pa.status = 'active' AND p.verification_status = 'confirmed'`,
      [bookingId]
    );
    const confirmedPaid = Math.max(0, Number(paidRes.rows[0]?.confirmed_paid || 0));

    // Enforce Finance permission when reducing/waiving charges via unified decision API
    if (explicitDecision && ['cancel_full', 'charge_used', 'custom_amount'].includes(explicitDecision) && actorScope) {
      const permCheck = settlementSvc.evaluateBookingSettlementOptions({
        booking: existing,
        confirmedPaid,
        isBundled: false,
        suggestedCharge: 0,
        actorScope,
      });
      if (!permCheck.canWaiveOrAdjust) {
        throw Object.assign(
          new Error('Finance permission is required to waive or adjust this booking bill.'),
          { statusCode: 403, code: 'FINANCE_PERMISSION_DENIED' }
        );
      }
    }

    // Check optimistic concurrency previewVersion when supplied
    if (previewVersion) {
      const liveDocsRes = await client.query(
        `SELECT id, document_status, outstanding_balance, allocated_amount FROM public.billing_documents WHERE booking_id = $1 AND document_status = 'issued' ORDER BY id`,
        [bookingId]
      ).catch(() => ({ rows: [] }));
      const startStr = toYmdDate(existing.start_date) || istToday;
      const endStr = toYmdDate(existing.end_date) || '2099-12-31';
      const servedRes = existing.vehicle_id
        ? await client.query(
            `SELECT COUNT(DISTINCT job_date)::int AS cnt FROM public.dcc_daily_jobs
             WHERE vehicle_id = $1 AND job_date >= $2::date AND job_date <= $3::date
               AND (booking_id = $4 OR booking_id IS NULL) AND status IN ('completed','done','cleaned')`,
            [existing.vehicle_id, startStr, endStr, bookingId]
          ).catch(() => ({ rows: [{ cnt: 0 }] }))
        : { rows: [{ cnt: 0 }] };
      const washRes = await client.query(
        `SELECT COUNT(*)::int AS cnt FROM public.service_jobs WHERE booking_id = $1 AND deleted_at IS NULL AND status IN ('completed','verified')`,
        [bookingId]
      ).catch(() => ({ rows: [{ cnt: 0 }] }));
      const liveHash = require('crypto').createHash('sha256')
        .update(JSON.stringify({
          bookingId: String(existing.id),
          status: String(existing.status),
          totalBill: Math.max(0, Number(existing.total_amount || 0)),
          confirmedPaid,
          daysServed: Number(servedRes.rows[0]?.cnt || 0),
          completedWashes: Number(washRes.rows[0]?.cnt || 0),
          docs: liveDocsRes.rows.map((d) => ({ id: d.id, status: d.document_status, out: Number(d.outstanding_balance || 0), alloc: Number(d.allocated_amount || 0) })),
        }))
        .digest('hex')
        .slice(0, 24);
      if (String(liveHash) !== String(previewVersion)) {
        throw Object.assign(
          new Error('Booking usage or payment status changed since preview. Review the updated summary before confirming.'),
          { statusCode: 409, code: 'CANCELLATION_PREVIEW_STALE' }
        );
      }
    }

    const origAmount = Math.max(0, Number(existing.total_amount) || 0);
    const rawSettledInput = effectiveFinalCharge !== undefined ? effectiveFinalCharge : opts.settledAmount;
    const hasSettledAmount = rawSettledInput !== undefined && rawSettledInput !== null && rawSettledInput !== '';
    const parsedSettled = hasSettledAmount ? Number(rawSettledInput) : origAmount;
    if (hasSettledAmount && (!Number.isFinite(parsedSettled) || parsedSettled < 0)) {
      throw Object.assign(new Error('Final charge must be a valid non-negative number.'), { statusCode: 400, code: 'INVALID_FINAL_CHARGE' });
    }
    if (explicitDecision === 'custom_amount' && parsedSettled > origAmount + 0.001) {
      throw Object.assign(
        new Error(`Final charge (₹${parsedSettled.toFixed(2)}) cannot exceed the original bill (₹${origAmount.toFixed(2)}).`),
        { statusCode: 400, code: 'FINAL_CHARGE_EXCEEDS_BILL' }
      );
    }

    let nextTotalAmount = origAmount;
    let settlementTag = '';
    let deferredFinanceReview = explicitDecision === 'defer_review';

    if (settlementMode === 'waive') {
      // Waive remaining unpaid dues; never reduce total below already-confirmed payments
      if (explicitDecision === 'cancel_full' && confirmedPaid > 0) {
        deferredFinanceReview = true;
        nextTotalAmount = confirmedPaid;
        settlementTag = `[Remaining Due Waived; Confirmed Paid: ₹${confirmedPaid} — Excess Finance Review Required]`;
      } else {
        nextTotalAmount = confirmedPaid;
        settlementTag = confirmedPaid > 0
          ? `[Remaining Due Waived; Confirmed Paid: ₹${confirmedPaid}]`
          : '[Waived / No Charge]';
      }
    } else if (settlementMode === 'prorata_paid') {
      if (parsedSettled < confirmedPaid - 0.001) {
        throw Object.assign(
          new Error(`Final charge (₹${parsedSettled.toFixed(2)}) is less than already received payment (₹${confirmedPaid.toFixed(2)}). Send to Finance for allocation reversal / refund review — payments are never reversed automatically.`),
          { statusCode: 409, code: 'ALLOCATION_RESOLUTION_REQUIRED' }
        );
      }
      nextTotalAmount = parsedSettled;
      settlementTag = `[Settled Pro-Rata: ₹${parsedSettled}]`;
    } else if (settlementMode === 'prorata_pending') {
      if (parsedSettled < confirmedPaid - 0.001) {
        throw Object.assign(
          new Error(`Final charge (₹${parsedSettled.toFixed(2)}) is less than already received payment (₹${confirmedPaid.toFixed(2)}). Send to Finance for allocation reversal / refund review — payments are never reversed automatically.`),
          { statusCode: 409, code: 'ALLOCATION_RESOLUTION_REQUIRED' }
        );
      }
      nextTotalAmount = parsedSettled;
      settlementTag = `[Pro-Rata Pending: ₹${parsedSettled}]`;
    } else if (settlementMode === 'payment_denied') {
      if (parsedSettled < confirmedPaid - 0.001) {
        throw new Error(`Settled amount (₹${parsedSettled}) cannot be less than already-confirmed payments (₹${confirmedPaid}).`);
      }
      nextTotalAmount = parsedSettled;
      settlementTag = `[PAYMENT DENIED: ₹${parsedSettled} unpaid]`;
    } else if (deferredFinanceReview) {
      settlementTag = '[DEFERRED FINANCE REVIEW]';
    }

    const noteParts = [`[CANCELLED | ${reason}]`];
    if (remarks) noteParts.push(remarks);
    if (settlementTag) noteParts.push(settlementTag);
    const cancelNoteLine = noteParts.join(' ');
    const combinedNotes = existing.notes
      ? `${String(existing.notes).trim()}\n${cancelNoteLine}`
      : cancelNoteLine;

    const existingStartYmd = toYmdDate(existing.start_date);
    const clampedEndDate = (existingStartYmd && effectiveEndDate < existingStartYmd)
      ? existingStartYmd
      : effectiveEndDate;

    const invCheckRes = await client.query(
      `SELECT id, document_number, total_amount, COALESCE(credited_amount, 0) AS credited_amount, COALESCE(written_off_amount, 0) AS written_off_amount, outstanding_balance
       FROM public.billing_documents
       WHERE booking_id = $1
         AND doc_type IN ('standard_service_bill', 'tax_invoice', 'bill_of_supply')
         AND document_status = 'issued'
       ORDER BY created_at DESC LIMIT 1`,
      [bookingId]
    );
    const issuedDoc = invCheckRes.rows[0] || null;
    if (issuedDoc) {
      const netInvoiceTotal = Math.max(
        0,
        Math.round((Number(issuedDoc.total_amount || 0) - Number(issuedDoc.credited_amount || 0) - Number(issuedDoc.written_off_amount || 0)) * 100) / 100
      );
      if (nextTotalAmount < netInvoiceTotal - 0.01) {
        const err = new Error(
          `Issued document ${issuedDoc.document_number || issuedDoc.id} has net billed total ₹${netInvoiceTotal}. Issue a Credit Note or Write-Off before reducing the booking total to ₹${nextTotalAmount}.`
        );
        err.statusCode = 409;
        err.code = 'ISSUED_INVOICE_ADJUSTMENT_REQUIRED';
        throw err;
      }
    }

    await repos.bookings.updateBooking(bookingId, {
      status: 'cancelled',
      assignedDccStaffId: null,
      endDate: clampedEndDate,
      totalAmount: nextTotalAmount,
      notes: combinedNotes
    }, client);

    await client.query(
      `UPDATE public.billing_documents
       SET document_status = 'void_draft',
           settlement_status = 'not_applicable',
           cancelled_amount = total_amount,
           outstanding_balance = 0,
           voided_by = $2,
           voided_at = CURRENT_TIMESTAMP,
           void_reason = $3,
           version = version + 1
       WHERE booking_id = $1 AND document_status = 'draft'`,
      [bookingId, actor, reason || 'Booking cancelled']
    );

    await client.query(
      `UPDATE public.booking_consumables
       SET status = 'cancelled', reserved_qty = 0, updated_at = CURRENT_TIMESTAMP
       WHERE booking_id = $1 AND status <> 'cancelled'`,
      [bookingId]
    );
    await getCanonicalEntitlementsRepo().syncBookingEntitlementEvent({
      bookingId,
      eventType: 'cancel',
      actor,
      reason,
      idempotencyKey: `cancel:booking:${bookingId}`,
      client,
    });

    // Enforce total_amount = paid_amount + due_amount and derive payment_status solely from confirmed allocations
    const updatedBooking = await repos.payments.recalculateBookingPaymentSummary(bookingId, client);
    const finalPaymentStatus = updatedBooking ? updatedBooking.payment_status : (existing.payment_status || 'unpaid');

    const dealloc = await deallocateBookingOperationalState({
      bookingId,
      vehicleId: existing.vehicle_id,
      customerId: existing.customer_id,
      reason,
      actor,
      effectiveEndDate,
      targetStatus: 'cancelled',
      cancelNoteLine
    }, client);

    // Tag customer notes if payment denied so future bookings surface a warning
    if (settlementMode === 'payment_denied' && existing.customer_id) {
      const denyTag = `[PAYMENT DENIED: ₹${parsedSettled} on ${istToday} - ${reason}]`;
      await client.query(
        `UPDATE public.customers
         SET notes = CASE
           WHEN notes IS NULL OR BTRIM(notes) = '' THEN $2
           WHEN POSITION($2 IN notes) > 0 THEN notes
           ELSE notes || E'\n' || $2
         END,
         updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [existing.customer_id, denyTag]
      );
    }

    if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
      await repos.auditLogs.logChange({
        entityType: 'booking',
        entityId: bookingId,
        action: 'CANCEL_AND_SETTLE',
        changedBy: actor,
        afterState: {
          status: 'cancelled',
          reason,
          settlementMode,
          settledAmount: nextTotalAmount,
          paymentStatus: finalPaymentStatus,
          stoppedSubscriptions: dealloc.stoppedSubscriptions,
          cancelledJobs: dealloc.cancelledJobs,
          cancelledDccDailyJobs: dealloc.cancelledDccDailyJobs,
          removedRouteStops: dealloc.removedRouteStops
        }
      }, client);
    }

    return {
      success: true,
      booking: updatedBooking,
      cancelledJobs: dealloc.cancelledJobs,
      stoppedSubscriptions: dealloc.stoppedSubscriptions,
      cancelledDccDailyJobs: dealloc.cancelledDccDailyJobs,
      removedRouteStops: dealloc.removedRouteStops,
      settlementMode,
      decision: explicitDecision || null,
      deferredFinanceReview,
      settledAmount: nextTotalAmount,
      paymentStatus: finalPaymentStatus,
      idempotencyKey: idempotencyKey || null,
      message: deferredFinanceReview
        ? 'Service stopped. Billing marked for Finance review.'
        : 'Booking cancelled and settled cleanly.'
    };
  });
}

async function rescheduleJob({
  jobId,
  scheduledDate,
  scheduledTime = null,
  staffId = undefined,
  reason = null,
  actor = 'admin'
} = {}) {
  if (!jobId) throw new Error('Job ID is required to reschedule.');
  const targetDate = String(scheduledDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    throw new Error('Valid scheduledDate (YYYY-MM-DD) is required.');
  }
  const cleanReason = (reason || 'Rescheduled by admin').trim();

  if (!isNeonActive()) {
    const job = localJobsStore.find(j => j.id === jobId);
    if (!job) throw new Error(`Job '${jobId}' not found.`);
    if (job.status === 'completed' || job.status === 'verified' || job.status === 'in_progress') {
      throw new Error(`Cannot reschedule job in '${job.status}' status.`);
    }
    job.scheduled_date = targetDate;
    if (scheduledTime !== null) job.scheduled_time = scheduledTime;
    if (staffId !== undefined) job.staff_id = staffId || null;
    if (job.status === 'cancelled') job.status = job.staff_id ? 'assigned' : 'scheduled';
    job.updated_at = new Date().toISOString();
    return { success: true, job, message: 'Booking rescheduled successfully.' };
  }

  return db.withTransaction(async (client) => {
    const existing = await repos.serviceJobs.findByIdForUpdate(jobId, client);
    if (!existing) throw new Error(`Job '${jobId}' not found.`);
    if (['completed', 'verified', 'in_progress'].includes(existing.status)) {
      throw new Error(`Cannot reschedule job in '${existing.status}' status.`);
    }

    let nextStaffObj = null;
    let nextStaffId = existing.assigned_staff_id;
    if (staffId !== undefined) {
      if (!staffId) {
        nextStaffId = null;
      } else {
        nextStaffObj = await resolveAuthoritativeStaff(staffId, client);
        nextStaffId = nextStaffObj.id;
      }
    }

    const effTime = scheduledTime !== undefined && scheduledTime !== null
      ? String(scheduledTime).slice(0, 5)
      : (existing.scheduled_time ? String(existing.scheduled_time).slice(0, 5) : null);

    // BC-11 / F-03: Enforce unified scheduling policy & DB staff_time_reservations on reschedule
    const policyRes = await schedulingPolicyService.validateAndLockSchedule(client, {
      serviceId: existing.service_id || null,
      serviceCategory: existing.service_category || null,
      scheduledDate: targetDate,
      scheduledTime: effTime,
      durationMinutes: existing.duration_minutes || null,
      staffId: nextStaffId || null,
      excludeJobId: jobId,
      excludeReservationId: existing.slot_reservation_id || null,
      checkCalendar: true,
      checkSlotCapacity: Boolean(effTime),
      checkLeave: Boolean(nextStaffId),
      checkOverlap: Boolean(nextStaffId && effTime),
      allowMissingDuration: !effTime,
    });
    if (nextStaffId && policyRes.staffRow) {
      await schedulingPolicyService.syncStaffTimeReservation(client, {
        staffId: nextStaffId,
        sourceType: 'service_job',
        sourceId: jobId,
        bookingId: existing.booking_id || null,
        scheduledDate: policyRes.dateYmd,
        scheduledTime: effTime,
        durationMinutes: policyRes.durationMinutes,
        bufferBeforeMinutes: policyRes.bufferBeforeMinutes,
        bufferAfterMinutes: policyRes.bufferAfterMinutes,
        status: 'confirmed',
      });
    } else if (!nextStaffId) {
      await schedulingPolicyService.releaseStaffTimeReservation(client, {
        sourceType: 'service_job',
        sourceId: jobId,
        status: 'released',
      });
    }

    if (existing.status === 'cancelled' && existing.booking_id) {
      const dec = await repos.bookings.decrementRemainingCount(existing.booking_id, 1, client);
      if (!dec) {
        throw new Error('Cannot reopen cancelled job: linked package has no remaining washes.');
      }
      if (repos.bookingConsumables && typeof repos.bookingConsumables.reserveCredit === 'function') {
        await repos.bookingConsumables.reserveCredit(existing.booking_id, existing.service_id, client);
      }
      await getCanonicalEntitlementsRepo().syncBookingEntitlementEvent({
        bookingId: existing.booking_id,
        serviceId: existing.service_id || null,
        eventType: 'reserve',
        quantity: 1,
        workOccurrenceId: jobId,
        idempotencyKey: `reserve:reschedule:${jobId}:${targetDate}`,
        actor: actor || 'admin',
        reason: cleanReason || 'Cancelled job rescheduled/re-reserved',
        client,
      });
    }

    const nextStatus = nextStaffId ? 'assigned' : 'scheduled';
    const resetEnrolled = existing.status === 'enrolled' || existing.status === 'cancelled';
    const fromDate = toYmdDate(existing.scheduled_date) || 'Unscheduled';
    const reschedLine = `[Rescheduled ${fromDate} → ${targetDate}${scheduledTime ? ` (${scheduledTime})` : ''}: ${cleanReason}]`;
    const combinedNotes = [existing.notes, reschedLine].filter(Boolean).join('\n');

    const updated = await repos.serviceJobs.rescheduleJob(jobId, {
      scheduledDate: targetDate,
      assignedStaffId: staffId !== undefined ? nextStaffId : undefined,
      status: nextStatus,
      notes: combinedNotes,
      resetEnrolled
    }, client);

    if (!updated) {
      throw new Error(`Could not reschedule job '${jobId}' in status '${existing.status}'.`);
    }

    if (repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
      await repos.auditLogs.logChange({
        entityType: 'service_job',
        entityId: jobId,
        action: 'BOOKING_RESCHEDULED',
        changedBy: actor || 'admin',
        beforeState: {
          customerId: existing.customer_id,
          status: existing.status,
          scheduledDate: fromDate,
          assignedStaffId: existing.assigned_staff_id
        },
        afterState: {
          customerId: existing.customer_id,
          status: nextStatus,
          scheduledDate: targetDate,
          scheduledTime: scheduledTime || null,
          assignedStaffId: nextStaffId,
          staffName: nextStaffObj ? nextStaffObj.name : null,
          reason: cleanReason
        }
      }, client).catch(() => null);
    }

    const hydrated = await repos.serviceJobs.findById(jobId, client);
    return {
      success: true,
      job: hydrated || updated,
      message: 'Booking rescheduled successfully.'
    };
  });
}

async function getCustomerTimeline(customerId, { limit = 80 } = {}) {
  if (!customerId) throw new Error('Customer ID is required.');
  if (!isNeonActive()) return { success: true, events: [] };

  const [jobsRes, dccRes, bookingsRes] = await Promise.all([
    db.query(
      `SELECT j.id, j.service_category, j.status, j.scheduled_date, j.enrolled_at, j.started_at, j.completed_at, j.verified_at, j.verified_by,
              j.before_photos, j.after_photos, j.notes, j.created_at, j.updated_at,
              s.name AS staff_name, s.staff_code, svc.name AS service_name, v.registration_no
       FROM public.service_jobs j
       LEFT JOIN public.staff s ON j.assigned_staff_id = s.id
       LEFT JOIN public.services svc ON j.service_id = svc.id
       LEFT JOIN public.vehicles v ON j.vehicle_id = v.id
       WHERE j.customer_id = $1
       ORDER BY j.created_at DESC
       LIMIT 100`,
      [customerId]
    ),
    db.query(
      `SELECT d.id, d.job_date, d.status, d.notes, d.admin_notes, d.photo_url, d.completed_at, d.created_at,
              s.name AS staff_name, s.staff_code, v.registration_no
       FROM public.dcc_daily_jobs d
       LEFT JOIN public.staff s ON COALESCE(d.actual_staff_id, d.assigned_staff_id) = s.id
       LEFT JOIN public.vehicles v ON d.vehicle_id = v.id
       WHERE d.customer_id = $1
       ORDER BY d.job_date DESC, d.created_at DESC
       LIMIT 60`,
      [customerId]
    ),
    db.query(
      `SELECT id FROM public.bookings WHERE customer_id = $1`,
      [customerId]
    )
  ]);

  const entityIds = [
    String(customerId),
    ...jobsRes.rows.map(r => String(r.id)),
    ...bookingsRes.rows.map(r => String(r.id))
  ];

  const logsRes = await db.query(
    `SELECT id, entity_type, entity_id, action, changed_by, before_state, after_state, created_at
     FROM public.audit_logs
     WHERE entity_id = ANY($1::text[])
        OR after_state->>'customerId' = $2
        OR before_state->>'customerId' = $2
     ORDER BY created_at DESC
     LIMIT $3`,
    [entityIds, String(customerId), Math.max(20, Math.min(200, Number(limit) || 80))]
  );

  const events = [];

  for (const log of logsRes.rows) {
    const after = (log.after_state && typeof log.after_state === 'object') ? log.after_state : {};
    const before = (log.before_state && typeof log.before_state === 'object') ? log.before_state : {};
    const act = String(log.action || '').toUpperCase();
    let category = 'system';
    let title = act.replace(/_/g, ' ');
    const parts = [];

    if (act.includes('RESCHEDULE')) {
      category = 'reschedule';
      title = `Rescheduled (${before.scheduledDate || '—'} → ${after.scheduledDate || '—'})`;
      if (after.scheduledTime) parts.push(`Slot: ${after.scheduledTime}`);
      if (after.reason) parts.push(`Reason: ${after.reason}`);
      if (after.staffName) parts.push(`Staff: ${after.staffName}`);
    } else if (act.includes('EXCEPTION') || act.includes('FAIL') || act.includes('CANCEL')) {
      category = 'exception';
      title = act.includes('EXCEPTION') || act.includes('FAIL') ? 'On-Site Exception / Refusal' : 'Booking Cancelled';
      if (after.reason) parts.push(`Reason: ${after.reason}`);
      if (after.remarks) parts.push(`Remarks: ${after.remarks}`);
    } else if (act.includes('ASSIGN')) {
      category = 'assignment';
      title = act.includes('REASSIGN') ? 'Staff Reassigned' : 'Booking & Staff Assigned';
      if (after.staffName) parts.push(`Staff: ${after.staffName}`);
      if (after.scheduledDate) parts.push(`Date: ${after.scheduledDate}`);
    } else if (act.includes('VERIF')) {
      category = 'completed';
      title = 'Admin Verified & Approved';
      if (after.notes) parts.push(after.notes);
    } else if (act.includes('COMPLET')) {
      category = 'completed';
      title = 'Service Completed by Staff';
      if (after.notes) parts.push(after.notes);
    } else if (act.includes('START')) {
      category = 'execution';
      title = 'Service Started';
    } else if (act.includes('ENROLL')) {
      category = 'execution';
      title = 'Accepted by Staff';
    } else if (act.includes('BOOKING_CREATED') || act === 'CREATE') {
      category = 'booking';
      title = act === 'CREATE' ? 'Customer Profile Created' : `Booking Created (${after.serviceType || after.serviceCategory || 'Service'})`;
      if (after.scheduledDate) parts.push(`Scheduled: ${after.scheduledDate}`);
      if (after.staffName) parts.push(`Staff: ${after.staffName}`);
    } else if (act === 'UPDATE') {
      category = 'system';
      const ent = String(log.entity_type || '').toLowerCase();
      title = ent.includes('booking') ? 'Package / Booking Updated'
        : (ent.includes('job') ? 'Service Job Updated' : 'Customer Profile Updated');
      if (after.reason) parts.push(`Reason: ${after.reason}`);
      const changedKeys = Object.keys(after).filter(k => k !== 'updatedAt' && k !== 'updated_at' && k !== 'customerId' && k !== 'reason' && JSON.stringify(before[k]) !== JSON.stringify(after[k]));
      if (changedKeys.length) parts.push(`Updated: ${changedKeys.slice(0, 4).join(', ')}`);
    }

    events.push({
      id: `audit_${log.id}`,
      timestamp: log.created_at,
      category,
      action: act,
      title,
      details: parts.join(' • '),
      actor: log.changed_by || 'system',
      entityId: log.entity_id,
      photos: []
    });
  }

  for (const d of dccRes.rows) {
    if (d.status === 'auto_generated') continue;
    const noteText = `${d.notes || ''} ${d.admin_notes || ''}`;
    const hasNotAvailNote = /car_not_present|car\s*nhi\s*hai|car\s*nahi\s*hai|car\s*not\s*(available|present)|not\s*available/i.test(noteText);
    const isException = d.status !== 'completed' || hasNotAvailNote;
    const excTitle = d.status !== 'completed'
      ? `Daily Clean: ${String(d.status).replace(/_/g, ' ')}`
      : 'Daily Clean: car not available';
    events.push({
      id: `dcc_${d.id}`,
      timestamp: d.completed_at || d.created_at,
      category: isException ? 'exception' : 'completed',
      action: isException && d.status === 'completed' ? 'DCC_CAR_NOT_AVAILABLE' : `DCC_${String(d.status || '').toUpperCase()}`,
      title: isException ? excTitle : 'Daily Clean Completed',
      details: [d.registration_no, d.staff_name ? `${d.staff_name} (${d.staff_code || ''})` : '', d.notes || d.admin_notes].filter(Boolean).join(' • '),
      actor: d.staff_name || 'staff',
      entityId: d.id,
      photos: d.photo_url ? [d.photo_url] : []
    });
  }

  events.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  return {
    success: true,
    events: events.slice(0, Math.max(20, Math.min(200, Number(limit) || 80)))
  };
}

async function getConsumablesWatchlist({ daysWindow = 7, limit = 50 } = {}) {
  const todayIst = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());

  if (!isNeonActive()) {
    return {
      success: true,
      operationalDate: todayIst,
      summary: { expiredCount: 0, expiringWithCredits: 0, expiringRenewals: 0, unscheduledPacks: 0 },
      items: []
    };
  }

  const winDays = Math.max(1, Math.min(30, Number(daysWindow) || 7));
  const res = await db.query(
    `SELECT b.id, b.customer_id, b.package_id, b.service_id, b.asset_type, b.vehicle_id, b.solar_id,
            b.frequency, b.start_date, b.end_date, b.total_count, b.remaining_count, b.payment_status,
            c.name AS customer_name, c.phone AS customer_phone,
            COALESCE(p.name, svc.name, 'Service Package') AS plan_name,
            v.registration_no, si.panel_count,
            st.name AS staff_name, st.staff_code,
            (
              SELECT COUNT(*)::int FROM public.service_jobs sj
              WHERE sj.booking_id = b.id
                AND sj.status IN ('scheduled', 'assigned', 'enrolled', 'in_progress')
            ) AS open_jobs_count
     FROM public.bookings b
     JOIN public.customers c ON b.customer_id = c.id AND c.deleted_at IS NULL
     LEFT JOIN public.packages p ON b.package_id = p.id
     LEFT JOIN public.services svc ON b.service_id = svc.id
     LEFT JOIN public.vehicles v ON b.vehicle_id = v.id
     LEFT JOIN public.solar_installations si ON b.solar_id = si.id
     LEFT JOIN public.staff st ON b.assigned_dcc_staff_id = st.id
     WHERE b.status = 'active'
       AND (
         (b.end_date IS NOT NULL AND b.end_date <= ($1::date + ($2 * INTERVAL '1 day')))
         OR b.remaining_count > 0
       )
     ORDER BY b.end_date ASC NULLS LAST, b.remaining_count DESC
     LIMIT 300`,
    [todayIst, winDays]
  );

  const todayMs = Date.parse(todayIst + 'T00:00:00Z');
  let expiredCount = 0;
  let expiringWithCredits = 0;
  let expiringRenewals = 0;
  let unscheduledPacks = 0;
  const items = [];

  for (const r of res.rows) {
    const endStr = toYmdDate(r.end_date);
    const daysLeft = endStr ? Math.round((Date.parse(endStr + 'T00:00:00Z') - todayMs) / 86400000) : null;
    const rem = Number(r.remaining_count || 0);
    const total = Number(r.total_count || 0);
    const openJobs = Number(r.open_jobs_count || 0);

    let alertType = null;
    let priority = 9;
    if (daysLeft !== null && daysLeft < 0) {
      expiredCount += 1;
      alertType = 'EXPIRED_STILL_ACTIVE';
      priority = 0;
    } else if (daysLeft !== null && daysLeft <= 5 && rem > 0) {
      expiringWithCredits += 1;
      expiringRenewals += 1;
      alertType = 'EXPIRING_WITH_CREDITS';
      priority = 1;
    } else if (daysLeft !== null && daysLeft <= winDays) {
      expiringRenewals += 1;
      alertType = 'EXPIRING_RENEWAL';
      priority = 2;
    } else if (rem > 0 && openJobs === 0 && r.frequency !== 'daily' && r.frequency !== 'alternate') {
      unscheduledPacks += 1;
      alertType = 'CREDITS_AVAILABLE';
      priority = 3;
    } else if (rem > 0 && openJobs === 0) {
      unscheduledPacks += 1;
    }

    if (alertType) {
      items.push({
        bookingId: r.id,
        customerId: r.customer_id,
        customerName: r.customer_name,
        customerPhone: r.customer_phone,
        planName: r.plan_name,
        assetLabel: r.panel_count ? `${r.panel_count} Solar Panels` : (r.registration_no || 'Vehicle'),
        frequency: r.frequency || 'one_time',
        endDate: endStr,
        daysLeft,
        totalCount: total,
        remainingCount: rem,
        openJobsCount: openJobs,
        staffName: r.staff_name || null,
        alertType,
        priority
      });
    }
  }

  items.sort((a, b) => a.priority - b.priority || (a.daysLeft ?? 999) - (b.daysLeft ?? 999));
  return {
    success: true,
    operationalDate: todayIst,
    summary: { expiredCount, expiringWithCredits, expiringRenewals, unscheduledPacks },
    items: items.slice(0, Math.max(10, Math.min(200, Number(limit) || 50)))
  };
}

async function getDueConsumables({ daysAhead = 7, limit = 100 } = {}) {
  if (!isNeonActive() || !repos.bookingConsumables) {
    return { success: true, items: [] };
  }
  const items = await repos.bookingConsumables.findDueConsumables({ daysAhead, limit });
  return { success: true, items };
}

async function bulkScheduleConsumables({ items = [], actor = 'admin' } = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('At least one consumable item is required.');
  }
  if (!isNeonActive()) {
    throw new Error('Bulk consumable scheduling requires Neon PostgreSQL.');
  }
  const createdJobs = [];
  const errors = [];

  for (const item of items) {
    try {
      const cRes = await db.query(
        `SELECT bc.*, b.asset_type, b.vehicle_id, b.solar_id, b.location_id, s.name AS service_name
         FROM public.booking_consumables bc
         JOIN public.bookings b ON bc.booking_id = b.id
         JOIN public.services s ON bc.service_id = s.id
         WHERE bc.id = $1 LIMIT 1`,
        [item.consumableId]
      );
      const row = cRes.rows[0];
      if (!row) {
        errors.push({ consumableId: item.consumableId, error: 'Consumable not found' });
        continue;
      }
      const res = await createBooking({
        customerId: row.customer_id,
        vehicleId: row.vehicle_id,
        solarId: row.solar_id,
        locationId: row.location_id,
        serviceId: row.service_id,
        serviceCategoryId: row.service_category,
        serviceType: row.service_name,
        bookingId: row.booking_id,
        entitlementAccountId: row.booking_id,
        scheduledDate: item.scheduledDate || getIstDateStr(),
        scheduledTime: item.scheduledTime || '09:00 AM - 11:00 AM',
        staffId: item.staffId || row.preferred_staff_id || null,
        paymentStatus: 'paid',
        servicePrice: 0,
        bookingSource: 'admin'
      }, actor);
      createdJobs.push(res.job || res);
    } catch (err) {
      errors.push({ consumableId: item.consumableId, error: err.message });
    }
  }

  return {
    success: createdJobs.length > 0,
    createdCount: createdJobs.length,
    errorCount: errors.length,
    jobs: createdJobs,
    errors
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
  computeProRataSettlement,
  toYmdDate,
  getBookingCancellationPreview,
  cancelAndSettleCentralBooking,
  deallocateBookingOperationalState,
  deallocateDccVehicleOperationalState,
  reconcileInactiveDccOperationalState,
  failJob,
  rescheduleJob,
  getCustomerTimeline,
  getConsumablesWatchlist,
  getDueConsumables,
  bulkScheduleConsumables,
  getCustomerBookingsAndHistory,
  __resetLocalStore
};
