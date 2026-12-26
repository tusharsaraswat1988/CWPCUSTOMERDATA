/**
 * Serviceability & Coverage Validation Service (F-04)
 *
 * Validates the exact combination of:
 *   (customer, asset, service location, service, business unit, city, zone, date/time)
 * against DB-configured cities, zones, service_coverage_rules, operating_hours & closures.
 *
 * Rules:
 *   - NEVER treats a Google Maps URL alone as proof of serviceability.
 *   - NEVER hardcodes city/zone/locality names or geographic radii.
 *   - Distinguishes `missing_coordinates` and `needs_address_review` from
 *     confirmed `outside_coverage` / `service_disabled_in_zone` so existing
 *     DB-DEV customers (91 lacking GPS, 81 lacking zone) are NOT locked out
 *     of historical access while new confirmed appointments get clear gates.
 */
'use strict';

const operationalCalendarService = require('./operationalCalendarService');
const addressFoundationService = require('./addressFoundationService');

const OUTCOMES = Object.freeze({
  SERVICEABLE: 'serviceable',
  OUTSIDE_COVERAGE: 'outside_coverage',
  SERVICE_DISABLED_IN_ZONE: 'service_disabled_in_zone',
  NEEDS_ADDRESS_REVIEW: 'needs_address_review',
  MISSING_COORDINATES: 'missing_coordinates',
  CLOSED: 'closed',
  CAPACITY_UNAVAILABLE: 'capacity_unavailable',
  ACCESS_UNRESOLVED: 'access_unresolved',
});

const HARD_BLOCKING_OUTCOMES = new Set([
  OUTCOMES.OUTSIDE_COVERAGE,
  OUTCOMES.SERVICE_DISABLED_IN_ZONE,
  OUTCOMES.CLOSED,
  OUTCOMES.CAPACITY_UNAVAILABLE,
]);

function normalizeCat(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'car_washing' || s === 'car_wash') return 'car_wash';
  if (s === 'solar_cleaning' || s === 'solar' || s === 'solar_amc') return 'solar';
  if (s === 'interior_detailing' || s === 'exterior_detailing' || s === 'detailing') return 'detailing';
  if (s === 'daily_car_cleaning' || s === 'dcc') return 'dcc';
  return s || null;
}

function toIstYmd(val) {
  if (!val) return operationalCalendarService.formatIstDate();
  if (val instanceof Date) return operationalCalendarService.formatIstDate(val);
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s.slice(0, 10);
  return operationalCalendarService.formatIstDate(d);
}

/**
 * Evaluate explicit service_coverage_rules using most-specific-wins precedence:
 *   zone + service > zone + category > zone > city + service > city + category > city > BU + service > BU
 */
function pickMostSpecificRule(rules, { businessUnitId, cityId, zoneId, serviceId, serviceCategory }) {
  const normCat = normalizeCat(serviceCategory);
  let best = null;
  let bestScore = -1;
  for (const r of rules || []) {
    if (r.zone_id && (!zoneId || String(r.zone_id) !== String(zoneId))) continue;
    if (r.city_id && (!cityId || String(r.city_id) !== String(cityId))) continue;
    if (r.business_unit_id && (!businessUnitId || String(r.business_unit_id) !== String(businessUnitId))) continue;
    if (r.service_id && (!serviceId || String(r.service_id) !== String(serviceId))) continue;
    if (r.service_category && (!normCat || normalizeCat(r.service_category) !== normCat)) continue;

    let score = 0;
    if (r.zone_id) score += 100;
    else if (r.city_id) score += 40;
    else if (r.business_unit_id) score += 10;
    if (r.service_id) score += 8;
    else if (r.service_category) score += 4;

    if (score > bestScore) {
      bestScore = score;
      best = r;
    }
  }
  return best;
}

