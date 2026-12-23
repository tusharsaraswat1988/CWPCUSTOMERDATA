/**
 * Canonical Versioned Catalogue Service (Phase 3 — Objectives A, C, D)
 *
 * Manages immutable versioned Services, Packages, and Add-ons with:
 * - City/zone & vehicle-segment/asset-type scoping (Noida vs Varanasi isolation)
 * - Draft -> Published (immutable) -> Retired lifecycle
 * - Effective date validation & overlap prevention
 */
const crypto = require('crypto');

const SERVICE_CATEGORIES = Object.freeze([
  'Daily Car Cleaning',
  'Car Washing',
  'Car Detailing',
  'Solar Panel Cleaning',
  'Solar AMC'
]);

const SERVICE_MODELS = Object.freeze([
  'recurring',
  'one_time',
  'visit_credit',
  'site_quantity',
  'flexible_custom'
]);

const VERSION_STATUSES = Object.freeze(['draft', 'published', 'retired']);

function createCatalogueError(message, statusCode = 400, code = 'CATALOGUE_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function validateEffectiveDates(effectiveFrom, effectiveTo) {
  if (effectiveFrom && effectiveTo) {
    const fromMs = new Date(effectiveFrom).getTime();
    const toMs = new Date(effectiveTo).getTime();
    if (Number.isNaN(fromMs) || Number.isNaN(toMs)) {
      throw createCatalogueError('Invalid effective date format', 400, 'INVALID_EFFECTIVE_DATE');
    }
    if (toMs < fromMs) {
      throw createCatalogueError('effectiveTo must be greater than or equal to effectiveFrom', 400, 'INVALID_DATE_RANGE');
    }
  }
}

function isWithinEffectiveWindow(version, atDate = new Date()) {
  const nowMs = new Date(atDate).getTime();
  if (version.effectiveFrom && nowMs < new Date(version.effectiveFrom).getTime()) return false;
  if (version.effectiveTo && nowMs > new Date(version.effectiveTo).getTime()) return false;
  return true;
}

function isAvailableInLocation(item, { cityId = null, zoneId = null } = {}) {
  if (!item) return false;
  if (item.allCities === false || (Array.isArray(item.cityIds) && item.cityIds.length > 0)) {
    if (!cityId) return false;
    const allowedCities = new Set((item.cityIds || []).map(String));
    if (!allowedCities.has(String(cityId))) return false;
  }
  if (Array.isArray(item.zoneIds) && item.zoneIds.length > 0) {
    if (!zoneId) return false;
    const allowedZones = new Set(item.zoneIds.map(String));
    if (!allowedZones.has(String(zoneId))) return false;
  }
  return true;
}

function datesOverlap(aFrom, aTo, bFrom, bTo) {
  const startA = aFrom ? new Date(aFrom).getTime() : -Infinity;
  const endA = aTo ? new Date(aTo).getTime() : Infinity;
  const startB = bFrom ? new Date(bFrom).getTime() : -Infinity;
  const endB = bTo ? new Date(bTo).getTime() : Infinity;
  return startA <= endB && startB <= endA;
}

function createInMemoryCatalogueStore() {
  const services = new Map();
  const serviceVersions = new Map();
  const packages = new Map();
  const packageVersions = new Map();
  const addons = new Map();
  const addonVersions = new Map();
  return { services, serviceVersions, packages, packageVersions, addons, addonVersions };
}

