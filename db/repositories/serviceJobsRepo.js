/**
 * Repository for table: service_jobs (BRD v1.0 Non-DCC 6-Step + Cancel Lifecycle)
 * Statuses: scheduled -> assigned -> enrolled -> in_progress -> completed -> verified | cancelled
 * Categories: car_wash | solar | detailing
 */

'use strict';

const db = require('../index');
const addressFoundationService = require('../../services/addressFoundationService');

const JOB_FROZEN_STATUSES = `('completed', 'verified', 'cancelled')`;
const JOB_LOCATION_SELECT = `
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL THEN COALESCE(j.address_snapshot->>'label', loc.label) ELSE loc.label END AS location_label,
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL THEN COALESCE(j.address_snapshot->>'addressType', loc.address_type) ELSE loc.address_type END AS address_type,
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL THEN COALESCE(j.address_snapshot->>'houseUnitDetails', loc.house_unit_details) ELSE loc.house_unit_details END AS house_unit_details,
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL THEN COALESCE(j.address_snapshot->>'buildingSociety', loc.building_society) ELSE loc.building_society END AS building_society,
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL THEN COALESCE(j.address_snapshot->>'streetRoad', loc.street_road) ELSE loc.street_road END AS street_road,
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL THEN COALESCE(j.address_snapshot->>'locality', loc.locality) ELSE loc.locality END AS locality,
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL THEN COALESCE(j.address_snapshot->>'landmark', loc.landmark) ELSE loc.landmark END AS landmark,
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL THEN COALESCE(j.address_snapshot->>'gateEntryInstructions', loc.gate_entry_instructions) ELSE loc.gate_entry_instructions END AS gate_entry_instructions,
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL THEN COALESCE(j.address_snapshot->>'addressNotes', loc.address_notes) ELSE loc.address_notes END AS address_notes,
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL THEN COALESCE(j.address_snapshot->>'onsiteContactName', loc.onsite_contact_name) ELSE loc.onsite_contact_name END AS onsite_contact_name,
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL THEN COALESCE(j.address_snapshot->>'onsiteContactMobile', loc.onsite_contact_mobile) ELSE loc.onsite_contact_mobile END AS onsite_contact_mobile,
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL THEN COALESCE(j.address_snapshot->>'addressText', loc.address_text) ELSE loc.address_text END AS address_text,
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL THEN COALESCE(j.address_snapshot->>'addressTextHi', loc.address_text_hi) ELSE loc.address_text_hi END AS address_text_hi,
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL THEN COALESCE(j.address_snapshot->>'googleMapsUrl', loc.google_maps_url) ELSE loc.google_maps_url END AS google_maps_url,
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL THEN COALESCE(j.address_snapshot->>'parkingDetails', loc.parking_details) ELSE loc.parking_details END AS parking_details,
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL AND (j.address_snapshot->>'latitude') IS NOT NULL THEN (j.address_snapshot->>'latitude')::numeric ELSE loc.latitude END AS latitude,
  CASE WHEN j.status IN ${JOB_FROZEN_STATUSES} AND j.address_snapshot IS NOT NULL AND (j.address_snapshot->>'longitude') IS NOT NULL THEN (j.address_snapshot->>'longitude')::numeric ELSE loc.longitude END AS longitude
`;

const NON_DCC_CATEGORIES = ['car_wash', 'solar', 'detailing'];
const JOB_STATUSES = ['scheduled', 'assigned', 'enrolled', 'in_progress', 'completed', 'verified', 'cancelled'];

function normalizeCategory(cat) {
  const c = String(cat || '').trim().toLowerCase();
  if (c === 'car_washing' || c === 'car_wash') return 'car_wash';
  if (c === 'solar_cleaning' || c === 'solar') return 'solar';
  if (c === 'interior_detailing' || c === 'exterior_detailing' || c === 'detailing') return 'detailing';
  throw new Error(`Invalid Non-DCC service_category '${cat}'. Allowed: car_wash, solar, detailing.`);
}

