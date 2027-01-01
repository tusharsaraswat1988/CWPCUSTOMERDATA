/**
 * =========================================================================
 * CWP DATA APP - STAFF PORTAL SERVICE
 * Phase 4: Field-Usable Staff Portal with Strict Data Isolation
 * =========================================================================
 */

const crypto = require('crypto');
const db = require('../db/index');
const repos = require('../db/repositories/index');
const staffCapabilityService = require('./staffCapabilityService');
const mediaSecurityService = require('./mediaSecurityService');
const addressFoundationService = require('./addressFoundationService');

function getCategoryMeta(categoryId) {
  const CAT_MAP = {
    dcc: { name: 'Daily Car Cleaning', nameHi: 'दैनिक कार सफाई', icon: 'directions_car', iconEmoji: '🚗' },
    car_wash: { name: 'Car Wash', nameHi: 'कार वॉश', icon: 'local_car_wash', iconEmoji: '🚿' },
    car_washing: { name: 'Car Wash', nameHi: 'कार वॉश', icon: 'local_car_wash', iconEmoji: '🚿' },
    solar: { name: 'Solar Panel Cleaning', nameHi: 'सोलर पैनल सफाई', icon: 'solar_power', iconEmoji: '☀️' },
    solar_cleaning: { name: 'Solar Panel Cleaning', nameHi: 'सोलर पैनल सफाई', icon: 'solar_power', iconEmoji: '☀️' },
    detailing: { name: 'Detailing', nameHi: 'डिटेलिंग', icon: 'auto_awesome', iconEmoji: '✨' },
    car_detailing: { name: 'Detailing', nameHi: 'डिटेलिंग', icon: 'auto_awesome', iconEmoji: '✨' }
  };
  return CAT_MAP[categoryId] || null;
}

function resolveHistoryCategoryFilter(rawCategory) {
  if (!rawCategory || rawCategory === 'all') return null;
  const c = String(rawCategory).toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (c === 'dcc' || c === 'daily_car_cleaning') return 'dcc';
  if (c === 'car_wash' || c === 'car_washing') return 'car_wash';
  if (c === 'solar' || c === 'solar_cleaning' || c === 'solar_panel_cleaning') return 'solar';
  if (c === 'detailing' || c === 'car_detailing' || c === 'interior_detailing' || c === 'exterior_detailing') return 'detailing';
  throw new Error(`Invalid service category filter '${rawCategory}'.`);
}

/**
 * Computes deterministic ETag / version hash from staff payload
 */
function computeStaffDataVersion(data) {
  const str = JSON.stringify({
    staffId: data.staffId,
    staffName: data.staffName,
    workType: data.workType,
    serviceCapabilities: data.serviceCapabilities,
    stopNotices: (data.dccStopNotices || []).map(n=>[n.id,n.dayNumber,n.acknowledged]),
    dc: (data.dailyCarCleaning || []).map(c => [c.dccJobId || c.vehicleId, c.customerName, c.vehicle, c.vehicleVerificationStatus, c.active, c.isStopped, c.stoppedReason, c.status, c.completedToday, c.sequenceOrder]),
    cw: (data.carWashing || []).map(j => [j.jobId || j.id, j.status, j.vehicleVerificationStatus, j.scheduledDate, j.scheduledTime, j.startedAt, j.completedAt, j.cancellationReason]),
    sc: (data.solarCleaning || []).map(j => [j.jobId || j.id, j.status, j.solarVerificationStatus, j.panelCount, j.scheduledDate, j.scheduledTime, j.startedAt, j.completedAt, j.cancellationReason]),
    oj: (data.otherJobs || []).map(j => [j.jobId || j.id, j.status, j.vehicleVerificationStatus, j.solarVerificationStatus, j.scheduledDate, j.scheduledTime, j.notes, j.startedAt, j.completedAt, j.serviceCategoryId, j.seaterType, j.panelCount, j.cancellationReason])
  });
  return crypto.createHash('md5').update(str).digest('hex').substring(0, 16);
}

