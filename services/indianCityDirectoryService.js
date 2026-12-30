'use strict';

const { INDIAN_CITIES } = require('../data/indianCities');

const CITY_BY_ID = new Map(INDIAN_CITIES.map((c) => [c.cityId, c]));

function normalizeQuery(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Bounded Levenshtein distance (early exit if > maxDist).
 */
function editDistance(a, b, maxDist = 2) {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (la === 0) return lb;
  if (lb === 0) return la;

  let prev = Array.from({ length: lb + 1 }, (_, i) => i);
  for (let i = 1; i <= la; i++) {
    const curr = [i];
    let rowMin = i;
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr.push(val);
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    prev = curr;
  }
  return prev[lb];
}

/**
 * Score a city against a normalized query string.
 * Lower score is better; null means no match.
 */
function scoreCity(city, qNorm) {
  const nameNorm = normalizeQuery(city.name);
  const stateNorm = normalizeQuery(city.state);
  const aliasesNorm = city.aliases.map(normalizeQuery);

  // Exact matches
  if (nameNorm === qNorm) return 0 + city.tier * 0.1;
  if (aliasesNorm.includes(qNorm)) return 1 + city.tier * 0.1;

  // Prefix matches
  if (nameNorm.startsWith(qNorm)) return 10 + city.tier * 0.5 + (nameNorm.length - qNorm.length) * 0.05;
  for (const a of aliasesNorm) {
    if (a.startsWith(qNorm)) return 14 + city.tier * 0.5 + (a.length - qNorm.length) * 0.05;
  }

  // Word-boundary prefix match (e.g. "nagar", "daman", "deva")
  const nameWords = nameNorm.split(' ');
  if (nameWords.some((w) => w.startsWith(qNorm))) return 22 + city.tier * 0.5;

  // Substring match
  if (nameNorm.includes(qNorm)) return 30 + city.tier * 0.5;
  if (aliasesNorm.some((a) => a.includes(qNorm))) return 34 + city.tier * 0.5;

  // Typo tolerance (for queries >= 4 chars)
  if (qNorm.length >= 4) {
    const maxDist = qNorm.length >= 7 ? 2 : 1;
    const distName = editDistance(qNorm, nameNorm, maxDist);
    if (distName <= maxDist) return 40 + distName * 10 + city.tier * 0.5;

    for (const a of aliasesNorm) {
      if (a.length < 4) continue;
      const distAlias = editDistance(qNorm, a, maxDist);
      if (distAlias <= maxDist) return 45 + distAlias * 10 + city.tier * 0.5;
    }

    // Prefix typo tolerance (e.g. "Varnas" vs "Varanasi")
    if (nameNorm.length >= qNorm.length) {
      const prefixDist = editDistance(qNorm, nameNorm.slice(0, qNorm.length), 1);
      if (prefixDist <= 1) return 52 + city.tier * 0.5;
    }
  }

  // State substring match as lowest priority
  if (qNorm.length >= 4 && stateNorm.startsWith(qNorm)) {
    return 70 + city.tier * 0.5;
  }

  return null;
}

function getCityById(cityId) {
  if (!cityId) return null;
  return CITY_BY_ID.get(String(cityId).trim()) || null;
}

/**
 * Find the best canonical city matching a raw city string (e.g., from reverse geocoding).
 */
function resolveCityByName(rawName, rawState = '') {
  const qNorm = normalizeQuery(rawName);
  if (!qNorm || qNorm.length < 2) return null;
  const sNorm = normalizeQuery(rawState);

  let candidates = INDIAN_CITIES.filter((c) => {
    const nameNorm = normalizeQuery(c.name);
    if (nameNorm === qNorm) return true;
    return c.aliases.map(normalizeQuery).includes(qNorm);
  });

  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1 && sNorm) {
    const stateMatch = candidates.find((c) => normalizeQuery(c.state) === sNorm || normalizeQuery(c.state).includes(sNorm));
    if (stateMatch) return stateMatch;
    return candidates[0];
  }
  const ranked = searchCities(rawName, { limit: 1, minLength: 3 });
  return ranked.length > 0 ? getCityById(ranked[0].cityId) : null;
}

function searchCities(rawQuery, { limit = 8, minLength = 3 } = {}) {
  const qNorm = normalizeQuery(rawQuery);
  if (!qNorm || qNorm.length < minLength) return [];
  const safeLimit = Math.max(1, Math.min(20, Number(limit) || 8));

  const matches = [];
  for (const city of INDIAN_CITIES) {
    const score = scoreCity(city, qNorm);
    if (score !== null) {
      matches.push({ city, score });
    }
  }

  matches.sort((a, b) => a.score - b.score || a.city.name.localeCompare(b.city.name));
  return matches.slice(0, safeLimit).map(({ city }) => ({
    cityId: city.cityId,
    name: city.name,
    state: city.state,
    stateCode: city.stateCode,
    displayLabel: city.displayLabel,
    lat: city.lat,
    lng: city.lng,
  }));
}

module.exports = {
  INDIAN_CITIES,
  getCityById,
  resolveCityByName,
  searchCities,
};
