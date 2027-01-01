/**
 * Repository for table: dcc_daily_jobs (BRD v1.0)
 * Replaces legacy DCC service_logs checkoff & daily report queries.
 * Statuses: auto_generated | completed | car_not_available | customer_skipped | missed | cancelled
 * Frequencies: daily | alternate
 */

'use strict';

const db = require('../index');
const addressFoundationService = require('../../services/addressFoundationService');

function computeIstServiceDate(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
}

function getTodayIstDate() {
  return computeIstServiceDate(new Date());
}

function toIstDateString(val) {
  if (!val) return null;
  if (val instanceof Date) return computeIstServiceDate(val);
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return computeIstServiceDate(new Date(s));
}

function isAlternateDayDue(startDateVal, targetDateStr) {
  const startStr = toIstDateString(startDateVal) || targetDateStr;
  const [sy, sm, sd] = startStr.split('-').map(Number);
  const [ty, tm, td] = targetDateStr.split('-').map(Number);
  const startUtc = Date.UTC(sy, sm - 1, sd);
  const targetUtc = Date.UTC(ty, tm - 1, td);
  const diffDays = Math.round((targetUtc - startUtc) / 86400000);
  return diffDays >= 0 && diffDays % 2 === 0;
}

async function generateForDate(istDate = null, { staffId = null, vehicleId = null } = {}, client = null) {
  const runner = client || db;
  const targetDate = istDate || getTodayIstDate();

  const conditions = [
    'r.is_active = TRUE',
    'rs.is_active = TRUE',
    'v.deleted_at IS NULL',
    'v.is_active = TRUE',
    'c.deleted_at IS NULL',
    'COALESCE(rta.cover_staff_id, r.staff_id) IS NOT NULL',
    `(
      (cnt.id IS NOT NULL AND ea.id IS NOT NULL)
      OR (b.id IS NOT NULL AND b.contract_id IS NULL AND b.status = 'active' AND b.start_date <= $1::date AND (b.end_date IS NULL OR b.end_date >= $1::date))
      OR (
        b.id IS NULL
        AND (
          EXISTS (
            SELECT 1 FROM public.bookings b2
            LEFT JOIN public.services svc2 ON b2.service_id = svc2.id
            LEFT JOIN public.packages pkg2 ON b2.package_id = pkg2.id
            WHERE b2.vehicle_id = v.id
              AND b2.contract_id IS NULL
              AND b2.status = 'active'
              AND b2.start_date <= $1::date
              AND (b2.end_date IS NULL OR b2.end_date >= $1::date)
              AND (
                b2.frequency IN ('daily', 'alternate')
                OR svc2.category = 'dcc'
                OR svc2.name ILIKE '%Daily Car Cleaning%'
                OR pkg2.name ILIKE '%DCC%'
                OR pkg2.name ILIKE '%Daily Car Cleaning%'
                OR EXISTS (
                  SELECT 1 FROM public.package_items pi2
                  JOIN public.services s3 ON pi2.service_id = s3.id
                  WHERE pi2.package_id = b2.package_id AND (s3.category = 'dcc' OR s3.name ILIKE '%Daily Car Cleaning%')
                )
              )
          )
        )
      )
    )`
  ];
  const params = [targetDate];

  if (staffId) {
    params.push(staffId);
    conditions.push(`COALESCE(rta.cover_staff_id, r.staff_id) = $${params.length}`);
  }
  if (vehicleId) {
    params.push(vehicleId);
    conditions.push(`v.id = $${params.length}`);
  }

  const candidatesRes = await runner.query(
    `SELECT rs.id AS route_stop_id,
            rs.route_id,
            rs.vehicle_id,
            rs.booking_id,
            v.customer_id,
            COALESCE(
              (SELECT sl.id FROM public.service_locations sl
               WHERE sl.id = v.location_id
                 AND sl.deleted_at IS NULL
                 AND LOWER(TRIM(COALESCE(sl.address_text, ''))) <> 'location via google maps link'
                 AND NULLIF(TRIM(sl.address_text), '') IS NOT NULL),
              (SELECT sl.id FROM public.service_locations sl
               WHERE sl.customer_id = v.customer_id
                 AND sl.deleted_at IS NULL
               ORDER BY sl.is_primary DESC, sl.updated_at DESC NULLS LAST, sl.created_at DESC
               LIMIT 1),
              v.location_id
            ) AS location_id,
            COALESCE(rta.cover_staff_id, r.staff_id) AS effective_staff_id,
            COALESCE(cnt.service_frequency, b.frequency, 'daily') AS frequency,
            COALESCE(cnt.start_date::text, b.start_date::text) AS booking_start_date,
            cnt.id AS contract_id,
            ea.id AS entitlement_account_id
     FROM public.route_stops rs
     JOIN public.routes r ON rs.route_id = r.id
     JOIN public.vehicles v ON rs.vehicle_id = v.id
     JOIN public.customers c ON v.customer_id = c.id
     LEFT JOIN public.bookings b ON rs.booking_id = b.id
     LEFT JOIN LATERAL (
       SELECT c2.id, c2.service_frequency, c2.start_date
       FROM public.contracts c2
       WHERE c2.asset_id = v.id
         AND c2.contract_type = 'dcc'
         AND c2.status = 'active'
         AND c2.start_date <= $1::date
         AND c2.end_date >= $1::date
       ORDER BY c2.cycle_number DESC, c2.created_at DESC
       LIMIT 1
     ) cnt ON TRUE
     LEFT JOIN LATERAL (
       SELECT ea2.id
       FROM public.entitlement_accounts ea2
       WHERE ea2.contract_id = cnt.id
         AND ea2.entitlement_kind = 'dcc_daily'
         AND ea2.status = 'active'
         AND ea2.remaining_qty > 0
         AND (ea2.valid_from AT TIME ZONE 'Asia/Kolkata')::date <= $1::date
         AND (ea2.valid_to IS NULL OR (ea2.valid_to AT TIME ZONE 'Asia/Kolkata')::date >= $1::date)
       ORDER BY ea2.cycle_number DESC, ea2.created_at DESC
       LIMIT 1
     ) ea ON cnt.id IS NOT NULL
     LEFT JOIN public.route_temp_assignments rta
       ON rta.route_id = r.id
      AND rta.is_active = TRUE
      AND rta.start_date <= $1::date
      AND rta.end_date >= $1::date
     WHERE ${conditions.join(' AND ')}
     ORDER BY r.id, rs.sequence_order ASC`,
    params
  );

  const inserted = [];
  for (const row of candidatesRes.rows) {
    const freq = row.frequency === 'alternate' ? 'alternate' : 'daily';
    if (freq === 'alternate' && !isAlternateDayDue(row.booking_start_date || targetDate, targetDate)) {
      continue;
    }

    const locSnapRes = await runner.query('SELECT * FROM public.service_locations WHERE id = $1 LIMIT 1', [row.location_id]);
    const addressSnapshot = addressFoundationService.buildAddressSnapshot(locSnapRes.rows[0] || null);

    const insRes = await runner.query(
      `INSERT INTO public.dcc_daily_jobs (
         job_date, booking_id, contract_id, entitlement_account_id,
         route_id, route_stop_id, vehicle_id, customer_id, location_id,
         assigned_staff_id, frequency, status, address_snapshot
       ) VALUES ($1::date, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'auto_generated', $12)
       ON CONFLICT (job_date, vehicle_id) DO UPDATE
         SET status = 'auto_generated',
             contract_id = COALESCE(EXCLUDED.contract_id, public.dcc_daily_jobs.contract_id),
             entitlement_account_id = COALESCE(EXCLUDED.entitlement_account_id, public.dcc_daily_jobs.entitlement_account_id),
             location_id = EXCLUDED.location_id,
             assigned_staff_id = EXCLUDED.assigned_staff_id,
             route_id = EXCLUDED.route_id,
             route_stop_id = EXCLUDED.route_stop_id,
             address_snapshot = COALESCE(EXCLUDED.address_snapshot, public.dcc_daily_jobs.address_snapshot),
             updated_at = CURRENT_TIMESTAMP
       WHERE public.dcc_daily_jobs.status = 'auto_generated'
         AND public.dcc_daily_jobs.actual_staff_id IS NULL
         AND public.dcc_daily_jobs.photo_url IS NULL
       RETURNING *`,
      [
        targetDate,
        row.booking_id || null,
        row.contract_id || null,
        row.entitlement_account_id || null,
        row.route_id,
        row.route_stop_id,
        row.vehicle_id,
        row.customer_id,
        row.location_id,
        row.effective_staff_id,
        freq,
        addressSnapshot ? JSON.stringify(addressSnapshot) : null
      ]
    );
    if (insRes.rows[0]) inserted.push(insRes.rows[0]);
  }

  // Shared multi-asset DCC contracts: deterministically generate strictly `daily_slot_count`
  // job(s) per eligible service day (e.g., 1 daily job alternating between 2 vehicles, NOT 2 jobs!).
  const { selectAssetsForServiceDay } = require('../../services/multiAssetPackageService');
  const sharedParams = [targetDate];
  let sharedStaffCond = '';
  if (staffId) {
    sharedParams.push(staffId);
    sharedStaffCond = ` AND COALESCE(rta.cover_staff_id, r.staff_id, cnt.assigned_staff_id) = $${sharedParams.length}`;
  }
  const sharedContractsRes = await runner.query(
    `SELECT cnt.*,
            ea.id AS entitlement_account_id,
            r.id AS route_id,
            COALESCE(rta.cover_staff_id, r.staff_id, cnt.assigned_staff_id) AS effective_staff_id
     FROM public.contracts cnt
     JOIN public.customers c ON c.id = cnt.customer_id AND c.deleted_at IS NULL
     JOIN LATERAL (
       SELECT ea2.id
       FROM public.entitlement_accounts ea2
       WHERE ea2.contract_id = cnt.id
         AND ea2.entitlement_kind = 'dcc_daily'
         AND ea2.status = 'active'
         AND ea2.remaining_qty > 0
         AND (ea2.valid_from AT TIME ZONE 'Asia/Kolkata')::date <= $1::date
         AND (ea2.valid_to IS NULL OR (ea2.valid_to AT TIME ZONE 'Asia/Kolkata')::date >= $1::date)
       ORDER BY ea2.cycle_number DESC, ea2.created_at DESC
       LIMIT 1
     ) ea ON TRUE
     LEFT JOIN LATERAL (
       SELECT r2.id, r2.staff_id
       FROM public.route_stops rs2
       JOIN public.routes r2 ON r2.id = rs2.route_id AND r2.is_active = TRUE
       WHERE rs2.is_active = TRUE
         AND EXISTS (
           SELECT 1 FROM public.contract_assets ca2
           WHERE ca2.contract_id = cnt.id AND ca2.is_active = TRUE AND ca2.asset_id = rs2.vehicle_id
         )
       ORDER BY rs2.updated_at DESC NULLS LAST
       LIMIT 1
     ) r ON TRUE
     LEFT JOIN public.route_temp_assignments rta
       ON rta.route_id = r.id
      AND rta.is_active = TRUE
      AND rta.start_date <= $1::date
      AND rta.end_date >= $1::date
     WHERE cnt.contract_type = 'dcc'
       AND cnt.status = 'active'
       AND cnt.asset_sharing_mode = 'shared_multi_asset'
       AND cnt.start_date <= $1::date
       AND cnt.end_date >= $1::date
       AND COALESCE(rta.cover_staff_id, r.staff_id, cnt.assigned_staff_id) IS NOT NULL${sharedStaffCond}`,
    sharedParams
  );

  for (const sc of sharedContractsRes.rows) {
    const membersRes = await runner.query(
      `SELECT ca.*, v.location_id AS vehicle_location_id, v.customer_id AS vehicle_customer_id
       FROM public.contract_assets ca
       JOIN public.vehicles v ON v.id = ca.asset_id AND v.deleted_at IS NULL AND v.is_active = TRUE
       WHERE ca.contract_id = $1
         AND ca.asset_type = 'vehicle'
         AND ca.is_active = TRUE
         AND ca.effective_from <= $2::date
         AND (ca.effective_to IS NULL OR ca.effective_to >= $2::date)
       ORDER BY ca.rotation_order ASC, ca.created_at ASC`,
      [sc.id, targetDate]
    );
    const picked = selectAssetsForServiceDay({
      members: membersRes.rows,
      startDate: sc.first_booking_date || sc.start_date,
      targetDate,
      rotationPolicy: sc.rotation_policy || 'alternate_days',
      dailySlotCount: Number(sc.daily_slot_count || 1),
    });

    for (const p of picked) {
      if (vehicleId && String(p.asset_id) !== String(vehicleId)) continue;
      // Skip if this slot already has a non-cancelled job (including an authorized substitution!)
      const existingSlot = await runner.query(
        `SELECT id FROM public.dcc_daily_jobs
         WHERE contract_id = $1 AND job_date = $2::date AND contract_slot_number = $3 AND status <> 'cancelled'
         LIMIT 1`,
        [sc.id, targetDate, p.slotNumber]
      );
      if (existingSlot.rows[0]) continue;

      const locRes = await runner.query(
        `SELECT * FROM public.service_locations
         WHERE id = COALESCE($1::uuid, (
           SELECT sl.id FROM public.service_locations sl
           WHERE sl.customer_id = $2 AND sl.deleted_at IS NULL
           ORDER BY sl.is_primary DESC, sl.updated_at DESC NULLS LAST LIMIT 1
         ))
         LIMIT 1`,
        [p.vehicle_location_id || null, sc.customer_id]
      );
      const locRow = locRes.rows[0];
      if (!locRow) continue;
      const addressSnapshot = addressFoundationService.buildAddressSnapshot(locRow);

      const insShared = await runner.query(
        `INSERT INTO public.dcc_daily_jobs (
           job_date, contract_id, contract_slot_number, entitlement_account_id,
           route_id, vehicle_id, customer_id, location_id,
           assigned_staff_id, frequency, status, address_snapshot
         ) VALUES ($1::date, $2, $3, $4, $5, $6, $7, $8, $9, 'alternate', 'auto_generated', $10)
         ON CONFLICT (job_date, vehicle_id) DO NOTHING
         RETURNING *`,
        [
          targetDate,
          sc.id,
          p.slotNumber,
          sc.entitlement_account_id,
          sc.route_id || null,
          p.asset_id,
          sc.customer_id,
          locRow.id,
          sc.effective_staff_id,
          addressSnapshot ? JSON.stringify(addressSnapshot) : null,
        ]
      );
      if (insShared.rows[0]) inserted.push(insShared.rows[0]);
    }
  }
  return inserted;
}

