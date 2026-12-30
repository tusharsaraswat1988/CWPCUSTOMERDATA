'use strict';

const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const brandingService = require('../../services/appBrandingService');
const homepageConfigService = require('../../services/homepageConfigService');
const cityDirectory = require('../../services/indianCityDirectoryService');
const coverageService = require('../../services/publicCoverageService');
const enquirySecurity = require('../../services/publicEnquirySecurity');
const enquiryService = require('../../services/publicEnquiryService');
const { validatePublicLeadPayload } = require('../../utils/leadValidation');
const logger = require('../../lib/logger');
const requestContext = require('../../lib/requestContext');
const defaultRepos = require('../../db/repositories');

const MAX_PUBLIC_SUBMIT_BYTES = 32 * 1024; // 32 KB strict limit

function extractCityAndLocalityFromGeocode(result) {
  const comps = Array.isArray(result?.address_components) ? result.address_components : [];
  const getComp = (type) => {
    const c = comps.find((item) => Array.isArray(item.types) && item.types.includes(type));
    return c ? c.long_name : '';
  };
  const cityName = getComp('locality') || getComp('administrative_area_level_2') || '';
  const stateName = getComp('administrative_area_level_1') || '';
  const locality = getComp('sublocality_level_1') || getComp('sublocality') || getComp('neighborhood') || getComp('route') || '';
  const matchedCity = cityName ? cityDirectory.resolveCityByName(cityName, stateName) : null;
  return {
    formattedAddress: result?.formatted_address || '',
    latitude: result?.geometry?.location?.lat ?? null,
    longitude: result?.geometry?.location?.lng ?? null,
    locality: locality || '',
    detectedCityName: cityName || null,
    detectedStateName: stateName || null,
    matchedCity: matchedCity
      ? {
          cityId: matchedCity.cityId,
          name: matchedCity.name,
          state: matchedCity.state,
          displayLabel: matchedCity.displayLabel,
        }
      : null,
  };
}

async function handlePublicSubmit({ req, res, deps = {} }) {
  const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return sendError(res, 'Content-Type must be application/json.', 415, 'UNSUPPORTED_MEDIA_TYPE');
  }

  let body;
  try {
    body = await readJsonBody(req, MAX_PUBLIC_SUBMIT_BYTES);
  } catch (err) {
    if (err && (err.statusCode === 413 || /large|limit/i.test(String(err.message)))) {
      return sendError(res, 'Request payload is too large.', 413, 'PAYLOAD_TOO_LARGE');
    }
    return sendError(res, 'Invalid JSON payload.', 400, 'INVALID_JSON');
  }

  const clientIp = enquirySecurity.getClientIp(req);
  const validation = validatePublicLeadPayload(body);
  if (validation.botDetected) {
    logger.warn('public_enquiry_honeypot_triggered', { ipHash: enquirySecurity.sha256(clientIp).slice(0, 12) });
    return sendError(res, 'Unable to process enquiry.', 400, 'VALIDATION_ERROR');
  }
  if (!validation.valid) {
    return sendError(res, validation.error, 400, 'VALIDATION_ERROR', validation.errors);
  }

  // Rate limiting (IP per min/hour + normalized mobile per hour)
  const rl = await enquirySecurity.enforceSubmitRateLimits(clientIp, validation.data.phone, {
    repo: deps.authRateLimitsRepo,
  });
  if (!rl.allowed) {
    if (rl.retryAfterSec) res.setHeader('Retry-After', String(rl.retryAfterSec));
    logger.warn('public_enquiry_rate_limited', {
      scope: rl.scope,
      ipHash: enquirySecurity.sha256(clientIp).slice(0, 12),
    });
    return sendError(res, rl.error, 429, 'RATE_LIMITED');
  }

  // Anti-bot challenge verification (Turnstile in prod, signed expiring dev token in dev/test)
  const challengeToken = body.turnstileToken || body.challengeToken || req.headers?.['x-turnstile-token'] || '';
  const challenge = await enquirySecurity.verifyChallengeToken(challengeToken, clientIp, {
    repo: deps.authRateLimitsRepo,
    fetchImpl: deps.fetchImpl,
  });
  if (!challenge.ok) {
    return sendError(res, challenge.error, challenge.statusCode || 400, challenge.code || 'CAPTCHA_INVALID');
  }

  const homeCfg = await homepageConfigService.getHomepageConfig().catch(() => null);
  const rawWhatsapp = homeCfg?.contact?.whatsappUrl || '';
  const waMatch = String(rawWhatsapp).match(/(\d{10,15})/);
  const whatsappNumber = waMatch ? waMatch[1] : `91${(homeCfg?.contact?.phone || '7054007733').replace(/\D/g, '')}`;

  try {
    const enquiry = await enquiryService.submitPublicEnquiry(validation.data, {
      clientIp,
      userAgent: String(req.headers?.['user-agent'] || ''),
      requestId: requestContext.getRequestId() || null,
      whatsappNumber,
      database: deps.db,
    });
    res.setHeader('Cache-Control', 'no-store');
    return sendSuccess(res, { enquiry }, 201);
  } catch (err) {
    if (err && err.code === 'IDEMPOTENCY_CONFLICT') {
      return sendError(res, err.message, 409, 'IDEMPOTENCY_CONFLICT');
    }
    logger.error('public_enquiry_submit_error', { error: err?.message || 'db_error' });
    return sendError(res, 'We could not save your enquiry right now. Please try again.', 500, 'ENQUIRY_SAVE_FAILED');
  }
}