async function findAll({
  excludeDeleted = false,
  status = null,
  serviceCategory = null,
  staffId = null,
  customerId = null,
  dateFrom = null,
  dateTo = null,
  useCompletedDate = false,
  limit = 200,
  offset = 0,
  client = null
} = {}) {
  const runner = client || db;
  const conditions = [];
  const params = [];
  if (excludeDeleted) conditions.push("j.deleted_at IS NULL");

  if (status && status !== 'all') {
    if (Array.isArray(status)) {
      params.push(status);
      conditions.push(`j.status = ANY($${params.length}::text[])`);
    } else {
      params.push(status);
      conditions.push(`j.status = $${params.length}`);
    }
  }
  if (serviceCategory && serviceCategory !== 'all') {
    params.push(normalizeCategory(serviceCategory));
    conditions.push(`j.service_category = $${params.length}`);
  }
  if (staffId && staffId !== 'all') {
    params.push(staffId);
    conditions.push(`j.assigned_staff_id = $${params.length}`);
  }
  if (customerId) {
    params.push(customerId);
    conditions.push(`j.customer_id = $${params.length}`);
  }
  const dateExpr = useCompletedDate
    ? `COALESCE((j.completed_at AT TIME ZONE 'Asia/Kolkata')::date, j.scheduled_date, (j.created_at AT TIME ZONE 'Asia/Kolkata')::date)`
    : `COALESCE(j.scheduled_date, (j.created_at AT TIME ZONE 'Asia/Kolkata')::date)`;
  if (dateFrom) {
    params.push(dateFrom);
    conditions.push(`${dateExpr} >= $${params.length}::date`);
  }
  if (dateTo) {
    params.push(dateTo);
    conditions.push(`${dateExpr} <= $${params.length}::date`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  params.push(limit);
  const limitIdx = params.length;
  params.push(offset);
  const offsetIdx = params.length;

  const res = await runner.query(
    `SELECT j.*,
            c.name AS customer_name, c.name_hi AS customer_name_hi, c.phone AS customer_phone, c.customer_code,
            v.registration_no, v.seater_type, v.car_model, v.car_color, v.photo_url AS vehicle_photo_url,
            v.verification_status AS vehicle_verification_status, v.verified_at AS vehicle_verified_at,
            si.panel_count, si.kw_load, si.is_estimated AS solar_is_estimated, si.verification_status AS solar_verification_status, si.verified_at AS solar_verified_at,
            ${JOB_LOCATION_SELECT},
            s.name AS assigned_staff_name, s.staff_code AS assigned_staff_code, s.phone AS assigned_staff_phone,
            svc.name AS service_name,
            b.payment_status, b.total_amount AS booking_total_amount
     FROM public.service_jobs j
     JOIN public.customers c ON j.customer_id = c.id
     LEFT JOIN public.vehicles v ON j.vehicle_id = v.id
     LEFT JOIN public.solar_installations si ON j.solar_id = si.id
     LEFT JOIN public.service_locations loc ON j.location_id = loc.id
     LEFT JOIN public.staff s ON j.assigned_staff_id = s.id
     LEFT JOIN public.services svc ON j.service_id = svc.id
     LEFT JOIN public.bookings b ON j.booking_id = b.id
     ${whereClause}
     ORDER BY j.created_at DESC
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    params
  );
  return res.rows;
}

async function findById(id, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT j.*,
            c.name AS customer_name, c.name_hi AS customer_name_hi, c.phone AS customer_phone, c.customer_code,
            v.registration_no, v.seater_type, v.car_model, v.car_color, v.photo_url AS vehicle_photo_url,
            v.verification_status AS vehicle_verification_status, v.verified_at AS vehicle_verified_at,
            si.panel_count, si.kw_load, si.is_estimated AS solar_is_estimated, si.verification_status AS solar_verification_status, si.verified_at AS solar_verified_at,
            ${JOB_LOCATION_SELECT},
            s.name AS assigned_staff_name, s.staff_code AS assigned_staff_code, s.phone AS assigned_staff_phone,
            svc.name AS service_name
     FROM public.service_jobs j
     JOIN public.customers c ON j.customer_id = c.id
     LEFT JOIN public.vehicles v ON j.vehicle_id = v.id
     LEFT JOIN public.solar_installations si ON j.solar_id = si.id
     LEFT JOIN public.service_locations loc ON j.location_id = loc.id
     LEFT JOIN public.staff s ON j.assigned_staff_id = s.id
     LEFT JOIN public.services svc ON j.service_id = svc.id
     WHERE j.id = $1
     LIMIT 1`,
    [id]
  );
  return res.rows[0] || null;
}

async function findByIdForUpdate(id, client) {
  if (!client || typeof client.query !== 'function') {
    throw new Error('client with active transaction is required for findByIdForUpdate');
  }
  const res = await client.query(
    'SELECT * FROM public.service_jobs WHERE id = $1 FOR UPDATE',
    [id]
  );
  return res.rows[0] || null;
}

async function findByCustomerId(customerId, client = null) {
  const resolvedClient = (client && typeof client === 'object' && typeof client.query !== 'function' && 'client' in client)
    ? client.client
    : client;
  return findAll({ customerId, client: resolvedClient });
}

async function findByBookingId(bookingId, client = null, options = {}) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT j.*, s.name AS assigned_staff_name, s.staff_code AS assigned_staff_code, svc.name AS service_name
     FROM public.service_jobs j
     LEFT JOIN public.staff s ON j.assigned_staff_id = s.id
     LEFT JOIN public.services svc ON j.service_id = svc.id
     WHERE j.booking_id = $1 ${options.excludeDeleted ? "AND j.deleted_at IS NULL" : ""}
     ORDER BY j.created_at DESC` + (options.limit ? " LIMIT $2" : ""),
    options.limit ? [bookingId, options.limit] : [bookingId]
  );
  return res.rows;
}

async function findDispatchedForStaff(staffId, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT j.*,
            c.name AS customer_name, c.name_hi AS customer_name_hi, c.phone AS customer_phone, c.customer_code,
            v.registration_no, v.seater_type, v.car_model, v.car_color, v.photo_url AS vehicle_photo_url,
            v.verification_status AS vehicle_verification_status, v.verified_at AS vehicle_verified_at,
            si.panel_count, si.kw_load, si.is_estimated AS solar_is_estimated, si.verification_status AS solar_verification_status, si.verified_at AS solar_verified_at,
            ${JOB_LOCATION_SELECT},
            svc.name AS service_name
     FROM public.service_jobs j
     JOIN public.customers c ON j.customer_id = c.id
     LEFT JOIN public.vehicles v ON j.vehicle_id = v.id
     LEFT JOIN public.solar_installations si ON j.solar_id = si.id
     LEFT JOIN public.service_locations loc ON j.location_id = loc.id
     LEFT JOIN public.services svc ON j.service_id = svc.id
     WHERE j.assigned_staff_id = $1
       AND (
         j.status IN ('scheduled', 'assigned', 'enrolled', 'in_progress', 'completed')
         OR (j.status IN ('verified', 'cancelled') AND (j.updated_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date)
       )
     ORDER BY
       CASE j.status
         WHEN 'in_progress' THEN 1
         WHEN 'enrolled' THEN 2
         WHEN 'assigned' THEN 3
         WHEN 'completed' THEN 4
         ELSE 5
       END ASC,
       j.scheduled_date ASC NULLS LAST,
       j.created_at ASC`,
    [staffId]
  );
  return res.rows;
}

