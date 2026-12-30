'use strict';

/**
 * Configurable City-wise & Service-Category-wise Operational Coverage Service.
 *
 * Separates the Indian city directory from CWP's operational service coverage.
 * Backed by existing public.app_settings under key `public_service_coverage_v1`.
 */

const settingsRepo = require('../db/repositories/settingsRepo');
const { getCityById } = require('./indianCityDirectoryService');

const COVERAGE_SETTINGS_KEY = 'public_service_coverage_v1';

const DEFAULT_COVERAGE_CONFIG = Object.freeze({
  version: 1,
  defaultCityId: 'in-up-varanasi',
  cities: Object.freeze({
    'in-up-varanasi': Object.freeze({
      cityId: 'in-up-varanasi',
      cityName: 'Varanasi',
      stateName: 'Uttar Pradesh',
      car: true,
      solar: true,
    }),
  }),
});

function sanitizeCoverageConfig(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      version: DEFAULT_COVERAGE_CONFIG.version,
      defaultCityId: DEFAULT_COVERAGE_CONFIG.defaultCityId,
      cities: {
        'in-up-varanasi': { ...DEFAULT_COVERAGE_CONFIG.cities['in-up-varanasi'] },
      },
    };
  }
  const cities = {};
  const rawCities = raw.cities && typeof raw.cities === 'object' ? raw.cities : {};
  for (const [key, entry] of Object.entries(rawCities)) {
    const city = getCityById(key) || getCityById(entry?.cityId);
    if (!city) continue;
    cities[city.cityId] = {
      cityId: city.cityId,
      cityName: city.name,
      stateName: city.state,
      car: Boolean(entry?.car),
      solar: Boolean(entry?.solar),
    };
  }
  const defaultCityId = raw.defaultCityId && getCityById(raw.defaultCityId)
    ? String(raw.defaultCityId)
    : DEFAULT_COVERAGE_CONFIG.defaultCityId;
  return {
    version: Math.max(1, Number(raw.version) || 1),
    defaultCityId,
    cities,
  };
}

async function getCoverageConfig(repo = settingsRepo) {
  try {
    const stored = await repo.getAppSetting(COVERAGE_SETTINGS_KEY, null);
    if (stored && typeof stored === 'object' && stored.cities) {
      return sanitizeCoverageConfig(stored);
    }
  } catch (_) {
    // Fall back to safe default when DB setting is missing/unreachable
  }
  return sanitizeCoverageConfig(null);
}

async function updateCoverageConfig(updates = {}, actor = 'admin', repo = settingsRepo) {
  const current = await getCoverageConfig(repo);
  const nextCities = { ...current.cities };

  if (updates.cities && typeof updates.cities === 'object') {
    for (const [cityId, entry] of Object.entries(updates.cities)) {
      const city = getCityById(cityId);
      if (!city) {
        throw Object.assign(new Error(`Invalid city identifier: ${cityId}`), { statusCode: 400 });
      }
      const car = Boolean(entry?.car);
      const solar = Boolean(entry?.solar);
      if (!car && !solar) {
        delete nextCities[city.cityId];
      } else {
        nextCities[city.cityId] = {
          cityId: city.cityId,
          cityName: city.name,
          stateName: city.state,
          car,
          solar,
        };
      }
    }
  }

  let defaultCityId = current.defaultCityId;
  if (updates.defaultCityId !== undefined && updates.defaultCityId !== null && updates.defaultCityId !== '') {
    const defCity = getCityById(updates.defaultCityId);
    if (!defCity) {
      throw Object.assign(new Error(`Invalid default city identifier: ${updates.defaultCityId}`), { statusCode: 400 });
    }
    defaultCityId = defCity.cityId;
  }

  const nextValue = {
    version: (Number(current.version) || 1) + 1,
    defaultCityId,
    cities: nextCities,
    updatedAt: new Date().toISOString(),
    updatedBy: String(actor || 'admin'),
  };

  if (typeof repo.setAppSetting === 'function') {
    await repo.setAppSetting(COVERAGE_SETTINGS_KEY, nextValue, actor);
  } else {
    throw Object.assign(new Error('Settings persistence unavailable'), { statusCode: 503 });
  }
  return nextValue;
}

/**
 * Evaluate service coverage for a city + requested service choice.
 * Returns { status, car, solar, operational, cityId, cityName, stateName }.
 *
 * status:
 *   - 'unknown'             : no city provided
 *   - 'operational'         : requested service(s) are enabled in this city
 *   - 'partial'             : 'both' requested, only one of car/solar is enabled
 *   - 'expansion_interest'  : requested service(s) are not enabled in this city
 */
function evaluateCoverage(config, cityId, serviceChoice = 'car') {
  const safeCfg = config || DEFAULT_COVERAGE_CONFIG;
  if (!cityId) {
    return {
      status: 'unknown',
      operational: false,
      car: false,
      solar: false,
      cityId: null,
      cityName: null,
      stateName: null,
    };
  }
  const city = getCityById(cityId);
  if (!city) {
    return {
      status: 'unknown',
      operational: false,
      car: false,
      solar: false,
      cityId: null,
      cityName: null,
      stateName: null,
    };
  }
  const rule = safeCfg.cities?.[city.cityId] || { car: false, solar: false };
  const carOk = Boolean(rule.car);
  const solarOk = Boolean(rule.solar);
  const choice = String(serviceChoice || 'car').trim().toLowerCase();

  let status = 'expansion_interest';
  if (choice === 'car') {
    status = carOk ? 'operational' : 'expansion_interest';
  } else if (choice === 'solar') {
    status = solarOk ? 'operational' : 'expansion_interest';
  } else if (choice === 'both') {
    if (carOk && solarOk) status = 'operational';
    else if (carOk || solarOk) status = 'partial';
    else status = 'expansion_interest';
  }

  return {
    status,
    operational: status === 'operational',
    car: carOk,
    solar: solarOk,
    cityId: city.cityId,
    cityName: city.name,
    stateName: city.state,
  };
}

function getCityCoverageSummary(config, cityId) {
  const safeCfg = config || DEFAULT_COVERAGE_CONFIG;
  const rule = cityId && safeCfg.cities ? safeCfg.cities[cityId] : null;
  const car = Boolean(rule?.car);
  const solar = Boolean(rule?.solar);
  return {
    car,
    solar,
    anyOperational: car || solar,
  };
}

module.exports = {
  COVERAGE_SETTINGS_KEY,
  DEFAULT_COVERAGE_CONFIG,
  getCoverageConfig,
  updateCoverageConfig,
  evaluateCoverage,
  getCityCoverageSummary,
  sanitizeCoverageConfig,
};
