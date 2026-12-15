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

module.exports = {
  SERVICE_CATEGORIES,
  SERVICE_MODELS,
  VERSION_STATUSES,
  createCatalogueError,
  validateEffectiveDates,
  isWithinEffectiveWindow,
  isAvailableInLocation,
  createInMemoryCatalogueStore,
  createCatalogueEngine
};