async function createJob({
  bookingId = null,
  customerId,
  serviceCategory,
  serviceId = null,
  serviceNameSnapshot = null,
  entitlementAccountId = null,
  purchaseSnapshotId = null,
  assetType = null,
  vehicleId = null,
  solarId = null,
  locationId,
  assignedStaffId = null,
  status = null,
  scheduledDate = null,
  scheduledTime = null,
  notes = null
}, client = null) {
  const runner = client || db;
  const normCat = normalizeCategory(serviceCategory);
  const resolvedAssetType = assetType || (normCat === 'solar' ? 'solar' : 'vehicle');
  const resolvedStatus = status || (assignedStaffId ? 'assigned' : 'scheduled');

  if (!JOB_STATUSES.includes(resolvedStatus)) {
    throw new Error(`Invalid job status '${resolvedStatus}'.`);
  }

  let resolvedServiceId = serviceId;
  if (!resolvedServiceId) {
    const svcRes = await runner.query(
      'SELECT id FROM public.services WHERE category = $1 AND is_active = TRUE ORDER BY sort_order ASC LIMIT 1',
      [normCat]
    );
    resolvedServiceId = svcRes.rows[0]?.id || null;
  }

  const locRes = await runner.query('SELECT * FROM public.service_locations WHERE id = $1 LIMIT 1', [locationId]);
  const addressSnapshot = addressFoundationService.buildAddressSnapshot(locRes.rows[0] || null);

  const res = await runner.query(
    `INSERT INTO public.service_jobs (
       booking_id, customer_id, service_category, service_id, service_name_snapshot,
       entitlement_account_id, purchase_snapshot_id, asset_type,
       vehicle_id, solar_id, location_id, assigned_staff_id, status, scheduled_date, scheduled_time, notes, address_snapshot
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
     RETURNING *`,
    [
      bookingId || null,
      customerId,
      normCat,
      resolvedServiceId,
      serviceNameSnapshot ? String(serviceNameSnapshot).trim().slice(0, 150) : null,
      entitlementAccountId || null,
      purchaseSnapshotId || null,
      resolvedAssetType,
      resolvedAssetType === 'vehicle' ? vehicleId : null,
      resolvedAssetType === 'solar' ? solarId : null,
      locationId,
      assignedStaffId || null,
      resolvedStatus,
      scheduledDate || null,
      scheduledTime ? String(scheduledTime).trim() : null,
      notes ? String(notes).trim() : null,
      addressSnapshot ? JSON.stringify(addressSnapshot) : null
    ]
  );
  return res.rows[0];
}