async function findByStaffAndDate(staffId, istDate = null, client = null) {
  const runner = client || db;
  const targetDate = istDate || getTodayIstDate();
  const res = await runner.query(
    `SELECT dj.*,
            v.registration_no, v.seater_type, v.car_model, v.car_color, v.photo_url AS vehicle_photo_url,
            v.verification_status AS vehicle_verification_status, v.verified_at AS vehicle_verified_at,
            c.name AS customer_name, c.name_hi AS customer_name_hi, c.phone AS customer_phone, c.customer_code,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL THEN COALESCE(dj.address_snapshot->>'label', loc.label) ELSE loc.label END AS location_label,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL THEN COALESCE(dj.address_snapshot->>'addressType', loc.address_type) ELSE loc.address_type END AS address_type,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL THEN COALESCE(dj.address_snapshot->>'houseUnitDetails', loc.house_unit_details) ELSE loc.house_unit_details END AS house_unit_details,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL THEN COALESCE(dj.address_snapshot->>'buildingSociety', loc.building_society) ELSE loc.building_society END AS building_society,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL THEN COALESCE(dj.address_snapshot->>'streetRoad', loc.street_road) ELSE loc.street_road END AS street_road,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL THEN COALESCE(dj.address_snapshot->>'locality', loc.locality) ELSE loc.locality END AS locality,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL THEN COALESCE(dj.address_snapshot->>'landmark', loc.landmark) ELSE loc.landmark END AS landmark,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL THEN COALESCE(dj.address_snapshot->>'gateEntryInstructions', loc.gate_entry_instructions) ELSE loc.gate_entry_instructions END AS gate_entry_instructions,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL THEN COALESCE(dj.address_snapshot->>'addressNotes', loc.address_notes) ELSE loc.address_notes END AS address_notes,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL THEN COALESCE(dj.address_snapshot->>'onsiteContactName', loc.onsite_contact_name) ELSE loc.onsite_contact_name END AS onsite_contact_name,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL THEN COALESCE(dj.address_snapshot->>'onsiteContactMobile', loc.onsite_contact_mobile) ELSE loc.onsite_contact_mobile END AS onsite_contact_mobile,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL THEN COALESCE(dj.address_snapshot->>'addressText', loc.address_text) ELSE loc.address_text END AS address_text,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL THEN COALESCE(dj.address_snapshot->>'addressTextHi', loc.address_text_hi) ELSE loc.address_text_hi END AS address_text_hi,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL THEN COALESCE(dj.address_snapshot->>'googleMapsUrl', loc.google_maps_url) ELSE loc.google_maps_url END AS google_maps_url,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL THEN COALESCE(dj.address_snapshot->>'parkingDetails', loc.parking_details) ELSE loc.parking_details END AS parking_details,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL AND (dj.address_snapshot->>'latitude') IS NOT NULL THEN (dj.address_snapshot->>'latitude')::numeric ELSE loc.latitude END AS latitude,
            CASE WHEN dj.status IN ('completed', 'car_not_available', 'missed') AND dj.address_snapshot IS NOT NULL AND (dj.address_snapshot->>'longitude') IS NOT NULL THEN (dj.address_snapshot->>'longitude')::numeric ELSE loc.longitude END AS longitude,
            rs.sequence_order,
            r.name AS route_name,
            COALESCE(p.name, cp.name) AS package_name,
            (dj.substituted_from_vehicle_id IS NOT NULL) AS is_substituted
     FROM public.dcc_daily_jobs dj
     JOIN public.vehicles v ON dj.vehicle_id = v.id
     JOIN public.customers c ON dj.customer_id = c.id
     JOIN public.service_locations loc ON dj.location_id = loc.id
     LEFT JOIN public.route_stops rs ON dj.route_stop_id = rs.id
     LEFT JOIN public.routes r ON dj.route_id = r.id
     LEFT JOIN public.bookings b ON dj.booking_id = b.id
     LEFT JOIN public.packages p ON b.package_id = p.id
     LEFT JOIN public.contracts dc ON dc.id = dj.contract_id
     LEFT JOIN public.packages cp ON cp.id = dc.package_id
     WHERE dj.job_date = $1::date
       AND dj.status <> 'cancelled'
       AND (dj.assigned_staff_id = $2 OR dj.actual_staff_id = $2)
       AND (
         dj.status <> 'auto_generated' OR (
           EXISTS (
             SELECT 1 FROM public.contracts cnt JOIN public.entitlement_accounts ea ON ea.contract_id=cnt.id
             WHERE cnt.id=COALESCE(dj.contract_id,b.contract_id)
               AND cnt.customer_id=dj.customer_id
               AND (
                 cnt.asset_id=dj.vehicle_id
                 OR (
                   cnt.asset_sharing_mode = 'shared_multi_asset'
                   AND EXISTS (
                     SELECT 1 FROM public.contract_assets ca
                     WHERE ca.contract_id = cnt.id AND ca.asset_id = dj.vehicle_id AND ca.is_active = TRUE
                   )
                 )
               )
               AND cnt.status='active' AND cnt.contract_type='dcc' AND cnt.start_date<=$1::date AND cnt.end_date>=$1::date
               AND ea.status='active' AND ea.entitlement_kind='dcc_daily' AND ea.valid_from<=($1::date::timestamp AT TIME ZONE 'Asia/Kolkata') AND ea.valid_to>=($1::date::timestamp AT TIME ZONE 'Asia/Kolkata') AND ea.remaining_qty>0
           ) OR (dj.contract_id IS NULL AND b.id IS NOT NULL AND b.contract_id IS NULL AND LOWER(COALESCE(b.status, '')) = 'active'
             AND b.start_date <= $1::date AND (b.end_date IS NULL OR b.end_date >= $1::date))
           OR (dj.contract_id IS NULL AND b.id IS NULL AND EXISTS (
             SELECT 1 FROM public.bookings b2
             LEFT JOIN public.services svc2 ON b2.service_id=svc2.id
             LEFT JOIN public.packages pkg2 ON b2.package_id=pkg2.id
             WHERE b2.vehicle_id=dj.vehicle_id AND b2.contract_id IS NULL AND b2.status='active'
               AND b2.start_date<=$1::date AND (b2.end_date IS NULL OR b2.end_date >= $1::date)
               AND (b2.frequency IN ('daily','alternate') OR svc2.category='dcc' OR svc2.name ILIKE '%Daily Car Cleaning%' OR pkg2.name ILIKE '%DCC%' OR pkg2.name ILIKE '%Daily Car Cleaning%' OR EXISTS (SELECT 1 FROM public.package_items pi2 JOIN public.services s3 ON pi2.service_id=s3.id WHERE pi2.package_id=b2.package_id AND (s3.category='dcc' OR s3.name ILIKE '%Daily Car Cleaning%')))
           ))
         )
       )
     ORDER BY rs.sequence_order ASC NULLS LAST, dj.created_at ASC`,
    [targetDate, staffId]
  );
  return res.rows;
}

