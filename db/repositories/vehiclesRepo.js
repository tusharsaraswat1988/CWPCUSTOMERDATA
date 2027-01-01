/**
 * Repository for table: vehicles (BRD v1.0)
 */

'use strict';

const db = require('../index');

const ALLOWED_SEATER_TYPES = ['5_seater', '5_plus_seater'];

function validateSeaterType(val) {
  const clean = String(val || '').trim().toLowerCase();
  if (!ALLOWED_SEATER_TYPES.includes(clean)) {
    throw new Error(`Invalid seater_type '${val}'. Allowed values: '5_seater' or '5_plus_seater'.`);
  }
  return clean;
}

async function findByCustomerId(customerId, { includeDeleted = false, client = null, limit = null, offset = 0 } = {}) {
  const runner = client || db;
  let sql = `
    SELECT v.*,
           loc.label AS location_label,
           loc.address_text,
           loc.address_text_hi,
           loc.google_maps_url,
           loc.latitude,
           loc.longitude,
           loc.parking_details
    FROM public.vehicles v
    JOIN public.service_locations loc ON v.location_id = loc.id
    WHERE v.customer_id = $1
  `;
  if (!includeDeleted) {
    sql += ' AND v.deleted_at IS NULL';
  }
  sql += ' ORDER BY v.created_at ASC, v.id ASC';
  const params = [customerId];
  if (limit != null) { params.push(limit, offset); sql += ' LIMIT $2 OFFSET $3'; }
  const res = await runner.query(sql, params);
  return res.rows;
}