async function assignStaff(id, staffId, { scheduledDate = null, scheduledTime = null, notes = null, allowEnrolled = false } = {}, client = null) {
  const runner = client || db;
  const statusGuard = allowEnrolled
    ? `status IN ('scheduled', 'assigned', 'enrolled')`
    : `status IN ('scheduled', 'assigned')`;
  const enrolledReset = allowEnrolled ? `, enrolled_at = NULL` : '';
  const res = await runner.query(
    `UPDATE public.service_jobs
     SET assigned_staff_id = $2,
         status = 'assigned'${enrolledReset},
         scheduled_date = COALESCE($3::date, scheduled_date),
         scheduled_time = COALESCE($4, scheduled_time),
         notes = COALESCE($5, notes),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND ${statusGuard}
     RETURNING *`,
    [
      id,
      staffId,
      scheduledDate || null,
      scheduledTime ? String(scheduledTime).trim() : null,
      notes ? String(notes).trim() : null
    ]
  );
  return res.rows[0] || null;
}

async function enrollJob(id, staffId = null, client = null) {
  const runner = client || db;
  const params = [id];
  let staffFilter = '';
  if (staffId) {
    params.push(staffId);
    staffFilter = ` AND assigned_staff_id = $${params.length}`;
  }
  const res = await runner.query(
    `UPDATE public.service_jobs
     SET status = 'enrolled',
         enrolled_at = COALESCE(enrolled_at, CURRENT_TIMESTAMP),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND status = 'assigned' ${staffFilter}
     RETURNING *`,
    params
  );
  return res.rows[0] || null;
}

async function startJob(id, opts = {}, client = null) {
  const runner = client || db;
  const beforePhotos = Array.isArray(opts) ? opts : (opts?.beforePhotos || []);
  const startedAt = Array.isArray(opts) ? null : (opts?.startedAt || null);
  const stAt = startedAt || new Date().toISOString();
  const gpsLat = !Array.isArray(opts) && opts?.gpsLat !== undefined && opts?.gpsLat !== null ? Number(opts.gpsLat) : null;
  const gpsLng = !Array.isArray(opts) && opts?.gpsLng !== undefined && opts?.gpsLng !== null ? Number(opts.gpsLng) : null;
  const gpsAccuracy = !Array.isArray(opts) && opts?.gpsAccuracy !== undefined && opts?.gpsAccuracy !== null ? Number(opts.gpsAccuracy) : null;
  const gpsDistanceMeters = !Array.isArray(opts) && opts?.gpsDistanceMeters !== undefined && opts?.gpsDistanceMeters !== null ? Number(opts.gpsDistanceMeters) : null;
  const gpsVerified = !Array.isArray(opts) && typeof opts?.gpsVerified === 'boolean' ? opts.gpsVerified : null;
  const punchLocationStatus = !Array.isArray(opts) && opts?.punchLocationStatus ? String(opts.punchLocationStatus).slice(0, 30) : null;

  const res = await runner.query(
    `UPDATE public.service_jobs
     SET status = 'in_progress',
         started_at = $2,
         before_photos = $3::jsonb,
         start_gps_lat = COALESCE($4, start_gps_lat),
         start_gps_lng = COALESCE($5, start_gps_lng),
         start_gps_accuracy = COALESCE($6, start_gps_accuracy),
         start_gps_distance_meters = COALESCE($7, start_gps_distance_meters),
         start_gps_verified = COALESCE($8, start_gps_verified),
         punch_location_status = COALESCE($9, punch_location_status),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND status = 'enrolled'
     RETURNING *`,
    [
      id,
      stAt,
      JSON.stringify(beforePhotos || []),
      Number.isFinite(gpsLat) ? gpsLat : null,
      Number.isFinite(gpsLng) ? gpsLng : null,
      Number.isFinite(gpsAccuracy) ? gpsAccuracy : null,
      Number.isFinite(gpsDistanceMeters) ? gpsDistanceMeters : null,
      gpsVerified,
      punchLocationStatus
    ]
  );
  return res.rows[0] || null;
}