async function findByDateAndVehicle(istDate, vehicleId, client = null) {
  const runner = client || db;
  const res = await runner.query(
    'SELECT * FROM public.dcc_daily_jobs WHERE job_date = $1::date AND vehicle_id = $2 LIMIT 1',
    [istDate, vehicleId]
  );
  return res.rows[0] || null;
}

async function findById(id, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT dj.*,
            v.registration_no, v.seater_type, v.car_model, v.car_color, v.photo_url AS vehicle_photo_url,
            v.verification_status AS vehicle_verification_status, v.verified_at AS vehicle_verified_at,
            c.name AS customer_name, c.phone AS customer_phone, c.customer_code,
            loc.label AS location_label, loc.address_text, loc.google_maps_url, loc.parking_details,
            s.name AS staff_name, s.staff_code,
            act.name AS actual_staff_name, act.staff_code AS actual_staff_code,
            r.name AS route_name,
            p.name AS package_name
     FROM public.dcc_daily_jobs dj
     JOIN public.vehicles v ON dj.vehicle_id = v.id
     JOIN public.customers c ON dj.customer_id = c.id
     JOIN public.service_locations loc ON dj.location_id = loc.id
     JOIN public.staff s ON dj.assigned_staff_id = s.id
     LEFT JOIN public.staff act ON dj.actual_staff_id = act.id
     LEFT JOIN public.routes r ON dj.route_id = r.id
     LEFT JOIN public.bookings b ON dj.booking_id = b.id
     LEFT JOIN public.packages p ON b.package_id = p.id
     WHERE dj.id = $1
     LIMIT 1`,
    [id]
  );
  return res.rows[0] || null;
}

async function findByClientMutationId(clientMutationId, client = null) {
  if (!clientMutationId) return null;
  const runner = client || db;
  const res = await runner.query(
    'SELECT * FROM public.dcc_daily_jobs WHERE client_mutation_id = $1 LIMIT 1',
    [clientMutationId]
  );
  return res.rows[0] || null;
}

async function queryDailyJobs({
  businessUnitId = null,
  customerId = null,
  startDate = null,
  endDate = null,
  staffId = null,
  routeId = null,
  vehicleId = null,
  contractId = null,
  status = null,
  hasPhoto = null,
  search = null,
  limit = 200,
  offset = 0
} = {}, client = null) {
  const runner = client || db;
  const todayIst = getTodayIstDate();
  const effectiveStart = startDate || todayIst;
  const effectiveEnd = endDate || effectiveStart;

  const conditions = [];
  const params = [];
  if (businessUnitId) { params.push(businessUnitId); conditions.push("c.business_unit_id = $" + params.length); }
  if (customerId) { params.push(customerId); conditions.push("dj.customer_id = $" + params.length); }

  params.push(effectiveStart);
  conditions.push(`dj.job_date >= $${params.length}::date`);
  params.push(effectiveEnd);
  conditions.push(`dj.job_date <= $${params.length}::date`);
  conditions.push(`(
    dj.status <> 'auto_generated'
    OR (
      (
        dj.contract_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM public.contracts cnt
          WHERE cnt.id = dj.contract_id
            AND cnt.contract_type = 'dcc'
            AND cnt.status = 'active'
            AND cnt.start_date <= dj.job_date
            AND cnt.end_date >= dj.job_date
        )
      )
      OR EXISTS (
        SELECT 1 FROM public.contracts cnt
        WHERE cnt.asset_id = dj.vehicle_id
          AND cnt.contract_type = 'dcc'
          AND cnt.status = 'active'
          AND cnt.start_date <= dj.job_date
          AND cnt.end_date >= dj.job_date
      )
      OR (
        b.id IS NOT NULL
        AND LOWER(COALESCE(b.status, '')) = 'active'
        AND b.start_date <= dj.job_date
        AND (b.end_date IS NULL OR b.end_date >= dj.job_date)
      )
      OR (
        b.id IS NULL
        AND (
          EXISTS (
            SELECT 1 FROM public.bookings b2
            LEFT JOIN public.services svc2 ON b2.service_id = svc2.id
            LEFT JOIN public.packages pkg2 ON b2.package_id = pkg2.id
            WHERE b2.vehicle_id = dj.vehicle_id
              AND b2.status = 'active'
              AND b2.start_date <= dj.job_date
              AND (b2.end_date IS NULL OR b2.end_date >= dj.job_date)
              AND (
                b2.frequency IN ('daily', 'alternate')
                OR svc2.category = 'dcc'
                OR svc2.name ILIKE '%Daily Car Cleaning%'
                OR pkg2.name ILIKE '%DCC%'
                OR pkg2.name ILIKE '%Daily Car Cleaning%'
                OR EXISTS (
                  SELECT 1 FROM public.package_items pi2
                  JOIN public.services s3 ON pi2.service_id = s3.id
                  WHERE pi2.package_id = b2.package_id AND (s3.category = 'dcc' OR s3.name ILIKE '%Daily Car Cleaning%')
                )
              )
          )
        )
      )
    )
  )`);

  if (staffId && staffId !== 'all') {
    if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(staffId)) {
      params.push(staffId);
      conditions.push(`(dj.assigned_staff_id = $${params.length} OR dj.actual_staff_id = $${params.length})`);
    } else {
      params.push(String(staffId).toUpperCase());
      conditions.push(`(s.staff_code = $${params.length} OR act.staff_code = $${params.length})`);
    }
  }
  if (routeId && routeId !== 'all') {
    params.push(routeId);
    conditions.push(`dj.route_id = $${params.length}`);
  }
  if (vehicleId) {
    params.push(vehicleId);
    conditions.push(`dj.vehicle_id = $${params.length}`);
  }
  if (contractId) {
    params.push(contractId);
    conditions.push(`dj.contract_id = $${params.length}`);
  }
  if (status && status !== 'all') {
    params.push(status);
    conditions.push(`dj.status = $${params.length}`);
  }
  if (hasPhoto === 'yes' || hasPhoto === true || hasPhoto === 'true') {
    conditions.push(`(dj.photo_url IS NOT NULL AND TRIM(dj.photo_url) <> '')`);
  } else if (hasPhoto === 'no' || hasPhoto === false || hasPhoto === 'false') {
    conditions.push(`(dj.photo_url IS NULL OR TRIM(dj.photo_url) = '')`);
  }
  if (search && search.trim()) {
    params.push(`%${search.trim().toLowerCase()}%`);
    const idx = params.length;
    conditions.push(`(
      LOWER(c.name) LIKE $${idx} OR
      COALESCE(c.phone, '') LIKE $${idx} OR
      LOWER(v.registration_no) LIKE $${idx} OR
      LOWER(COALESCE(v.car_model, '')) LIKE $${idx}
    )`);
  }

  const whereClause = `WHERE ${conditions.join(' AND ')}`;

  const recordsSql = `
    SELECT dj.*,
           s.staff_code, s.name AS staff_name, s.phone AS staff_phone,
           act.staff_code AS actual_staff_code, act.name AS actual_staff_name,
           COALESCE(dj.actual_staff_id, dj.assigned_staff_id) AS staff_id,
           c.customer_code, c.name AS customer_name, c.phone AS customer_phone,
           v.registration_no, v.seater_type, v.car_model, v.car_color,
           CASE
             WHEN loc.id IS NOT NULL AND loc.deleted_at IS NULL
                  AND NULLIF(TRIM(loc.address_text), '') IS NOT NULL
                  AND LOWER(TRIM(loc.address_text)) <> 'location via google maps link'
               THEN loc.label
             ELSE COALESCE(prim_loc.label, loc.label)
           END AS location_label,
           CASE
             WHEN loc.id IS NOT NULL AND loc.deleted_at IS NULL
                  AND NULLIF(TRIM(loc.address_text), '') IS NOT NULL
                  AND LOWER(TRIM(loc.address_text)) <> 'location via google maps link'
               THEN loc.address_text
             ELSE COALESCE(prim_loc.address_text, loc.address_text)
           END AS address_text,
           CASE
             WHEN loc.id IS NOT NULL AND loc.deleted_at IS NULL
                  AND NULLIF(TRIM(loc.address_text), '') IS NOT NULL
                  AND LOWER(TRIM(loc.address_text)) <> 'location via google maps link'
               THEN loc.parking_details
             ELSE COALESCE(prim_loc.parking_details, loc.parking_details)
           END AS parking_details,
           CASE
             WHEN loc.id IS NOT NULL AND loc.deleted_at IS NULL
                  AND NULLIF(TRIM(loc.address_text), '') IS NOT NULL
                  AND LOWER(TRIM(loc.address_text)) <> 'location via google maps link'
               THEN loc.google_maps_url
             ELSE COALESCE(prim_loc.google_maps_url, loc.google_maps_url)
           END AS google_maps_url,
           r.name AS route_name,
           rs.sequence_order,
           COALESCE(p.name, cp.name) AS package_name,
           cnt.cycle_number,
           cnt.start_date AS contract_start_date,
           cnt.end_date AS contract_end_date,
           cnt.status AS contract_status,
           cnt.service_frequency AS contract_service_frequency,
           b.start_date AS booking_start_date,
           b.end_date AS booking_end_date,
           ea.purchased_qty AS entitlement_purchased_qty,
           ea.consumed_qty AS entitlement_consumed_qty,
           ea.remaining_qty AS entitlement_remaining_qty,
           ea.status AS entitlement_status
    FROM public.dcc_daily_jobs dj
    JOIN public.staff s ON dj.assigned_staff_id = s.id
    LEFT JOIN public.staff act ON dj.actual_staff_id = act.id
    JOIN public.customers c ON dj.customer_id = c.id
    JOIN public.vehicles v ON dj.vehicle_id = v.id
    LEFT JOIN public.service_locations loc ON dj.location_id = loc.id
    LEFT JOIN LATERAL (
      SELECT sl.id, sl.label, sl.address_text, sl.parking_details, sl.google_maps_url
      FROM public.service_locations sl
      WHERE sl.customer_id = dj.customer_id AND sl.deleted_at IS NULL
      ORDER BY sl.is_primary DESC, sl.updated_at DESC NULLS LAST, sl.created_at DESC
      LIMIT 1
    ) prim_loc ON TRUE
    LEFT JOIN public.routes r ON dj.route_id = r.id
    LEFT JOIN public.route_stops rs ON dj.route_stop_id = rs.id
    LEFT JOIN public.bookings b ON dj.booking_id = b.id
    LEFT JOIN public.packages p ON b.package_id = p.id
    LEFT JOIN public.contracts cnt ON cnt.id = dj.contract_id
    LEFT JOIN public.packages cp ON cp.id = cnt.package_id
    LEFT JOIN public.entitlement_accounts ea ON ea.id = dj.entitlement_account_id
    ${whereClause}
    ORDER BY dj.job_date DESC, rs.sequence_order ASC NULLS LAST, dj.completed_at DESC NULLS LAST
    LIMIT $${params.length + 1} OFFSET $${params.length + 2}
  `;

  const recordsRes = await runner.query(recordsSql, [...params, limit, offset]);

  const countSql = `
    SELECT
      COUNT(*)::int AS total_jobs,
      COUNT(CASE WHEN dj.status = 'completed' THEN 1 END)::int AS completed_count,
      COUNT(CASE WHEN dj.status = 'car_not_available' THEN 1 END)::int AS car_not_available_count,
      COUNT(CASE WHEN dj.status = 'auto_generated' THEN 1 END)::int AS pending_count,
      COUNT(CASE WHEN dj.status = 'missed' THEN 1 END)::int AS missed_count,
      COUNT(CASE WHEN dj.status = 'customer_skipped' THEN 1 END)::int AS customer_skipped_count,
      COUNT(CASE WHEN dj.status = 'cancelled' THEN 1 END)::int AS cancelled_count,
      COUNT(CASE WHEN dj.photo_url IS NOT NULL AND TRIM(dj.photo_url) <> '' THEN 1 END)::int AS with_photo_count,
      COUNT(CASE WHEN dj.status = 'completed' AND dj.photo_url IS NOT NULL AND TRIM(dj.photo_url) <> '' THEN 1 END)::int AS completed_with_photo_count,
      COUNT(DISTINCT COALESCE(dj.actual_staff_id, dj.assigned_staff_id))::int AS active_staff_count,
      MAX(dj.completed_at) AS latest_punch_time
    FROM public.dcc_daily_jobs dj
    JOIN public.staff s ON dj.assigned_staff_id = s.id
    LEFT JOIN public.staff act ON dj.actual_staff_id = act.id
    JOIN public.customers c ON dj.customer_id = c.id
    JOIN public.vehicles v ON dj.vehicle_id = v.id
    LEFT JOIN public.bookings b ON dj.booking_id = b.id
    ${whereClause}
  `;

  const countRes = await runner.query(countSql, params);
  const summary = countRes.rows[0] || {};
  const completedCount = summary.completed_count || 0;
  const completedWithPhotoCount = summary.completed_with_photo_count || 0;
  const withoutPhotoCount = Math.max(0, completedCount - completedWithPhotoCount);
  const photoRate = completedCount > 0 ? Math.round((completedWithPhotoCount / completedCount) * 100) : 0;

  return {
    records: recordsRes.rows,
    // Split pending (auto_generated) into a separate array for the admin UI.
    // The UI reads res.pendingRecords to classify rows as pending without re-checking status.
    pendingRecords: recordsRes.rows.filter(r => r.status === 'auto_generated'),
    summary: {
      totalJobs: summary.total_jobs || 0,
      totalScheduled: summary.total_jobs || 0,
      completedCount,
      totalCleaned: completedCount,
      carNotAvailableCount: summary.car_not_available_count || 0,
      carNotPresentCount: summary.car_not_available_count || 0,
      pendingCount: summary.pending_count || 0,
      totalPending: summary.pending_count || 0,
      missedCount: summary.missed_count || 0,
      customerSkippedCount: summary.customer_skipped_count || 0,
      cancelledCount: summary.cancelled_count || 0,
      withPhotoCount: summary.with_photo_count || 0,
      completedWithPhotoCount,
      withoutPhotoCount,
      photoRate,
      activeStaffCount: summary.active_staff_count || 0,
      latestPunchTime: summary.latest_punch_time || null
    },
    filterApplied: {
      startDate: effectiveStart,
      endDate: effectiveEnd,
      staffId: staffId || 'all',
      routeId: routeId || 'all',
      status: status || 'all',
      hasPhoto: hasPhoto || 'all',
      search: search || ''
    }
  };
}

async function punchDccJob({
  jobDate = null,
  bookingId = null,
  contractId = null,
  entitlementAccountId = null,
  entitlementLedgerId = null,
  routeId = null,
  routeStopId = null,
  vehicleId,
  customerId,
  locationId,
  assignedStaffId,
  actualStaffId = null,
  frequency = 'daily',
  status = 'completed',
  photoUrl = null,
  gpsLat = null,
  gpsLng = null,
  gpsAccuracy = null,
  gpsDistanceMeters = null,
  gpsVerified = null,
  clientMutationId = null,
  notes = null,
  completedAt = null
}, client = null) {
  const runner = client || db;
  if (clientMutationId) {
    const existingMut = await findByClientMutationId(clientMutationId, runner);
    if (existingMut) {
      return { inserted: false, idempotent: true, job: existingMut };
    }
  }

  const effCompletedAt = completedAt ? new Date(completedAt) : new Date();
  const effJobDate = jobDate || computeIstServiceDate(effCompletedAt);
  const effActualStaff = actualStaffId || assignedStaffId;

  const res = await runner.query(
    `INSERT INTO public.dcc_daily_jobs (
       job_date, booking_id, contract_id, entitlement_account_id, entitlement_ledger_id,
       route_id, route_stop_id, vehicle_id, customer_id, location_id,
       assigned_staff_id, actual_staff_id, frequency, status, photo_url,
       gps_lat, gps_lng, gps_accuracy, gps_distance_meters, gps_verified,
       client_mutation_id, notes, completed_at
     ) VALUES ($1::date, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)
     ON CONFLICT (job_date, vehicle_id) DO UPDATE SET
       contract_id = COALESCE(EXCLUDED.contract_id, public.dcc_daily_jobs.contract_id),
       entitlement_account_id = COALESCE(EXCLUDED.entitlement_account_id, public.dcc_daily_jobs.entitlement_account_id),
       entitlement_ledger_id = CASE
         WHEN EXCLUDED.status = 'completed' THEN COALESCE(public.dcc_daily_jobs.entitlement_ledger_id, EXCLUDED.entitlement_ledger_id)
         ELSE NULL
       END,
       actual_staff_id = COALESCE(EXCLUDED.actual_staff_id, public.dcc_daily_jobs.actual_staff_id),
       status = EXCLUDED.status,
       photo_url = COALESCE(EXCLUDED.photo_url, public.dcc_daily_jobs.photo_url),
       gps_lat = COALESCE(EXCLUDED.gps_lat, public.dcc_daily_jobs.gps_lat),
       gps_lng = COALESCE(EXCLUDED.gps_lng, public.dcc_daily_jobs.gps_lng),
       gps_accuracy = COALESCE(EXCLUDED.gps_accuracy, public.dcc_daily_jobs.gps_accuracy),
       gps_distance_meters = COALESCE(EXCLUDED.gps_distance_meters, public.dcc_daily_jobs.gps_distance_meters),
       gps_verified = COALESCE(EXCLUDED.gps_verified, public.dcc_daily_jobs.gps_verified),
       client_mutation_id = COALESCE(EXCLUDED.client_mutation_id, public.dcc_daily_jobs.client_mutation_id),
       notes = COALESCE(EXCLUDED.notes, public.dcc_daily_jobs.notes),
       completed_at = CASE
         WHEN EXCLUDED.status <> 'completed' THEN NULL
         WHEN public.dcc_daily_jobs.status = 'completed' AND EXCLUDED.status = 'completed'
           THEN COALESCE(public.dcc_daily_jobs.completed_at, EXCLUDED.completed_at)
         ELSE EXCLUDED.completed_at
       END,
       cancelled_at = NULL,
       cancelled_by = NULL,
       cancellation_reason = NULL,
       updated_at = CURRENT_TIMESTAMP
     RETURNING *`,
    [
      effJobDate,
      bookingId || null,
      contractId || null,
      entitlementAccountId || null,
      status === 'completed' ? (entitlementLedgerId || null) : null,
      routeId || null,
      routeStopId || null,
      vehicleId,
      customerId,
      locationId,
      assignedStaffId,
      effActualStaff,
      frequency === 'alternate' ? 'alternate' : 'daily',
      status,
      photoUrl || null,
      gpsLat !== null && gpsLat !== undefined ? Number(gpsLat) : null,
      gpsLng !== null && gpsLng !== undefined ? Number(gpsLng) : null,
      gpsAccuracy !== null && gpsAccuracy !== undefined ? Number(gpsAccuracy) : null,
      gpsDistanceMeters !== null && gpsDistanceMeters !== undefined ? Number(gpsDistanceMeters) : null,
      gpsVerified !== null && gpsVerified !== undefined ? Boolean(gpsVerified) : null,
      clientMutationId || null,
      notes ? String(notes).trim() : null,
      status === 'completed' ? effCompletedAt.toISOString() : null
    ]
  );

  return { inserted: true, idempotent: false, job: res.rows[0] };
}

async function markCompleted(params, client = null) {
  return punchDccJob({ ...params, status: 'completed' }, client);
}

async function markCarNotAvailable(params, client = null) {
  return punchDccJob({ ...params, status: 'car_not_available' }, client);
}

async function updateStatusByAdmin(id, {
  status,
  adminNotes = null,
  cancelledBy = null,
  cancellationReason = null,
  completedAt = null,
  contractId = undefined,
  entitlementAccountId = undefined,
  entitlementLedgerId = undefined
} = {}, client = null) {
  const runner = client || db;
  const allowed = ['auto_generated', 'completed', 'car_not_available', 'customer_skipped', 'missed', 'cancelled'];
  if (!allowed.includes(status)) {
    throw new Error(`Invalid DCC job status '${status}'.`);
  }
  const cleanNotes = adminNotes ? String(adminNotes).trim() : null;
  const cleanCancelBy = cancelledBy ? String(cancelledBy).trim() : null;
  const cleanCancelReason = (cancellationReason || cleanNotes) ? String(cancellationReason || cleanNotes).trim() : null;
  if (status === 'cancelled' && (!cleanCancelBy || !cleanCancelReason)) {
    const err = new Error('cancelledBy and cancellationReason are required when cancelling a DCC daily job.');
    err.statusCode = 400;
    err.code = 'CANCELLATION_AUDIT_REQUIRED';
    throw err;
  }

  const updateContract = contractId !== undefined;
  const updateEntAcc = entitlementAccountId !== undefined;
  const updateEntLed = entitlementLedgerId !== undefined;
  const effCompletedAt = completedAt ? new Date(completedAt).toISOString() : null;

  const res = await runner.query(
    `UPDATE public.dcc_daily_jobs
     SET status = $2::varchar,
         admin_notes = COALESCE($3, admin_notes),
         completed_at = CASE
           WHEN $2::varchar = 'completed' THEN COALESCE(completed_at, $4::timestamptz, CURRENT_TIMESTAMP)
           ELSE NULL
         END,
         cancelled_at = CASE
           WHEN $2::varchar = 'cancelled' THEN COALESCE(cancelled_at, CURRENT_TIMESTAMP)
           ELSE NULL
         END,
         cancelled_by = CASE
           WHEN $2::varchar = 'cancelled' THEN $5::varchar
           ELSE NULL
         END,
         cancellation_reason = CASE
           WHEN $2::varchar = 'cancelled' THEN $6::text
           ELSE NULL
         END,
         contract_id = CASE WHEN $7::boolean THEN $8::uuid ELSE contract_id END,
         entitlement_account_id = CASE WHEN $9::boolean THEN $10::uuid ELSE entitlement_account_id END,
         entitlement_ledger_id = CASE
           WHEN $2::varchar <> 'completed' THEN NULL
           WHEN $11::boolean THEN $12::uuid
           ELSE entitlement_ledger_id
         END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1
     RETURNING *`,
    [
      id,
      status,
      cleanNotes,
      effCompletedAt,
      status === 'cancelled' ? cleanCancelBy : null,
      status === 'cancelled' ? cleanCancelReason : null,
      updateContract,
      updateContract ? (contractId || null) : null,
      updateEntAcc,
      updateEntAcc ? (entitlementAccountId || null) : null,
      updateEntLed,
      updateEntLed ? (entitlementLedgerId || null) : null
    ]
  );
  return res.rows[0] || null;
}

async function sweepMissedForDate(istDate = null, client = null) {
  const runner = client || db;
  const targetDate = istDate || getTodayIstDate();
  const res = await runner.query(
    `UPDATE public.dcc_daily_jobs
     SET status = 'missed',
         updated_at = CURRENT_TIMESTAMP
     WHERE job_date = $1::date
       AND status = 'auto_generated'
     RETURNING *`,
    [targetDate]
  );
  return res.rows;
}

module.exports = {
  computeIstServiceDate,
  getTodayIstDate,
  isAlternateDayDue,
  generateForDate,
  findByStaffAndDate,
  findByDateAndVehicle,
  findById,
  findByClientMutationId,
  queryDailyJobs,
  punchDccJob,
  markCompleted,
  markCarNotAvailable,
  updateStatusByAdmin,
  sweepMissedForDate
};
