/**
 * Repository for table: service_locations (BRD v1.0)
 */

'use strict';

const db = require('../index');

let cachedLocationColumns = null;
async function getLocationColumns(runner) {
  if (cachedLocationColumns) return cachedLocationColumns;
  try {
    const res = await runner.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'service_locations'`
    );
    if (res && Array.isArray(res.rows) && res.rows.length > 0) {
      cachedLocationColumns = new Set(res.rows.map((r) => r.column_name));
      return cachedLocationColumns;
    }
  } catch (_) {}
  return new Set([
    'id', 'customer_id', 'label', 'address_text', 'address_text_hi',
    'latitude', 'longitude', 'google_maps_url', 'parking_details',
    'is_primary', 'is_active', 'created_at', 'updated_at', 'deleted_at'
  ]);
}

async function findByCustomerId(customerId, { includeDeleted = false, client = null } = {}) {
  const runner = client || db;
  let sql = 'SELECT * FROM public.service_locations WHERE customer_id = $1';
  if (!includeDeleted) {
    sql += ' AND deleted_at IS NULL';
  }
  sql += ' ORDER BY is_primary DESC, created_at ASC';
  const res = await runner.query(sql, [customerId]);
  return res.rows;
}

async function findById(id, client = null) {
  const runner = client || db;
  const res = await runner.query(
    'SELECT * FROM public.service_locations WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
    [id]
  );
  return res.rows[0] || null;
}

async function findPrimaryByCustomerId(customerId, client = null) {
  const runner = client || db;
  const res = await runner.query(
    'SELECT * FROM public.service_locations WHERE customer_id = $1 AND is_primary = TRUE AND deleted_at IS NULL LIMIT 1',
    [customerId]
  );
  return res.rows[0] || null;
}

async function createLocation({
  customerId,
  label = null,
  locationName = null,
  addressType = null,
  addressText,
  addressTextHi = null,
  houseUnitDetails = null,
  locality = null,
  buildingSociety = null,
  streetRoad = null,
  landmark = null,
  gateEntryInstructions = null,
  addressNotes = null,
  onsiteContactName = null,
  onsiteContactMobile = null,
  legacyAddressText = null,
  needsAddressReview = false,
  googleMapsUrl = null,
  latitude = null,
  longitude = null,
  locationSource = null,
  locationVerifiedAt = null,
  parkingDetails = null,
  cityId = null,
  zoneId = null,
  isPrimary = false,
  isActive = true
}, client = null) {
  const execute = async (runner) => {
    const cols = await getLocationColumns(runner);
    const cleanAddr = String(addressText || '').trim();
    if (!cleanAddr) {
      throw new Error('addressText is required for service_locations.');
    }
    const resolvedLabel = (label || locationName || (addressType ? (addressType.charAt(0).toUpperCase() + addressType.slice(1)) : 'Home')).trim();
    const resolvedAddressType = addressType ? String(addressType).trim().toLowerCase() : 'other';

    let shouldBePrimary = Boolean(isPrimary);
    if (!shouldBePrimary) {
      const existing = await runner.query(
        'SELECT 1 FROM public.service_locations WHERE customer_id = $1 AND is_primary = TRUE AND deleted_at IS NULL LIMIT 1',
        [customerId]
      );
      if (existing.rows.length === 0) {
        shouldBePrimary = true;
      }
    } else {
      await runner.query(
        'UPDATE public.service_locations SET is_primary = FALSE, updated_at = CURRENT_TIMESTAMP WHERE customer_id = $1 AND is_primary = TRUE AND deleted_at IS NULL',
        [customerId]
      );
    }

    const insertCols = [
      'customer_id', 'label', 'address_type', 'address_text', 'address_text_hi',
      'latitude', 'longitude', 'google_maps_url', 'parking_details',
      'is_primary', 'is_active'
    ];
    const values = [
      customerId,
      resolvedLabel,
      resolvedAddressType,
      cleanAddr,
      addressTextHi ? String(addressTextHi).trim() : null,
      latitude !== undefined && latitude !== null && latitude !== '' ? Number(latitude) : null,
      longitude !== undefined && longitude !== null && longitude !== '' ? Number(longitude) : null,
      googleMapsUrl ? String(googleMapsUrl).trim() : null,
      parkingDetails ? String(parkingDetails).trim() : null,
      shouldBePrimary,
      Boolean(isActive)
    ];

    const optionalColMap = [
      ['location_name', locationName || resolvedLabel],
      ['house_unit_details', houseUnitDetails ? String(houseUnitDetails).trim() : null],
      ['locality', locality ? String(locality).trim() : null],
      ['building_society', buildingSociety ? String(buildingSociety).trim() : null],
      ['street_road', streetRoad ? String(streetRoad).trim() : null],
      ['landmark', landmark ? String(landmark).trim() : null],
      ['gate_entry_instructions', gateEntryInstructions ? String(gateEntryInstructions).trim() : null],
      ['address_notes', addressNotes ? String(addressNotes).trim() : null],
      ['onsite_contact_name', onsiteContactName ? String(onsiteContactName).trim() : null],
      ['onsite_contact_mobile', onsiteContactMobile ? String(onsiteContactMobile).trim() : null],
      ['legacy_address_text', legacyAddressText ? String(legacyAddressText).trim() : null],
      ['location_source', locationSource ? String(locationSource).trim() : null],
      ['location_verified_at', locationVerifiedAt || null],
    ];
    for (const [colName, val] of optionalColMap) {
      if (cols.has(colName) && val !== undefined && val !== null) {
        insertCols.push(colName);
        values.push(val);
      }
    }
    if (cols.has('needs_address_review')) {
      insertCols.push('needs_address_review');
      values.push(Boolean(needsAddressReview));
    }
    if (cols.has('city_id') && cityId !== undefined && cityId !== null && cityId !== '') {
      insertCols.push('city_id');
      values.push(cityId);
    }
    if (cols.has('zone_id') && zoneId !== undefined && zoneId !== null && zoneId !== '') {
      insertCols.push('zone_id');
      values.push(zoneId);
    }
    const placeholders = values.map((_, i) => `$${i + 1}`);

    const res = await runner.query(
      `INSERT INTO public.service_locations (${insertCols.join(', ')})
       VALUES (${placeholders.join(', ')})
       RETURNING *`,
      values
    );
    return res.rows[0];
  };

  return client ? execute(client) : db.withTransaction(execute);
}

async function updateLocation(id, {
  label,
  locationName,
  addressType,
  addressText,
  addressTextHi,
  houseUnitDetails,
  locality,
  buildingSociety,
  streetRoad,
  landmark,
  gateEntryInstructions,
  addressNotes,
  onsiteContactName,
  onsiteContactMobile,
  needsAddressReview,
  googleMapsUrl,
  latitude,
  longitude,
  locationSource,
  locationVerifiedAt,
  parkingDetails,
  cityId,
  zoneId,
  isPrimary,
  isActive
} = {}, client = null) {
  const execute = async (runner) => {
    const cols = await getLocationColumns(runner);
    if (isPrimary === true) {
      const cur = await findById(id, runner);
      if (!cur) return null;
      await runner.query(
        'UPDATE public.service_locations SET is_primary = FALSE, updated_at = CURRENT_TIMESTAMP WHERE customer_id = $1 AND id <> $2 AND is_primary = TRUE AND deleted_at IS NULL',
        [cur.customer_id, id]
      );
    }

    const updates = [];
    const params = [id];

    const effLabel = label !== undefined ? label : locationName;
    if (effLabel !== undefined) {
      const cleanLabel = effLabel ? String(effLabel).trim() : 'Home';
      params.push(cleanLabel);
      updates.push(`label = $${params.length}`);
      if (cols.has('location_name')) {
        params.push(cleanLabel);
        updates.push(`location_name = $${params.length}`);
      }
    }
    if (addressType !== undefined && addressType !== null && String(addressType).trim() !== '') {
      params.push(String(addressType).trim().toLowerCase());
      updates.push(`address_type = $${params.length}`);
    }
    if (addressText !== undefined) {
      const cleanAddr = String(addressText || '').trim();
      if (!cleanAddr) throw new Error('addressText cannot be empty.');
      params.push(cleanAddr);
      updates.push(`address_text = $${params.length}`);
    }
    if (addressTextHi !== undefined) {
      params.push(addressTextHi ? String(addressTextHi).trim() : null);
      updates.push(`address_text_hi = $${params.length}`);
    }
    const optionalUpdates = [
      ['house_unit_details', houseUnitDetails],
      ['locality', locality],
      ['building_society', buildingSociety],
      ['street_road', streetRoad],
      ['landmark', landmark],
      ['gate_entry_instructions', gateEntryInstructions],
      ['address_notes', addressNotes],
      ['onsite_contact_name', onsiteContactName],
      ['onsite_contact_mobile', onsiteContactMobile],
    ];
    for (const [colName, val] of optionalUpdates) {
      if (val !== undefined && cols.has(colName)) {
        params.push(val ? String(val).trim() : null);
        updates.push(`${colName} = $${params.length}`);
      }
    }
    if (needsAddressReview !== undefined && cols.has('needs_address_review')) {
      params.push(Boolean(needsAddressReview));
      updates.push(`needs_address_review = $${params.length}`);
    }
    if (locationSource !== undefined && cols.has('location_source')) {
      params.push(locationSource ? String(locationSource).trim() : null);
      updates.push(`location_source = $${params.length}`);
    }
    if (locationVerifiedAt !== undefined && cols.has('location_verified_at')) {
      params.push(locationVerifiedAt || null);
      updates.push(`location_verified_at = $${params.length}`);
    }
    if (googleMapsUrl !== undefined) {
      params.push(googleMapsUrl ? String(googleMapsUrl).trim() : null);
      updates.push(`google_maps_url = $${params.length}`);
    }
    if (latitude !== undefined) {
      params.push(latitude !== null && latitude !== '' ? Number(latitude) : null);
      updates.push(`latitude = $${params.length}`);
    }
    if (longitude !== undefined) {
      params.push(longitude !== null && longitude !== '' ? Number(longitude) : null);
      updates.push(`longitude = $${params.length}`);
    }
    if (parkingDetails !== undefined) {
      params.push(parkingDetails ? String(parkingDetails).trim() : null);
      updates.push(`parking_details = $${params.length}`);
    }
    if (cityId !== undefined && cols.has('city_id')) {
      params.push(cityId || null);
      updates.push(`city_id = $${params.length}`);
    }
    if (zoneId !== undefined && cols.has('zone_id')) {
      params.push(zoneId || null);
      updates.push(`zone_id = $${params.length}`);
    }
    if (isPrimary !== undefined) {
      params.push(Boolean(isPrimary));
      updates.push(`is_primary = $${params.length}`);
    }
    if (isActive !== undefined) {
      params.push(Boolean(isActive));
      updates.push(`is_active = $${params.length}`);
    }
    updates.push('updated_at = CURRENT_TIMESTAMP');

    const res = await runner.query(
      `UPDATE public.service_locations
       SET ${updates.join(', ')}
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING *`,
      params
    );
    return res.rows[0] || null;
  };

  return client ? execute(client) : db.withTransaction(execute);
}

async function setPrimary(customerId, locationId, client = null) {
  const execute = async (runner) => {
    await runner.query(
      'UPDATE public.service_locations SET is_primary = FALSE, updated_at = CURRENT_TIMESTAMP WHERE customer_id = $1 AND is_primary = TRUE AND deleted_at IS NULL',
      [customerId]
    );
    const res = await runner.query(
      'UPDATE public.service_locations SET is_primary = TRUE, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND customer_id = $2 AND deleted_at IS NULL RETURNING *',
      [locationId, customerId]
    );
    return res.rows[0] || null;
  };

  return client ? execute(client) : db.withTransaction(execute);
}

async function softDelete(id, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.service_locations
     SET deleted_at = CURRENT_TIMESTAMP, is_active = FALSE, is_primary = FALSE, updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    [id]
  );
  return res.rows[0] || null;
}

async function findDuplicateLocation({ customerId, label, addressType, houseUnitDetails, locality }, client = null) {
  const runner = client || db;
  if (!customerId || !houseUnitDetails || !locality) return null;
  const res = await runner.query(
    `SELECT * FROM public.service_locations
     WHERE customer_id = $1
       AND deleted_at IS NULL
       AND LOWER(TRIM(COALESCE(label, ''))) = LOWER(TRIM($2))
       AND LOWER(TRIM(COALESCE(address_type, ''))) = LOWER(TRIM($3))
       AND LOWER(TRIM(COALESCE(house_unit_details, ''))) = LOWER(TRIM($4))
       AND LOWER(TRIM(COALESCE(locality, ''))) = LOWER(TRIM($5))
     LIMIT 1`,
    [customerId, label || '', addressType || '', houseUnitDetails, locality]
  );
  return res.rows[0] || null;
}

async function listLocalitySuggestions(query = '', { limit = 20, client = null } = {}) {
  const runner = client || db;
  const cleanQ = String(query || '').trim();
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 50);
  if (cleanQ) {
    const res = await runner.query(
      `SELECT TRIM(locality) AS locality, COUNT(*)::int AS usage_count
       FROM public.service_locations
       WHERE deleted_at IS NULL
         AND locality IS NOT NULL
         AND TRIM(locality) <> ''
         AND LOWER(TRIM(locality)) LIKE LOWER($1)
       GROUP BY TRIM(locality)
       ORDER BY usage_count DESC, locality ASC
       LIMIT $2`,
      [`%${cleanQ}%`, safeLimit]
    );
    return res.rows;
  }
  const res = await runner.query(
    `SELECT TRIM(locality) AS locality, COUNT(*)::int AS usage_count
     FROM public.service_locations
     WHERE deleted_at IS NULL
       AND locality IS NOT NULL
       AND TRIM(locality) <> ''
     GROUP BY TRIM(locality)
     ORDER BY usage_count DESC, locality ASC
     LIMIT $1`,
    [safeLimit]
  );
  return res.rows;
}

module.exports = {
  findByCustomerId,
  findById,
  findPrimaryByCustomerId,
  findDuplicateLocation,
  listLocalitySuggestions,
  createLocation,
  updateLocation,
  setPrimary,
  softDelete
};
