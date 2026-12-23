/**
 * GSTIN Lookup & Customer Tax Registration Service (Billing v2.3 §§4–6)
 *
 * - Local 15-char format, Indian GST state code & mod-36 check-digit validation
 * - Provider-independent GstinProviderAdapter boundary (defaults to manual_fallback)
 * - Rate-limited lookup with 24h DB verification cache & forceRefresh guard
 * - Review-before-save (never silently overwrites customer master)
 * - Immutable gstin_verification_logs & audit_logs integration
 */
'use strict';

const defaultDb = require('../db');
const defaultRepos = require('../db/repositories');

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const MOD36_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GST_PORTAL_SEARCH_URL = 'https://services.gst.gov.in/services/searchtp';

const GST_STATE_CODES = Object.freeze({
  '01': 'Jammu & Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '25': 'Daman & Diu',
  '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Pre-2014)',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
  '99': 'Centre Jurisdiction',
});

function makeGstinError(message, statusCode = 400, code = 'GSTIN_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function computeGstinCheckChar(first14) {
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const val = MOD36_CHARSET.indexOf(first14[i]);
    if (val === -1) return null;
    const factor = i % 2 === 0 ? 1 : 2;
    const prod = val * factor;
    sum += Math.floor(prod / 36) + (prod % 36);
  }
  const checkVal = (36 - (sum % 36)) % 36;
  return MOD36_CHARSET[checkVal];
}

function validateGstinFormat(rawGstin) {
  const gstin = String(rawGstin || '').trim().toUpperCase();
  if (!GSTIN_REGEX.test(gstin)) {
    throw makeGstinError(
      'Invalid GSTIN format. Expected 15-character alphanumeric Indian GSTIN (e.g. 09AAACW1234F1Z5).',
      400,
      'INVALID_GSTIN_FORMAT'
    );
  }
  const stateCode = gstin.slice(0, 2);
  const stateName = GST_STATE_CODES[stateCode];
  if (!stateName) {
    throw makeGstinError(
      `Invalid GST state code '${stateCode}' in GSTIN.`,
      400,
      'INVALID_GSTIN_FORMAT'
    );
  }
  const expectedCheck = computeGstinCheckChar(gstin.slice(0, 14));
  if (expectedCheck !== gstin[14]) {
    throw makeGstinError(
      'Invalid GSTIN checksum (15th check digit mismatch).',
      400,
      'INVALID_GSTIN_FORMAT'
    );
  }
  return { gstin, stateCode, stateName };
}

/**
 * Default provider adapter when no paid GSP vendor is configured/authorized.
 * Never scrapes or bypasses CAPTCHAs; returns lookup_unavailable with official GST Portal fallback URL.
 */
function createManualFallbackProviderAdapter() {
  return {
    providerId: 'manual_portal',
    async lookupGstin(gstin) {
      return {
        normalizedStatus: 'lookup_unavailable',
        registrationStatusRaw: 'PROVIDER_NOT_CONFIGURED',
        legalName: null,
        tradeName: null,
        principalPlaceOfBusiness: null,
        constitutionOfBusiness: null,
        registrationDate: null,
        jurisdictionInfo: {},
        providerName: 'manual_portal',
        providerRefId: null,
        manualFallbackUrl: GST_PORTAL_SEARCH_URL,
        message: 'Live GSP verification provider is not configured. Verify manually on the official GST Portal and record manual check evidence.',
      };
    },
    async healthCheck() {
      return { ok: true, mode: 'manual_fallback', latencyMs: 0 };
    },
  };
}

function sanitizeProviderPayload(raw = {}) {
  if (!raw || typeof raw !== 'object') return {};
  const copy = { ...raw };
  for (const secretKey of ['apiKey', 'api_key', 'clientSecret', 'client_secret', 'authorization', 'token', 'password', 'secret']) {
    if (secretKey in copy) delete copy[secretKey];
  }
  return copy;
}

const VALID_VERIFICATION_STATUSES = new Set([
  'verified',
  'manual_portal_checked',
  'unverified',
  'verification_failed',
  'inactive_cancelled',
  'suspended',
  'lookup_unavailable',
]);