async function appendProofPhotos(id, { beforePhotos = null, afterPhotos = null } = {}, client = null) {
  const runner = client || db;
  const cur = await findById(id, runner);
  if (!cur) return null;
  const nextBefore = Array.isArray(beforePhotos)
    ? [...(Array.isArray(cur.before_photos) ? cur.before_photos : []), ...beforePhotos]
    : (Array.isArray(cur.before_photos) ? cur.before_photos : []);
  const nextAfter = Array.isArray(afterPhotos)
    ? [...(Array.isArray(cur.after_photos) ? cur.after_photos : []), ...afterPhotos]
    : (Array.isArray(cur.after_photos) ? cur.after_photos : []);

  const res = await runner.query(
    `UPDATE public.service_jobs
     SET before_photos = $2::jsonb,
         after_photos = $3::jsonb,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1
     RETURNING *`,
    [id, JSON.stringify(nextBefore), JSON.stringify(nextAfter)]
  );
  return res.rows[0] || null;
}

async function completeJob(id, opts = {}, client = null) {
  const runner = client || db;
  const afterPhotos = Array.isArray(opts) ? opts : (opts?.afterPhotos || []);
  const checklistResults = Array.isArray(opts) ? null : (opts?.checklistResults || null);
  const notes = Array.isArray(opts) ? null : (opts?.notes || opts?.completionNotes || null);
  const completedAt = Array.isArray(opts) ? new Date() : new Date(opts?.completedAt || Date.now());
  const autoVerifyHours = Math.max(1, Number(opts?.autoVerifyHours || 24));
  const autoVerifyAt = new Date(completedAt.getTime() + autoVerifyHours * 3600 * 1000);
  const allowAdminOverride = !Array.isArray(opts) && Boolean(opts?.allowAdminOverride);
  const assignedStaffId = (!Array.isArray(opts) && opts?.assignedStaffId) ? opts.assignedStaffId : null;
  const gpsLat = !Array.isArray(opts) && opts?.gpsLat !== undefined && opts?.gpsLat !== null ? Number(opts.gpsLat) : null;
  const gpsLng = !Array.isArray(opts) && opts?.gpsLng !== undefined && opts?.gpsLng !== null ? Number(opts.gpsLng) : null;
  const gpsAccuracy = !Array.isArray(opts) && opts?.gpsAccuracy !== undefined && opts?.gpsAccuracy !== null ? Number(opts.gpsAccuracy) : null;
  const gpsDistanceMeters = !Array.isArray(opts) && opts?.gpsDistanceMeters !== undefined && opts?.gpsDistanceMeters !== null ? Number(opts.gpsDistanceMeters) : null;
  const gpsVerified = !Array.isArray(opts) && typeof opts?.gpsVerified === 'boolean' ? opts.gpsVerified : null;
  const punchLocationStatus = !Array.isArray(opts) && opts?.punchLocationStatus ? String(opts.punchLocationStatus).slice(0, 30) : null;

  const statusGuard = allowAdminOverride
    ? `status NOT IN ('completed', 'verified', 'cancelled')`
    : `status = 'in_progress'`;

  const res = await runner.query(
    `UPDATE public.service_jobs
     SET status = 'completed',
         completed_at = $2,
         after_photos = $3::jsonb,
         checklist_results = COALESCE($4::jsonb, checklist_results),
         notes = COALESCE($5, notes),
         auto_verify_at = $6,
         assigned_staff_id = COALESCE($7, assigned_staff_id),
         complete_gps_lat = COALESCE($8, complete_gps_lat),
         complete_gps_lng = COALESCE($9, complete_gps_lng),
         complete_gps_accuracy = COALESCE($10, complete_gps_accuracy),
         complete_gps_distance_meters = COALESCE($11, complete_gps_distance_meters),
         complete_gps_verified = COALESCE($12, complete_gps_verified),
         punch_location_status = COALESCE($13, punch_location_status),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND ${statusGuard}
     RETURNING *`,
    [
      id,
      completedAt.toISOString(),
      JSON.stringify(afterPhotos || []),
      checklistResults ? JSON.stringify(checklistResults) : null,
      notes ? String(notes).trim() : null,
      autoVerifyAt.toISOString(),
      assignedStaffId,
      Number.isFinite(gpsLat) ? gpsLat : null,
      Number.isFinite(gpsLng) ? gpsLng : null,
      Number.isFinite(gpsAccuracy) ? gpsAccuracy : null,
      Number.isFinite(gpsDistanceMeters) ? gpsDistanceMeters : null,
      gpsVerified,
      punchLocationStatus
    ]
  );
  return res.rows[0] || null;
}