function createCatalogueEngine(store = createInMemoryCatalogueStore()) {
  function createVersionedEntity(entityMap, versionMap, {
    code,
    name,
    category = null,
    serviceModel = 'one_time',
    assetType = 'vehicle',
    cityIds = [],
    zoneIds = [],
    allCities = false,
    effectiveFrom = null,
    effectiveTo = null,
    pricing = {},
    includedServices = [],
    applicableServiceCodes = [],
    applicablePackageCodes = [],
    minQty = 1,
    maxQty = 10,
    validityDays = 30,
    taxDisplayMode = 'exclusive',
    solarSlabs = null,
    config = {},
    actor = 'admin'
  }) {
    if (!code || !name) {
      throw createCatalogueError('code and name are required', 400, 'CODE_AND_NAME_REQUIRED');
    }
    validateEffectiveDates(effectiveFrom, effectiveTo);

    const normalizedCode = String(code).trim().toUpperCase();
    let entity = entityMap.get(normalizedCode);
    if (!entity) {
      entity = {
        id: crypto.randomUUID(),
        code: normalizedCode,
        name: String(name).trim(),
        category,
        serviceModel,
        assetType,
        isActive: true,
        createdAt: new Date().toISOString()
      };
      entityMap.set(normalizedCode, entity);
    }

    const existingVersions = Array.from(versionMap.values()).filter((v) => v.entityCode === normalizedCode);
    const nextVersionNumber = existingVersions.reduce((max, v) => Math.max(max, v.versionNumber), 0) + 1;

    const version = {
      id: crypto.randomUUID(),
      entityId: entity.id,
      entityCode: normalizedCode,
      name: String(name).trim(),
      category,
      serviceModel,
      assetType,
      versionNumber: nextVersionNumber,
      status: 'draft',
      allCities: !!allCities,
      cityIds: Array.isArray(cityIds) ? cityIds.map(String) : [],
      zoneIds: Array.isArray(zoneIds) ? zoneIds.map(String) : [],
      effectiveFrom,
      effectiveTo,
      pricing: JSON.parse(JSON.stringify(pricing || {})),
      includedServices: JSON.parse(JSON.stringify(includedServices || [])),
      applicableServiceCodes: Array.isArray(applicableServiceCodes) ? applicableServiceCodes.map((c) => String(c).toUpperCase()) : [],
      applicablePackageCodes: Array.isArray(applicablePackageCodes) ? applicablePackageCodes.map((c) => String(c).toUpperCase()) : [],
      minQty: Number(minQty) || 1,
      maxQty: Number(maxQty) || 10,
      validityDays: Number(validityDays) || 30,
      taxDisplayMode: taxDisplayMode === 'inclusive' ? 'inclusive' : 'exclusive',
      solarSlabs: Array.isArray(solarSlabs) ? JSON.parse(JSON.stringify(solarSlabs)) : null,
      config: JSON.parse(JSON.stringify(config || {})),
      createdBy: actor,
      createdAt: new Date().toISOString(),
      publishedAt: null,
      publishedBy: null,
      retiredAt: null
    };

    versionMap.set(version.id, version);
    return version;
  }

  function updateDraftVersion(versionMap, versionId, patch = {}) {
    const version = versionMap.get(versionId);
    if (!version) {
      throw createCatalogueError('Catalogue version not found', 404, 'VERSION_NOT_FOUND');
    }
    if (version.status !== 'draft') {
      throw createCatalogueError(
        `Published or retired version v${version.versionNumber} is immutable; create a new version instead`,
        409,
        'IMMUTABLE_VERSION'
      );
    }
    const nextFrom = patch.effectiveFrom !== undefined ? patch.effectiveFrom : version.effectiveFrom;
    const nextTo = patch.effectiveTo !== undefined ? patch.effectiveTo : version.effectiveTo;
    validateEffectiveDates(nextFrom, nextTo);

    if (patch.name !== undefined) version.name = String(patch.name).trim();
    if (patch.allCities !== undefined) version.allCities = !!patch.allCities;
    if (patch.cityIds !== undefined) version.cityIds = patch.cityIds.map(String);
    if (patch.zoneIds !== undefined) version.zoneIds = patch.zoneIds.map(String);
    if (patch.effectiveFrom !== undefined) version.effectiveFrom = patch.effectiveFrom;
    if (patch.effectiveTo !== undefined) version.effectiveTo = patch.effectiveTo;
    if (patch.pricing !== undefined) version.pricing = JSON.parse(JSON.stringify(patch.pricing));
    if (patch.includedServices !== undefined) version.includedServices = JSON.parse(JSON.stringify(patch.includedServices));
    if (patch.validityDays !== undefined) version.validityDays = Number(patch.validityDays);
    if (patch.config !== undefined) version.config = JSON.parse(JSON.stringify(patch.config));
    return version;
  }

  function publishVersion(versionMap, versionId, { actor = 'admin', supersedeOverlapping = false } = {}) {
    const version = versionMap.get(versionId);
    if (!version) {
      throw createCatalogueError('Catalogue version not found', 404, 'VERSION_NOT_FOUND');
    }
    if (version.status === 'retired') {
      throw createCatalogueError('Cannot publish a retired version', 409, 'VERSION_RETIRED');
    }
    if (version.status === 'published') {
      return version;
    }

    const activeSiblings = Array.from(versionMap.values()).filter(
      (v) => v.entityCode === version.entityCode && v.id !== version.id && v.status === 'published'
    );

    for (const sib of activeSiblings) {
      const sameScope = version.allCities || sib.allCities ||
        version.cityIds.some((c) => sib.cityIds.includes(c));
      if (sameScope && datesOverlap(version.effectiveFrom, version.effectiveTo, sib.effectiveFrom, sib.effectiveTo)) {
        if (!supersedeOverlapping) {
          throw createCatalogueError(
            `Overlapping active version v${sib.versionNumber} exists for ${version.entityCode}`,
            409,
            'OVERLAPPING_ACTIVE_VERSION'
          );
        }
        sib.status = 'retired';
        sib.retiredAt = new Date().toISOString();
      }
    }

    version.status = 'published';
    version.publishedAt = new Date().toISOString();
    version.publishedBy = actor;
    return version;
  }

  function retireVersion(versionMap, versionId) {
    const version = versionMap.get(versionId);
    if (!version) {
      throw createCatalogueError('Catalogue version not found', 404, 'VERSION_NOT_FOUND');
    }
    version.status = 'retired';
    version.retiredAt = new Date().toISOString();
    return version;
  }

  function listPublished(versionMap, { cityId = null, zoneId = null, assetType = null, atDate = new Date() } = {}) {
    return Array.from(versionMap.values()).filter((v) => {
      if (v.status !== 'published') return false;
      if (!isWithinEffectiveWindow(v, atDate)) return false;
      if (cityId && !isAvailableInLocation(v, { cityId, zoneId })) return false;
      if (assetType && v.assetType && v.assetType !== assetType) return false;
      return true;
    });
  }

  return {
    store,
    createServiceDraft: (data) => createVersionedEntity(store.services, store.serviceVersions, data),
    updateServiceDraft: (id, patch) => updateDraftVersion(store.serviceVersions, id, patch),
    publishServiceVersion: (id, opts) => publishVersion(store.serviceVersions, id, opts),
    retireServiceVersion: (id) => retireVersion(store.serviceVersions, id),
    listPublishedServices: (q) => listPublished(store.serviceVersions, q),

    createPackageDraft: (data) => createVersionedEntity(store.packages, store.packageVersions, data),
    updatePackageDraft: (id, patch) => updateDraftVersion(store.packageVersions, id, patch),
    publishPackageVersion: (id, opts) => publishVersion(store.packageVersions, id, opts),
    retirePackageVersion: (id) => retireVersion(store.packageVersions, id),
    listPublishedPackages: (q) => listPublished(store.packageVersions, q),

    createAddonDraft: (data) => createVersionedEntity(store.addons, store.addonVersions, data),
    updateAddonDraft: (id, patch) => updateDraftVersion(store.addonVersions, id, patch),
    publishAddonVersion: (id, opts) => publishVersion(store.addonVersions, id, opts),
    retireAddonVersion: (id) => retireVersion(store.addonVersions, id),
    listPublishedAddons: (q) => listPublished(store.addonVersions, q)
  };
}

