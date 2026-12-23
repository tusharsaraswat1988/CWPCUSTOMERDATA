/**
 * Repository for BRD v1.0 Master Catalog:
 * - services (4 canonical categories: dcc, car_wash, solar, detailing)
 * - packages + package_items (flexible service combinations, incl. DCC & 5/5+ pricing)
 * - solar_pricing_tiers (panel ranges + min billing one-time & AMC)
 * - addons (global add-ons: name, price >= 0, default_quantity >= 1)
 */

'use strict';

const db = require('../index');

const ALLOWED_CATEGORIES = ['dcc', 'car_wash', 'solar', 'detailing'];
const ALLOWED_SKILLS = ['dcc', 'car_wash', 'solar', 'detailing'];
const MAX_DURATION_MINUTES = 1440;
const MAX_BUFFER_MINUTES = 240;
const MAX_TEAM_SIZE = 20;

function parseStrictInt(val, fieldLabel) {
  if (typeof val === 'boolean') {
    throw new Error(`${fieldLabel} must be a whole number.`);
  }
  const str = String(val).trim();
  if (!/^-?\d+$/.test(str)) {
    throw new Error(`${fieldLabel} must be a whole number (decimals and text are not allowed).`);
  }
  const num = Number(str);
  if (!Number.isSafeInteger(num)) {
    throw new Error(`${fieldLabel} is out of range.`);
  }
  return num;
}

function validateServiceOperationalSettings({
  durationMinutes = null,
  bufferBeforeMinutes = 0,
  bufferAfterMinutes = 0,
  requiredTeamSize = null,
  requiredSkills = [],
  isActive = true
} = {}) {
  let dur = null;
  if (durationMinutes !== undefined && durationMinutes !== null && durationMinutes !== '') {
    dur = parseStrictInt(durationMinutes, 'Default duration');
    if (dur <= 0 || dur > MAX_DURATION_MINUTES) {
      throw new Error(`Default duration must be between 1 and ${MAX_DURATION_MINUTES} minutes.`);
    }
  } else if (isActive) {
    throw new Error('Default duration (in minutes) is required for active schedulable services.');
  }

  let bufBefore = 0;
  if (bufferBeforeMinutes !== undefined && bufferBeforeMinutes !== null && bufferBeforeMinutes !== '') {
    bufBefore = parseStrictInt(bufferBeforeMinutes, 'Buffer before');
    if (bufBefore < 0 || bufBefore > MAX_BUFFER_MINUTES) {
      throw new Error(`Buffer before must be between 0 and ${MAX_BUFFER_MINUTES} minutes.`);
    }
  }

  let bufAfter = 0;
  if (bufferAfterMinutes !== undefined && bufferAfterMinutes !== null && bufferAfterMinutes !== '') {
    bufAfter = parseStrictInt(bufferAfterMinutes, 'Buffer after');
    if (bufAfter < 0 || bufAfter > MAX_BUFFER_MINUTES) {
      throw new Error(`Buffer after must be between 0 and ${MAX_BUFFER_MINUTES} minutes.`);
    }
  }

  let teamSize = null;
  if (requiredTeamSize !== undefined && requiredTeamSize !== null && requiredTeamSize !== '') {
    teamSize = parseStrictInt(requiredTeamSize, 'Required team size');
    if (teamSize <= 0 || teamSize > MAX_TEAM_SIZE) {
      throw new Error(`Required team size must be between 1 and ${MAX_TEAM_SIZE}.`);
    }
  }

  let skills = [];
  if (Array.isArray(requiredSkills)) {
    skills = Array.from(new Set(
      requiredSkills
        .map((s) => String(s || '').trim().toLowerCase())
        .filter(Boolean)
    ));
    for (const sk of skills) {
      if (!ALLOWED_SKILLS.includes(sk)) {
        throw new Error(`Invalid required skill '${sk}'. Allowed: ${ALLOWED_SKILLS.join(', ')}`);
      }
    }
  }

  return {
    durationMinutes: dur,
    bufferBeforeMinutes: bufBefore,
    bufferAfterMinutes: bufAfter,
    requiredTeamSize: teamSize,
    requiredSkills: skills
  };
}