/**
 * Get current date in Asia/Kolkata timezone (YYYY-MM-DD)
 */
function getIstCurrentDate() {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  return formatter.format(new Date());
}

/**
 * Builds isolated staff customer and job dataset
 */
async function getStaffData(staffCodeOrId, { clientVersion = null, todayDate = null } = {}) {
  // 1. Resolve Staff Member
  let staff = null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(staffCodeOrId)) {
    staff = await repos.staff.findById(staffCodeOrId);
  } else {
    staff = await repos.staff.findByStaffCode(staffCodeOrId);
    if (!staff) {
      staff = await repos.staff.findById(staffCodeOrId);
    }
  }

  if (!staff) {
    throw new Error(`Staff member '${staffCodeOrId}' not found.`);
  }

  if (!staff.is_active) {
    throw new Error('Staff account is deactivated.');
  }

  const currentDate = todayDate || getIstCurrentDate();
  const effCaps = staffCapabilityService.getStaffEffectiveCapabilities(staff);
  const isDccAllowed = staffCapabilityService.isDccEligible(staff);

  // 2. Fetch Today's DCC daily jobs for this staff (BRD: routes + route_stops + dcc_daily_jobs)
  let dccJobs = [];
  if (isDccAllowed) {
    dccJobs = await repos.dccDailyJobs.findByStaffAndDate(staff.id, currentDate);
  }

  // Batch-load all N service_locations per customer & active temp cover routes for this staff
  const locsByCust = new Map();
  const coverRouteIds = new Set();
  const stoppedSubscriptionByVehicle = new Map();
  if (dccJobs.length > 0) {
    const custIds = [...new Set(dccJobs.map(dj => dj.customer_id).filter(Boolean))];
    const vehicleIds = [...new Set(dccJobs.map(dj => dj.vehicle_id).filter(Boolean))];
    const [locsRes, covRes, stoppedRes] = await Promise.all([
      custIds.length > 0
        ? db.query(
            'SELECT * FROM public.service_locations WHERE customer_id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY is_primary DESC, created_at ASC',
            [custIds]
          ).catch(() => ({ rows: [] }))
        : Promise.resolve({ rows: [] }),
      db.query(
        `SELECT route_id FROM public.route_temp_assignments
         WHERE cover_staff_id = $1 AND is_active = TRUE
           AND start_date <= $2::date AND end_date >= $2::date`,
        [staff.id, currentDate]
      ).catch(() => ({ rows: [] })),
      vehicleIds.length > 0
        ? db.query(
            `SELECT DISTINCT ON (b.vehicle_id)
                    b.vehicle_id, b.status, b.notes AS stopped_reason
             FROM public.bookings b
             LEFT JOIN public.services s ON s.id = b.service_id
             WHERE b.vehicle_id = ANY($1::uuid[])
               AND (b.frequency IN ('daily', 'alternate') OR s.category = 'dcc')
               AND b.status IN ('active', 'stopped', 'cancelled')
             ORDER BY b.vehicle_id,
                      CASE WHEN b.status = 'active' THEN 0 ELSE 1 END,
                      b.updated_at DESC NULLS LAST`,
            [vehicleIds]
          ).catch(() => ({ rows: [] }))
        : Promise.resolve({ rows: [] })
    ]);
    for (const l of locsRes.rows) {
      if (!locsByCust.has(l.customer_id)) locsByCust.set(l.customer_id, []);
      locsByCust.get(l.customer_id).push(l);
    }
    for (const cr of covRes.rows) coverRouteIds.add(String(cr.route_id));
    for (const sub of stoppedRes.rows) stoppedSubscriptionByVehicle.set(String(sub.vehicle_id), sub);
  }

  // 5. Non-DCC job completions are tracked directly on service_jobs.status ('completed' / 'verified')

  // 6. Build Daily Cleaning Customer Cards from dcc_daily_jobs
  const dailyCarCleaning = dccJobs.map((dj, index) => {
    const isCompleted = dj.status === 'completed';
    const isCarNotAvailable = dj.status === 'car_not_available';
    const isMissed = dj.status === 'missed';
    const serviceRecord = stoppedSubscriptionByVehicle.get(String(dj.vehicle_id));
    const isStopped = serviceRecord?.status === 'stopped';
    const custAddrs = locsByCust.get(dj.customer_id) || [];
    return {
      dccJobId: dj.id,
      vehicleId: dj.vehicle_id,
      isTempCover: Boolean(dj.route_id && coverRouteIds.has(String(dj.route_id))),
      locationId: dj.location_id || null,
      addresses: custAddrs,
      customerId: dj.customer_id,
      customerCode: dj.customer_code || '',
      customerName: dj.customer_name || '',
      name: dj.customer_name || '',
      nameHi: dj.customer_name_hi || '',
      customerNumber: dj.customer_phone || '',
      phone: dj.customer_phone || '',
      address: dj.address_text || '',
      addressHi: dj.address_text_hi || '',
      locationLabel: dj.location_label || 'Home',
      addressType: dj.address_type || null,
      addressTypeLabel: addressFoundationService.getAddressTypeLabel(dj.address_type),
      houseUnitDetails: dj.house_unit_details || null,
      buildingSociety: dj.building_society || null,
      streetRoad: dj.street_road || null,
      locality: dj.locality || null,
      landmark: dj.landmark || null,
      gateEntryInstructions: dj.gate_entry_instructions || null,
      addressNotes: dj.address_notes || null,
      onsiteContactName: dj.onsite_contact_name || null,
      onsiteContactMobile: dj.onsite_contact_mobile || null,
      googleMapsUrl: dj.google_maps_url || '',
      latitude: dj.latitude != null ? parseFloat(dj.latitude) : null,
      longitude: dj.longitude != null ? parseFloat(dj.longitude) : null,
      parkingDetails: dj.parking_details || '',
      vehicle: dj.registration_no || (dj.car_model ? `${dj.car_model}${dj.car_color ? ` (${dj.car_color})` : ''}` : 'Number Plate Pending'),
      registrationNo: dj.registration_no || '',
      vehicleVerificationStatus: dj.vehicle_verification_status || (dj.registration_no ? 'unverified' : 'pending_registration'),
      vehicleVerifiedAt: dj.vehicle_verified_at || null,
      carMake: dj.car_model || '',
      carModel: dj.brand_or_model || dj.car_model || '',
      carColor: dj.car_color || '',
      seaterType: dj.seater_type || '',
      vehicles: [{
        id: dj.vehicle_id, vehicleId: dj.vehicle_id,
        registrationNo: dj.registration_no || '',
        verificationStatus: dj.vehicle_verification_status || (dj.registration_no ? 'unverified' : 'pending_registration'),
        brandOrModel: dj.brand_or_model || dj.car_model || '',
        carMake: dj.car_model || '', carColor: dj.car_color || '',
        seaterType: dj.seater_type || '',
        photoUrl: dj.vehicle_photo_url || '',
        vehiclePhotoUrl: dj.vehicle_photo_url || '',
        completedToday: isCompleted || isCarNotAvailable,
        locationId: dj.location_id || null,
        locationName: dj.location_label || 'Home',
        addressText: dj.address_text || '', addressTextHi: dj.address_text_hi || '',
        googleMapsUrl: dj.google_maps_url || '',
        latitude: dj.latitude != null ? parseFloat(dj.latitude) : null,
        longitude: dj.longitude != null ? parseFloat(dj.longitude) : null,
        parkingDetails: dj.parking_details || ''
      }],
      vehiclePhotoUrl: dj.vehicle_photo_url || '',
      photoUrl: dj.photo_url || '',
      serviceCategory: 'Daily Car Cleaning', sheetName: 'Daily Clean',
      packageType: dj.package_name || 'Daily', frequency: dj.frequency || 'daily',
      routeName: dj.route_name || '',
      staffName: staff.name, staffId: staff.staff_code,
      sequenceOrder: dj.sequence_order != null ? dj.sequence_order : index + 1,
      completedToday: isCompleted || isCarNotAvailable,
      completedAt: dj.completed_at || null,
      isStopped, stoppedReason: isStopped ? (serviceRecord.stopped_reason || 'Service stopped by admin') : '',
      status: dj.status, serviceStatus: isStopped ? 'stopped' : dj.status,
      carNotAvailable: isCarNotAvailable, isMissed: isMissed, active: 'Yes'
    };
  });

  // 7. Fetch Dispatched Non-DCC Jobs (Car Wash, Solar, Unified Detailing)
  let dispatchedJobs = [];
  if (effCaps.can_car_wash || effCaps.can_solar || effCaps.can_detailing) {
    const rawJobs = await repos.serviceJobs.findDispatchedForStaff(staff.id);
    dispatchedJobs = (rawJobs || []).filter(j =>
      staffCapabilityService.hasServiceCapability(staff, j.service_category || j.service_category_id)
    );
  }
  const jobAddonsMap = new Map();
  const dispatchedIds = dispatchedJobs.map((j) => j.id).filter(Boolean);
  if (dispatchedIds.length > 0 && db && typeof db.isConfigured === 'function' && db.isConfigured()) {
    try {
      const addonRes = await db.query(
        `SELECT id, job_id, addon_id, addon_name_snapshot, execution_mode, is_required, status
         FROM public.service_job_addons
         WHERE job_id = ANY($1::uuid[])
         ORDER BY created_at ASC, id ASC`,
        [dispatchedIds]
      );
      for (const row of addonRes.rows || []) {
        const key = String(row.job_id);
        if (!jobAddonsMap.has(key)) jobAddonsMap.set(key, []);
        jobAddonsMap.get(key).push({
          id: row.id,
          addonId: row.addon_id,
          name: row.addon_name_snapshot || 'Service add-on',
          executionMode: row.execution_mode || 'per_main_service',
          isRequired: Boolean(row.is_required),
          status: row.status || 'pending',
        });
      }
    } catch (_) {}
  }
  const otherJobs = [];
  const carWashing = [];
  const solarCleaning = [];
  const detailingJobs = [];

  dispatchedJobs.forEach(j => {
    const rawCatInput = j.service_category || j.service_category_id || 'car_wash';
    const normCap = staffCapabilityService.normalizeCapabilityCategory(rawCatInput);
    const rawCat = normCap === 'solar_cleaning'
      ? 'solar'
      : normCap === 'detailing'
      ? 'detailing'
      : normCap === 'car_washing'
      ? 'car_wash'
      : String(rawCatInput).trim().toLowerCase();
    const isCompleted = j.status === 'completed' || j.status === 'verified';
    let beforePhotos = [];
    if (Array.isArray(j.before_photos)) {
      beforePhotos = j.before_photos;
    } else if (typeof j.before_photos === 'string' && j.before_photos.trim()) {
      try { beforePhotos = JSON.parse(j.before_photos); } catch (e) { beforePhotos = []; }
    }
    let afterPhotos = [];
    if (Array.isArray(j.after_photos)) {
      afterPhotos = j.after_photos;
    } else if (typeof j.after_photos === 'string' && j.after_photos.trim()) {
      try { afterPhotos = JSON.parse(j.after_photos); } catch (e) { afterPhotos = []; }
    }

    const catMeta = getCategoryMeta(rawCat);
    const categoryName = catMeta ? catMeta.name : (rawCat === 'solar' ? 'Solar Panel Cleaning' : (rawCat === 'detailing' ? 'Detailing' : 'Car Wash'));
    const categoryNameHi = catMeta ? catMeta.nameHi : '';
    const categoryIcon = catMeta ? catMeta.icon : (rawCat === 'solar' ? 'solar_power' : (rawCat === 'detailing' ? 'auto_awesome' : 'local_car_wash'));
    const categoryEmoji = catMeta ? catMeta.iconEmoji : '⚡';

    const jobItem = {
      jobId: j.id,
      id: j.id,
      customerId: j.customer_id,
      customerCode: j.customer_code,
      customerName: j.customer_name,
      name: j.customer_name,
      nameHi: j.customer_name_hi || '',
      customerNumber: j.customer_phone,
      phone: j.customer_phone,
      address: j.address_text,
      addressHi: j.address_text_hi || '',
      locationLabel: j.location_label || 'Home',
      addressType: j.address_type || null,
      addressTypeLabel: addressFoundationService.getAddressTypeLabel(j.address_type),
      houseUnitDetails: j.house_unit_details || null,
      buildingSociety: j.building_society || null,
      streetRoad: j.street_road || null,
      locality: j.locality || null,
      landmark: j.landmark || null,
      gateEntryInstructions: j.gate_entry_instructions || null,
      addressNotes: j.address_notes || null,
      onsiteContactName: j.onsite_contact_name || null,
      onsiteContactMobile: j.onsite_contact_mobile || null,
      googleMapsUrl: j.google_maps_url,
      latitude: j.latitude != null ? parseFloat(j.latitude) : null,
      longitude: j.longitude != null ? parseFloat(j.longitude) : null,
      parkingDetails: j.parking_details,
      vehicle: j.registration_no
        ? (j.car_model ? `${j.registration_no} (${j.car_model})` : j.registration_no)
        : (j.car_model ? `${j.car_model}${j.car_color ? ` (${j.car_color})` : ''}` : (j.vehicle_id ? 'Number Plate Pending' : '')),
      registrationNo: j.registration_no || '',
      vehicleVerificationStatus: j.vehicle_id ? (j.vehicle_verification_status || (j.registration_no ? 'unverified' : 'pending_registration')) : null,
      vehicleVerifiedAt: j.vehicle_verified_at || null,
      carMake: j.car_model || '',
      carColor: j.car_color || '',
      seaterType: j.seater_type || '',
      vehiclePhotoUrl: j.vehicle_photo_url || '',
      panelCount: j.panel_count || null,
      solarIsEstimated: Boolean(j.solar_is_estimated),
      solarVerificationStatus: j.solar_id ? (j.solar_verification_status || 'unverified') : null,
      solarVerifiedAt: j.solar_verified_at || null,
      serviceType: j.service_name || categoryName,
      serviceId: j.service_id || null,
      vehicleId: j.vehicle_id || null,
      solarId: j.solar_id || null,
      locationId: j.location_id || null,
      service_category: rawCat,
      serviceCategoryId: rawCat,
      serviceCategory: rawCat,
      category: rawCat,
      categoryName,
      categoryNameHi,
      categoryIcon,
      categoryEmoji,
      specialInstructions: j.notes || '',
      notes: j.notes || '',
      scheduledDate: j.scheduled_date,
      scheduledTime: j.scheduled_time ? String(j.scheduled_time).trim() : null,
      status: j.status,
      completedToday: isCompleted,
      beforePhotos,
      afterPhotos,
      startedAt: j.started_at,
      completedAt: j.completed_at,
      addons: jobAddonsMap.get(String(j.id)) || [],
      staffId: staff.id,
      staffCode: staff.staff_code,
      staffName: staff.name
    };

    otherJobs.push(jobItem);

    if (rawCat === 'solar' || rawCat === 'solar_cleaning') {
      solarCleaning.push(jobItem);
    } else if (rawCat === 'detailing' || rawCat === 'car_detailing') {
      detailingJobs.push(jobItem);
    } else {
      carWashing.push(jobItem);
    }
  });

  const desigId = (staff.designation_id || staff.designationId || 'cleaner').toString().toLowerCase();
  let designationName = desigId
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ') || 'Cleaner';
  try {
    const desigRes = await db.query(
      'SELECT name FROM public.designations WHERE LOWER(code) = LOWER($1) LIMIT 1',
      [desigId]
    );
    if (desigRes.rows[0]?.name) {
      designationName = desigRes.rows[0].name;
    }
  } catch (_) {}

  let manager = null;
  if (staff.reports_to_id) {
    manager = await repos.staff.findById(staff.reports_to_id).catch(() => null);
    if (!manager) {
      manager = await repos.staff.findByStaffCode(staff.reports_to_id).catch(() => null);
    }
  }

  const workforceScheduleResolver = require('./workforceScheduleResolver');
  const operationalCalendarService = require('./operationalCalendarService');
  const todayIst = operationalCalendarService.formatIstDate();
  let authShift = null;
  let authWo = null;
  try {
    if (db && typeof db.isConfigured === 'function' && db.isConfigured()) {
      authShift = await workforceScheduleResolver.resolveEffectiveShiftAssignment(db, staff.id, todayIst);
      const woData = await workforceScheduleResolver.loadWeeklyOffForRange(db, staff.id, todayIst, todayIst);
      authWo = workforceScheduleResolver.resolveWeeklyOffOnDate(woData.schedules, woData.substitutions, todayIst);
    }
  } catch (_) {}

  const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const activeWoDays = authWo?.schedule?.weeklyOffDays || [];
  const weeklyOffLabel = activeWoDays.map((d) => DAY_NAMES[Number(d)]).filter(Boolean).join(', ');

  const dccStopNotices = isDccAllowed ? await require('./dccStopNoticeService').listStaffStopNotices(db,staff.id,currentDate) : [];

  const responsePayload = {
    staffId: staff.staff_code,
    staffName: staff.name,
    staffPhone: staff.phone,
    businessUnitId: staff.business_unit_id || null,
    staffPhotoUrl: staff.photo_url || '',
    photoUrl: staff.photo_url || '',
    email: staff.email || '',
    dateOfJoining: staff.date_of_joining ? (staff.date_of_joining.toISOString ? staff.date_of_joining.toISOString().split('T')[0] : String(staff.date_of_joining).split('T')[0]) : '',
    shiftConfigured: Boolean(authShift),
    shiftStatus: authShift ? 'CONFIGURED' : 'SHIFT_NOT_CONFIGURED',
    shiftName: authShift ? authShift.shiftName : null,
    shiftAssignmentType: authShift ? authShift.assignmentType : null,
    shiftStartTime: authShift ? authShift.startTime : '',
    shiftEndTime: authShift ? authShift.endTime : '',
    isOvernightShift: Boolean(authShift?.isOvernight),
    weeklyOff: weeklyOffLabel,
    weeklyOffDays: activeWoDays,
    isWeeklyOffToday: Boolean(authWo?.isWeeklyOff),
    // Salary amounts are strictly excluded from the staff app (D-18)
    aadharNumber: mediaSecurityService.maskTail(staff.aadhar_number || '', 4),
    panNumber: mediaSecurityService.maskTail(staff.pan_number || '', 4),
    drivingLicenseNumber: mediaSecurityService.maskTail(staff.driving_license_number || '', 4),
    workType: effCaps.workType,
    serviceCapabilities: effCaps.serviceCapabilities,
    isDccEligible: isDccAllowed,
    designationId: staff.designation_id || 'cleaner',
    designationName,
    designationLevel: 1,
    isSupervisory: false,
    authorities: {},
    reportsToId: staff.reports_to_id || null,
    reportsToName: manager ? manager.name : '',
    reportsToCode: manager ? manager.staff_code : '',
    teamName: staff.team_name || '',
    operationalScope: staff.operational_scope || '',
    dailyCarCleaning,
    dccStopNotices,
    otherJobs,
    carWashing,
    solarCleaning,
    detailingJobs,
    carWashJobs: carWashing,
    solarCleaningJobs: solarCleaning,
    totalCount: dailyCarCleaning.length + otherJobs.length,
    serviceDate: currentDate,
    dataSource: 'neon_postgresql',
    isLive: true,
    lastSync: new Date().toISOString()
  };

  const currentVersion = computeStaffDataVersion(responsePayload);
  responsePayload.version = currentVersion;
  responsePayload.versionHash = currentVersion;

  if (clientVersion && clientVersion === currentVersion) {
    return {
      unchanged: true,
      version: currentVersion,
      staffId: staff.staff_code,
      staffName: staff.name,
      totalCount: responsePayload.totalCount,
      dataSource: 'neon_postgresql',
      isLive: true,
      lastSync: responsePayload.lastSync
    };
  }

  responsePayload.unchanged = false;
  return responsePayload;
}