const SOLAR_PLAN_TYPES = Object.freeze(['one_time', '6_month', '12_month', 'custom']);
const SOLAR_PRICING_MODELS = Object.freeze(['discount_from_onetime', 'annual_panel', 'per_visit_panel', 'negotiated_fixed']);
const SOLAR_SLAB_CALCULATION_METHODS = Object.freeze(['single_slab', 'progressive']);
const DEFAULT_SOLAR_AMC_DISCOUNT_PCT = Object.freeze({ one_time: 0, '6_month': 7.5, '12_month': 15, custom: 0 });

function validateSolarPackageConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw createCatalogueError('Solar package config_json must be an object', 400, 'INVALID_SOLAR_PLAN_CONFIG');
  }
  const planType = config.plan_type || config.planType;
  if (!SOLAR_PLAN_TYPES.includes(planType)) {
    throw createCatalogueError(
      `Invalid solar plan_type '${planType}'. Must be one of: ${SOLAR_PLAN_TYPES.join(', ')}`,
      400,
      'INVALID_SOLAR_PLAN_CONFIG'
    );
  }
  const pricingModel = config.pricing_model || config.pricingModel || 'per_visit_panel';
  if (!SOLAR_PRICING_MODELS.includes(pricingModel)) {
    throw createCatalogueError(
      `Invalid solar pricing_model '${pricingModel}'. Must be one of: ${SOLAR_PRICING_MODELS.join(', ')}`,
      400,
      'INVALID_SOLAR_PLAN_CONFIG'
    );
  }
  const slabMethod = config.slab_calculation_method || config.slabCalculationMethod || 'single_slab';
  if (!SOLAR_SLAB_CALCULATION_METHODS.includes(slabMethod)) {
    throw createCatalogueError(
      `Invalid slab_calculation_method '${slabMethod}'. Must be one of: ${SOLAR_SLAB_CALCULATION_METHODS.join(', ')}`,
      400,
      'INVALID_SOLAR_PLAN_CONFIG'
    );
  }
  const visitsCount = Number(config.visits_count ?? config.visitsCount);
  if (!Number.isInteger(visitsCount) || visitsCount <= 0) {
    throw createCatalogueError('Solar config_json.visits_count must be a positive integer', 400, 'INVALID_SOLAR_PLAN_CONFIG');
  }
  const validityDays = Number(config.validity_days ?? config.validityDays);
  if (!Number.isInteger(validityDays) || validityDays <= 0) {
    throw createCatalogueError('Solar config_json.validity_days must be a positive integer', 400, 'INVALID_SOLAR_PLAN_CONFIG');
  }
  const scheduleCfg = config.schedule_config ?? config.scheduleConfig;
  if (!scheduleCfg || typeof scheduleCfg !== 'object' || Array.isArray(scheduleCfg)) {
    throw createCatalogueError('Solar config_json.schedule_config must be an object', 400, 'INVALID_SOLAR_PLAN_CONFIG');
  }
  const minVisitCharge = Number(config.min_visit_charge ?? config.minVisitCharge ?? 0);
  if (!Number.isFinite(minVisitCharge) || minVisitCharge < 0) {
    throw createCatalogueError('Solar config_json.min_visit_charge must be a non-negative number', 400, 'INVALID_SOLAR_PLAN_CONFIG');
  }
  const minAnnualChargeRaw = config.min_annual_charge ?? config.minAnnualCharge;
  let minAnnualCharge = null;
  if (minAnnualChargeRaw !== undefined && minAnnualChargeRaw !== null && minAnnualChargeRaw !== '') {
    minAnnualCharge = Number(minAnnualChargeRaw);
    if (!Number.isFinite(minAnnualCharge) || minAnnualCharge < 0) {
      throw createCatalogueError('Solar config_json.min_annual_charge must be a non-negative number', 400, 'INVALID_SOLAR_PLAN_CONFIG');
    }
  }
  const cityMinBilling = config.city_min_billing || config.cityMinBilling || null;
  const buMinBilling = config.bu_min_billing || config.buMinBilling || null;
  const allowCustomVisitCount = Boolean(config.allow_custom_visit_count ?? config.allowCustomVisitCount ?? false);
  const amcDiscountRaw = config.amc_discount_pct ?? config.amcDiscountPct;
  const amcDiscountPct = amcDiscountRaw !== undefined && amcDiscountRaw !== null && amcDiscountRaw !== ''
    ? Number(amcDiscountRaw)
    : (DEFAULT_SOLAR_AMC_DISCOUNT_PCT[planType] ?? 0);
  if (!Number.isFinite(amcDiscountPct) || amcDiscountPct < 0 || amcDiscountPct > 100) {
    throw createCatalogueError('Solar config_json.amc_discount_pct must be between 0 and 100', 400, 'INVALID_SOLAR_PLAN_CONFIG');
  }
  const minBillingScope = config.min_billing_scope === 'per_contract' ? 'per_contract' : 'per_visit';

  return {
    plan_type: planType,
    pricing_model: pricingModel,
    slab_calculation_method: slabMethod,
    visits_count: visitsCount,
    validity_days: validityDays,
    schedule_config: scheduleCfg,
    min_visit_charge: minVisitCharge,
    min_billing_scope: minBillingScope,
    amc_discount_pct: amcDiscountPct,
    ...(minAnnualCharge !== null ? { min_annual_charge: minAnnualCharge } : {}),
    ...(cityMinBilling && typeof cityMinBilling === 'object' ? { city_min_billing: cityMinBilling } : {}),
    ...(buMinBilling && typeof buMinBilling === 'object' ? { bu_min_billing: buMinBilling } : {}),
    allow_custom_visit_count: allowCustomVisitCount,
  };
}