function toNum(v) {
  return (v !== null && v !== undefined && v !== '') ? Number(v) : null;
}

function normalizeServiceRow(row) {
  if (!row) return null;
  const dur = toNum(row.duration_minutes);
  return {
    ...row,
    price_5_seater: toNum(row.price_5_seater),
    price_5_plus_seater: toNum(row.price_5_plus_seater),
    duration_minutes: dur,
    buffer_before_minutes: toNum(row.buffer_before_minutes) ?? 0,
    buffer_after_minutes: toNum(row.buffer_after_minutes) ?? 0,
    required_team_size: toNum(row.required_team_size),
    required_skills: Array.isArray(row.required_skills) ? row.required_skills : [],
    duration_status: dur !== null && dur > 0 ? 'configured' : 'not_configured'
  };
}

function normalizeSolarTierRow(row) {
  if (!row) return null;
  return {
    ...row,
    per_panel_rate: toNum(row.per_panel_rate),
    min_billing_onetime: toNum(row.min_billing_onetime),
    min_billing_amc: toNum(row.min_billing_amc)
  };
}

function normalizeAddonRow(row) {
  if (!row) return null;
  return {
    ...row,
    price: toNum(row.price) ?? 0
  };
}

// =========================================================================
// SERVICES
// =========================================================================