/**
 * Fetch real, repository-backed service history for a staff member
 * across DCC daily jobs and Non-DCC service_jobs.
 * Propagates repository errors rather than returning fake empty arrays.
 */
function toIstYmd(val) {
  if (!val) return null;
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) return val.trim();
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

async function getStaffServiceHistory(staffCodeOrId, {
  dateFrom = null,
  dateTo = null,
  serviceCategory = null,
  limit = 100,
  offset = 0,
  allowInactive = false
} = {}) {
  if (!staffCodeOrId) {
    throw new Error('Staff ID or code is required.');
  }

  let staff = null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(staffCodeOrId))) {
    staff = await repos.staff.findById(staffCodeOrId);
  } else {
    staff = await repos.staff.findByStaffCode(staffCodeOrId);
    if (!staff) {
      staff = await repos.staff.findById(staffCodeOrId);
    }
  }

  if (!staff) {
    throw new Error(`Staff member '${staffCodeOrId}' not found.`);
  }
  if (!allowInactive && !staff.is_active) {
    throw new Error('Staff account is deactivated.');
  }

  const catFilter = resolveHistoryCategoryFilter(serviceCategory);
  const includeDcc = !catFilter || catFilter === 'dcc';
  const includeNonDcc = !catFilter || catFilter !== 'dcc';
  const includeSolarVisits = (catFilter === 'solar') || (!catFilter && Boolean(staff.can_solar));

  const fetchLimit = Math.min(1000, Math.max(1, Number(limit || 50)) + Math.max(0, Number(offset || 0)) + 1);
  const history = [];

  if (includeNonDcc) {
    const jobs = await repos.serviceJobs.findAll({
      staffId: staff.id,
      status: ['completed', 'verified'],
      serviceCategory: catFilter || null,
      dateFrom,
      dateTo,
      useCompletedDate: true,
      limit: fetchLimit,
      offset: 0
    });
    for (const j of (jobs || [])) {
      if (j.status !== 'completed' && j.status !== 'verified') continue;
      history.push({
        id: j.id,
        source: 'service_jobs',
        serviceCategory: j.service_category,
        serviceName: j.service_name || j.service_category,
        status: j.status,
        customerId: j.customer_id,
        customerName: j.customer_name || '',
        vehicleId: j.vehicle_id || null,
        registrationNo: j.registration_no || '',
        solarId: j.solar_id || null,
        panelCount: j.panel_count || null,
        serviceDate: toIstYmd(j.completed_at || j.scheduled_date),
        completedAt: j.completed_at || null,
        verifiedAt: j.verified_at || null,
        notes: j.notes || ''
      });
    }
  }

  if (includeDcc) {
    const conditions = [
      '(dj.assigned_staff_id = $1 OR dj.actual_staff_id = $1)',
      "dj.status = 'completed'"
    ];
    const params = [staff.id];
    if (dateFrom) {
      params.push(dateFrom);
      conditions.push(`dj.job_date >= $${params.length}::date`);
    }
    if (dateTo) {
      params.push(dateTo);
      conditions.push(`dj.job_date <= $${params.length}::date`);
    }
    params.push(fetchLimit);
    const limitIdx = params.length;

    const dccRes = await db.query(
      `SELECT dj.*,
              v.registration_no, v.car_model,
              c.name AS customer_name,
              p.name AS package_name
       FROM public.dcc_daily_jobs dj
       JOIN public.vehicles v ON dj.vehicle_id = v.id
       JOIN public.customers c ON dj.customer_id = c.id
       LEFT JOIN public.bookings b ON dj.booking_id = b.id
       LEFT JOIN public.packages p ON b.package_id = p.id
       WHERE ${conditions.join(' AND ')}
       ORDER BY dj.job_date DESC, dj.completed_at DESC NULLS LAST
       LIMIT $${limitIdx}`,
      params
    );

    for (const dj of (dccRes.rows || [])) {
      history.push({
        id: dj.id,
        source: 'dcc_daily_jobs',
        serviceCategory: 'daily_car_cleaning',
        serviceName: dj.package_name || 'Daily Car Cleaning',
        status: dj.status,
        customerId: dj.customer_id,
        customerName: dj.customer_name || '',
        vehicleId: dj.vehicle_id,
        registrationNo: dj.registration_no || '',
        solarId: null,
        panelCount: null,
        serviceDate: toIstYmd(dj.job_date),
        completedAt: dj.completed_at || null,
        verifiedAt: null,
        notes: dj.notes || ''
      });
    }
  }

  if (includeSolarVisits) {
    const solarConds = [
      'wo.assigned_staff_id = $1',
      "wo.work_status = 'completed'",
      "c.contract_type = 'solar_amc'"
    ];
    const solarParams = [staff.id];
    if (dateFrom) {
      solarParams.push(dateFrom);
      solarConds.push(`COALESCE((wo.completed_at AT TIME ZONE 'Asia/Kolkata')::date, wo.scheduled_date) >= $${solarParams.length}::date`);
    }
    if (dateTo) {
      solarParams.push(dateTo);
      solarConds.push(`COALESCE((wo.completed_at AT TIME ZONE 'Asia/Kolkata')::date, wo.scheduled_date) <= $${solarParams.length}::date`);
    }
    solarParams.push(fetchLimit);
    const solarRes = await db.query(
      `SELECT wo.id, wo.contract_visit_number, wo.scheduled_date, wo.completed_at, wo.outcome_notes,
              cust.id AS customer_id, cust.name AS customer_name,
              si.id AS solar_id, si.panel_count, c.panel_count_snapshot
       FROM public.work_occurrences wo
       JOIN public.contracts c ON c.id = wo.contract_id
       JOIN public.customers cust ON cust.id = wo.customer_id
       LEFT JOIN public.solar_installations si ON si.id = wo.solar_installation_id
       WHERE ${solarConds.join(' AND ')}
       ORDER BY wo.completed_at DESC NULLS LAST, wo.scheduled_date DESC
       LIMIT $${solarParams.length}`,
      solarParams
    ).catch(() => ({ rows: [] }));

    for (const sv of (solarRes.rows || [])) {
      history.push({
        id: sv.id,
        source: 'work_occurrences',
        serviceCategory: 'solar',
        serviceName: `Solar AMC Visit #${sv.contract_visit_number || 1}`,
        status: 'completed',
        customerId: sv.customer_id,
        customerName: sv.customer_name || '',
        vehicleId: null,
        registrationNo: '',
        solarId: sv.solar_id || null,
        panelCount: sv.panel_count_snapshot || sv.panel_count || null,
        serviceDate: toIstYmd(sv.completed_at || sv.scheduled_date),
        completedAt: sv.completed_at || null,
        verifiedAt: null,
        notes: sv.outcome_notes || ''
      });
    }
  }

  history.sort((a, b) => {
    const da = new Date(a.completedAt || a.serviceDate || 0).getTime();
    const dbTime = new Date(b.completedAt || b.serviceDate || 0).getTime();
    return dbTime - da;
  });

  const safeOffset = Math.max(0, Number(offset || 0));
  const safeLimit = Math.max(1, Number(limit || 50));
  const paged = history.slice(safeOffset, safeOffset + safeLimit);
  const hasMore = history.length > safeOffset + safeLimit;

  return {
    staffId: staff.staff_code,
    staffUuid: staff.id,
    history: paged,
    totalCount: history.length,
    limit: safeLimit,
    offset: safeOffset,
    hasMore
  };
}

module.exports = {
  computeStaffDataVersion,
  getIstCurrentDate,
  getStaffData,
  getStaffPortalData: getStaffData,
  getStaffServiceHistory
};