async function findById(id, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT v.*,
            loc.label AS location_label,
            loc.address_text,
            loc.address_text_hi,
            loc.google_maps_url,
            loc.latitude,
            loc.longitude,
            loc.parking_details
     FROM public.vehicles v
     JOIN public.service_locations loc ON v.location_id = loc.id
     WHERE v.id = $1 AND v.deleted_at IS NULL
     LIMIT 1`,
    [id]
  );
  return res.rows[0] || null;
}

async function findByRegistration(registrationNo, client = null) {
  const runner = client || db;
  const norm = String(registrationNo || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!norm) return [];
  const res = await runner.query(
    `SELECT v.*,
            loc.label AS location_label,
            loc.address_text
     FROM public.vehicles v
     JOIN public.service_locations loc ON v.location_id = loc.id
     WHERE v.registration_no IS NOT NULL
       AND UPPER(REGEXP_REPLACE(TRIM(v.registration_no), '[^A-Za-z0-9]', '', 'g')) = $1
       AND v.deleted_at IS NULL`,
    [norm]
  );
  return res.rows;
}

async function findByCustomerAndReg(customerId, registrationNo, client = null) {
  const runner = client || db;
  const norm = String(registrationNo || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!norm) return null;
  const res = await runner.query(
    `SELECT v.*,
            loc.label AS location_label,
            loc.address_text
     FROM public.vehicles v
     JOIN public.service_locations loc ON v.location_id = loc.id
     WHERE v.customer_id = $1
       AND v.registration_no IS NOT NULL
       AND UPPER(REGEXP_REPLACE(TRIM(v.registration_no), '[^A-Za-z0-9]', '', 'g')) = $2
       AND v.deleted_at IS NULL
     LIMIT 1`,
    [customerId, norm]
  );
  return res.rows[0] || null;
}

async function createVehicle({
  customerId,
  locationId = null,
  defaultLocationId = null,
  registrationNo = null,
  platePending = false,
  verificationStatus = null,
  seaterType = null,
  seater_type = null,
  carModel = null,
  brandOrModel = null,
  carMake = null,
  car_make = null,
  carColor = null,
  car_color = null,
  photoUrl = null,
  photo_url = null,
  verificationNotes = null,
  legacyRawRegistration = null,
  isActive = true
}, client = null) {
  const runner = client || db;
  const resolvedLocationId = locationId || defaultLocationId;
  if (!resolvedLocationId) {
    throw new Error('locationId is mandatory for creating a vehicle.');
  }
  const rawReg = registrationNo === null || registrationNo === undefined ? '' : String(registrationNo).trim().toUpperCase().replace(/\s+/g, ' ').slice(0, 25);
  const isPending = Boolean(platePending) || verificationStatus === 'pending_registration' || verificationStatus === 'exception_pending' || !rawReg;
  const effectiveStatus = verificationStatus || (isPending ? 'pending_registration' : 'unverified');
  const cleanReg = isPending && !rawReg ? null : rawReg;
  if (!cleanReg && !['pending_registration', 'exception_pending'].includes(effectiveStatus)) {
    throw new Error('registrationNo is mandatory unless the vehicle is marked pending registration.');
  }
  const normReg = cleanReg ? cleanReg.replace(/[^A-Z0-9]/g, '') : null;
  const cleanSeater = validateSeaterType(seaterType !== null ? seaterType : seater_type);
  const modelVal = carModel || brandOrModel || carMake || car_make;
  const colorVal = carColor || car_color;
  const photoVal = photoUrl || photo_url;

  const res = await runner.query(
    `INSERT INTO public.vehicles (
       customer_id, location_id, registration_no, registration_normalized, verification_status,
       verification_notes, legacy_raw_registration, seater_type, car_model, car_color, photo_url, is_active
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING *`,
    [
      customerId,
      resolvedLocationId,
      cleanReg,
      normReg,
      effectiveStatus,
      verificationNotes ? String(verificationNotes).trim() : null,
      legacyRawRegistration ? String(legacyRawRegistration).trim() : null,
      cleanSeater,
      modelVal ? String(modelVal).trim() : null,
      colorVal ? String(colorVal).trim() : null,
      photoVal ? String(photoVal).trim() : null,
      Boolean(isActive)
    ]
  );
  return res.rows[0];
}

async function updateVehicle(id, {
  locationId,
  defaultLocationId,
  registrationNo,
  platePending,
  verificationStatus,
  verificationNotes,
  verifiedAt,
  verifiedBy,
  seaterType,
  seater_type,
  carModel,
  brandOrModel,
  carMake,
  car_make,
  carColor,
  car_color,
  photoUrl,
  photo_url,
  isActive
} = {}, client = null) {
  const runner = client || db;
  const updates = [];
  const params = [id];

  const effLocId = locationId !== undefined ? locationId : defaultLocationId;
  if (effLocId !== undefined) {
    if (!effLocId) throw new Error('locationId cannot be null.');
    params.push(effLocId);
    updates.push(`location_id = $${params.length}`);
  }
  const allowNullReg = Boolean(platePending) || verificationStatus === 'pending_registration' || verificationStatus === 'exception_pending';
  if (registrationNo !== undefined || platePending === true) {
    const rawReg = registrationNo === null || registrationNo === undefined ? '' : String(registrationNo).trim().toUpperCase().replace(/\s+/g, ' ').slice(0, 25);
    if (!rawReg) {
      if (!allowNullReg) throw new Error('registrationNo cannot be empty unless marked pending registration.');
      params.push(null);
      updates.push(`registration_no = $${params.length}`);
      params.push(null);
      updates.push(`registration_normalized = $${params.length}`);
    } else {
      params.push(rawReg);
      updates.push(`registration_no = $${params.length}`);
      params.push(rawReg.replace(/[^A-Z0-9]/g, ''));
      updates.push(`registration_normalized = $${params.length}`);
    }
  }
  if (verificationStatus !== undefined) {
    params.push(String(verificationStatus));
    updates.push(`verification_status = $${params.length}`);
  } else if (platePending === true) {
    params.push('pending_registration');
    updates.push(`verification_status = $${params.length}`);
  }
  if (verificationNotes !== undefined) {
    params.push(verificationNotes ? String(verificationNotes).trim() : null);
    updates.push(`verification_notes = $${params.length}`);
  }
  if (verifiedAt !== undefined) {
    params.push(verifiedAt);
    updates.push(`verified_at = $${params.length}`);
  }
  if (verifiedBy !== undefined) {
    params.push(verifiedBy ? String(verifiedBy).trim() : null);
    updates.push(`verified_by = $${params.length}`);
  }
  const effSeater = seaterType !== undefined ? seaterType : seater_type;
  if (effSeater !== undefined) {
    params.push(validateSeaterType(effSeater));
    updates.push(`seater_type = $${params.length}`);
  }
  const effModel = carModel !== undefined ? carModel : (brandOrModel !== undefined ? brandOrModel : (carMake !== undefined ? carMake : car_make));
  if (effModel !== undefined) {
    params.push(effModel ? String(effModel).trim() : null);
    updates.push(`car_model = $${params.length}`);
  }
  const effColor = carColor !== undefined ? carColor : car_color;
  if (effColor !== undefined) {
    params.push(effColor ? String(effColor).trim() : null);
    updates.push(`car_color = $${params.length}`);
  }
  const effPhoto = photoUrl !== undefined ? photoUrl : photo_url;
  if (effPhoto !== undefined) {
    params.push(effPhoto ? String(effPhoto).trim() : null);
    updates.push(`photo_url = $${params.length}`);
  }
  if (isActive !== undefined) {
    params.push(Boolean(isActive));
    updates.push(`is_active = $${params.length}`);
  }
  updates.push('updated_at = CURRENT_TIMESTAMP');

  const res = await runner.query(
    `UPDATE public.vehicles
     SET ${updates.join(', ')}
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    params
  );
  return res.rows[0] || null;
}

async function softDelete(id, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.vehicles
     SET deleted_at = CURRENT_TIMESTAMP, is_active = FALSE, updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    [id]
  );
  return res.rows[0] || null;
}

module.exports = {
  ALLOWED_SEATER_TYPES,
  validateSeaterType,
  findByCustomerId,
  findById,
  findByRegistration,
  findByCustomerAndReg,
  createVehicle,
  updateVehicle,
  softDelete
};