async function findAllServices({ category = null, activeOnly = false, client = null } = {}) {
  const runner = client || db;
  const conditions = [];
  const params = [];

  if (category) {
    const cleanCat = String(category).trim().toLowerCase();
    if (!ALLOWED_CATEGORIES.includes(cleanCat)) {
      throw new Error(`Invalid service category '${category}'.`);
    }
    params.push(cleanCat);
    conditions.push(`category = $${params.length}`);
  }
  if (activeOnly) {
    conditions.push('is_active = TRUE');
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const res = await runner.query(
    `SELECT * FROM public.services ${where} ORDER BY sort_order ASC, name ASC`,
    params
  );
  return res.rows.map(normalizeServiceRow);
}

async function findServiceById(id, client = null) {
  const runner = client || db;
  const res = await runner.query('SELECT * FROM public.services WHERE id = $1 LIMIT 1', [id]);
  return normalizeServiceRow(res.rows[0] || null);
}

async function saveService(input = {}, client = null) {
  const {
    id = null,
    category,
    name,
    description = null,
    price5Seater,
    price_5_seater,
    price5PlusSeater,
    price_5_plus_seater,
    isActive,
    is_active,
    sortOrder,
    sort_order,
    durationMinutes,
    duration_minutes,
    bufferBeforeMinutes,
    buffer_before_minutes,
    bufferAfterMinutes,
    buffer_after_minutes,
    requiredTeamSize,
    required_team_size,
    requiredSkills,
    required_skills,
  } = input;

  const effPrice5Seater = price5Seater !== undefined ? price5Seater : price_5_seater;
  const effPrice5PlusSeater = price5PlusSeater !== undefined ? price5PlusSeater : price_5_plus_seater;
  const effIsActive = isActive !== undefined ? isActive : (is_active !== undefined ? is_active : true);
  const effSortOrder = sortOrder !== undefined ? sortOrder : (sort_order !== undefined ? sort_order : 0);
  const effDurationMinutes = durationMinutes !== undefined ? durationMinutes : duration_minutes;
  const effBufferBefore = bufferBeforeMinutes !== undefined ? bufferBeforeMinutes : (buffer_before_minutes !== undefined ? buffer_before_minutes : 0);
  const effBufferAfter = bufferAfterMinutes !== undefined ? bufferAfterMinutes : (buffer_after_minutes !== undefined ? buffer_after_minutes : 0);
  const effTeamSize = requiredTeamSize !== undefined ? requiredTeamSize : required_team_size;
  const effSkills = requiredSkills !== undefined ? requiredSkills : (required_skills !== undefined ? required_skills : []);

  const runner = client || db;
  const cleanCat = String(category || '').trim().toLowerCase();
  if (!ALLOWED_CATEGORIES.includes(cleanCat)) {
    throw new Error(`Invalid service category '${category}'. Allowed: ${ALLOWED_CATEGORIES.join(', ')}`);
  }
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Service name is required.');

  const ops = validateServiceOperationalSettings({
    durationMinutes: effDurationMinutes,
    bufferBeforeMinutes: effBufferBefore,
    bufferAfterMinutes: effBufferAfter,
    requiredTeamSize: effTeamSize,
    requiredSkills: effSkills,
    isActive: Boolean(effIsActive)
  });

  const p5 = effPrice5Seater !== undefined && effPrice5Seater !== null && effPrice5Seater !== '' ? Number(effPrice5Seater) : null;
  const p5p = effPrice5PlusSeater !== undefined && effPrice5PlusSeater !== null && effPrice5PlusSeater !== '' ? Number(effPrice5PlusSeater) : null;
  const isActiveBool = Boolean(effIsActive);
  const sortOrderNum = Number(effSortOrder || 0);

  if (id) {
    const res = await runner.query(
      `UPDATE public.services
       SET category = $2,
           name = $3,
           description = $4,
           price_5_seater = $5,
           price_5_plus_seater = $6,
           is_active = $7,
           sort_order = $8,
           duration_minutes = $9,
           buffer_before_minutes = $10,
           buffer_after_minutes = $11,
           required_team_size = $12,
           required_skills = $13,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [
        id, cleanCat, cleanName, description || null, p5, p5p, isActiveBool, sortOrderNum,
        ops.durationMinutes, ops.bufferBeforeMinutes, ops.bufferAfterMinutes, ops.requiredTeamSize, ops.requiredSkills
      ]
    );
    return normalizeServiceRow(res.rows[0] || null);
  }

  const res = await runner.query(
    `INSERT INTO public.services (
       category, name, description, price_5_seater, price_5_plus_seater, is_active, sort_order,
       duration_minutes, buffer_before_minutes, buffer_after_minutes, required_team_size, required_skills
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING *`,
    [
      cleanCat, cleanName, description || null, p5, p5p, isActiveBool, sortOrderNum,
      ops.durationMinutes, ops.bufferBeforeMinutes, ops.bufferAfterMinutes, ops.requiredTeamSize, ops.requiredSkills
    ]
  );
  return normalizeServiceRow(res.rows[0]);
}

async function deleteService(id, client = null) {
  const runner = client || db;
  // Soft-retire & archive instead of hard DELETE so historical bookings/invoices stay intact (GAP-006 / B3)
  const res = await runner.query(
    `UPDATE public.services
     SET is_active = FALSE, archived_at = COALESCE(archived_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP
     WHERE id = $1
     RETURNING *`,
    [id]
  );
  if (res.rows[0]) {
    await runner.query(
      `UPDATE public.service_versions SET status = 'retired' WHERE service_id = $1 AND status = 'published'`,
      [id]
    ).catch(() => {});
  }
  return normalizeServiceRow(res.rows[0] || null);
}

// =========================================================================
// PACKAGES & PACKAGE ITEMS
// =========================================================================

async function hydratePackages(pkgRows, runner) {
  if (!pkgRows || pkgRows.length === 0) return [];
  const ids = pkgRows.map(p => p.id);
  const itemsRes = await runner.query(
    `SELECT pi.*, s.name AS service_name, s.category AS service_category
     FROM public.package_items pi
     JOIN public.services s ON pi.service_id = s.id
     WHERE pi.package_id = ANY($1::uuid[])
     ORDER BY s.sort_order ASC, s.name ASC`,
    [ids]
  );
  const itemsByPkg = new Map();
  for (const item of itemsRes.rows) {
    if (!itemsByPkg.has(item.package_id)) itemsByPkg.set(item.package_id, []);
    itemsByPkg.get(item.package_id).push(item);
  }
  return pkgRows.map(p => {
    const items = itemsByPkg.get(p.id) || [];
    const categories = new Set(items.map(i => i.service_category));
    const validityDays = p.validity_days != null
      ? Number(p.validity_days)
      : (p.validity_value != null ? Number(p.validity_value) : 30);
    return {
      id: p.id,
      package_code: p.package_code || null,
      name: p.name,
      description: p.description ?? null,
      validity_days: validityDays,
      price_5_seater: toNum(p.price_5_seater),
      price_5_plus_seater: toNum(p.price_5_plus_seater),
      is_active: p.is_active !== false,
      status: p.is_active === false ? 'retired' : 'active',
      created_at: p.created_at,
      updated_at: p.updated_at,
      items,
      includes_dcc: categories.has('dcc'),
      includes_solar: categories.has('solar'),
      includes_car: categories.has('dcc') || categories.has('car_wash') || categories.has('detailing')
    };
  });
}

async function findAllPackages({ activeOnly = false, client = null } = {}) {
  const runner = client || db;
  const where = activeOnly ? 'WHERE is_active = TRUE' : '';
  const res = await runner.query(
    `SELECT * FROM public.packages ${where} ORDER BY created_at ASC, name ASC`
  );
  return hydratePackages(res.rows, runner);
}

async function findPackageById(id, client = null) {
  const runner = client || db;
  const res = await runner.query('SELECT * FROM public.packages WHERE id = $1 LIMIT 1', [id]);
  if (!res.rows[0]) return null;
  const hydrated = await hydratePackages(res.rows, runner);
  return hydrated[0];
}

async function savePackage({
  id = null,
  name,
  description = null,
  validityDays,
  price5Seater = null,
  price5PlusSeater = null,
  isActive = true,
  items = []
}, client = null) {
  const execute = async (runner) => {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Package name is required.');
    const vDays = parseInt(validityDays, 10);
    if (!Number.isInteger(vDays) || vDays <= 0) {
      throw new Error('validityDays must be a positive integer (> 0).');
    }
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('At least one included service item is required for a package.');
    }

    // Verify included service categories to enforce mandatory 5/5+ car pricing per BRD §12.3
    const serviceIds = items.map(i => i.serviceId || i.service_id).filter(Boolean);
    if (serviceIds.length !== items.length) {
      throw new Error('Each package item must reference a valid serviceId.');
    }
    const svcRes = await runner.query(
      'SELECT id, category FROM public.services WHERE id = ANY($1::uuid[])',
      [serviceIds]
    );
    const svcMap = new Map(svcRes.rows.map(s => [s.id, s]));
    const hasCarService = items.some(i => {
      const svc = svcMap.get(i.serviceId || i.service_id);
      return svc && ['dcc', 'car_wash', 'detailing'].includes(svc.category);
    });

    // B2a Add-on Cap on package save (if bundled add-on count/items provided)
    const rawBundledAddons = Array.isArray(arguments[0]?.addons) ? arguments[0].addons : [];
    if (rawBundledAddons.length > 0) {
      const catalogueService = require('../../services/catalogueService');
      const itemsWithCats = items.map(i => ({
        ...i,
        category: svcMap.get(i.serviceId || i.service_id)?.category || null
      }));
      const washCount = catalogueService.resolveActualWashCount({ items: itemsWithCats });
      const totalAddonUnits = rawBundledAddons.reduce((acc, a) => acc + Math.max(1, parseInt(a.quantity || 1, 10)), 0);
      catalogueService.validateAddonCap({ totalAddonUnits, washCount });
    }

    const p5 = price5Seater !== undefined && price5Seater !== null && price5Seater !== '' ? Number(price5Seater) : null;
    const p5p = price5PlusSeater !== undefined && price5PlusSeater !== null && price5PlusSeater !== '' ? Number(price5PlusSeater) : null;

    if (hasCarService && (p5 === null || p5p === null || !Number.isFinite(p5) || !Number.isFinite(p5p) || p5 < 0 || p5p < 0)) {
      throw new Error('Both 5-seater and 5+ seater prices are mandatory for packages containing car services.');
    }

    let pkgRow;
    if (id) {
      const uRes = await runner.query(
        `UPDATE public.packages
         SET name = $2,
             description = $3,
             validity_days = $4,
             price_5_seater = $5,
             price_5_plus_seater = $6,
             is_active = $7,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [id, cleanName, description || null, vDays, p5, p5p, Boolean(isActive)]
      );
      pkgRow = uRes.rows[0];
      if (!pkgRow) return null;
      await runner.query('DELETE FROM public.package_items WHERE package_id = $1', [pkgRow.id]);
    } else {
      const iRes = await runner.query(
        `INSERT INTO public.packages (
           name, description, validity_days, price_5_seater, price_5_plus_seater, is_active
         ) VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [cleanName, description || null, vDays, p5, p5p, Boolean(isActive)]
      );
      pkgRow = iRes.rows[0];
    }

    for (const item of items) {
      const sId = item.serviceId || item.service_id;
      const qty = Math.max(1, parseInt(item.quantity || 1, 10));
      let freq = item.frequency || null;
      if (sId && (freq === 'daily' || freq === 'alternate')) {
        const svcCatRes = await runner.query(
          'SELECT category FROM public.services WHERE id = $1 LIMIT 1',
          [sId]
        );
        if (svcCatRes.rows[0] && svcCatRes.rows[0].category !== 'dcc') {
          freq = 'one_time';
        }
      }
      const dur = item.durationMonths || item.duration_months || null;
      await runner.query(
        `INSERT INTO public.package_items (package_id, service_id, quantity, frequency, duration_months)
         VALUES ($1, $2, $3, $4, $5)`,
        [pkgRow.id, sId, qty, freq, dur ? parseInt(dur, 10) : null]
      );
    }

    // B3: Create a new published package_version snapshot (retiring any prior published version)
    const verCheck = await runner.query(`SELECT to_regclass('public.package_versions') AS tbl`);
    if (verCheck.rows[0]?.tbl) {
      const nextVerRes = await runner.query(
        `SELECT COALESCE(MAX(version_number), 0)::int + 1 AS next_ver FROM public.package_versions WHERE package_id = $1`,
        [pkgRow.id]
      );
      const nextVer = nextVerRes.rows[0]?.next_ver || 1;
      await runner.query(
        `UPDATE public.package_versions SET status = 'retired' WHERE package_id = $1 AND status = 'published'`,
        [pkgRow.id]
      );
      const includedJson = items.map((i) => ({
        serviceId: i.serviceId || i.service_id,
        category: svcMap.get(i.serviceId || i.service_id)?.category || null,
        quantity: Math.max(1, parseInt(i.quantity || 1, 10)),
        frequency: i.frequency || null,
        durationMonths: i.durationMonths || i.duration_months || null
      }));
      const pricingJson = {
        assetType: hasCarService ? 'vehicle' : 'solar',
        ...(p5 !== null ? { price5Seater: p5 } : {}),
        ...(p5p !== null ? { price5PlusSeater: p5p } : {}),
        ratePolicy: 'renewal_uses_current_published_with_manual_discount'
      };
      await runner.query(
        `INSERT INTO public.package_versions (
           package_id, version_number, status, all_cities, city_ids, zone_ids,
           validity_days, pricing_json, included_services_json, tax_display_mode, published_at, published_by
         ) VALUES ($1, $2, $3, TRUE, '{}'::uuid[], '{}'::uuid[], $4, $5::jsonb, $6::jsonb, 'exclusive', $7, $8)`,
        [
          pkgRow.id,
          nextVer,
          Boolean(isActive) ? 'published' : 'retired',
          vDays,
          JSON.stringify(pricingJson),
          JSON.stringify(includedJson),
          Boolean(isActive) ? new Date().toISOString() : null,
          Boolean(isActive) ? 'catalog_save' : null
        ]
      );
    }

    // Package edits never mutate historical booking_consumables or bookings snapshots (GAP-002).
    // New purchases use the updated definition; prior purchases retain their immutable terms.
    return findPackageById(pkgRow.id, runner);
  };

  return client ? execute(client) : db.withTransaction(execute);
}

async function deletePackage(id, client = null) {
  const runner = client || db;
  // B3: Archive/retire instead of hard-delete
  const res = await runner.query(
    `UPDATE public.packages
     SET is_active = FALSE,
         archived_at = COALESCE(archived_at, CURRENT_TIMESTAMP),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1
     RETURNING *`,
    [id]
  );
  if (res.rows[0]) {
    await runner.query(
      `UPDATE public.package_versions SET status = 'retired' WHERE package_id = $1 AND status = 'published'`,
      [id]
    ).catch(() => {});
  }
  return res.rows[0] || null;
}

// =========================================================================
// SOLAR PRICING TIERS
// =========================================================================

async function findAllSolarTiers({ activeOnly = false, client = null } = {}) {
  const runner = client || db;
  const where = activeOnly ? 'WHERE is_active = TRUE' : '';
  const res = await runner.query(
    `SELECT * FROM public.solar_pricing_tiers ${where} ORDER BY min_panels ASC`
  );
  return res.rows.map(normalizeSolarTierRow);
}

async function findSolarTierById(id, client = null) {
  const runner = client || db;
  const res = await runner.query('SELECT * FROM public.solar_pricing_tiers WHERE id = $1 LIMIT 1', [id]);
  return normalizeSolarTierRow(res.rows[0] || null);
}

async function findSolarTierForPanels(panelCount, client = null) {
  const runner = client || db;
  const panels = parseInt(panelCount, 10);
  if (!Number.isInteger(panels) || panels <= 0) return null;
  const res = await runner.query(
    `SELECT * FROM public.solar_pricing_tiers
     WHERE is_active = TRUE
       AND min_panels <= $1
       AND (max_panels IS NULL OR max_panels >= $1)
     ORDER BY min_panels ASC
     LIMIT 1`,
    [panels]
  );
  return normalizeSolarTierRow(res.rows[0] || null);
}

function resolveSolarVisitCount({ frequency = null, quantity = null, validityDays = 365 } = {}) {
  const qty = Number(quantity);
  if (Number.isFinite(qty) && qty > 1) return Math.floor(qty);
  const freq = String(frequency || '').toLowerCase().trim();
  const vDays = Math.max(1, Number(validityDays) || 365);
  if (freq === 'weekly') return 4;
  if (freq === 'biweekly') return 2;
  if (freq === 'monthly') return Math.max(1, Math.round(vDays / 30));
  if (freq === 'quarterly') return Math.max(1, Math.round(vDays / 90));
  if (freq === 'semi_annual') return Math.max(1, Math.round(vDays / 180));
  if (freq === 'annual') return 1;
  return 1;
}

async function calculateSolarQuote({ panelCount, isAmc = false, visitCount = 1 } = {}, client = null) {
  const tier = await findSolarTierForPanels(panelCount, client);
  if (!tier) return null;
  const panels = parseInt(panelCount, 10);
  const perPanelTotal = panels * Number(tier.per_panel_rate);
  const floor = isAmc ? Number(tier.min_billing_amc) : Number(tier.min_billing_onetime);
  const perVisitPrice = Math.max(floor, perPanelTotal);
  const totalAmount = perVisitPrice * Math.max(1, parseInt(visitCount, 10));
  return {
    tier,
    panelCount: panels,
    perPanelRate: Number(tier.per_panel_rate),
    minBilling: floor,
    perVisitPrice,
    visitCount: Math.max(1, parseInt(visitCount, 10)),
    totalAmount
  };
}

async function saveSolarTier({
  id = null,
  tierName,
  minPanels,
  maxPanels = null,
  perPanelRate,
  minBillingOnetime,
  minBillingAmc,
  isActive = true
}, client = null) {
  const runner = client || db;
  const cleanName = String(tierName || '').trim();
  if (!cleanName) throw new Error('tierName is required.');

  const minP = parseInt(minPanels, 10);
  const maxP = maxPanels !== undefined && maxPanels !== null && maxPanels !== '' ? parseInt(maxPanels, 10) : null;

  if (id) {
    const res = await runner.query(
      `UPDATE public.solar_pricing_tiers
       SET tier_name = $2,
           min_panels = $3,
           max_panels = $4,
           per_panel_rate = $5,
           min_billing_onetime = $6,
           min_billing_amc = $7,
           is_active = $8,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [id, cleanName, minP, maxP, Number(perPanelRate), Number(minBillingOnetime), Number(minBillingAmc), Boolean(isActive)]
    );
    return normalizeSolarTierRow(res.rows[0] || null);
  }

  const res = await runner.query(
    `INSERT INTO public.solar_pricing_tiers (
       tier_name, min_panels, max_panels, per_panel_rate, min_billing_onetime, min_billing_amc, is_active
     ) VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [cleanName, minP, maxP, Number(perPanelRate), Number(minBillingOnetime), Number(minBillingAmc), Boolean(isActive)]
  );
  return normalizeSolarTierRow(res.rows[0]);
}

async function deleteSolarTier(id, client = null) {
  const runner = client || db;
  const res = await runner.query('DELETE FROM public.solar_pricing_tiers WHERE id = $1 RETURNING *', [id]);
  return res.rows[0] || null;
}

// =========================================================================
// GLOBAL ADD-ONS
// =========================================================================

async function findAllAddons({ activeOnly = false, client = null } = {}) {
  const runner = client || db;
  const where = activeOnly ? 'WHERE is_active = TRUE' : '';
  const res = await runner.query(
    `SELECT * FROM public.addons ${where} ORDER BY name ASC`
  );
  return res.rows.map(normalizeAddonRow);
}

async function findAddonById(id, client = null) {
  const runner = client || db;
  const res = await runner.query('SELECT * FROM public.addons WHERE id = $1 LIMIT 1', [id]);
  return normalizeAddonRow(res.rows[0] || null);
}

async function saveAddon({
  id = null,
  name,
  price = 0,
  defaultQuantity = 1,
  isActive = true
}, client = null) {
  const runner = client || db;
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Addon name is required.');
  const numPrice = Number(price);
  if (!Number.isFinite(numPrice) || numPrice < 0) {
    throw new Error('Addon price must be >= 0.');
  }
  const qty = parseInt(defaultQuantity, 10);
  if (!Number.isInteger(qty) || qty < 1) {
    throw new Error('Addon defaultQuantity must be >= 1.');
  }

  if (id) {
    const res = await runner.query(
      `UPDATE public.addons
       SET name = $2,
           price = $3,
           default_quantity = $4,
           is_active = $5,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [id, cleanName, numPrice, qty, Boolean(isActive)]
    );
    return normalizeAddonRow(res.rows[0] || null);
  }

  const res = await runner.query(
    `INSERT INTO public.addons (name, price, default_quantity, is_active)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [cleanName, numPrice, qty, Boolean(isActive)]
  );
  return normalizeAddonRow(res.rows[0]);
}

async function deleteAddon(id, client = null) {
  const runner = client || db;
  // Soft-retire & archive instead of hard DELETE to preserve historical references (GAP-006 / B3)
  const res = await runner.query(
    `UPDATE public.addons
     SET is_active = FALSE, archived_at = COALESCE(archived_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP
     WHERE id = $1
     RETURNING *`,
    [id]
  );
  if (res.rows[0]) {
    await runner.query(
      `UPDATE public.addon_versions SET status = 'retired' WHERE addon_id = $1 AND status = 'published'`,
      [id]
    ).catch(() => {});
  }
  return normalizeAddonRow(res.rows[0] || null);
}

module.exports = {
  ALLOWED_CATEGORIES,
  findAllServices,
  findServiceById,
  saveService,
  validateServiceOperationalSettings,
  deleteService,
  findAllPackages,
  findPackageById,
  savePackage,
  deletePackage,
  findAllSolarTiers,
  findSolarTierById,
  findSolarTierForPanels,
  resolveSolarVisitCount,
  calculateSolarQuote,
  saveSolarTier,
  deleteSolarTier,
  findAllAddons,
  findAddonById,
  saveAddon,
  deleteAddon
};
