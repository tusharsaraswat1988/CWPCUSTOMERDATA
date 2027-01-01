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
const DCC_ALLOWED_FREQUENCIES = ['daily', 'alternate'];
const NON_DCC_ALLOWED_FREQUENCIES = ['one_time', 'weekly', 'biweekly', 'monthly', 'quarterly', 'semi_annual', 'annual'];
const PACKAGE_STATUSES = ['draft', 'active', 'retired'];
const MAX_DURATION_MINUTES = 1440;
const MAX_BUFFER_MINUTES = 240;
const MAX_TEAM_SIZE = 20;

const SERVICE_CATEGORY_METADATA = Object.freeze({
  dcc: {
    serviceCategoryId: 'daily_cleaning',
    displayName: 'Daily Car Cleaning',
    description: 'Daily exterior/interior car cleaning',
    candidates: ['daily_cleaning', 'dcc', 'daily_car_cleaning'],
    serviceModel: 'recurring',
    assetType: 'vehicle',
  },
  car_wash: {
    serviceCategoryId: 'car_wash',
    displayName: 'Car Wash & Detailing',
    description: 'On-demand & scheduled car wash',
    candidates: ['car_wash', 'car_washing'],
    serviceModel: 'visit_credit',
    assetType: 'vehicle',
  },
  detailing: {
    serviceCategoryId: 'car_wash',
    displayName: 'Car Wash & Detailing',
    description: 'Detailing and workshop services',
    candidates: ['detailing', 'car_wash'],
    serviceModel: 'one_time',
    assetType: 'vehicle',
  },
  solar: {
    serviceCategoryId: 'solar',
    displayName: 'Solar Panel Cleaning',
    description: 'Solar array cleaning service',
    candidates: ['solar', 'solar_cleaning'],
    serviceModel: 'site_quantity',
    assetType: 'solar_installation',
  },
});