async function verifyJob(id, { verifiedBy = 'admin', notes = null } = {}, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.service_jobs
     SET status = 'verified',
         verified_at = CURRENT_TIMESTAMP,
         verified_by = $2,
         notes = COALESCE($3, notes),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND status = 'completed'
     RETURNING *`,
    [id, verifiedBy || 'admin', notes ? String(notes).trim() : null]
  );
  return res.rows[0] || null;
}

async function autoVerifyExpiredJobs(client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.service_jobs
     SET status = 'verified',
         verified_at = CURRENT_TIMESTAMP,
         verified_by = 'auto_verify',
         updated_at = CURRENT_TIMESTAMP
     WHERE status = 'completed'
       AND auto_verify_at IS NOT NULL
       AND auto_verify_at <= CURRENT_TIMESTAMP
       AND started_at IS NOT NULL AND completed_at IS NOT NULL
       AND completed_at - started_at >= interval '1 minute'
       AND start_gps_verified IS TRUE AND complete_gps_verified IS TRUE
       AND jsonb_array_length(CASE WHEN jsonb_typeof(after_photos) = 'array' THEN after_photos ELSE '[]'::jsonb END) >= 1
       AND (service_category <> 'car_wash' OR jsonb_array_length(CASE WHEN jsonb_typeof(before_photos) = 'array' THEN before_photos ELSE '[]'::jsonb END) >= 1)
     RETURNING *`
  );
  return res.rows;
}

async function rescheduleJob(id, { scheduledDate, assignedStaffId = undefined, status = null, notes = undefined, resetEnrolled = false } = {}, client = null) {
  const runner = client || db;
  const params = [id, scheduledDate];
  const sets = [
    'scheduled_date = $2::date',
    'updated_at = CURRENT_TIMESTAMP'
  ];

  if (assignedStaffId !== undefined) {
    params.push(assignedStaffId || null);
    sets.push(`assigned_staff_id = $${params.length}`);
  }
  if (status) {
    if (!JOB_STATUSES.includes(status)) {
      throw new Error(`Invalid job status '${status}'.`);
    }
    params.push(status);
    sets.push(`status = $${params.length}`);
  }
  if (resetEnrolled) {
    sets.push('enrolled_at = NULL');
  }
  if (notes !== undefined) {
    params.push(notes ? String(notes).trim() : null);
    sets.push(`notes = $${params.length}`);
  }

  const res = await runner.query(
    `UPDATE public.service_jobs
     SET ${sets.join(', ')}
     WHERE id = $1 AND status IN ('scheduled', 'assigned', 'enrolled', 'cancelled')
     RETURNING *`,
    params
  );
  return res.rows[0] || null;
}