async function handlePublicEnquiryRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  const repos = deps.repos || defaultRepos;
  const clientIp = enquirySecurity.getClientIp(req);

  // 1. GET /api/v1/public-enquiry/config
  if (method === 'GET' && subPath === '/config') {
    const [branding, homeCfg, coverageCfg] = await Promise.all([
      brandingService.getPublic(deps.settingsRepo).catch(() => brandingService.publicConfig(null)),
      homepageConfigService.getHomepageConfig().catch(() => null),
      coverageService.getCoverageConfig(deps.settingsRepo),
    ]);
    const turnstile = enquirySecurity.getTurnstileConfig();
    const defaultCity = cityDirectory.getCityById(coverageCfg.defaultCityId);
    const defaultCoverage = coverageService.getCityCoverageSummary(coverageCfg, coverageCfg.defaultCityId);
    const gmapsKey = String(process.env.GOOGLE_MAPS_API_KEY || '').trim();

    res.setHeader('Cache-Control', 'no-store');
    return sendSuccess(res, {
      branding: {
        headerLogo: branding.headerLogo,
        darkLogo: branding.darkLogo,
        compactMark: branding.compactMark,
        appIcon: branding.appIcon,
      },
      contact: {
        phone: homeCfg?.contact?.phone || '7054007733',
        phoneDisplay: homeCfg?.contact?.phoneDisplay || '+91 7054007733',
        whatsappUrl: homeCfg?.contact?.whatsappUrl || 'https://wa.me/917054007733',
      },
      defaultCity: defaultCity
        ? {
            cityId: defaultCity.cityId,
            name: defaultCity.name,
            state: defaultCity.state,
            displayLabel: defaultCity.displayLabel,
            lat: defaultCity.lat,
            lng: defaultCity.lng,
            coverage: defaultCoverage,
          }
        : null,
      maps: {
        provider: gmapsKey ? 'google_maps' : 'manual',
        enabled: Boolean(gmapsKey),
        apiKey: gmapsKey || null,
      },
      security: {
        provider: turnstile.provider,
        turnstileSiteKey: turnstile.siteKey,
        challengeToken: !turnstile.configured && !turnstile.isProd && !turnstile.devBypassAllowed
          ? enquirySecurity.issueDevChallengeToken()
          : null,
        devBypass: turnstile.devBypassAllowed,
      },
    });
  }

  // 2. GET /api/v1/public-enquiry/cities?q=...
  if (method === 'GET' && subPath === '/cities') {
    const rl = await enquirySecurity.enforceReadRateLimit(clientIp, 'autocomplete', { repo: deps.authRateLimitsRepo });
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      return sendError(res, 'Too many search requests. Please wait a moment.', 429, 'RATE_LIMITED');
    }
    const q = String(query?.get('q') || '').trim();
    if (q.length < 3) {
      return sendSuccess(res, { cities: [], minLength: 3 });
    }
    const coverageCfg = await coverageService.getCoverageConfig(deps.settingsRepo);
    const matches = cityDirectory.searchCities(q, { limit: 8, minLength: 3 }).map((city) => ({
      ...city,
      coverage: coverageService.getCityCoverageSummary(coverageCfg, city.cityId),
    }));
    res.setHeader('Cache-Control', 'public, max-age=60');
    return sendSuccess(res, { cities: matches });
  }

  // 3. GET /api/v1/public-enquiry/localities?cityId=...&q=...
  if (method === 'GET' && subPath === '/localities') {
    const rl = await enquirySecurity.enforceReadRateLimit(clientIp, 'autocomplete', { repo: deps.authRateLimitsRepo });
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      return sendError(res, 'Too many search requests. Please wait a moment.', 429, 'RATE_LIMITED');
    }
    const cityId = String(query?.get('cityId') || '').trim();
    const q = String(query?.get('q') || '').trim();
    if (!cityId) {
      return sendSuccess(res, { localities: [], source: 'none' });
    }
    const coverageCfg = await coverageService.getCoverageConfig(deps.settingsRepo);
    // Only reuse CWP's existing active locality master for the primary operational city (defaultCityId / Varanasi)
    if (cityId !== coverageCfg.defaultCityId && cityId !== 'in-up-varanasi') {
      return sendSuccess(res, { localities: [], source: 'manual' });
    }
    try {
      const localities = await repos.serviceLocations.listLocalitySuggestions(q, { limit: 10 });
      const normalized = (Array.isArray(localities) ? localities : []).map((item) => {
        if (typeof item === 'string') {
          return { localityId: `loc:${item.toLowerCase().trim()}`, name: item.trim() };
        }
        const name = String(item.locality || item.name || '').trim();
        return {
          localityId: item.id || `loc:${name.toLowerCase()}`,
          name,
        };
      }).filter((l) => l.name);
      return sendSuccess(res, { localities: normalized, source: 'cwp_master' });
    } catch (_) {
      return sendSuccess(res, { localities: [], source: 'unavailable' });
    }
  }

  // 4. GET /api/v1/public-enquiry/geocode?q=...
  if (method === 'GET' && subPath === '/geocode') {
    const rl = await enquirySecurity.enforceReadRateLimit(clientIp, 'geocode', { repo: deps.authRateLimitsRepo });
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      return sendError(res, 'Too many map search requests. Please wait a moment.', 429, 'RATE_LIMITED');
    }
    const q = String(query?.get('q') || '').trim().slice(0, 200);
    const apiKey = String(process.env.GOOGLE_MAPS_API_KEY || '').trim();
    if (!apiKey || q.length < 3) {
      return sendSuccess(res, { enabled: Boolean(apiKey), results: [] });
    }
    try {
      const gRes = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&region=in&key=${encodeURIComponent(apiKey)}`
      );
      const data = await gRes.json();
      const results = Array.isArray(data?.results)
        ? data.results.slice(0, 5).map(extractCityAndLocalityFromGeocode).filter((r) => r.latitude !== null && r.longitude !== null)
        : [];
      return sendSuccess(res, { enabled: true, results });
    } catch (_) {
      return sendSuccess(res, { enabled: true, results: [], error: 'Address search unavailable.' });
    }
  }

  // 5. GET /api/v1/public-enquiry/reverse-geocode?lat=...&lng=...
  if (method === 'GET' && subPath === '/reverse-geocode') {
    const rl = await enquirySecurity.enforceReadRateLimit(clientIp, 'geocode', { repo: deps.authRateLimitsRepo });
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      return sendError(res, 'Too many location requests. Please wait a moment.', 429, 'RATE_LIMITED');
    }
    const lat = Number(query?.get('lat'));
    const lng = Number(query?.get('lng'));
    const apiKey = String(process.env.GOOGLE_MAPS_API_KEY || '').trim();
    if (!apiKey || !Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return sendSuccess(res, { enabled: Boolean(apiKey), result: null });
    }
    try {
      const gRes = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(`${lat},${lng}`)}&key=${encodeURIComponent(apiKey)}`
      );
      const data = await gRes.json();
      const first = Array.isArray(data?.results) && data.results[0] ? extractCityAndLocalityFromGeocode(data.results[0]) : null;
      return sendSuccess(res, { enabled: true, result: first });
    } catch (_) {
      return sendSuccess(res, { enabled: true, result: null, error: 'Reverse geocoding unavailable.' });
    }
  }

  // 6. POST /api/v1/public-enquiry/submit
  if (method === 'POST' && subPath === '/submit') {
    return handlePublicSubmit({ req, res, deps });
  }

  // 7. POST /api/v1/public-enquiry/whatsapp-click
  if (method === 'POST' && subPath === '/whatsapp-click') {
    const rl = await enquirySecurity.enforceReadRateLimit(clientIp, 'waclick', { repo: deps.authRateLimitsRepo });
    if (!rl.allowed) {
      return sendError(res, 'Too many requests.', 429, 'RATE_LIMITED');
    }
    let body = {};
    try {
      body = await readJsonBody(req, 4096);
    } catch {
      return sendError(res, 'Invalid JSON.', 400, 'INVALID_JSON');
    }
    const out = await enquiryService.recordWhatsappClick(body.enquiryRef, deps.db);
    return sendSuccess(res, { recorded: out.updated });
  }

  // 8. Admin Coverage Settings: GET / PUT /api/v1/public-enquiry/admin/coverage
  if (subPath === '/admin/coverage') {
    if (!authContext?.actor) {
      return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
    }
    const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
    if (authContext.actorType !== 'admin') {
      return sendError(res, 'Admin session required', 403, 'FORBIDDEN');
    }
    if (method === 'GET') {
      orgScopeService.assertPermission(scope, 'org.read');
      const cfg = await coverageService.getCoverageConfig(deps.settingsRepo);
      return sendSuccess(res, { coverage: cfg });
    }
    if (method === 'PUT') {
      if (!scope.isSuperadmin) {
        return sendError(res, 'Super Admin permission required to modify service coverage.', 403, 'FORBIDDEN');
      }
      const body = await readJsonBody(req, 64 * 1024);
      try {
        const updated = await coverageService.updateCoverageConfig(
          body,
          scope.username || authContext.actor.username || 'admin',
          deps.settingsRepo
        );
        return sendSuccess(res, { coverage: updated });
      } catch (err) {
        return sendError(res, err.message || 'Invalid coverage configuration.', err.statusCode || 400, 'INVALID_COVERAGE');
      }
    }
  }

  // 9. Admin Expansion Demand Summary: GET /api/v1/public-enquiry/admin/demand-summary
  if (method === 'GET' && subPath === '/admin/demand-summary') {
    if (!authContext?.actor) {
      return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
    }
    const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
    if (authContext.actorType !== 'admin') {
      return sendError(res, 'Admin session required', 403, 'FORBIDDEN');
    }
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    const summary = await enquiryService.getDemandSummary(
      {
        fromDate: query?.get('from') || null,
        toDate: query?.get('to') || null,
        coverageStatus: query?.get('coverageStatus') || null,
      },
      deps.db
    );
    return sendSuccess(res, summary);
  }

  return false;
}

module.exports = { handlePublicEnquiryRoute, handlePublicSubmit };