function validateSolarPlanSlabs(slabs) {
  if (!Array.isArray(slabs) || slabs.length === 0) {
    throw createCatalogueError('At least one solar panel slab is required', 400, 'INVALID_SOLAR_SLABS');
  }
  const sorted = slabs
    .map((s) => ({
      slab_label: String(s.slab_label || s.slabLabel || '').trim() || null,
      min_panels: Number(s.min_panels ?? s.minPanels),
      max_panels: (s.max_panels === null || s.max_panels === undefined || s.max_panels === '') &&
                  (s.maxPanels === null || s.maxPanels === undefined || s.maxPanels === '')
        ? null
        : Number(s.max_panels ?? s.maxPanels),
      per_panel_rate: (s.per_panel_rate === null || s.per_panel_rate === undefined || s.per_panel_rate === '') &&
                      (s.perPanelRate === null || s.perPanelRate === undefined || s.perPanelRate === '')
        ? null
        : Number(s.per_panel_rate ?? s.perPanelRate),
      requires_negotiated_quote: Boolean(s.requires_negotiated_quote ?? s.requiresNegotiatedQuote),
    }))
    .sort((a, b) => a.min_panels - b.min_panels);

  if (!Number.isInteger(sorted[0].min_panels) || sorted[0].min_panels !== 1) {
    throw createCatalogueError('Solar slabs must start at min_panels = 1 with no leading gap', 400, 'INVALID_SOLAR_SLABS');
  }

  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    if (!Number.isInteger(cur.min_panels) || cur.min_panels < 1) {
      throw createCatalogueError(`Slab ${i + 1}: min_panels must be an integer >= 1`, 400, 'INVALID_SOLAR_SLABS');
    }
    if (cur.max_panels !== null) {
      if (!Number.isInteger(cur.max_panels) || cur.max_panels < cur.min_panels) {
        throw createCatalogueError(`Slab ${i + 1}: max_panels must be >= min_panels`, 400, 'INVALID_SOLAR_SLABS');
      }
    } else if (i !== sorted.length - 1) {
      throw createCatalogueError('Only the final solar slab may have max_panels = null (unbounded)', 400, 'INVALID_SOLAR_SLABS');
    }
    if (!cur.requires_negotiated_quote) {
      if (cur.per_panel_rate === null || !Number.isFinite(cur.per_panel_rate) || cur.per_panel_rate < 0) {
        throw createCatalogueError(`Slab ${i + 1}: per_panel_rate must be >= 0 unless requires_negotiated_quote is true`, 400, 'INVALID_SOLAR_SLABS');
      }
    }
    if (i > 0) {
      const prev = sorted[i - 1];
      if (cur.min_panels <= prev.max_panels) {
        throw createCatalogueError(
          `Solar slabs overlap: slab ${i} ends at ${prev.max_panels}, slab ${i + 1} starts at ${cur.min_panels}`,
          400,
          'INVALID_SOLAR_SLABS'
        );
      }
      if (cur.min_panels !== prev.max_panels + 1) {
        throw createCatalogueError(
          `Solar slab gap detected between ${prev.max_panels} and ${cur.min_panels}`,
          400,
          'INVALID_SOLAR_SLABS'
        );
      }
    }
  }
  return sorted;
}