async function cancelJob(id, { notes = null, punchLocationStatus = null } = {}, client = null) {
  const runner = client || db;
  const locStatus = punchLocationStatus ? String(punchLocationStatus).slice(0, 30) : null;
  const res = await runner.query(
    `UPDATE public.service_jobs
     SET status = 'cancelled',
         notes = COALESCE($2, notes),
         punch_location_status = COALESCE($3, punch_location_status),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND status NOT IN ('verified', 'cancelled')
     RETURNING *`,
    [id, notes ? String(notes).trim() : null, locStatus]
  );
  return res.rows[0] || null;
}

async function updateJob(id, updates = {}, client = null) {
  const runner = client || db;
  const fields = [];
  const params = [id];

  if (updates.locationId !== undefined) {
    params.push(updates.locationId);
    fields.push(`location_id = $${params.length}`);
  }
  if (updates.assignedStaffId !== undefined) {
    params.push(updates.assignedStaffId || null);
    fields.push(`assigned_staff_id = $${params.length}`);
  }
  if (updates.scheduledDate !== undefined) {
    params.push(updates.scheduledDate || null);
    fields.push(`scheduled_date = $${params.length}`);
  }
  if (updates.status !== undefined) {
    if (!JOB_STATUSES.includes(updates.status)) {
      throw new Error(`Invalid job status '${updates.status}'.`);
    }
    params.push(updates.status);
    fields.push(`status = $${params.length}`);
  }
  if (updates.notes !== undefined) {
    params.push(updates.notes ? String(updates.notes).trim() : null);
    fields.push(`notes = $${params.length}`);
  }

  if (fields.length === 0) return findById(id, runner);
  fields.push('updated_at = CURRENT_TIMESTAMP');

  const res = await runner.query(
    `UPDATE public.service_jobs
     SET ${fields.join(', ')}
     WHERE id = $1
     RETURNING *`,
    params
  );
  return res.rows[0] || null;
}

async function findActiveInProgressForStaff(staffId, { excludeJobId = null, excludeOccurrenceId = null } = {}, client = null) {
  if (!staffId) return null;
  const runner = client || db;

  const jobRes = await runner.query(
    `SELECT j.id, c.name AS customer_name, j.service_category, 'special_job' AS source
     FROM public.service_jobs j
     JOIN public.customers c ON c.id = j.customer_id
     WHERE j.assigned_staff_id = $1
       AND j.status = 'in_progress'
       AND ($2::text IS NULL OR j.id::text <> $2::text)
     ORDER BY j.started_at ASC NULLS LAST, j.updated_at ASC NULLS LAST
     LIMIT 1`,
    [staffId, excludeJobId ? String(excludeJobId) : null]
  );
  if (jobRes.rows[0]) {
    const row = jobRes.rows[0];
    return {
      id: row.id,
      customerName: row.customer_name || 'Customer',
      serviceCategory: row.service_category || null,
      source: 'special_job'
    };
  }

  const occRes = await runner.query(
    `SELECT wo.id, c.name AS customer_name, 'solar' AS service_category, 'solar_visit' AS source
     FROM public.work_occurrences wo
     JOIN public.customers c ON c.id = wo.customer_id
     WHERE wo.assigned_staff_id = $1
       AND wo.work_status = 'in_progress'
       AND ($2::text IS NULL OR wo.id::text <> $2::text)
     ORDER BY wo.updated_at ASC NULLS LAST
     LIMIT 1`,
    [staffId, excludeOccurrenceId ? String(excludeOccurrenceId) : null]
  );
  if (occRes.rows[0]) {
    const row = occRes.rows[0];
    return {
      id: row.id,
      customerName: row.customer_name || 'Customer',
      serviceCategory: 'solar',
      source: 'solar_visit'
    };
  }

  return null;
}

module.exports = {
  NON_DCC_CATEGORIES,
  JOB_STATUSES,
  normalizeCategory,
  findAll,
  findById,
  findByIdForUpdate,
  findByCustomerId,
  findByBookingId,
  findDispatchedForStaff,
  findActiveInProgressForStaff,
  createJob,
  assignStaff,
  enrollJob,
  startJob,
  appendProofPhotos,
  completeJob,
  verifyJob,
  autoVerifyExpiredJobs,
  cancelJob,
  rescheduleJob,
  updateJob
};