async function validateServiceability(client, {
  customerId = null,
  location = null,
  locationId = null,
  serviceId = null,
  serviceCategory = null,
  businessUnitId = null,
  cityId = null,
  zoneId = null,
  scheduledDate = null,
  strictForNewConfirmation = false,
} = {}) {
  const reasons = [];
  const warnings = [];
  const dateYmd = toIstYmd(scheduledDate);

  let loc = location;
  if (!loc && locationId) {
    const lRes = await client.query(
      `SELECT * FROM public.service_locations WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
      [locationId]
    );
    loc = lRes.rows[0] || null;
  }

  if (!loc) {
    return {
      outcome: OUTCOMES.OUTSIDE_COVERAGE,
      serviceable: false,
      blocking: true,
      reviewRequired: false,
      code: 'ADDRESS_NOT_FOUND',
      reasons: ['Selected service location was not found or is archived.'],
      warnings,
      scope: { businessUnitId, cityId, zoneId },
      rule: null,
      snapshot: null,
    };
  }

  if (customerId && String(loc.customer_id) !== String(customerId)) {
    return {
      outcome: OUTCOMES.OUTSIDE_COVERAGE,
      serviceable: false,
      blocking: true,
      reviewRequired: false,
      code: 'ADDRESS_CUSTOMER_MISMATCH',
      reasons: ['Selected service location does not belong to this customer.'],
      warnings,
      scope: { businessUnitId, cityId, zoneId },
      rule: null,
      snapshot: null,
    };
  }

  if (loc.is_active === false || loc.deleted_at) {
    return {
      outcome: OUTCOMES.OUTSIDE_COVERAGE,
      serviceable: false,
      blocking: true,
      reviewRequired: false,
      code: 'ADDRESS_INACTIVE',
      reasons: ['Selected service location is inactive/archived.'],
      warnings,
      scope: { businessUnitId, cityId, zoneId },
      rule: null,
      snapshot: null,
    };
  }

  const effZoneId = zoneId || loc.zone_id || null;
  let effCityId = cityId || loc.city_id || null;
  let effBuId = businessUnitId || null;

  // Validate active zone / city / BU master rows when present
  let zoneRow = null;
  if (effZoneId) {
    const zRes = await client.query(`SELECT id, name, city_id, is_active FROM public.zones WHERE id = $1 LIMIT 1`, [effZoneId]);
    zoneRow = zRes.rows[0] || null;
    if (!zoneRow || zoneRow.is_active === false) {
      return {
        outcome: OUTCOMES.OUTSIDE_COVERAGE,
        serviceable: false,
        blocking: true,
        reviewRequired: false,
        code: 'ZONE_INACTIVE',
        reasons: ['Selected operational zone is inactive or does not exist.'],
        warnings,
        scope: { businessUnitId: effBuId, cityId: effCityId, zoneId: effZoneId },
        rule: null,
        snapshot: addressFoundationService.buildAddressSnapshot(loc),
      };
    }
    if (!effCityId && zoneRow.city_id) effCityId = zoneRow.city_id;
  }

  let cityRow = null;
  if (effCityId) {
    const cRes = await client.query(`SELECT id, name, business_unit_id, is_active FROM public.cities WHERE id = $1 LIMIT 1`, [effCityId]);
    cityRow = cRes.rows[0] || null;
    if (!cityRow || cityRow.is_active === false) {
      return {
        outcome: OUTCOMES.OUTSIDE_COVERAGE,
        serviceable: false,
        blocking: true,
        reviewRequired: false,
        code: 'CITY_INACTIVE',
        reasons: ['Selected city is inactive or not currently served.'],
        warnings,
        scope: { businessUnitId: effBuId, cityId: effCityId, zoneId: effZoneId },
        rule: null,
        snapshot: addressFoundationService.buildAddressSnapshot(loc),
      };
    }
    if (!effBuId && cityRow.business_unit_id) effBuId = cityRow.business_unit_id;
  }

  if (effBuId) {
    const buRes = await client.query(`SELECT id, name, is_active FROM public.business_units WHERE id = $1 LIMIT 1`, [effBuId]);
    const buRow = buRes.rows[0] || null;
    if (!buRow || buRow.is_active === false) {
      return {
        outcome: OUTCOMES.OUTSIDE_COVERAGE,
        serviceable: false,
        blocking: true,
        reviewRequired: false,
        code: 'BU_INACTIVE',
        reasons: ['Business unit is inactive or unavailable.'],
        warnings,
        scope: { businessUnitId: effBuId, cityId: effCityId, zoneId: effZoneId },
        rule: null,
        snapshot: addressFoundationService.buildAddressSnapshot(loc),
      };
    }
  }

  // Check explicit DB-configured coverage rules (fails soft if table not yet migrated)
  let matchedRule = null;
  try {
    const ruleRes = await client.query(
      `SELECT * FROM public.service_coverage_rules
       WHERE (effective_from IS NULL OR effective_from <= $1::date)
         AND (effective_to IS NULL OR effective_to >= $1::date)
         AND ($2::uuid IS NULL OR business_unit_id IS NULL OR business_unit_id = $2::uuid)
         AND ($3::uuid IS NULL OR city_id IS NULL OR city_id = $3::uuid)
         AND ($4::uuid IS NULL OR zone_id IS NULL OR zone_id = $4::uuid)`,
      [dateYmd, effBuId, effCityId, effZoneId]
    );
    matchedRule = pickMostSpecificRule(ruleRes.rows, {
      businessUnitId: effBuId,
      cityId: effCityId,
      zoneId: effZoneId,
      serviceId,
      serviceCategory,
    });
  } catch (err) {
    if (err.code !== '42P01') throw err;
  }

  const snapshot = addressFoundationService.buildAddressSnapshot(loc);

  if (matchedRule) {
    if (matchedRule.coverage_status === 'disabled') {
      const code = matchedRule.zone_id ? 'SERVICE_UNAVAILABLE_IN_ZONE' : 'ADDRESS_NOT_SERVICEABLE';
      return {
        outcome: matchedRule.zone_id ? OUTCOMES.SERVICE_DISABLED_IN_ZONE : OUTCOMES.OUTSIDE_COVERAGE,
        serviceable: false,
        blocking: true,
        reviewRequired: false,
        code,
        reasons: [matchedRule.notes || 'Selected service is not currently offered at this location.'],
        warnings,
        scope: { businessUnitId: effBuId, cityId: effCityId, zoneId: effZoneId },
        rule: matchedRule,
        snapshot,
      };
    }
    if (matchedRule.coverage_status === 'review_required') {
      return {
        outcome: OUTCOMES.NEEDS_ADDRESS_REVIEW,
        serviceable: false,
        blocking: Boolean(strictForNewConfirmation),
        reviewRequired: true,
        code: 'ADDRESS_REVIEW_REQUIRED',
        reasons: [matchedRule.notes || 'Coverage at this location requires operator review before confirmation.'],
        warnings,
        scope: { businessUnitId: effBuId, cityId: effCityId, zoneId: effZoneId },
        rule: matchedRule,
        snapshot,
      };
    }
    if (matchedRule.access_requirements && !loc.gate_entry_instructions && !loc.parking_details) {
      warnings.push(`Service access note: ${matchedRule.access_requirements}`);
    }
  }

  // Distinguish missing GPS coordinates from outside-coverage
  const hasCoords = loc.latitude !== null && loc.latitude !== undefined &&
    loc.longitude !== null && loc.longitude !== undefined &&
    Number.isFinite(Number(loc.latitude)) && Number.isFinite(Number(loc.longitude));

  // Do NOT treat a Google Maps URL alone as verified coverage
  if (!hasCoords && loc.google_maps_url) {
    warnings.push('Google Maps link is present, but verified GPS coordinates are not recorded.');
  }

  const needsReview = Boolean(
    loc.needs_address_review ||
    (!loc.house_unit_details && !loc.locality)
  );

  if (needsReview) {
    return {
      outcome: OUTCOMES.NEEDS_ADDRESS_REVIEW,
      serviceable: false,
      blocking: Boolean(strictForNewConfirmation),
      reviewRequired: true,
      code: 'ADDRESS_REVIEW_REQUIRED',
      reasons: ['Address requires structured review (house/unit details or locality incomplete) before final confirmation.'],
      warnings: hasCoords ? warnings : [...warnings, 'GPS pin coordinates are unavailable; geofence check will be marked unverified.'],
      scope: { businessUnitId: effBuId, cityId: effCityId, zoneId: effZoneId },
      rule: matchedRule,
      snapshot,
    };
  }

  if (!effZoneId) {
    warnings.push('Operational zone is not yet assigned to this address.');
  }

  // Check operational calendar closure for date
  try {
    const ohRes = await client.query(
      `SELECT * FROM public.operating_hours
       WHERE is_active = TRUE
         AND ($1::uuid IS NULL OR business_unit_id IS NULL OR business_unit_id = $1)
         AND ($2::uuid IS NULL OR city_id IS NULL OR city_id = $2)
         AND ($3::uuid IS NULL OR zone_id IS NULL OR zone_id = $3)
       ORDER BY (zone_id IS NOT NULL) DESC, (city_id IS NOT NULL) DESC, (business_unit_id IS NOT NULL) DESC, updated_at DESC
       LIMIT 1`,
      [effBuId, effCityId, effZoneId]
    );
    const effectiveOh = operationalCalendarService.resolveEffectiveOperatingConfig(ohRes.rows[0] || null);
    const clRes = await client.query(
      `SELECT * FROM public.operational_closures
       WHERE COALESCE(status, 'active') = 'active'
         AND ($1::uuid IS NULL OR business_unit_id IS NULL OR business_unit_id = $1)
         AND ($2::uuid IS NULL OR city_id IS NULL OR city_id = $2)
         AND ($3::uuid IS NULL OR zone_id IS NULL OR zone_id = $3)
         AND start_date <= $4::date AND end_date >= $4::date`,
      [effBuId, effCityId, effZoneId, dateYmd]
    );
    const dayRes = operationalCalendarService.resolveDayWindows({
      dateStr: dateYmd,
      config: effectiveOh,
      closures: clRes.rows,
    });
    if (!dayRes.isOpen) {
      return {
        outcome: OUTCOMES.CLOSED,
        serviceable: false,
        blocking: true,
        reviewRequired: false,
        code: 'CALENDAR_CLOSED',
        reasons: [`Location is closed on ${dateYmd} (${dayRes.reason || 'operational closure'}).`],
        warnings,
        scope: { businessUnitId: effBuId, cityId: effCityId, zoneId: effZoneId },
        rule: matchedRule,
        snapshot,
      };
    }
  } catch (err) {
    if (err.code !== '42P01') throw err;
  }

  if (!hasCoords) {
    return {
      outcome: OUTCOMES.MISSING_COORDINATES,
      serviceable: true,
      blocking: false,
      reviewRequired: false,
      code: 'LOCATION_COORDINATES_UNAVAILABLE',
      reasons: ['Address is structured and active, but GPS coordinates are not yet pinned.'],
      warnings: [...warnings, 'Missing GPS coordinates does not mark this address out of coverage, but distance-based geofence verification will show unavailable.'],
      scope: { businessUnitId: effBuId, cityId: effCityId, zoneId: effZoneId },
      rule: matchedRule,
      snapshot,
    };
  }

  return {
    outcome: OUTCOMES.SERVICEABLE,
    serviceable: true,
    blocking: false,
    reviewRequired: false,
    code: 'SERVICEABLE',
    reasons,
    warnings,
    scope: { businessUnitId: effBuId, cityId: effCityId, zoneId: effZoneId },
    rule: matchedRule,
    snapshot,
  };
}

async function listCoverageRules(db, { businessUnitId = null, cityId = null, zoneId = null, serviceId = null } = {}) {
  const params = [];
  const where = [];
  if (businessUnitId) { params.push(businessUnitId); where.push(`r.business_unit_id = $${params.length}::uuid`); }
  if (cityId) { params.push(cityId); where.push(`r.city_id = $${params.length}::uuid`); }
  if (zoneId) { params.push(zoneId); where.push(`r.zone_id = $${params.length}::uuid`); }
  if (serviceId) { params.push(serviceId); where.push(`r.service_id = $${params.length}::uuid`); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const res = await db.query(
    `SELECT r.*,
            bu.name AS business_unit_name,
            c.name AS city_name,
            z.name AS zone_name,
            s.name AS service_name
     FROM public.service_coverage_rules r
     LEFT JOIN public.business_units bu ON bu.id = r.business_unit_id
     LEFT JOIN public.cities c ON c.id = r.city_id
     LEFT JOIN public.zones z ON z.id = r.zone_id
     LEFT JOIN public.services s ON s.id = r.service_id
     ${whereSql}
     ORDER BY r.updated_at DESC, r.created_at DESC`,
    params
  );
  return res.rows;
}

async function upsertCoverageRule(db, payload = {}, actor = 'admin') {
  const status = ['active', 'disabled', 'review_required'].includes(payload.coverageStatus)
    ? payload.coverageStatus
    : 'active';
  if (payload.id) {
    const upd = await db.query(
      `UPDATE public.service_coverage_rules
       SET business_unit_id = $2,
           city_id = $3,
           zone_id = $4,
           service_id = $5,
           service_category = $6,
           coverage_status = $7,
           effective_from = $8::date,
           effective_to = $9::date,
           access_requirements = $10,
           notes = $11,
           updated_by = $12,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [
        payload.id,
        payload.businessUnitId || null,
        payload.cityId || null,
        payload.zoneId || null,
        payload.serviceId || null,
        payload.serviceCategory || null,
        status,
        payload.effectiveFrom || null,
        payload.effectiveTo || null,
        payload.accessRequirements || null,
        payload.notes || null,
        actor,
      ]
    );
    return upd.rows[0] || null;
  }
  const ins = await db.query(
    `INSERT INTO public.service_coverage_rules (
       business_unit_id, city_id, zone_id, service_id, service_category,
       coverage_status, effective_from, effective_to, access_requirements, notes, created_by, updated_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7::date,$8::date,$9,$10,$11,$11)
     RETURNING *`,
    [
      payload.businessUnitId || null,
      payload.cityId || null,
      payload.zoneId || null,
      payload.serviceId || null,
      payload.serviceCategory || null,
      status,
      payload.effectiveFrom || null,
      payload.effectiveTo || null,
      payload.accessRequirements || null,
      payload.notes || null,
      actor,
    ]
  );
  return ins.rows[0];
}