function resolveActualWashCount({ items = [], serviceCategory = null } = {}) {
  if (Array.isArray(items) && items.length > 0) {
    let washes = 0;
    let hasCarOrDcc = false;
    for (const it of items) {
      const cat = String(it.service_category || it.category || '').toLowerCase();
      if (cat === 'dcc' || cat === 'car_wash' || cat === 'detailing') hasCarOrDcc = true;
      // DCC daily cleans do NOT count as washes
      if (cat === 'car_wash') {
        washes += Math.max(1, parseInt(it.quantity || 1, 10));
      }
    }
    return hasCarOrDcc ? washes : null;
  }
  const cat = String(serviceCategory || '').toLowerCase();
  if (cat === 'car_wash') return 1;
  if (cat === 'dcc') return 0;
  return null;
}

function validateAddonCap({ totalAddonUnits = 0, washCount = null } = {}) {
  if (washCount === null || washCount === undefined) return true;
  const units = Number(totalAddonUnits || 0);
  const maxWashes = Number(washCount || 0);
  if (units > maxWashes) {
    throw createCatalogueError(
      `Total add-on units (${units}) cannot exceed actual wash count (${maxWashes}). DCC daily cleans do not count as washes.`,
      400,
      'ADDON_CAP_EXCEEDED'
    );
  }
  return true;
}

module.exports = {
  SERVICE_CATEGORIES,
  SERVICE_MODELS,
  VERSION_STATUSES,
  SOLAR_PLAN_TYPES,
  SOLAR_PRICING_MODELS,
  SOLAR_SLAB_CALCULATION_METHODS,
  createCatalogueError,
  validateEffectiveDates,
  isWithinEffectiveWindow,
  isAvailableInLocation,
  validateSolarPackageConfig,
  validateSolarPlanSlabs,
  resolveActualWashCount,
  validateAddonCap,
  createInMemoryCatalogueStore,
  createCatalogueEngine
};