async function resolveServiceCategoryId(cleanCat, runner) {
  const meta = SERVICE_CATEGORY_METADATA[cleanCat];
  if (!meta) return null;
  try {
    const existing = await runner.query(
      `SELECT id FROM public.service_categories
       WHERE id = ANY($1::text[])
       ORDER BY is_active DESC, array_position($1::text[], id) ASC
       LIMIT 1`,
      [meta.candidates]
    );
    if (existing.rows[0]?.id) return existing.rows[0].id;
    await runner.query(
      `INSERT INTO public.service_categories (id, display_name, description, is_active)
       VALUES ($1, $2, $3, TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [meta.serviceCategoryId, meta.displayName, meta.description]
    );
    const after = await runner.query(
      `SELECT id FROM public.service_categories WHERE id = $1 LIMIT 1`,
      [meta.serviceCategoryId]
    );
    return after.rows[0]?.id || null;
  } catch (_) {
    return null;
  }
}

function createValidationError(message, code = 'VALIDATION_ERROR') {
  const err = new Error(message);
  err.statusCode = 400;
  err.code = code;
  return err;
}

function canonicalizeServiceCategory(rawCategory, serviceCategoryId = null) {
  const cat = String(rawCategory || serviceCategoryId || '').trim().toLowerCase();
  if (cat === 'daily_cleaning' || cat === 'daily_car_cleaning' || cat === 'dcc') return 'dcc';
  if (cat === 'car_washing' || cat === 'car_wash') return 'car_wash';
  if (cat === 'solar_cleaning' || cat === 'solar_panel_cleaning' || cat === 'solar') return 'solar';
  if (cat === 'detailing' || cat === 'car_detailing') return 'detailing';
  return cat;
}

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
  const canonicalCategory = canonicalizeServiceCategory(row.category, row.service_category_id);
  return {
    ...row,
    category: ALLOWED_CATEGORIES.includes(canonicalCategory) ? canonicalCategory : (row.category || null),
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
  const cleanCat = canonicalizeServiceCategory(category);
  if (!ALLOWED_CATEGORIES.includes(cleanCat)) {
    throw createValidationError(`Invalid service category '${category}'. Allowed: ${ALLOWED_CATEGORIES.join(', ')}`, 'INVALID_SERVICE_CATEGORY');
  }
  const cleanName = String(name || '').trim();
  if (!cleanName) throw createValidationError('Service name is required.', 'SERVICE_NAME_REQUIRED');

  const ops = validateServiceOperationalSettings({
    durationMinutes: effDurationMinutes,
    bufferBeforeMinutes: effBufferBefore,
    bufferAfterMinutes: effBufferAfter,
    requiredTeamSize: effTeamSize,
    requiredSkills: effSkills,
    isActive: Boolean(effIsActive)
  });

  const catMeta = SERVICE_CATEGORY_METADATA[cleanCat];
  const resolvedCategoryId = await resolveServiceCategoryId(cleanCat, runner);
  const p5 = effPrice5Seater !== undefined && effPrice5Seater !== null && effPrice5Seater !== '' ? Number(effPrice5Seater) : null;
  const p5p = effPrice5PlusSeater !== undefined && effPrice5PlusSeater !== null && effPrice5PlusSeater !== '' ? Number(effPrice5PlusSeater) : null;
  if (p5 !== null && (!Number.isFinite(p5) || p5 < 0)) {
    throw createValidationError('5-seater price must be a non-negative number.', 'INVALID_PRICE');
  }
  if (p5p !== null && (!Number.isFinite(p5p) || p5p < 0)) {
    throw createValidationError('5+ seater price must be a non-negative number.', 'INVALID_PRICE');
  }
  const isActiveBool = Boolean(effIsActive);
  const serviceStatus = isActiveBool ? 'active' : 'retired';
  const sortOrderNum = Number(effSortOrder || 0);

  if (id) {
    const res = await runner.query(
      `UPDATE public.services
       SET category = $2,
           service_category_id = $3,
           service_model = $4,
           asset_type = $5,
           name = $6,
           description = $7,
           price_5_seater = $8,
           price_5_plus_seater = $9,
           is_active = $10,
           status = $11,
           archived_at = CASE WHEN $10::boolean THEN NULL ELSE COALESCE(archived_at, CURRENT_TIMESTAMP) END,
           sort_order = $12,
           duration_minutes = $13,
           buffer_before_minutes = $14,
           buffer_after_minutes = $15,
           required_team_size = $16,
           required_skills = $17,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [
        id, cleanCat, resolvedCategoryId, catMeta.serviceModel, catMeta.assetType,
        cleanName, description || null, p5, p5p, isActiveBool, serviceStatus, sortOrderNum,
        ops.durationMinutes, ops.bufferBeforeMinutes, ops.bufferAfterMinutes, ops.requiredTeamSize, ops.requiredSkills
      ]
    );
    return normalizeServiceRow(res.rows[0] || null);
  }

  const res = await runner.query(
    `INSERT INTO public.services (
       category, service_category_id, service_model, asset_type,
       name, description, price_5_seater, price_5_plus_seater, is_active, status, sort_order,
       duration_minutes, buffer_before_minutes, buffer_after_minutes, required_team_size, required_skills
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     RETURNING *`,
    [
      cleanCat, resolvedCategoryId, catMeta.serviceModel, catMeta.assetType,
      cleanName, description || null, p5, p5p, isActiveBool, serviceStatus, sortOrderNum,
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
     SET is_active = FALSE, status = 'retired', archived_at = COALESCE(archived_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP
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
    `SELECT pi.*, s.name AS service_name, s.category AS service_category, s.service_category_id AS service_category_id, s.is_active AS service_is_active
     FROM public.package_items pi
     JOIN public.services s ON pi.service_id = s.id
     WHERE pi.package_id = ANY($1::uuid[])
     ORDER BY s.sort_order ASC, s.name ASC`,
    [ids]
  );
  const itemsByPkg = new Map();
  for (const item of itemsRes.rows) {
    const canonicalCat = canonicalizeServiceCategory(item.service_category, item.service_category_id);
    const normalizedItem = {
      ...item,
      service_category: ALLOWED_CATEGORIES.includes(canonicalCat) ? canonicalCat : item.service_category,
    };
    if (!itemsByPkg.has(item.package_id)) itemsByPkg.set(item.package_id, []);
    itemsByPkg.get(item.package_id).push(normalizedItem);
  }
  return pkgRows.map(p => {
    const items = itemsByPkg.get(p.id) || [];
    const categories = new Set(items.map(i => i.service_category));
    const validityDays = p.validity_days != null
      ? Number(p.validity_days)
      : (p.validity_value != null ? Number(p.validity_value) : 30);
    const derivedStatus = PACKAGE_STATUSES.includes(String(p.status || '').toLowerCase())
      ? (p.is_active === false && p.status === 'active' ? 'retired' : String(p.status).toLowerCase())
      : (p.is_active === false ? 'retired' : 'active');
    return {
      id: p.id,
      package_code: p.package_code || null,
      name: p.name,
      description: p.description ?? null,
      main_service_id: p.main_service_id || null,
      package_type: p.package_type || null,
      category: p.category || null,
      vehicle_segment: p.vehicle_segment || null,
      pricing_model: p.pricing_model || null,
      base_price: toNum(p.base_price),
      validity_days: validityDays,
      price_5_seater: toNum(p.price_5_seater),
      price_5_plus_seater: toNum(p.price_5_plus_seater),
      multi_asset_enabled: Boolean(p.multi_asset_enabled),
      max_eligible_assets: Number(p.max_eligible_assets || 1),
      daily_slot_count: Number(p.daily_slot_count || 1),
      rotation_policy: p.rotation_policy || 'none',
      share_wash_credits: Boolean(p.share_wash_credits),
      city_zone_eligibility: p.city_zone_eligibility || null,
      effective_from: p.effective_from || null,
      effective_to: p.effective_to || null,
      is_active: p.is_active !== false,
      status: derivedStatus,
      created_at: p.created_at,
      updated_at: p.updated_at,
      archived_at: p.archived_at || null,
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

async function savePackage(input = {}, client = null) {
  const {
    id = null,
    name,
    description = null,
    validityDays,
    validity_days,
    price5Seater,
    price_5_seater,
    price5PlusSeater,
    price_5_plus_seater,
    isActive,
    is_active,
    status = null,
    items = [],
    addons = [],
    multiAssetEnabled,
    multi_asset_enabled,
    maxEligibleAssets,
    max_eligible_assets,
    dailySlotCount,
    daily_slot_count,
    rotationPolicy,
    rotation_policy,
    shareWashCredits,
    share_wash_credits,
  } = input;

  const effMultiAsset = Boolean(multiAssetEnabled !== undefined ? multiAssetEnabled : (multi_asset_enabled ?? false));
  const rawMaxAssets = maxEligibleAssets !== undefined ? maxEligibleAssets : max_eligible_assets;
  const effMaxAssets = effMultiAsset ? Math.max(2, Math.min(20, parseInt(rawMaxAssets ?? 2, 10) || 2)) : 1;
  const rawSlots = dailySlotCount !== undefined ? dailySlotCount : daily_slot_count;
  const effDailySlots = effMultiAsset ? Math.max(1, Math.min(effMaxAssets, parseInt(rawSlots ?? 1, 10) || 1)) : 1;
  const rawRotation = String(rotationPolicy !== undefined ? rotationPolicy : (rotation_policy || (effMultiAsset ? 'alternate_days' : 'none'))).trim().toLowerCase();
  const ALLOWED_ROTATIONS = ['none', 'alternate_days', 'round_robin', 'manual'];
  const effRotation = effMultiAsset && ALLOWED_ROTATIONS.includes(rawRotation) ? rawRotation : (effMultiAsset ? 'alternate_days' : 'none');
  const effShareWash = effMultiAsset ? Boolean(shareWashCredits !== undefined ? shareWashCredits : (share_wash_credits ?? true)) : false;

  const effValidityDays = validityDays !== undefined ? validityDays : validity_days;
  const effPrice5 = price5Seater !== undefined ? price5Seater : price_5_seater;
  const effPrice5Plus = price5PlusSeater !== undefined ? price5PlusSeater : price_5_plus_seater;
  const rawStatus = status ? String(status).trim().toLowerCase() : null;
  if (rawStatus && !PACKAGE_STATUSES.includes(rawStatus)) {
    throw createValidationError(`Invalid package status '${status}'. Allowed: ${PACKAGE_STATUSES.join(', ')}`, 'INVALID_PACKAGE_STATUS');
  }
  const effIsActive = rawStatus
    ? rawStatus === 'active'
    : (isActive !== undefined ? Boolean(isActive) : (is_active !== undefined ? Boolean(is_active) : true));
  const effStatus = rawStatus || (effIsActive ? 'active' : 'retired');

  const execute = async (runner) => {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw createValidationError('Package name is required.', 'PACKAGE_NAME_REQUIRED');
    const vDays = parseInt(effValidityDays, 10);
    if (!Number.isInteger(vDays) || vDays <= 0) {
      throw createValidationError('validityDays must be a positive integer (> 0).', 'INVALID_VALIDITY_DAYS');
    }
    if (!Array.isArray(items) || items.length === 0) {
      throw createValidationError('At least one included service item is required for a package.', 'PACKAGE_ITEMS_REQUIRED');
    }

    // Validate item structure, uniqueness, and service IDs
    const seenServiceIds = new Set();
    const serviceIds = [];
    for (let idx = 0; idx < items.length; idx++) {
      const sId = items[idx]?.serviceId || items[idx]?.service_id || '';
      if (!sId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(sId))) {
        throw createValidationError(`Package item ${idx + 1} must reference a valid serviceId.`, 'INVALID_SERVICE_ID');
      }
      const key = String(sId).toLowerCase();
      if (seenServiceIds.has(key)) {
        throw createValidationError('Each service can only be added once per package. Adjust its quantity instead.', 'DUPLICATE_PACKAGE_SERVICE');
      }
      seenServiceIds.add(key);
      serviceIds.push(sId);
    }

    const svcRes = await runner.query(
      'SELECT id, name, category, service_category_id, is_active FROM public.services WHERE id = ANY($1::uuid[])',
      [serviceIds]
    );
    const svcMap = new Map(svcRes.rows.map((s) => {
      const canonicalCat = canonicalizeServiceCategory(s.category, s.service_category_id);
      return [String(s.id), { ...s, category: canonicalCat }];
    }));

    // Existing items on this package (to allow keeping a retired service when updating/retiring an existing package)
    let existingItemIds = new Set();
    if (id) {
      const exRes = await runner.query('SELECT service_id FROM public.package_items WHERE package_id = $1', [id]);
      existingItemIds = new Set(exRes.rows.map((r) => String(r.service_id)));
    }

    // Validate every service exists, is active (when newly attached or activating), and has valid category/frequency combo
    const validatedItems = [];
    for (let idx = 0; idx < items.length; idx++) {
      const rawItem = items[idx];
      const sId = String(rawItem.serviceId || rawItem.service_id);
      const svc = svcMap.get(sId);
      if (!svc) {
        throw createValidationError(`Package item ${idx + 1} references a service that does not exist.`, 'SERVICE_NOT_FOUND');
      }
      if (!ALLOWED_CATEGORIES.includes(svc.category)) {
        throw createValidationError(`Service '${svc.name}' has an unsupported category '${svc.category}'.`, 'INVALID_SERVICE_CATEGORY');
      }
      if (effStatus === 'active' && svc.is_active === false && !existingItemIds.has(sId)) {
        throw createValidationError(`Service '${svc.name}' is inactive/retired and cannot be added to an active package.`, 'INACTIVE_SERVICE_NOT_ALLOWED');
      }
      const rawQty = rawItem.quantity ?? 1;
      const qty = parseStrictInt(rawQty, `Item ${idx + 1} quantity`);
      if (qty < 1) {
        throw createValidationError(`Item ${idx + 1} quantity must be at least 1.`, 'INVALID_QUANTITY');
      }
      const isDcc = svc.category === 'dcc';
      const rawFreq = rawItem.frequency ? String(rawItem.frequency).trim().toLowerCase() : (isDcc ? 'daily' : 'one_time');
      if (isDcc && !DCC_ALLOWED_FREQUENCIES.includes(rawFreq)) {
        throw createValidationError(
          `Invalid frequency '${rawFreq}' for Daily Car Cleaning service '${svc.name}'. Allowed: ${DCC_ALLOWED_FREQUENCIES.join(', ')}.`,
          'INVALID_DCC_FREQUENCY'
        );
      }
      if (!isDcc && !NON_DCC_ALLOWED_FREQUENCIES.includes(rawFreq)) {
        throw createValidationError(
          `Invalid frequency '${rawFreq}' for non-DCC service '${svc.name}' (${svc.category}). DCC frequencies (daily/alternate) are only allowed for DCC services.`,
          'INVALID_NON_DCC_FREQUENCY'
        );
      }
      const rawDur = rawItem.durationMonths !== undefined ? rawItem.durationMonths : rawItem.duration_months;
      let dur = null;
      if (rawDur !== undefined && rawDur !== null && rawDur !== '') {
        dur = parseStrictInt(rawDur, `Item ${idx + 1} duration (months)`);
        if (dur <= 0) {
          throw createValidationError(`Item ${idx + 1} duration (months) must be a positive integer.`, 'INVALID_DURATION_MONTHS');
        }
      }
      validatedItems.push({
        serviceId: sId,
        serviceName: svc.name,
        category: svc.category,
        quantity: qty,
        frequency: rawFreq,
        durationMonths: dur,
      });
    }

    const hasCarService = validatedItems.some((i) => ['dcc', 'car_wash', 'detailing'].includes(i.category));

    // B2a Add-on Cap on package save (if bundled add-on count/items provided)
    const rawBundledAddons = Array.isArray(addons) ? addons : [];
    if (rawBundledAddons.length > 0) {
      const catalogueService = require('../../services/catalogueService');
      const washCount = catalogueService.resolveActualWashCount({ items: validatedItems });
      const totalAddonUnits = rawBundledAddons.reduce((acc, a) => acc + Math.max(1, parseInt(a.quantity || 1, 10)), 0);
      catalogueService.validateAddonCap({ totalAddonUnits, washCount });
    }

    const p5 = effPrice5 !== undefined && effPrice5 !== null && effPrice5 !== '' ? Number(effPrice5) : null;
    const p5p = effPrice5Plus !== undefined && effPrice5Plus !== null && effPrice5Plus !== '' ? Number(effPrice5Plus) : null;

    if (hasCarService && (p5 === null || p5p === null || !Number.isFinite(p5) || !Number.isFinite(p5p) || p5 < 0 || p5p < 0)) {
      throw createValidationError('Both 5-seater and 5+ seater prices are mandatory for packages containing car services.', 'CAR_PRICING_REQUIRED');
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
             status = $8::varchar,
             multi_asset_enabled = $9,
             max_eligible_assets = $10,
             daily_slot_count = $11,
             rotation_policy = $12,
             share_wash_credits = $13,
             archived_at = CASE WHEN $8::varchar = 'retired' THEN COALESCE(archived_at, CURRENT_TIMESTAMP) ELSE NULL END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [id, cleanName, description || null, vDays, p5, p5p, effIsActive, effStatus, effMultiAsset, effMaxAssets, effDailySlots, effRotation, effShareWash]
      );
      pkgRow = uRes.rows[0];
      if (!pkgRow) return null;
      await runner.query('DELETE FROM public.package_items WHERE package_id = $1', [pkgRow.id]);
    } else {
      const iRes = await runner.query(
        `INSERT INTO public.packages (
           name, description, validity_days, price_5_seater, price_5_plus_seater, is_active, status,
           multi_asset_enabled, max_eligible_assets, daily_slot_count, rotation_policy, share_wash_credits
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING *`,
        [cleanName, description || null, vDays, p5, p5p, effIsActive, effStatus, effMultiAsset, effMaxAssets, effDailySlots, effRotation, effShareWash]
      );
      pkgRow = iRes.rows[0];
    }

    for (const item of validatedItems) {
      await runner.query(
        `INSERT INTO public.package_items (package_id, service_id, quantity, frequency, duration_months)
         VALUES ($1, $2, $3, $4, $5)`,
        [pkgRow.id, item.serviceId, item.quantity, item.frequency, item.durationMonths]
      );
    }

    // B3: Keep public.package_versions synchronized with package_items & lifecycle status
    const verCheck = await runner.query(`SELECT to_regclass('public.package_versions') AS tbl`);
    if (verCheck.rows[0]?.tbl) {
      const nextVerRes = await runner.query(
        `SELECT COALESCE(MAX(version_number), 0)::int + 1 AS next_ver FROM public.package_versions WHERE package_id = $1`,
        [pkgRow.id]
      );
      const nextVer = nextVerRes.rows[0]?.next_ver || 1;
      const versionStatus = effStatus === 'active' ? 'published' : (effStatus === 'draft' ? 'draft' : 'retired');
      if (versionStatus === 'published') {
        await runner.query(
          `UPDATE public.package_versions SET status = 'retired' WHERE package_id = $1 AND status = 'published'`,
          [pkgRow.id]
        );
      }
      const includedJson = validatedItems.map((i) => ({
        serviceId: i.serviceId,
        serviceName: i.serviceName,
        category: i.category,
        quantity: i.quantity,
        frequency: i.frequency,
        durationMonths: i.durationMonths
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
          versionStatus,
          vDays,
          JSON.stringify(pricingJson),
          JSON.stringify(includedJson),
          versionStatus === 'published' ? new Date().toISOString() : null,
          versionStatus === 'published' ? 'catalog_save' : null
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
         status = 'retired',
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

async function saveSolarTier(input = {}, client = null) {
  const {
    id = null,
    tierName,
    tier_name,
    minPanels,
    min_panels,
    maxPanels,
    max_panels,
    perPanelRate,
    per_panel_rate,
    minBillingOnetime,
    min_billing_onetime,
    minBillingAmc,
    min_billing_amc,
    isActive,
    is_active,
  } = input;

  const effTierName = tierName !== undefined ? tierName : tier_name;
  const effMinPanels = minPanels !== undefined ? minPanels : min_panels;
  const effMaxPanels = maxPanels !== undefined ? maxPanels : max_panels;
  const effPerPanelRate = perPanelRate !== undefined ? perPanelRate : per_panel_rate;
  const effMinOnetime = minBillingOnetime !== undefined ? minBillingOnetime : (min_billing_onetime !== undefined ? min_billing_onetime : 0);
  const effMinAmc = minBillingAmc !== undefined ? minBillingAmc : (min_billing_amc !== undefined ? min_billing_amc : 0);
  const effIsActive = isActive !== undefined ? Boolean(isActive) : (is_active !== undefined ? Boolean(is_active) : true);

  const runner = client || db;
  const cleanName = String(effTierName || '').trim();
  if (!cleanName) throw createValidationError('Tier name is required.', 'TIER_NAME_REQUIRED');

  const minP = parseStrictInt(effMinPanels, 'Min panels');
  if (minP < 1) throw createValidationError('Min panels must be >= 1.', 'INVALID_MIN_PANELS');
  const maxP = effMaxPanels !== undefined && effMaxPanels !== null && effMaxPanels !== ''
    ? parseStrictInt(effMaxPanels, 'Max panels')
    : null;
  if (maxP !== null && maxP < minP) {
    throw createValidationError('Max panels must be >= Min panels.', 'INVALID_MAX_PANELS');
  }
  const rate = Number(effPerPanelRate);
  if (!Number.isFinite(rate) || rate < 0) {
    throw createValidationError('Per panel rate must be >= 0.', 'INVALID_PANEL_RATE');
  }
  const minOne = Number(effMinOnetime || 0);
  const minAmc = Number(effMinAmc || 0);
  if (!Number.isFinite(minOne) || minOne < 0 || !Number.isFinite(minAmc) || minAmc < 0) {
    throw createValidationError('Minimum billing amounts must be >= 0.', 'INVALID_MIN_BILLING');
  }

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
      [id, cleanName, minP, maxP, rate, minOne, minAmc, effIsActive]
    );
    return normalizeSolarTierRow(res.rows[0] || null);
  }

  const res = await runner.query(
    `INSERT INTO public.solar_pricing_tiers (
       tier_name, min_panels, max_panels, per_panel_rate, min_billing_onetime, min_billing_amc, is_active
     ) VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [cleanName, minP, maxP, rate, minOne, minAmc, effIsActive]
  );
  return normalizeSolarTierRow(res.rows[0]);
}

async function deleteSolarTier(id, client = null) {
  const runner = client || db;
  // F-07: Soft-retire instead of hard DELETE when referenced by historical quotes/tiers
  const soft = await runner.query(
    `UPDATE public.solar_pricing_tiers SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *`,
    [id]
  ).catch((err) => {
    if (err.code === '42703') return null; // schema lacks is_active column
    throw err;
  });
  if (soft && soft.rows) return soft.rows[0] || null;
  const err = new Error('Hard deletion of solar_pricing_tiers is disabled; retire via pricing versions instead.');
  err.statusCode = 409;
  err.code = 'SOFT_RETIRE_REQUIRED';
  throw err;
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

async function saveAddon(input = {}, client = null) {
  const {
    id = null,
    name,
    price = 0,
    defaultQuantity,
    default_quantity,
    isActive,
    is_active,
  } = input;

  const effDefaultQty = defaultQuantity !== undefined ? defaultQuantity : (default_quantity !== undefined ? default_quantity : 1);
  const effIsActive = isActive !== undefined ? Boolean(isActive) : (is_active !== undefined ? Boolean(is_active) : true);
  const effStatus = effIsActive ? 'active' : 'retired';

  const runner = client || db;
  const cleanName = String(name || '').trim();
  if (!cleanName) throw createValidationError('Addon name is required.', 'ADDON_NAME_REQUIRED');
  const numPrice = Number(price);
  if (!Number.isFinite(numPrice) || numPrice < 0) {
    throw createValidationError('Addon price must be >= 0.', 'INVALID_ADDON_PRICE');
  }
  const qty = parseStrictInt(effDefaultQty, 'Addon default quantity');
  if (qty < 1) {
    throw createValidationError('Addon default quantity must be >= 1.', 'INVALID_ADDON_QTY');
  }

  if (id) {
    const res = await runner.query(
      `UPDATE public.addons
       SET name = $2,
           price = $3,
           default_quantity = $4,
           is_active = $5,
           status = $6,
           archived_at = CASE WHEN $5::boolean THEN NULL ELSE COALESCE(archived_at, CURRENT_TIMESTAMP) END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [id, cleanName, numPrice, qty, effIsActive, effStatus]
    );
    return normalizeAddonRow(res.rows[0] || null);
  }

  const res = await runner.query(
    `INSERT INTO public.addons (name, price, default_quantity, is_active, status)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [cleanName, numPrice, qty, effIsActive, effStatus]
  );
  return normalizeAddonRow(res.rows[0]);
}

async function deleteAddon(id, client = null) {
  const runner = client || db;
  // Soft-retire & archive instead of hard DELETE to preserve historical references (GAP-006 / B3)
  const res = await runner.query(
    `UPDATE public.addons
     SET is_active = FALSE, status = 'retired', archived_at = COALESCE(archived_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP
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
  DCC_ALLOWED_FREQUENCIES,
  NON_DCC_ALLOWED_FREQUENCIES,
  PACKAGE_STATUSES,
  SERVICE_CATEGORY_METADATA,
  canonicalizeServiceCategory,
  findAllServices,
  findServiceById,
  saveService,
  validateServiceOperationalSettings,
  deleteService,
  hydratePackages,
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