async function listLocationsNeedingReview(db, { scope = null, filter = 'review', limit = 100, offset = 0 } = {}) {
  const params = [];
  const where = [`sl.deleted_at IS NULL`, `sl.is_active = TRUE`];
  if (filter === 'missing_gps') {
    where.push(`(sl.latitude IS NULL OR sl.longitude IS NULL)`);
  } else if (filter === 'missing_zone') {
    where.push(`sl.zone_id IS NULL`);
  } else if (filter === 'review') {
    where.push(`(sl.needs_address_review = TRUE OR sl.house_unit_details IS NULL OR sl.locality IS NULL)`);
  } else {
    where.push(`(sl.needs_address_review = TRUE OR sl.latitude IS NULL OR sl.longitude IS NULL OR sl.zone_id IS NULL)`);
  }
  if (scope && !scope.isSuperadmin) {
    if (scope.businessUnitIds?.size > 0) {
      params.push(Array.from(scope.businessUnitIds));
      where.push(`c.business_unit_id = ANY($${params.length}::uuid[])`);
    }
    if (scope.cityIds?.size > 0 && ['city_manager', 'supervisor', 'cleaner'].includes(scope.role)) {
      params.push(Array.from(scope.cityIds));
      where.push(`COALESCE(sl.city_id, c.city_id) = ANY($${params.length}::uuid[])`);
    }
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const countRes = await db.query(
    `SELECT COUNT(*)::int AS total
     FROM public.service_locations sl
     JOIN public.customers c ON c.id = sl.customer_id
     ${whereSql}`,
    params
  );
  const rowsRes = await db.query(
    `SELECT sl.*, c.name AS customer_name, c.phone AS customer_phone, c.customer_code,
            c.business_unit_id, ci.name AS city_name, z.name AS zone_name
     FROM public.service_locations sl
     JOIN public.customers c ON c.id = sl.customer_id
     LEFT JOIN public.cities ci ON ci.id = sl.city_id
     LEFT JOIN public.zones z ON z.id = sl.zone_id
     ${whereSql}
     ORDER BY sl.needs_address_review DESC, sl.updated_at DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, Math.min(200, Math.max(1, Number(limit) || 100)), Math.max(0, Number(offset) || 0)]
  );
  return {
    locations: rowsRes.rows.map(addressFoundationService.formatLocationRecord),
    totalCount: countRes.rows[0]?.total || 0,
  };
}

module.exports = {
  OUTCOMES,
  HARD_BLOCKING_OUTCOMES,
  pickMostSpecificRule,
  validateServiceability,
  listCoverageRules,
  upsertCoverageRule,
  listLocationsNeedingReview,
};