function normalizeProviderStatus(rawStatus, found = true) {
  if (!found) return 'verification_failed';
  const s = String(rawStatus || '').trim().toLowerCase();
  if (s === 'active' || s === 'verified') return 'verified';
  if (s === 'cancelled' || s === 'inactive' || s === 'inactive_cancelled') return 'inactive_cancelled';
  if (s === 'suspended') return 'suspended';
  if (s === 'verification_failed' || s === 'not_found' || s === 'invalid') return 'verification_failed';
  if (s === 'lookup_unavailable' || s === 'unavailable') return 'lookup_unavailable';
  return 'unverified';
}

function createGstinLookupService({
  db = defaultDb,
  repos = defaultRepos,
  providerAdapter = null,
  cacheTtlHours = 24,
  rateLimitWindowMs = 60 * 1000,
  rateLimitMaxPerActor = 30,
  timeoutMs = 4000,
} = {}) {
  const rateBuckets = new Map();

  function getActiveAdapter() {
    if (providerAdapter) return providerAdapter;
    const mode = String(process.env.GSTIN_PROVIDER_MODE || 'manual_fallback').trim().toLowerCase();
    // Paid GSP vendors require explicit Owner authorization before activation.
    if (mode === 'disabled' || mode === 'manual_fallback' || !mode) {
      return createManualFallbackProviderAdapter();
    }
    return createManualFallbackProviderAdapter();
  }

  function checkRateLimit(actorKey) {
    const now = Date.now();
    const bucket = rateBuckets.get(actorKey) || [];
    const recent = bucket.filter((ts) => now - ts < rateLimitWindowMs);
    if (recent.length >= rateLimitMaxPerActor) {
      throw makeGstinError(
        'Too many GSTIN lookup requests. Please wait before trying again.',
        429,
        'RATE_LIMITED'
      );
    }
    recent.push(now);
    rateBuckets.set(actorKey, recent);
  }

  async function lookupGstin({
    gstin: rawGstin,
    forceRefresh = false,
    customerId = null,
    actor = 'admin',
    scope = null,
    requestId = null,
  }) {
    const { gstin, stateCode, stateName } = validateGstinFormat(rawGstin);

    if (forceRefresh && scope && !scope.isSuperadmin && scope.role !== 'finance_admin') {
      throw makeGstinError('forceRefresh is restricted to superadmin and finance_admin', 403, 'SCOPE_FORBIDDEN');
    }

    const rateKey = `${actor}:${scope?.businessUnitIds ? Array.from(scope.businessUnitIds).join(',') : 'global'}`;
    checkRateLimit(rateKey);

    const adapter = getActiveAdapter();

    // Check 24h cache for verified lookups unless forceRefresh
    if (!forceRefresh && db && typeof db.isConfigured === 'function' && db.isConfigured()) {
      const cacheRes = await db.query(
        `SELECT *
         FROM public.gstin_verification_logs
         WHERE gstin = $1
           AND verification_status = 'verified'
           AND created_at >= CURRENT_TIMESTAMP - ($2 || ' hours')::interval
         ORDER BY created_at DESC
         LIMIT 1`,
        [gstin, String(cacheTtlHours)]
      );
      if (cacheRes.rows[0]) {
        const cached = cacheRes.rows[0];
        const p = cached.response_payload || {};
        return {
          gstin,
          normalizedStatus: 'verified',
          registrationStatusRaw: cached.raw_status || 'Active',
          legalName: p.legalName || null,
          tradeName: p.tradeName || null,
          stateCode,
          stateName,
          principalPlaceOfBusiness: p.principalPlaceOfBusiness || null,
          constitutionOfBusiness: p.constitutionOfBusiness || null,
          registrationDate: p.registrationDate || null,
          jurisdictionInfo: p.jurisdictionInfo || {},
          providerName: cached.provider_name,
          providerRefId: cached.provider_ref_id,
          verificationLogId: cached.id,
          cached: true,
          manualFallbackUrl: GST_PORTAL_SEARCH_URL,
        };
      }
    }

    let providerResult = null;
    let timerId = null;
    try {
      const timeoutPromise = new Promise((_, reject) => {
        timerId = setTimeout(
          () => reject(makeGstinError('GSTIN lookup provider timed out', 503, 'GSTIN_PROVIDER_UNAVAILABLE')),
          timeoutMs
        );
      });
      providerResult = await Promise.race([
        adapter.lookupGstin(gstin, { requestId: requestId || `gstin-${Date.now()}`, timeoutMs }),
        timeoutPromise,
      ]);
    } catch (err) {
      providerResult = {
        normalizedStatus: 'lookup_unavailable',
        registrationStatusRaw: err.code || 'PROVIDER_UNAVAILABLE',
        legalName: null,
        tradeName: null,
        principalPlaceOfBusiness: null,
        constitutionOfBusiness: null,
        registrationDate: null,
        jurisdictionInfo: {},
        providerName: adapter.providerId || 'unknown',
        providerRefId: null,
        manualFallbackUrl: GST_PORTAL_SEARCH_URL,
        message: 'GSTIN verification service is currently unavailable. Please verify manually on the GST Portal.',
      };
    } finally {
      if (timerId) clearTimeout(timerId);
    }

    const normalizedStatus = VALID_VERIFICATION_STATUSES.has(providerResult.normalizedStatus)
      ? providerResult.normalizedStatus
      : normalizeProviderStatus(providerResult.registrationStatusRaw, providerResult.found !== false);

    const safePayload = sanitizeProviderPayload({
      legalName: providerResult.legalName || null,
      tradeName: providerResult.tradeName || null,
      stateCode,
      stateName,
      principalPlaceOfBusiness: providerResult.principalPlaceOfBusiness || null,
      constitutionOfBusiness: providerResult.constitutionOfBusiness || null,
      registrationDate: providerResult.registrationDate || null,
      jurisdictionInfo: providerResult.jurisdictionInfo || {},
      message: providerResult.message || null,
    });

    let logId = null;
    if (db && typeof db.isConfigured === 'function' && db.isConfigured()) {
      const logRes = await db.query(
        `INSERT INTO public.gstin_verification_logs (
           customer_id, gstin, provider_name, provider_ref_id, raw_status,
           verification_status, response_payload, requested_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
         RETURNING id`,
        [
          customerId || null,
          gstin,
          providerResult.providerName || adapter.providerId || 'manual_portal',
          providerResult.providerRefId || null,
          providerResult.registrationStatusRaw || null,
          normalizedStatus,
          JSON.stringify(safePayload),
          actor,
        ]
      );
      logId = logRes.rows[0]?.id || null;
    }

    return {
      gstin,
      normalizedStatus,
      registrationStatusRaw: providerResult.registrationStatusRaw || null,
      legalName: safePayload.legalName,
      tradeName: safePayload.tradeName,
      stateCode,
      stateName,
      principalPlaceOfBusiness: safePayload.principalPlaceOfBusiness,
      constitutionOfBusiness: safePayload.constitutionOfBusiness,
      registrationDate: safePayload.registrationDate,
      jurisdictionInfo: safePayload.jurisdictionInfo,
      providerName: providerResult.providerName || adapter.providerId || 'manual_portal',
      providerRefId: providerResult.providerRefId || null,
      verificationLogId: logId,
      cached: false,
      manualFallbackUrl: GST_PORTAL_SEARCH_URL,
      message: safePayload.message,
    };
  }

  async function listCustomerGstRegistrations(customerId, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT * FROM public.customer_gst_registrations
       WHERE customer_id = $1
       ORDER BY is_active DESC, is_default DESC, created_at DESC`,
      [customerId]
    );
    return res.rows;
  }

  async function saveCustomerGstRegistration(client, {
    customerId,
    gstin: rawGstin,
    legalName,
    tradeName = null,
    stateCode: rawStateCode = null,
    principalPlaceOfBusiness = null,
    constitutionOfBusiness = null,
    registrationDate = null,
    jurisdictionInfo = {},
    isDefault = false,
    verificationLogId = null,
    manualPortalEvidence = null,
    actor = 'admin',
  }) {
    const { gstin, stateCode, stateName } = validateGstinFormat(rawGstin);
    if (rawStateCode && String(rawStateCode).trim() !== stateCode) {
      throw makeGstinError('stateCode does not match the first 2 digits of GSTIN', 400, 'VALIDATION_ERROR');
    }
    const cleanLegalName = String(legalName || '').trim();
    if (!cleanLegalName) {
      throw makeGstinError('legalName is required after reviewing GSTIN profile', 400, 'VALIDATION_ERROR');
    }

    // Check active duplicate for customer
    const dupRes = await client.query(
      `SELECT id FROM public.customer_gst_registrations
       WHERE customer_id = $1 AND gstin = $2 AND is_active = TRUE
       LIMIT 1`,
      [customerId, gstin]
    );
    if (dupRes.rows[0]) {
      throw makeGstinError(`GSTIN ${gstin} is already active for this customer`, 409, 'DUPLICATE_ACTIVE_GSTIN');
    }

    let verificationStatus = 'unverified';
    let registrationStatusRaw = null;
    let verificationMethod = 'manual_entry';
    let manualPortalRef = null;
    let checkedBy = null;
    let checkedAt = null;
    let lastVerifiedAt = null;
    let lastVerifiedProvider = null;
    let lastProviderRef = null;

    if (verificationLogId) {
      const logRes = await client.query(
        `SELECT * FROM public.gstin_verification_logs WHERE id = $1 AND gstin = $2 LIMIT 1`,
        [verificationLogId, gstin]
      );
      const log = logRes.rows[0];
      if (log) {
        if (log.verification_status === 'verification_failed') {
          throw makeGstinError(
            'Cannot save a GSTIN whose provider verification failed; use manual GST Portal check or verify a valid GSTIN.',
            409,
            'VERIFICATION_FAILED_CANNOT_SAVE'
          );
        }
        if (log.verification_status !== 'lookup_unavailable') {
          verificationStatus = log.verification_status;
          registrationStatusRaw = log.raw_status;
          verificationMethod = 'gsp_api';
          lastVerifiedAt = log.created_at;
          lastVerifiedProvider = log.provider_name;
          lastProviderRef = log.provider_ref_id;
        }
      }
    }

    if (manualPortalEvidence && typeof manualPortalEvidence === 'object') {
      const note = String(manualPortalEvidence.portalReferenceOrNote || '').trim();
      const observedRaw = String(manualPortalEvidence.observedRegistrationStatus || '').trim();
      if (!note) {
        throw makeGstinError('Manual GST Portal verification requires portalReferenceOrNote', 400, 'VALIDATION_ERROR');
      }
      const obsNorm = observedRaw.toLowerCase();
      if (obsNorm === 'cancelled' || obsNorm === 'inactive' || obsNorm === 'inactive_cancelled') {
        verificationStatus = 'inactive_cancelled';
      } else if (obsNorm === 'suspended') {
        verificationStatus = 'suspended';
      } else {
        verificationStatus = 'manual_portal_checked';
      }
      registrationStatusRaw = observedRaw || 'Active (Manual GST Portal)';
      verificationMethod = 'manual_gst_portal';
      manualPortalRef = note;
      checkedBy = actor;
      checkedAt = new Date().toISOString();
    }

    if (isDefault) {
      await client.query(
        `UPDATE public.customer_gst_registrations
         SET is_default = FALSE, updated_at = CURRENT_TIMESTAMP
         WHERE customer_id = $1 AND is_default = TRUE AND is_active = TRUE`,
        [customerId]
      );
    }

    const insRes = await client.query(
      `INSERT INTO public.customer_gst_registrations (
         customer_id, gstin, legal_name, trade_name, state_code, state_name,
         constitution_of_business, registration_date, principal_place_of_business, jurisdiction_info,
         verification_status, registration_status_raw, verification_method, manual_portal_reference,
         checked_by, checked_at, last_verified_at, last_verified_provider, last_provider_ref,
         is_default, is_active, created_by
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, $8::date, $9, $10::jsonb,
         $11, $12, $13, $14,
         $15, $16::timestamptz, $17::timestamptz, $18, $19,
         $20, TRUE, $21
       ) RETURNING *`,
      [
        customerId,
        gstin,
        cleanLegalName,
        tradeName ? String(tradeName).trim() : null,
        stateCode,
        stateName,
        constitutionOfBusiness || null,
        registrationDate || null,
        principalPlaceOfBusiness ? String(principalPlaceOfBusiness).trim() : null,
        JSON.stringify(jurisdictionInfo || {}),
        verificationStatus,
        registrationStatusRaw,
        verificationMethod,
        manualPortalRef,
        checkedBy,
        checkedAt,
        lastVerifiedAt,
        lastVerifiedProvider,
        lastProviderRef,
        Boolean(isDefault),
        actor,
      ]
    );
    const created = insRes.rows[0];

    // If manual check was recorded, also write an immutable gstin_verification_logs entry
    if (verificationMethod === 'manual_gst_portal') {
      await client.query(
        `INSERT INTO public.gstin_verification_logs (
           customer_id, customer_gst_registration_id, gstin, provider_name,
           raw_status, verification_status, response_payload, requested_by
         ) VALUES ($1, $2, $3, 'manual_gst_portal', $4, $5, $6::jsonb, $7)`,
        [
          customerId,
          created.id,
          gstin,
          registrationStatusRaw,
          verificationStatus,
          JSON.stringify({
            verificationMethod: 'manual_gst_portal',
            portalReferenceOrNote: manualPortalRef,
            legalName: cleanLegalName,
            stateCode,
          }),
          actor,
        ]
      );
    }

    if (repos && repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
      await repos.auditLogs.logChange({
        entityType: 'customer_gst_registration',
        entityId: created.id,
        action: 'CUSTOMER_GSTIN_SAVED',
        changedBy: actor,
        afterState: {
          customerId,
          gstin,
          legalName: created.legal_name,
          stateCode: created.state_code,
          verificationStatus: created.verification_status,
          verificationMethod: created.verification_method,
          isDefault: created.is_default,
        },
      }, client);
    }

    return created;
  }

  async function updateCustomerGstRegistration(client, {
    customerId,
    regId,
    isDefault,
    isActive,
    deactivationReason = null,
    actor = 'admin',
  }) {
    const existingRes = await client.query(
      `SELECT * FROM public.customer_gst_registrations
       WHERE id = $1 AND customer_id = $2
       FOR UPDATE`,
      [regId, customerId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw makeGstinError('Customer GST registration not found', 404, 'REGISTRATION_NOT_FOUND');
    }

    if (isActive === false && (!deactivationReason || !String(deactivationReason).trim())) {
      throw makeGstinError('deactivationReason is required when deactivating a GSTIN', 400, 'REASON_REQUIRED');
    }

    const nextActive = isActive !== undefined ? Boolean(isActive) : existing.is_active;
    const nextDefault = nextActive === false
      ? false
      : (isDefault !== undefined ? Boolean(isDefault) : existing.is_default);

    if (nextDefault && nextActive) {
      await client.query(
        `UPDATE public.customer_gst_registrations
         SET is_default = FALSE, updated_at = CURRENT_TIMESTAMP
         WHERE customer_id = $1 AND is_default = TRUE AND is_active = TRUE AND id <> $2`,
        [customerId, regId]
      );
    }

    const updRes = await client.query(
      `UPDATE public.customer_gst_registrations
       SET is_default = $2,
           is_active = $3,
           deactivated_at = CASE WHEN $3 = FALSE AND is_active = TRUE THEN CURRENT_TIMESTAMP ELSE deactivated_at END,
           deactivated_by = CASE WHEN $3 = FALSE AND is_active = TRUE THEN $4 ELSE deactivated_by END,
           deactivation_reason = CASE WHEN $3 = FALSE THEN $5 ELSE deactivation_reason END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [regId, nextDefault, nextActive, actor, deactivationReason ? String(deactivationReason).trim() : null]
    );
    const updated = updRes.rows[0];

    if (repos && repos.auditLogs && typeof repos.auditLogs.logChange === 'function') {
      await repos.auditLogs.logChange({
        entityType: 'customer_gst_registration',
        entityId: regId,
        action: nextActive === false ? 'CUSTOMER_GSTIN_DEACTIVATED' : 'CUSTOMER_GSTIN_UPDATED',
        changedBy: actor,
        beforeState: {
          isDefault: existing.is_default,
          isActive: existing.is_active,
        },
        afterState: {
          isDefault: updated.is_default,
          isActive: updated.is_active,
          deactivationReason: updated.deactivation_reason,
        },
      }, client);
    }

    return updated;
  }

  return {
    validateGstinFormat,
    computeGstinCheckChar,
    lookupGstin,
    listCustomerGstRegistrations,
    saveCustomerGstRegistration,
    updateCustomerGstRegistration,
    GST_STATE_CODES,
    GST_PORTAL_SEARCH_URL,
  };
}

module.exports = {
  GST_STATE_CODES,
  GST_PORTAL_SEARCH_URL,
  validateGstinFormat,
  computeGstinCheckChar,
  normalizeProviderStatus,
  sanitizeProviderPayload,
  createManualFallbackProviderAdapter,
  createGstinLookupService,
};
