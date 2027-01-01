/**
 * Repository for table: solar_installations (BRD v1.0)
 */

'use strict';

const db = require('../index');

async function findByCustomerId(customerId, { includeDeleted = false, client = null } = {}) {
  const runner = client || db;
  let sql = `
    SELECT si.*,
           loc.label AS location_label,
           loc.address_text,
           loc.address_text_hi,
           loc.google_maps_url,
           loc.latitude,
           loc.longitude
    FROM public.solar_installations si
    JOIN public.service_locations loc ON si.location_id = loc.id
    WHERE si.customer_id = $1
  `;
  if (!includeDeleted) {
    sql += ' AND si.deleted_at IS NULL';
  }
  sql += ' ORDER BY si.created_at ASC';
  const res = await runner.query(sql, [customerId]);
  return res.rows;
}

async function findById(id, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT si.*,
            loc.label AS location_label,
            loc.address_text,
            loc.address_text_hi,
            loc.google_maps_url,
            loc.latitude,
            loc.longitude
     FROM public.solar_installations si
     JOIN public.service_locations loc ON si.location_id = loc.id
     WHERE si.id = $1 AND si.deleted_at IS NULL
     LIMIT 1`,
    [id]
  );
  return res.rows[0] || null;
}

async function createSolarInstallation({
  customerId,
  locationId,
  panelCount,
  isEstimated = false,
  verificationStatus = null,
  verificationNotes = null,
  kwLoad = null,
  capacityKw = null,
  capacity_kw = null,
  siteLabel = null,
  businessUnitId = null,
  cityId = null,
  zoneId = null,
  notes = null,
  isActive = true
}, client = null) {
  const runner = client || db;
  if (!customerId || !locationId) {
    throw new Error('customerId and locationId are mandatory for solar_installations.');
  }
  const panels = parseInt(panelCount, 10);
  if (!Number.isInteger(panels) || panels <= 0) {
    throw new Error('panelCount must be a positive integer (> 0).');
  }
  const effectiveKw = kwLoad !== null && kwLoad !== undefined && kwLoad !== ''
    ? kwLoad
    : (capacityKw !== null && capacityKw !== undefined && capacityKw !== '' ? capacityKw : capacity_kw);
  const kw = effectiveKw !== undefined && effectiveKw !== null && effectiveKw !== '' ? Number(effectiveKw) : null;
  if (kw !== null && (!Number.isFinite(kw) || kw <= 0)) {
    throw new Error('kwLoad must be greater than 0 when provided.');
  }
  const effEstimated = Boolean(isEstimated) || verificationStatus === 'estimated';
  const effStatus = verificationStatus || (effEstimated ? 'estimated' : 'unverified');

  const res = await runner.query(
    `INSERT INTO public.solar_installations (
       customer_id, location_id, panel_count, is_estimated, verification_status, verification_notes,
       kw_load, site_label, business_unit_id, city_id, zone_id, notes, is_active
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING *`,
    [
      customerId,
      locationId,
      panels,
      effEstimated,
      effStatus,
      verificationNotes ? String(verificationNotes).trim() : null,
      kw,
      siteLabel ? String(siteLabel).trim() : null,
      businessUnitId || null,
      cityId || null,
      zoneId || null,
      notes ? String(notes).trim() : null,
      Boolean(isActive)
    ]
  );
  return res.rows[0];
}

async function updateSolarInstallation(id, {
  locationId,
  panelCount,
  isEstimated,
  verificationStatus,
  verificationNotes,
  kwLoad,
  siteLabel,
  businessUnitId,
  cityId,
  zoneId,
  notes,
  isActive,
  changedBy = 'admin',
  panelChangeReason = null
} = {}, client = null) {
  const runner = client || db;
  let previousRow = null;
  if (panelCount !== undefined) {
    const prevRes = await runner.query(
      `SELECT id, customer_id, panel_count FROM public.solar_installations WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
      [id]
    );
    previousRow = prevRes.rows[0] || null;
  }

  const updates = [];
  const params = [id];

  if (locationId !== undefined) {
    if (!locationId) throw new Error('locationId cannot be null.');
    params.push(locationId);
    updates.push(`location_id = $${params.length}`);
  }
  if (panelCount !== undefined) {
    const panels = parseInt(panelCount, 10);
    if (!Number.isInteger(panels) || panels <= 0) {
      throw new Error('panelCount must be a positive integer (> 0).');
    }
    params.push(panels);
    updates.push(`panel_count = $${params.length}`);
  }
  if (kwLoad !== undefined) {
    const kw = kwLoad !== null && kwLoad !== '' ? Number(kwLoad) : null;
    if (kw !== null && (!Number.isFinite(kw) || kw <= 0)) {
      throw new Error('kwLoad must be greater than 0 when provided.');
    }
    params.push(kw);
    updates.push(`kw_load = $${params.length}`);
  }
  if (siteLabel !== undefined) {
    params.push(siteLabel ? String(siteLabel).trim() : null);
    updates.push(`site_label = $${params.length}`);
  }
  if (businessUnitId !== undefined) {
    params.push(businessUnitId || null);
    updates.push(`business_unit_id = $${params.length}`);
  }
  if (cityId !== undefined) {
    params.push(cityId || null);
    updates.push(`city_id = $${params.length}`);
  }
  if (zoneId !== undefined) {
    params.push(zoneId || null);
    updates.push(`zone_id = $${params.length}`);
  }
  if (notes !== undefined) {
    params.push(notes ? String(notes).trim() : null);
    updates.push(`notes = $${params.length}`);
  }
  if (isEstimated !== undefined) {
    params.push(Boolean(isEstimated));
    updates.push(`is_estimated = $${params.length}`);
  }
  if (verificationStatus !== undefined) {
    params.push(String(verificationStatus));
    updates.push(`verification_status = $${params.length}`);
  }
  if (verificationNotes !== undefined) {
    params.push(verificationNotes ? String(verificationNotes).trim() : null);
    updates.push(`verification_notes = $${params.length}`);
  }
  if (isActive !== undefined) {
    params.push(Boolean(isActive));
    updates.push(`is_active = $${params.length}`);
  }
  updates.push('updated_at = CURRENT_TIMESTAMP');

  const res = await runner.query(
    `UPDATE public.solar_installations
     SET ${updates.join(', ')}
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    params
  );
  const updated = res.rows[0] || null;

  if (updated && previousRow && Number(previousRow.panel_count) !== Number(updated.panel_count)) {
    await runner.query(
      `INSERT INTO public.solar_panel_count_history (
         solar_installation_id, customer_id, previous_panel_count, new_panel_count, reason, changed_by
       ) VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        updated.id,
        updated.customer_id,
        Number(previousRow.panel_count),
        Number(updated.panel_count),
        panelChangeReason ? String(panelChangeReason).trim() : null,
        String(changedBy || 'admin')
      ]
    ).catch(() => {});
  }

  return updated;
}

async function listPanelCountHistory(solarInstallationId, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT * FROM public.solar_panel_count_history
     WHERE solar_installation_id = $1
     ORDER BY changed_at DESC`,
    [solarInstallationId]
  );
  return res.rows;
}

async function softDelete(id, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.solar_installations
     SET deleted_at = CURRENT_TIMESTAMP, is_active = FALSE, updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    [id]
  );
  return res.rows[0] || null;
}

module.exports = {
  findByCustomerId,
  findById,
  createSolarInstallation,
  updateSolarInstallation,
  listPanelCountHistory,
  softDelete
};
