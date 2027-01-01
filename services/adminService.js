/**
 * =========================================================================
 * CWP DATA APP - ADMIN SERVICE
 * Phase 3: Comprehensive Admin Panel Management Workflows
 * =========================================================================
 */

const db = require('../db/index');
const repos = require('../db/repositories/index');
const addressFoundationService = require('./addressFoundationService');
const authService = require('./authService');
const indicService = require('./indicTransliterateService');
const bilingualSearchService = require('./bilingualSearchService');
const bookingService = require('./bookingService');
const mediaSecurityService = require('./mediaSecurityService');
const mediaUploadService = require('./mediaUploadService');
const orgScopeService = require('./orgScopeService');
const {
  normalizeIndianMobile,
  isValidIndianMobile,
  isUniquePhoneViolation
} = require('../utils/phoneUtils');
const CANONICAL_CATEGORIES = {
  daily_car_cleaning: { id: 'daily_car_cleaning', name: 'Daily Car Cleaning' },
  car_washing: { id: 'car_washing', name: 'Car Washing' },
  solar_cleaning: { id: 'solar_cleaning', name: 'Solar Panel Cleaning' },
  detailing: { id: 'detailing', name: 'Detailing' }
};

function resolveCanonicalCategory(cat) {
  if (!cat) return 'car_washing';
  const c = String(cat).toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (c.includes('daily') || c === 'dcc') return 'daily_car_cleaning';
  if (c.includes('solar')) return 'solar_cleaning';
  if (c.includes('detail')) return 'detailing';
  return 'car_washing';
}

const ALLOWED_LEAD_SOURCES = new Set(['facebook', 'instagram', 'google', 'justdial', 'reference', 'website', 'other']);

function omitLeadAttributionFields(customerRow) {
  if (!customerRow || customerRow.is_lead) return customerRow;
  const copy = { ...customerRow };
  delete copy.lead_source;
  delete copy.referrer_customer_id;
  delete copy.referrer_name_snapshot;
  delete copy.other_source_name;
  delete copy.quotation_discussed;
  delete copy.quoted_amount;
  return copy;
}

async function normalizeLeadAttributionAndQuotation(input = {}, { existingLead = null, scope = null, leadBuId = null, client = null } = {}) {
  const hasLeadSourceKey = input.leadSource !== undefined || input.lead_source !== undefined;
  let leadSource = existingLead ? (existingLead.lead_source || null) : null;
  let referrerCustomerId = existingLead ? (existingLead.referrer_customer_id || null) : null;
  let referrerNameSnapshot = existingLead ? (existingLead.referrer_name_snapshot || null) : null;
  let otherSourceName = existingLead ? (existingLead.other_source_name || null) : null;

  if (hasLeadSourceKey) {
    const rawSource = input.leadSource !== undefined ? input.leadSource : input.lead_source;
    const cleanSource = rawSource === null || rawSource === undefined ? '' : String(rawSource).trim().toLowerCase();
    if (!cleanSource) {
      leadSource = null;
      referrerCustomerId = null;
      referrerNameSnapshot = null;
      otherSourceName = null;
    } else {
      if (!ALLOWED_LEAD_SOURCES.has(cleanSource)) {
        return {
          valid: false,
          statusCode: 400,
          error: `Invalid lead source '${cleanSource}'. Allowed values: facebook, instagram, google, justdial, reference, other.`
        };
      }
      leadSource = cleanSource;
      if (cleanSource === 'reference') {
        otherSourceName = null;
        const rawRefId = input.referrerCustomerId !== undefined ? input.referrerCustomerId : input.referrer_customer_id;
        const rawRefName = input.referrerNameSnapshot !== undefined
          ? input.referrerNameSnapshot
          : (input.referrer_name_snapshot !== undefined ? input.referrer_name_snapshot : input.referrerName);
        const cleanRefId = rawRefId ? String(rawRefId).trim() : '';
        const cleanRefName = rawRefName ? String(rawRefName).trim() : '';

        if (cleanRefId) {
          const refCust = await repos.customers.findById(cleanRefId, client);
          if (!refCust) {
            return { valid: false, statusCode: 400, error: 'Selected referrer customer was not found.' };
          }
          if (scope && !scope.isSuperadmin) {
            const missingBu = scope.businessUnitIds && scope.businessUnitIds.size > 0 && !refCust.business_unit_id;
            const missingCity = scope.role === 'city_manager' && !refCust.city_id;
            if (missingBu || missingCity) {
              return { valid: false, statusCode: 403, error: 'Forbidden: Referrer customer is outside your assigned organizational scope.' };
            }
            try {
              orgScopeService.assertPermission(scope, 'crm.customers.read', {
                businessUnitId: refCust.business_unit_id || null,
                cityId: refCust.city_id || null
              });
            } catch (scopeErr) {
              return { valid: false, statusCode: scopeErr.statusCode || 403, error: scopeErr.message };
            }
          }
          const effectiveLeadBu = leadBuId || existingLead?.business_unit_id || null;
          if (effectiveLeadBu && refCust.business_unit_id && String(effectiveLeadBu) !== String(refCust.business_unit_id)) {
            return { valid: false, statusCode: 403, error: 'Cross-business-unit customer referral is not permitted.' };
          }
          referrerCustomerId = refCust.id;
          referrerNameSnapshot = cleanRefName || String(refCust.name || '').trim() || null;
        } else {
          referrerCustomerId = null;
          referrerNameSnapshot = cleanRefName || null;
          if (!referrerNameSnapshot) {
            return { valid: false, statusCode: 400, error: 'Please select an existing customer or enter a referrer name.' };
          }
        }
      } else if (cleanSource === 'other') {
        referrerCustomerId = null;
        referrerNameSnapshot = null;
        const rawOther = input.otherSourceName !== undefined ? input.otherSourceName : input.other_source_name;
        otherSourceName = rawOther ? String(rawOther).trim() : null;
        if (!otherSourceName) {
          return { valid: false, statusCode: 400, error: 'Please specify the source name when Other is selected.' };
        }
      } else {
        referrerCustomerId = null;
        referrerNameSnapshot = null;
        otherSourceName = null;
      }
    }
  }

  const hasQuotationKey = input.quotationDiscussed !== undefined || input.quotation_discussed !== undefined;
  let quotationDiscussed = existingLead ? Boolean(existingLead.quotation_discussed) : false;
  let quotedAmount = existingLead && existingLead.quoted_amount !== null && existingLead.quoted_amount !== undefined
    ? Number(existingLead.quoted_amount)
    : null;

  if (hasQuotationKey) {
    const rawQD = input.quotationDiscussed !== undefined ? input.quotationDiscussed : input.quotation_discussed;
    quotationDiscussed = rawQD === true || rawQD === 'true' || rawQD === 'yes' || rawQD === 1 || rawQD === '1';
  }

  if (!quotationDiscussed) {
    quotedAmount = null;
  } else {
    const hasAmountKey = input.quotedAmount !== undefined || input.quoted_amount !== undefined;
    if (hasAmountKey) {
      const rawAmt = input.quotedAmount !== undefined ? input.quotedAmount : input.quoted_amount;
      if (rawAmt === null || rawAmt === undefined || String(rawAmt).trim() === '') {
        quotedAmount = null;
      } else {
        if (typeof rawAmt === 'boolean') {
          return { valid: false, statusCode: 400, error: 'Quoted amount must be a valid non-negative number.' };
        }
        const num = Number(rawAmt);
        if (!Number.isFinite(num) || num < 0) {
          return { valid: false, statusCode: 400, error: 'Quoted amount must be a valid non-negative number.' };
        }
        quotedAmount = Math.round(num * 100) / 100;
      }
    }
  }

  return {
    valid: true,
    leadSource,
    referrerCustomerId,
    referrerNameSnapshot,
    otherSourceName,
    quotationDiscussed,
    quotedAmount
  };
}

const serviceCatalog = {
  SERVICE_CATEGORIES: CANONICAL_CATEGORIES,
  resolveCanonicalCategory,
  getCategory: (id) => CANONICAL_CATEGORIES[id] || { id, name: id },
  normalizeSeaterType: (st) => (String(st).includes('plus') || String(st).includes('7') ? '5_plus_seater' : '5_seater')
};

const staffCapabilityService = require('./staffCapabilityService');
const operationalCalendarService = require('./operationalCalendarService');

const CANONICAL_STAFF_DESIGNATIONS = [
  { id: 'cleaner', name: 'Cleaner', hierarchyLevel: 1, isSupervisory: false },
  { id: 'supervisor', name: 'Supervisor', hierarchyLevel: 4, isSupervisory: true }
];

function resolveStaffDesignation(designationId) {
  const clean = String(designationId || 'cleaner').trim().toLowerCase();
  return CANONICAL_STAFF_DESIGNATIONS.find(d => d.id === clean) || CANONICAL_STAFF_DESIGNATIONS[0];
}

const staffDesignationService = {
  getAllDesignations: async () => CANONICAL_STAFF_DESIGNATIONS.map(d => ({ ...d })),
  getDesignationById: async (id) => {
    const clean = String(id || '').trim().toLowerCase();
    return CANONICAL_STAFF_DESIGNATIONS.find(d => d.id === clean) || null;
  },
  validateReportingRelationship: async () => true,
  saveDesignation: async (d) => d,
  deleteDesignation: async () => true
};

function buildPhoneConflictResponse(rows, { excludeId = null, isLeadRecord = false } = {}) {
  const matches = (rows || []).filter((c) => !excludeId || String(c.id) !== String(excludeId));
  if (matches.length === 0) return null;

  const activeCustomerDup = matches.find((c) => !c.deleted_at && !c.is_lead);
  const activeLeadDup = matches.find((c) => !c.deleted_at && c.is_lead);
  const deletedCustomerDup = matches.find((c) => c.deleted_at && !c.is_lead);
  const deletedLeadDup = matches.find((c) => c.deleted_at && c.is_lead);

  if (activeCustomerDup) {
    return {
      success: false,
      statusCode: 409,
      duplicateType: 'customer',
      match: formatPhoneMatchRecord(activeCustomerDup),
      error: isLeadRecord
        ? `This mobile number already belongs to an active Customer (${activeCustomerDup.name}${activeCustomerDup.customer_code ? ` • ${activeCustomerDup.customer_code}` : ''}).`
        : `Customer phone number already exists (${activeCustomerDup.name}${activeCustomerDup.customer_code ? ` • ${activeCustomerDup.customer_code}` : ''})`
    };
  }
  if (activeLeadDup) {
    const stageLabel = activeLeadDup.lead_stage || activeLeadDup.lead_status || 'open';
    return {
      success: false,
      statusCode: 409,
      duplicateType: 'lead',
      match: formatPhoneMatchRecord(activeLeadDup),
      error: isLeadRecord
        ? `A lead with this mobile number already exists (${activeLeadDup.name}).`
        : `This mobile number is already present in Leads (${activeLeadDup.name} • ${stageLabel}). Please open Leads to convert this lead.`
    };
  }
  if (deletedCustomerDup) {
    return {
      success: false,
      statusCode: 409,
      duplicateType: 'deleted_customer',
      match: formatPhoneMatchRecord(deletedCustomerDup),
      error: `This mobile number belongs to a previously archived Customer (${deletedCustomerDup.name}${deletedCustomerDup.customer_code ? ` • ${deletedCustomerDup.customer_code}` : ''}). Permanent mobile identity rules prevent creating a second customer with this number.`
    };
  }
  if (deletedLeadDup) {
    return {
      success: false,
      statusCode: 409,
      duplicateType: 'deleted_lead',
      match: formatPhoneMatchRecord(deletedLeadDup),
      error: `This mobile number belongs to a previously archived Lead (${deletedLeadDup.name}${deletedLeadDup.customer_code ? ` • ${deletedLeadDup.customer_code}` : ''}). Permanent mobile identity rules prevent reusing this number for a new identity.`
    };
  }
  return null;
}

async function resolvePhoneUniqueViolation(normPhone, { excludeId = null, isLeadRecord = false } = {}) {
  try {
    const rows = await repos.customers.findByPhone(normPhone, null, { includeDeleted: true });
    const conflict = buildPhoneConflictResponse(rows, { excludeId, isLeadRecord });
    if (conflict) return conflict;
  } catch (_) {}
  return {
    success: false,
    statusCode: 409,
    duplicateType: 'customer',
    match: null,
    error: 'This mobile number is already registered to an existing customer identity.'
  };
}

/**
 * Parses composite vehicle text e.g. "UP85BY2928 (White Swift)" or "UP85BY2928"
 */
function parseVehicleString(str) {
  if (!str) return { reg: '', model: '' };
  const s = String(str).trim();

  // 1. Format: "UP32 AB 1234 (Model)"
  let match = s.match(/^([A-Z0-9\s]+?)(?:\s*\((.*?)\))?$/i);
  if (match && match[2] !== undefined) {
    const reg = (match[1] || '').trim().toUpperCase().slice(0, 20);
    let model = (match[2] || '').trim();
    if (/^(vehicle|car|गाड़ी|गाड़ी)$/i.test(model)) model = '';
    return { reg, model };
  }

  // 2. Format: "UP32 AB 1234 - Model"
  match = s.match(/^([A-Z0-9\s]+?)(?:\s*[-–—]\s*(.*))$/i);
  if (match && match[2]) {
    const reg = (match[1] || '').trim().toUpperCase().slice(0, 20);
    let model = (match[2] || '').trim();
    if (/^(vehicle|car|गाड़ी|गाड़ी)$/i.test(model)) model = '';
    return { reg, model };
  }

  return { reg: s.toUpperCase().slice(0, 20), model: '' };
}

/**
 * Extracts a positive integer solar panel count from freeform asset text
 * such as "8 panel", "12 panels", or "10".
 */
function parseSolarPanelCount(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number') return Number.isInteger(raw) && raw > 0 ? raw : null;
  const str = String(raw).trim();
  const match = str.match(/(\d+)\s*(?:panel|panels|p\b)/i)
    || str.match(/(?:panel|panels)\s*[:=-]?\s*(\d+)/i)
    || str.match(/^(\d+)$/);
  if (!match) return null;
  const n = parseInt(match[1], 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Validates an Indian MoRTH vehicle registration number (Standard or BH series).
 * Returns formatted string (e.g. "UP 65 AP 5055" or "22 BH 1234 AA") or null if invalid.
 */
function formatIndianGovtPlate(raw) {
  const compact = String(raw || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (!compact) return null;
  const stdMatch = compact.match(/^([A-Z]{2})([0-9]{1,2})([A-Z]{0,3})([0-9]{4})$/);
  if (stdMatch) {
    const [, st, rto, ser, num] = stdMatch;
    const paddedRto = rto.length === 1 ? '0' + rto : rto;
    return [st, paddedRto, ser, num].filter(Boolean).join(' ');
  }
  const bhMatch = compact.match(/^([0-9]{2})(BH)([0-9]{4})([A-Z]{1,2})$/);
  if (bhMatch) {
    const [, yr, bh, num, ser] = bhMatch;
    return `${yr} ${bh} ${num} ${ser}`;
  }
  return null;
}

/**
 * Extract GPS Latitude & Longitude from Google Maps URLs, Plus Codes, or raw coordinate strings
 */
function extractCoordinates(input) {
  if (!input) return { latitude: null, longitude: null };
  const s = String(input).trim();

  // Pattern 1: @26.852345,80.946210 or @26.852345,80.946210,17z
  let m = s.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (m) {
    return { latitude: parseFloat(m[1]), longitude: parseFloat(m[2]) };
  }

  // Pattern 2: ?q=26.852345,80.946210 or &ll=26.852345,80.946210
  m = s.match(/[?&](?:q|ll|query|destination)=(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (m) {
    return { latitude: parseFloat(m[1]), longitude: parseFloat(m[2]) };
  }

  // Pattern 3: Raw "26.852345, 80.946210" or "26.852345,80.946210"
  m = s.match(/^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/);
  if (m) {
    return { latitude: parseFloat(m[1]), longitude: parseFloat(m[2]) };
  }

  return { latitude: null, longitude: null };
}

let cachedOrgLookups = null;
let cachedOrgLookupsAt = 0;

async function getCachedOrgLookups() {
  if (cachedOrgLookups && (Date.now() - cachedOrgLookupsAt) < 60000) {
    return cachedOrgLookups;
  }
  const [buRes, cityRes, zoneRes] = await Promise.all([
    db.query('SELECT id, name, code FROM public.business_units').catch(() => ({ rows: [] })),
    db.query('SELECT id, name, business_unit_id FROM public.cities').catch(() => ({ rows: [] })),
    db.query('SELECT id, name, city_id FROM public.zones').catch(() => ({ rows: [] }))
  ]);
  cachedOrgLookups = {
    buById: new Map(buRes.rows.map(b => [String(b.id), b])),
    cityById: new Map(cityRes.rows.map(ct => [String(ct.id), ct])),
    zoneById: new Map(zoneRes.rows.map(zn => [String(zn.id), zn]))
  };
  cachedOrgLookupsAt = Date.now();
  return cachedOrgLookups;
}

async function hydrateCustomerRows(customers, { category = null, staffId = null } = {}) {
  if (!Array.isArray(customers) || customers.length === 0) {
    return [];
  }

  // Fetch related entities for all fetched customers in parallel (single DB round-trip)
  const custIds = customers.map(c => c.id);

  const todayIstForHydrate = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const [locsRes, vehsRes, solarsRes, bookingsRes, jobsRes, orgLookups, contractRes, dccNextRes, solarNextRes] = await Promise.all([
    db.query(
      'SELECT * FROM public.service_locations WHERE customer_id = ANY($1) AND deleted_at IS NULL ORDER BY is_primary DESC',
      [custIds]
    ),
    db.query(
      'SELECT * FROM public.vehicles WHERE customer_id = ANY($1) AND deleted_at IS NULL ORDER BY created_at ASC',
      [custIds]
    ),
    db.query(
      `SELECT si.*, loc.label AS location_label, loc.address_text
       FROM public.solar_installations si
       LEFT JOIN public.service_locations loc ON si.location_id = loc.id
       WHERE si.customer_id = ANY($1) AND si.deleted_at IS NULL
       ORDER BY si.created_at ASC`,
      [custIds]
    ),
    db.query(
      `SELECT b.*,
              COALESCE(p.name, svc.name) AS package_name,
              COALESCE(svc.category, (
                SELECT s2.category
                FROM public.package_items pi2
                JOIN public.services s2 ON pi2.service_id = s2.id
                WHERE pi2.package_id = b.package_id
                ORDER BY (s2.category = 'dcc') DESC, s2.sort_order ASC, s2.name ASC
                LIMIT 1
              )) AS booking_category,
              r_st.route_id,
              r_st.route_name,
              CASE WHEN r_st.route_id IS NOT NULL THEN r_st.id ELSE st.id END AS staff_id,
              CASE WHEN r_st.route_id IS NOT NULL THEN r_st.name ELSE st.name END AS staff_name,
              CASE WHEN r_st.route_id IS NOT NULL THEN r_st.staff_code ELSE st.staff_code END AS staff_code
       FROM public.bookings b
       LEFT JOIN public.packages p ON b.package_id = p.id
       LEFT JOIN public.services svc ON b.service_id = svc.id
       LEFT JOIN public.staff st ON b.assigned_dcc_staff_id = st.id
       LEFT JOIN LATERAL (
         SELECT r.id AS route_id, r.name AS route_name, r_s.id, r_s.name, r_s.staff_code
         FROM public.route_stops rs
         JOIN public.routes r ON rs.route_id = r.id AND r.is_active = TRUE
         LEFT JOIN public.staff r_s ON r.staff_id = r_s.id
         WHERE b.status = 'active'
           AND b.asset_type = 'vehicle'
           AND rs.is_active = TRUE
           AND (rs.booking_id = b.id OR (b.vehicle_id IS NOT NULL AND rs.vehicle_id = b.vehicle_id))
           AND (
             svc.category = 'dcc'
             OR svc.name ILIKE '%Daily Car Cleaning%'
             OR p.name ILIKE '%DCC%'
             OR p.name ILIKE '%Daily Car Cleaning%'
             OR EXISTS (
               SELECT 1
               FROM public.package_items pi
               JOIN public.services s2 ON pi.service_id = s2.id
               WHERE pi.package_id = b.package_id
                 AND (s2.category = 'dcc' OR s2.name ILIKE '%Daily Car Cleaning%')
             )
             OR (
               b.service_id IS NULL
               AND b.package_id IS NULL
               AND b.frequency IN ('daily', 'alternate')
             )
           )
         ORDER BY (rs.booking_id = b.id) DESC, rs.updated_at DESC NULLS LAST, rs.created_at DESC
         LIMIT 1
       ) r_st ON TRUE
       WHERE b.customer_id = ANY($1)
       ORDER BY b.created_at DESC`,
      [custIds]
    ),
    db.query(
      `SELECT j.*,
              st.id AS staff_id, st.name AS staff_name, st.staff_code
       FROM public.service_jobs j
       LEFT JOIN public.staff st ON j.assigned_staff_id = st.id
       WHERE j.customer_id = ANY($1)
       ORDER BY j.created_at DESC`,
      [custIds]
    ),
    getCachedOrgLookups(),
    db.query(
      `SELECT cnt.id, cnt.customer_id, cnt.contract_type, cnt.service_frequency,
              cnt.start_date, cnt.end_date, cnt.asset_id, cnt.asset_sharing_mode,
              p.name AS package_name,
              st.name AS staff_name, st.staff_code,
              r_info.route_id, r_info.route_name
       FROM public.contracts cnt
       LEFT JOIN public.packages p ON p.id = cnt.package_id
       LEFT JOIN public.staff st ON st.id = cnt.assigned_staff_id
       LEFT JOIN LATERAL (
         SELECT r.id AS route_id, r.name AS route_name
         FROM public.route_stops rs
         JOIN public.routes r ON r.id = rs.route_id AND r.is_active = TRUE
         WHERE rs.is_active = TRUE
           AND (
             rs.vehicle_id = cnt.asset_id
             OR EXISTS (
               SELECT 1 FROM public.contract_assets ca
               WHERE ca.contract_id = cnt.id AND ca.is_active = TRUE AND ca.asset_id = rs.vehicle_id
             )
           )
         ORDER BY rs.updated_at DESC NULLS LAST
         LIMIT 1
       ) r_info ON TRUE
       WHERE cnt.customer_id = ANY($1) AND cnt.status = 'active'
       ORDER BY CASE WHEN cnt.contract_type = 'dcc' THEN 0 ELSE 1 END, cnt.start_date DESC`,
      [custIds]
    ).catch(() => ({ rows: [] })),
    db.query(
      `SELECT customer_id, MIN(job_date) AS next_job_date
       FROM public.dcc_daily_jobs
       WHERE customer_id = ANY($1)
         AND status = 'auto_generated'
         AND job_date >= $2::date
       GROUP BY customer_id`,
      [custIds, todayIstForHydrate]
    ).catch(() => ({ rows: [] })),
    db.query(
      `SELECT customer_id, MIN(scheduled_date) AS next_visit_date
       FROM public.work_occurrences
       WHERE customer_id = ANY($1)
         AND work_status IN ('unassigned', 'assigned', 'scheduled', 'in_progress', 'pending')
         AND scheduled_date >= $2::date
       GROUP BY customer_id`,
      [custIds, todayIstForHydrate]
    ).catch(() => ({ rows: [] })),
  ]);

  const locsByCust = new Map();
  locsRes.rows.forEach(l => {
    if (!locsByCust.has(l.customer_id)) locsByCust.set(l.customer_id, []);
    locsByCust.get(l.customer_id).push(l);
  });

  const vehsByCust = new Map();
  vehsRes.rows.forEach(v => {
    if (!vehsByCust.has(v.customer_id)) vehsByCust.set(v.customer_id, []);
    vehsByCust.get(v.customer_id).push(v);
  });

  const solarsByCust = new Map();
  solarsRes.rows.forEach(s => {
    if (!solarsByCust.has(s.customer_id)) solarsByCust.set(s.customer_id, []);
    solarsByCust.get(s.customer_id).push(s);
  });

  const subsByCust = new Map();
  bookingsRes.rows.forEach(s => {
    if (!subsByCust.has(s.customer_id)) subsByCust.set(s.customer_id, []);
    subsByCust.get(s.customer_id).push(s);
  });

  const jobsByCust = new Map();
  jobsRes.rows.forEach(j => {
    if (!jobsByCust.has(j.customer_id)) jobsByCust.set(j.customer_id, []);
    jobsByCust.get(j.customer_id).push(j);
  });

  const hybridByCust = new Map();
  const seeByCust = new Map();
  const { buById, cityById, zoneById } = orgLookups;
  const activeContractsListByCust = new Map();
  for (const cr of (contractRes.rows || [])) {
    const key = String(cr.customer_id);
    if (!activeContractsListByCust.has(key)) activeContractsListByCust.set(key, []);
    activeContractsListByCust.get(key).push(cr);
  }
  const activeContractsByCust = new Map();
  for (const [k, list] of activeContractsListByCust.entries()) activeContractsByCust.set(k, list.length);
  const dccNextByCust = new Map((dccNextRes.rows || []).map(r => [String(r.customer_id), r.next_job_date]));
  const solarNextByCust = new Map((solarNextRes.rows || []).map(r => [String(r.customer_id), r.next_visit_date]));

  // Format into rich view model compatible with frontend expectations
  const results = [];
  for (const c of customers) {
    const locs = locsByCust.get(c.id) || [];
    const vehs = vehsByCust.get(c.id) || [];
    const solars = solarsByCust.get(c.id) || [];
    const subs = subsByCust.get(c.id) || [];
    const jobs = jobsByCust.get(c.id) || [];
    const hybrids = hybridByCust.get(c.id) || [];
    const seeEnts = seeByCust.get(c.id) || [];

    const primaryLoc = locs.find(l => l.is_primary) || locs[0] || null;
    const secondaryLoc = locs.find(l => !l.is_primary) || (locs.length > 1 ? locs[1] : null);

    const isDccCentralBooking = (s) => {
      if (!s || s.asset_type === 'solar') return false;
      if (s.route_id) return true;
      if (s.booking_category === 'dcc') return true;
      if (/dcc|daily car cleaning/i.test(s.package_name || '')) return true;
      // Never misclassify explicit non-DCC categories (car_wash, detailing, solar) solely by frequency
      if (s.booking_category && s.booking_category !== 'dcc') return false;
      return s.frequency === 'daily' || s.frequency === 'alternate';
    };

    // Active / stopped subscription (daily clean) — prefer routed/DCC active booking over non-DCC central bookings
    const activeSub = subs.find(s => s.status === 'active' && isDccCentralBooking(s)) || null;
    const activeCentralBooking = activeSub || subs.find(s => s.status === 'active') || null;
    const stoppedSub = subs.find(s => s.status === 'stopped') || null;
    const activeHybrid = hybrids[0] || null;
    const activeSee = seeEnts[0] || null;

    // Service category & lifecycle classification
    let serviceCategory = 'Daily Car Cleaning';
    let serviceStatus = 'active';
    let isStopped = false;
    let stoppedReason = '';
    let sheetName = 'Daily Clean';
    let staffName = '';
    let assignedStaffId = '';

    const rawCustCat = (c.interested_service || '').toString().trim();
    const activeJob = jobs.find(j => ['pending', 'requested', 'booked', 'assigned', 'in_progress'].includes(j.status)) || null;
    const latestJob = activeJob || jobs[0] || null;

    const activeContractsForCust = activeContractsListByCust.get(String(c.id)) || [];
    const primaryActiveDccContract = activeContractsForCust.find(ct => ct.contract_type === 'dcc') || null;
    const primaryActiveContract = primaryActiveDccContract || activeContractsForCust[0] || null;

    if (activeSub) {
      serviceCategory = 'Daily Car Cleaning';
      serviceStatus = 'active';
      staffName = activeSub.staff_name || primaryActiveDccContract?.staff_name || '';
      assignedStaffId = activeSub.staff_code || primaryActiveDccContract?.staff_code || (activeSub.staff_id ? 'STF01' : '');
    } else if (primaryActiveDccContract) {
      serviceCategory = 'Daily Car Cleaning';
      serviceStatus = 'active';
      staffName = primaryActiveDccContract.staff_name || '';
      assignedStaffId = primaryActiveDccContract.staff_code || '';
    } else if (stoppedSub) {
      serviceCategory = 'Daily Car Cleaning';
      serviceStatus = 'stopped';
      isStopped = true;
      stoppedReason = stoppedSub.stopped_reason || 'Service Stopped';
      staffName = stoppedSub.staff_name || '';
      assignedStaffId = stoppedSub.staff_code || (stoppedSub.staff_id ? 'STF01' : '');
    } else if (activeHybrid) {
      serviceCategory = 'Daily Car Cleaning';
      serviceStatus = 'active';
    } else if (activeCentralBooking) {
      if (activeCentralBooking.asset_type === 'solar' || activeCentralBooking.booking_category === 'solar') {
        serviceCategory = 'Solar Panel Cleaning';
      } else if (activeCentralBooking.booking_category === 'detailing') {
        serviceCategory = 'Detailing';
      } else {
        serviceCategory = 'Car Washing';
      }
      serviceStatus = 'active';
      staffName = activeCentralBooking.staff_name || '';
      assignedStaffId = activeCentralBooking.staff_code || '';
    } else if (activeJob) {
      const jobCatNorm = String(activeJob.service_category || activeJob.service_category_id || '').toLowerCase().trim();
      if (jobCatNorm === 'solar' || jobCatNorm === 'solar_cleaning') {
        serviceCategory = 'Solar Panel Cleaning';
      } else if (jobCatNorm === 'detailing') {
        serviceCategory = 'Detailing';
      } else if (jobCatNorm === 'interior_detailing') {
        serviceCategory = 'Interior Detailing';
      } else if (jobCatNorm === 'exterior_detailing') {
        serviceCategory = 'Exterior Detailing';
      } else {
        serviceCategory = 'Car Washing';
      }
      serviceStatus = activeJob.status || 'assigned';
      staffName = activeJob.staff_name || '';
      assignedStaffId = activeJob.staff_code || '';
    } else if (activeSee) {
      if (activeSee.service_category_id === 'solar_cleaning') serviceCategory = 'Solar Panel Cleaning';
      else if (activeSee.service_category_id === 'interior_detailing') serviceCategory = 'Interior Detailing';
      else if (activeSee.service_category_id === 'exterior_detailing') serviceCategory = 'Exterior Detailing';
      else serviceCategory = 'Car Washing';
      serviceStatus = 'active';
    } else if (latestJob && latestJob.status === 'cancelled') {
      serviceCategory = 'None';
      serviceStatus = 'cancelled';
      isStopped = true;
      stoppedReason = latestJob.cancellation_reason || 'Cancelled';
    } else if (rawCustCat && rawCustCat.toLowerCase() !== 'none' && rawCustCat.toLowerCase() !== 'no service') {
      if (/solar/i.test(rawCustCat)) serviceCategory = 'Solar Panel Cleaning';
      else if (/interior/i.test(rawCustCat)) serviceCategory = 'Interior Detailing';
      else if (/exterior/i.test(rawCustCat)) serviceCategory = 'Exterior Detailing';
      else if (/wash/i.test(rawCustCat)) serviceCategory = 'Car Washing';
      else if (/daily/i.test(rawCustCat) || /dcc/i.test(rawCustCat)) serviceCategory = 'Daily Car Cleaning';
      serviceStatus = 'none';
    } else {
      serviceCategory = 'None';
      serviceStatus = 'none';
    }

    const hasService = Boolean(activeSub || activeCentralBooking || stoppedSub || activeHybrid || activeJob || activeSee);
    sheetName = (serviceCategory === 'Daily Car Cleaning') ? 'Daily Clean' : 'All Other Work';

    let resolvedPackageName = '';
    let planSource = 'none';
    if (activeHybrid?.package_name) {
      resolvedPackageName = activeHybrid.package_name;
      planSource = 'hybrid';
    } else if (activeSub) {
      resolvedPackageName = activeSub.package_name || primaryActiveDccContract?.package_name || 'Daily Car Cleaning';
      planSource = 'dcc';
    } else if (primaryActiveDccContract) {
      resolvedPackageName = primaryActiveDccContract.package_name || 'Daily Car Cleaning';
      planSource = 'dcc_contract';
    } else if (primaryActiveContract && !activeCentralBooking) {
      resolvedPackageName = primaryActiveContract.package_name || (primaryActiveContract.contract_type === 'solar_amc' ? 'Solar AMC' : serviceCategory);
      planSource = 'contract';
    } else if (activeCentralBooking) {
      resolvedPackageName = activeCentralBooking.package_name || serviceCategory;
      planSource = 'booking';
    } else if (activeSee) {
      resolvedPackageName = activeSee.package_name || activeSee.service_name || serviceCategory;
      planSource = 'see';
    } else if (activeJob) {
      resolvedPackageName = activeJob.service_name_snapshot || activeJob.package_details || activeJob.service_type || serviceCategory;
      planSource = (activeJob.service_payload && activeJob.service_payload._seeManaged) ? 'see' : 'job';
    } else if (stoppedSub) {
      resolvedPackageName = stoppedSub.package_name || 'Daily Car Cleaning';
      planSource = 'dcc';
    }

    // Apply category / staff filter if requested
    if (category && serviceCategory.toLowerCase() !== category.toLowerCase()) {
      continue;
    }
    if (staffId && assignedStaffId.toUpperCase() !== staffId.toUpperCase()) {
      continue;
    }

    // Vehicles summary string e.g. "UP85BY2928 (White Swift)"
    const normalizedVehs = vehs.map(v => {
      const resolvedModel = v.car_model || v.brand_or_model || v.car_make || '';
      return {
        ...v,
        car_model: resolvedModel || v.car_model || null,
        brand_or_model: v.brand_or_model || resolvedModel,
        car_make: v.car_make || resolvedModel
      };
    });
    const vehicleStrings = normalizedVehs.map(v => {
      const reg = (v.registration_no && !/^\[object\s+object\]$/i.test(v.registration_no)) ? v.registration_no : '';
      const rawModel = v.car_model || v.brand_or_model || v.car_make || '';
      const model = (rawModel && !/^\[object\s+object\]$/i.test(rawModel)) ? rawModel : '';
      return (reg && model) ? `${reg} (${model})` : (reg || model || '');
    }).filter(Boolean);
    const mainVehicle = vehicleStrings[0] || '';
    const mainPhoto = normalizedVehs[0]?.photo_url || '';
    const resolvedCarMake = c.car_make || normalizedVehs[0]?.car_model || normalizedVehs[0]?.car_make || '';
    const resolvedCarColor = c.car_color || normalizedVehs[0]?.car_color || '';
    const rawCustomerName = (typeof c.name === 'string') ? c.name.trim() : '';
    const safeCustomerName = (rawCustomerName && !/^\[object\s+object\]$/i.test(rawCustomerName)) ? rawCustomerName : '';

    results.push({
      id: c.id,
      customerCode: c.customer_code || '',
      customerName: safeCustomerName,
      nameHi: c.name_hi || '',
      customerNumber: c.phone || '',
      phone: c.phone || '',
      altPhone: c.alt_phone || '',
      email: c.email || '',
      notes: c.notes || '',
      leadNotes: c.lead_notes || '',
      isLead: Boolean(c.is_lead),
      leadStatus: c.lead_stage || c.lead_status || 'open',
      leadStage: c.lead_stage || c.lead_status || 'open',
      stage: c.lead_stage || c.lead_status || 'open',
      ...(c.is_lead ? {
        leadSource: c.lead_source || null,
        lead_source: c.lead_source || null,
        referrerCustomerId: c.referrer_customer_id || null,
        referrer_customer_id: c.referrer_customer_id || null,
        referrerNameSnapshot: c.referrer_name_snapshot || null,
        referrer_name_snapshot: c.referrer_name_snapshot || null,
        otherSourceName: c.other_source_name || null,
        other_source_name: c.other_source_name || null,
        quotationDiscussed: Boolean(c.quotation_discussed),
        quotation_discussed: Boolean(c.quotation_discussed),
        quotedAmount: c.quoted_amount !== null && c.quoted_amount !== undefined ? Number(c.quoted_amount) : null,
        quoted_amount: c.quoted_amount !== null && c.quoted_amount !== undefined ? Number(c.quoted_amount) : null,
        enquiryCityId: c.enquiry_city_id || null,
        enquiryCityName: c.enquiry_city_name || null,
        enquiryStateName: c.enquiry_state_name || null,
        cityConfirmedByUser: Boolean(c.city_confirmed_by_user),
        serviceCoverageStatus: c.service_coverage_status || null,
        enquirySourceChannel: c.enquiry_source_channel || null,
        campaignAttribution: c.campaign_attribution || null,
        solarKwLoad: c.solar_kw_load !== null && c.solar_kw_load !== undefined ? Number(c.solar_kw_load) : null,
        lastEnquiryRef: c.last_enquiry_ref || null,
      } : {}),
      interestedService: c.interested_service || (serviceCategory || 'Daily Car Cleaning'),
      address: primaryLoc?.address_text || '',
      addressHi: primaryLoc?.address_text_hi || c.address_hi || '',
      googleMapsUrl: primaryLoc?.google_maps_url || '',
      latitude: primaryLoc?.latitude != null ? parseFloat(primaryLoc.latitude) : null,
      longitude: primaryLoc?.longitude != null ? parseFloat(primaryLoc.longitude) : null,
      parkingDetails: primaryLoc?.parking_details || '',
      secondaryAddress: secondaryLoc?.address_text || '',
      secondaryAddressHi: secondaryLoc?.address_text_hi || c.secondary_address_hi || '',
      secondaryMapsUrl: secondaryLoc?.google_maps_url || '',
      secondaryLatitude: secondaryLoc?.latitude != null ? parseFloat(secondaryLoc.latitude) : null,
      secondaryLongitude: secondaryLoc?.longitude != null ? parseFloat(secondaryLoc.longitude) : null,
      secondaryParkingDetails: secondaryLoc?.parking_details || '',
      vehicle: mainVehicle,
      vehicles: normalizedVehs,
      solarInstallations: solars,
      carMake: resolvedCarMake,
      car_make: resolvedCarMake,
      carColor: resolvedCarColor,
      car_color: resolvedCarColor,
      locations: locs.map(l => ({
        id: l.id,
        customerId: l.customer_id,
        label: l.label || l.location_name || 'Home',
        locationName: l.location_name || l.label || (l.address_type ? l.address_type.charAt(0).toUpperCase() + l.address_type.slice(1) : 'Home'),
        addressType: l.address_type || 'primary',
        addressTypeLabel: addressFoundationService.getAddressTypeLabel(l.address_type),
        houseUnitDetails: l.house_unit_details || null,
        buildingSociety: l.building_society || null,
        streetRoad: l.street_road || null,
        locality: l.locality || null,
        landmark: l.landmark || null,
        gateEntryInstructions: l.gate_entry_instructions || null,
        addressNotes: l.address_notes || null,
        onsiteContactName: l.onsite_contact_name || null,
        onsiteContactMobile: l.onsite_contact_mobile || null,
        legacyAddressText: l.legacy_address_text || null,
        needsAddressReview: Boolean(l.needs_address_review || (!l.house_unit_details && !l.locality && l.address_text)),
        addressText: l.address_text || '',
        addressTextHi: l.address_text_hi || '',
        googleMapsUrl: l.google_maps_url || '',
        latitude: l.latitude != null ? parseFloat(l.latitude) : null,
        longitude: l.longitude != null ? parseFloat(l.longitude) : null,
        locationSource: l.location_source || null,
        locationVerifiedAt: l.location_verified_at || null,
        parkingDetails: l.parking_details || '',
        isPrimary: Boolean(l.is_primary)
      })),
      photoUrl: mainPhoto,
      serviceCategory: serviceCategory,
      serviceStatus: serviceStatus,
      isStopped: isStopped,
      stoppedReason: stoppedReason,
      hasService: hasService,
      sheetName: sheetName,
      packageName: resolvedPackageName,
      packageType: resolvedPackageName,
      activePackageName: resolvedPackageName,
      planSource: planSource,
      packagesPurchased: String(activeSub?.packages_purchased || 1),
      rotationType: activeSub?.rotation_type || 'none',
      rotationNotes: activeSub?.rotation_notes || '',
      staffName: staffName,
      staffId: assignedStaffId,
      routeName: activeSub?.route_name || primaryActiveDccContract?.route_name || '',
      panelCount: solars[0]?.panel_count || c.panel_count || jobs[0]?.panel_count || null,
      panel_count: solars[0]?.panel_count || c.panel_count || jobs[0]?.panel_count || null,
      seaterType: vehs[0]?.seater_type || c.preferred_seater_type || jobs[0]?.seater_type || '5_seater',
      seater_type: vehs[0]?.seater_type || c.preferred_seater_type || jobs[0]?.seater_type || '5_seater',
      businessUnitId: c.business_unit_id || null,
      business_unit_id: c.business_unit_id || null,
      businessUnitName: c.business_unit_id ? (buById.get(String(c.business_unit_id))?.name || '') : '',
      cityId: c.city_id || primaryLoc?.city_id || null,
      city_id: c.city_id || primaryLoc?.city_id || null,
      cityName: (c.city_id || primaryLoc?.city_id) ? (cityById.get(String(c.city_id || primaryLoc?.city_id))?.name || '') : '',
      zoneId: c.zone_id || primaryLoc?.zone_id || null,
      zone_id: c.zone_id || primaryLoc?.zone_id || null,
      zoneName: (c.zone_id || primaryLoc?.zone_id) ? (zoneById.get(String(c.zone_id || primaryLoc?.zone_id))?.name || '') : '',
      assetCount: normalizedVehs.length + solars.length,
      vehicleCount: normalizedVehs.length,
      solarCount: solars.length,
      activeBookingsCount: subs.filter(s => s.status === 'active').length,
      activeContractsCount: activeContractsByCust.get(String(c.id)) || 0,
      hasActiveRecurringDcc: Boolean(activeSub || primaryActiveDccContract),
      dccFrequency: primaryActiveDccContract?.service_frequency || activeSub?.frequency || null,
      routeId: activeSub?.route_id || primaryActiveDccContract?.route_id || null,
      locality: primaryLoc?.locality || '',
      nextServiceDate: (() => {
        const candidates = [];
        const sjUpcoming = jobs
          .filter(j => ['pending', 'requested', 'booked', 'assigned', 'scheduled', 'enrolled', 'in_progress'].includes(String(j.status || '').toLowerCase()) && j.scheduled_date)
          .map(j => ({ dateStr: String(j.scheduled_date).slice(0, 10), raw: j.scheduled_date }))
          .filter(j => j.dateStr >= todayIstForHydrate);
        candidates.push(...sjUpcoming);
        const dccNext = dccNextByCust.get(String(c.id));
        if (dccNext) {
          const ds = dccNext instanceof Date
            ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(dccNext)
            : String(dccNext).slice(0, 10);
          if (ds >= todayIstForHydrate) candidates.push({ dateStr: ds, raw: ds });
        }
        const solNext = solarNextByCust.get(String(c.id));
        if (solNext) {
          const ds = solNext instanceof Date
            ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(solNext)
            : String(solNext).slice(0, 10);
          if (ds >= todayIstForHydrate) candidates.push({ dateStr: ds, raw: ds });
        }
        if (candidates.length === 0 && (primaryActiveDccContract || activeSub)) {
          const cStart = primaryActiveDccContract?.start_date
            ? (primaryActiveDccContract.start_date instanceof Date
              ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(primaryActiveDccContract.start_date)
              : String(primaryActiveDccContract.start_date).slice(0, 10))
            : todayIstForHydrate;
          const nextD = cStart > todayIstForHydrate ? cStart : todayIstForHydrate;
          return nextD;
        }
        candidates.sort((a, b) => a.dateStr.localeCompare(b.dateStr));
        return candidates[0]?.raw || null;
      })(),
      nextServiceSource: (() => {
        const hasSj = jobs.some(j =>
          ['pending', 'requested', 'booked', 'assigned', 'scheduled', 'enrolled', 'in_progress'].includes(String(j.status || '').toLowerCase()) &&
          j.scheduled_date && String(j.scheduled_date).slice(0, 10) >= todayIstForHydrate
        );
        if (hasSj) return 'service_job';
        if (dccNextByCust.get(String(c.id))) return 'dcc_daily_job';
        if (solarNextByCust.get(String(c.id))) return 'solar_amc';
        if (primaryActiveDccContract || activeSub) return 'dcc_recurring';
        return null;
      })(),
      nextServiceTime: (() => {
        const todayIso = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const upcoming = jobs
          .filter(j => ['pending', 'requested', 'booked', 'assigned', 'scheduled', 'enrolled', 'in_progress'].includes(String(j.status || '').toLowerCase()) && j.scheduled_date)
          .map(j => ({
            dateStr: String(j.scheduled_date).slice(0, 10),
            time: j.scheduled_time || null
          }))
          .filter(j => j.dateStr >= todayIso)
          .sort((a, b) => a.dateStr.localeCompare(b.dateStr));
        return upcoming[0]?.time || null;
      })(),
      lastServiceDate: (() => {
        const completedJob = jobs.find(j => ['completed', 'verified'].includes(String(j.status || '').toLowerCase()));
        const dt = completedJob ? (completedJob.verified_at || completedJob.completed_at || completedJob.scheduled_date || completedJob.created_at) : null;
        return dt || null;
      })(),
      status: c.is_active ? 'active' : 'inactive',
      active: c.is_active ? 'Yes' : 'No',
      isActive: c.is_active,
      createdAt: c.created_at,
      rowIndex: c.source_row_index || 0
    });
  }

  return results;
}

async function getAllCustomers({ search = '', category = null, staffId = null, limit = 500, offset = 0, isLead = false } = {}) {
  const dbSearch = (search && search.trim()) ? '' : '';
  const customers = await repos.customers.findAll({ search: dbSearch, includeDeleted: false, isLead, limit: (search ? 1000 : limit), offset: (search ? 0 : offset) });

  const results = await hydrateCustomerRows(customers, { category, staffId });

  let finalResults = results;
  if (search && String(search).trim()) {
    finalResults = bilingualSearchService.filterRecordsBilingual(results, search.trim());
    if (limit && offset !== undefined && !isLead) {
      finalResults = finalResults.slice(offset, offset + limit);
    }
  }

  return finalResults;
}

/**
 * Server-side paginated customer directory with SQL-level org scope, search, filters, and deterministic sorting.
 */
async function listCustomersPaginated({
  page = 1,
  limit = 50,
  search = '',
  status = 'all',
  businessUnitId = null,
  cityId = null,
  relationship = 'all',
  serviceCategory = 'all',
  routeId = null,
  staffAssignment = 'all',
  seaterType = 'all',
  sortBy = 'created_at',
  sortDir = 'desc',
  scope = null,
  includeSummary = true
} = {}) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const offset = (safePage - 1) * safeLimit;
  const todayIst = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const conditions = ['c.deleted_at IS NULL', 'c.is_lead = FALSE'];
  const params = [];

  // D-17 Org Scope pushdown before LIMIT/OFFSET
  if (scope && !scope.isSuperadmin) {
    if (scope.businessUnitIds && scope.businessUnitIds.size > 0) {
      params.push(Array.from(scope.businessUnitIds));
      conditions.push(`c.business_unit_id = ANY($${params.length}::uuid[])`);
    }
    if (scope.role === 'city_manager') {
      const cityList = scope.cityIds ? Array.from(scope.cityIds) : [];
      if (cityList.length === 0) {
        return {
          customers: [],
          pagination: { page: safePage, limit: safeLimit, total: 0, totalPages: 0, hasNext: false, hasPrev: safePage > 1 },
          summary: includeSummary ? { total: 0, activeCount: 0, inactiveCount: 0, upcomingServiceCount: 0, totalAssets: 0, activeContracts: 0 } : undefined
        };
      }
      params.push(cityList);
      conditions.push(`c.city_id = ANY($${params.length}::uuid[])`);
    }
  }

  if (businessUnitId) {
    params.push(String(businessUnitId));
    conditions.push(`c.business_unit_id = $${params.length}::uuid`);
  }
  if (cityId) {
    params.push(String(cityId));
    conditions.push(`c.city_id = $${params.length}::uuid`);
  }

  const normStatus = String(status || 'all').toLowerCase();
  if (normStatus === 'active') {
    conditions.push('c.is_active = TRUE');
  } else if (normStatus === 'inactive') {
    conditions.push('c.is_active = FALSE');
  } else if (normStatus === 'upcoming_service') {
    params.push(todayIst);
    const tsIdx = params.length;
    conditions.push(`(
      EXISTS (
        SELECT 1 FROM public.service_jobs sj
        WHERE sj.customer_id = c.id
          AND sj.status IN ('pending', 'requested', 'booked', 'assigned', 'scheduled', 'enrolled', 'in_progress')
          AND sj.scheduled_date >= $${tsIdx}::date
      )
      OR EXISTS (
        SELECT 1 FROM public.dcc_daily_jobs dj
        WHERE dj.customer_id = c.id
          AND dj.status = 'auto_generated'
          AND dj.job_date >= $${tsIdx}::date
      )
      OR EXISTS (
        SELECT 1 FROM public.contracts ct
        WHERE ct.customer_id = c.id
          AND ct.contract_type = 'dcc'
          AND ct.status = 'active'
          AND ct.end_date >= $${tsIdx}::date
      )
      OR EXISTS (
        SELECT 1 FROM public.work_occurrences wo
        WHERE wo.customer_id = c.id
          AND wo.work_status IN ('unassigned', 'assigned', 'scheduled', 'in_progress', 'pending')
          AND wo.scheduled_date >= $${tsIdx}::date
      )
    )`);
  }

  const normRel = String(relationship || 'all').toLowerCase();
  if (normRel === 'with_contracts') {
    conditions.push(`EXISTS (SELECT 1 FROM public.contracts ct WHERE ct.customer_id = c.id AND ct.status = 'active')`);
  } else if (normRel === 'with_vehicles') {
    conditions.push(`EXISTS (SELECT 1 FROM public.vehicles v WHERE v.customer_id = c.id AND v.deleted_at IS NULL)`);
  } else if (normRel === 'with_solar') {
    conditions.push(`EXISTS (SELECT 1 FROM public.solar_installations si WHERE si.customer_id = c.id AND si.deleted_at IS NULL)`);
  } else if (normRel === 'no_active_services') {
    conditions.push(`NOT EXISTS (SELECT 1 FROM public.contracts ct WHERE ct.customer_id = c.id AND ct.status = 'active')`);
    conditions.push(`NOT EXISTS (SELECT 1 FROM public.bookings bk WHERE bk.customer_id = c.id AND bk.status = 'active')`);
  }

  const normCat = String(serviceCategory || 'all').toLowerCase().trim();
  if (normCat === 'dcc') {
    conditions.push(`EXISTS (
      SELECT 1 FROM public.bookings bk
      LEFT JOIN public.services svc ON svc.id = bk.service_id
      LEFT JOIN public.packages pk ON pk.id = bk.package_id
      WHERE bk.customer_id = c.id AND bk.status = 'active'
        AND bk.asset_type = 'vehicle'
        AND (svc.category = 'dcc' OR pk.name ILIKE '%DCC%' OR pk.name ILIKE '%Daily Car Cleaning%' OR (bk.service_id IS NULL AND bk.package_id IS NULL AND bk.frequency IN ('daily', 'alternate')))
    )`);
  } else if (normCat === 'solar') {
    conditions.push(`(
      EXISTS (SELECT 1 FROM public.solar_installations si WHERE si.customer_id = c.id AND si.deleted_at IS NULL)
      OR EXISTS (SELECT 1 FROM public.bookings bk WHERE bk.customer_id = c.id AND bk.status = 'active' AND bk.asset_type = 'solar')
    )`);
  } else if (normCat === 'car_wash' || normCat === 'detailing') {
    params.push(normCat);
    const catIdx = params.length;
    conditions.push(`(
      EXISTS (
        SELECT 1 FROM public.bookings bk
        LEFT JOIN public.services svc ON svc.id = bk.service_id
        WHERE bk.customer_id = c.id AND bk.status = 'active' AND LOWER(COALESCE(svc.category, '')) = $${catIdx}
      )
      OR EXISTS (
        SELECT 1 FROM public.service_jobs sj
        WHERE sj.customer_id = c.id AND sj.status NOT IN ('cancelled') AND LOWER(COALESCE(sj.service_category, '')) = $${catIdx}
      )
    )`);
  }

  if (routeId) {
    params.push(String(routeId));
    const rIdx = params.length;
    conditions.push(`EXISTS (
      SELECT 1 FROM public.route_stops rs
      JOIN public.routes r ON r.id = rs.route_id AND r.is_active = TRUE
      WHERE rs.is_active = TRUE
        AND r.id::text = $${rIdx}
        AND (
          rs.booking_id IN (SELECT bk.id FROM public.bookings bk WHERE bk.customer_id = c.id AND bk.status = 'active')
          OR rs.vehicle_id IN (SELECT v.id FROM public.vehicles v WHERE v.customer_id = c.id AND v.deleted_at IS NULL)
        )
    )`);
  }

  const normStaff = String(staffAssignment || 'all').toLowerCase();
  if (normStaff === 'assigned') {
    conditions.push(`(
      EXISTS (SELECT 1 FROM public.bookings bk WHERE bk.customer_id = c.id AND bk.status = 'active' AND bk.assigned_dcc_staff_id IS NOT NULL)
      OR EXISTS (
        SELECT 1 FROM public.route_stops rs
        JOIN public.routes r ON r.id = rs.route_id AND r.is_active = TRUE
        WHERE rs.is_active = TRUE AND r.staff_id IS NOT NULL
          AND rs.vehicle_id IN (SELECT v.id FROM public.vehicles v WHERE v.customer_id = c.id AND v.deleted_at IS NULL)
      )
      OR EXISTS (
        SELECT 1 FROM public.service_jobs sj
        WHERE sj.customer_id = c.id AND sj.status IN ('pending', 'requested', 'booked', 'assigned', 'scheduled', 'in_progress') AND sj.assigned_staff_id IS NOT NULL
      )
    )`);
  } else if (normStaff === 'unassigned') {
    conditions.push(`NOT (
      EXISTS (SELECT 1 FROM public.bookings bk WHERE bk.customer_id = c.id AND bk.status = 'active' AND bk.assigned_dcc_staff_id IS NOT NULL)
      OR EXISTS (
        SELECT 1 FROM public.route_stops rs
        JOIN public.routes r ON r.id = rs.route_id AND r.is_active = TRUE
        WHERE rs.is_active = TRUE AND r.staff_id IS NOT NULL
          AND rs.vehicle_id IN (SELECT v.id FROM public.vehicles v WHERE v.customer_id = c.id AND v.deleted_at IS NULL)
      )
      OR EXISTS (
        SELECT 1 FROM public.service_jobs sj
        WHERE sj.customer_id = c.id AND sj.status IN ('pending', 'requested', 'booked', 'assigned', 'scheduled', 'in_progress') AND sj.assigned_staff_id IS NOT NULL
      )
    )`);
  }

  const normSeater = String(seaterType || 'all').toLowerCase();
  if (normSeater === '5_seater' || normSeater === '5_plus_seater') {
    params.push(normSeater);
    conditions.push(`EXISTS (
      SELECT 1 FROM public.vehicles v
      WHERE v.customer_id = c.id AND v.deleted_at IS NULL AND v.seater_type = $${params.length}
    )`);
  }

  const cleanSearch = String(search || '').trim();
  if (cleanSearch) {
    const lowerSearch = cleanSearch.toLowerCase();
    params.push(`%${lowerSearch}%`);
    const pIdx = params.length;
    const rawDigits = lowerSearch.replace(/\D/g, '');
    const normDigits = rawDigits.length === 12 && rawDigits.startsWith('91')
      ? rawDigits.slice(2)
      : rawDigits.length === 11 && rawDigits.startsWith('0')
        ? rawDigits.slice(1)
        : rawDigits;
    let phoneDigitSql = '';
    if (normDigits.length >= 4 && !/[a-z]/.test(lowerSearch)) {
      params.push(`%${normDigits}%`);
      const dIdx = params.length;
      phoneDigitSql = ` OR
      regexp_replace(COALESCE(c.phone, ''), '[^0-9]', '', 'g') LIKE $${dIdx} OR
      regexp_replace(COALESCE(c.alt_phone, ''), '[^0-9]', '', 'g') LIKE $${dIdx}`;
    }
    conditions.push(`(
      LOWER(COALESCE(c.name, '')) LIKE $${pIdx} OR
      COALESCE(c.phone, '') LIKE $${pIdx} OR
      COALESCE(c.alt_phone, '') LIKE $${pIdx}${phoneDigitSql} OR
      LOWER(COALESCE(c.customer_code, '')) LIKE $${pIdx} OR
      LOWER(COALESCE(c.name_hi, '')) LIKE $${pIdx} OR
      LOWER(COALESCE(c.email, '')) LIKE $${pIdx} OR
      c.id::text ILIKE $${pIdx} OR
      EXISTS (
        SELECT 1 FROM public.vehicles v
        WHERE v.customer_id = c.id AND v.deleted_at IS NULL
          AND (LOWER(COALESCE(v.registration_no, '')) LIKE $${pIdx} OR LOWER(COALESCE(v.car_model, '')) LIKE $${pIdx})
      ) OR
      EXISTS (
        SELECT 1 FROM public.service_locations loc
        WHERE loc.customer_id = c.id AND loc.deleted_at IS NULL
          AND (LOWER(COALESCE(loc.address_text, '')) LIKE $${pIdx} OR LOWER(COALESCE(loc.locality, '')) LIKE $${pIdx})
      ) OR
      EXISTS (
        SELECT 1 FROM public.bookings bk
        LEFT JOIN public.staff st ON st.id = bk.assigned_dcc_staff_id
        WHERE bk.customer_id = c.id AND bk.status = 'active'
          AND LOWER(COALESCE(st.name, '')) LIKE $${pIdx}
      ) OR
      EXISTS (
        SELECT 1 FROM public.route_stops rs
        JOIN public.routes r ON r.id = rs.route_id AND r.is_active = TRUE
        LEFT JOIN public.staff rst ON rst.id = r.staff_id
        WHERE rs.is_active = TRUE
          AND rs.vehicle_id IN (SELECT v.id FROM public.vehicles v WHERE v.customer_id = c.id AND v.deleted_at IS NULL)
          AND (LOWER(COALESCE(r.name, '')) LIKE $${pIdx} OR LOWER(COALESCE(rst.name, '')) LIKE $${pIdx})
      )
    )`);
  }

  const dir = String(sortDir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  const orderMap = {
    created_at: `c.created_at ${dir}, c.id DESC`,
    updated_at: `c.updated_at ${dir} NULLS LAST, c.id DESC`,
    name: `LOWER(COALESCE(c.name, '')) ${dir}, c.id DESC`,
    phone: `COALESCE(c.phone, '') ${dir}, c.id DESC`,
    status: `c.is_active ${dir}, LOWER(COALESCE(c.name, '')) ASC, c.id DESC`,
    customer_code: `LOWER(COALESCE(c.customer_code, '')) ${dir}, c.id DESC`
  };
  const orderBySql = orderMap[sortBy] || orderMap.created_at;
  const whereClause = `WHERE ${conditions.join(' AND ')}`;

  const queryParams = [...params, safeLimit, offset];
  const limitIdx = queryParams.length - 1;
  const offsetIdx = queryParams.length;

  const dataSql = `
    SELECT c.*, COUNT(*) OVER()::int AS _total_count
    FROM public.customers c
    ${whereClause}
    ORDER BY ${orderBySql}
    LIMIT $${limitIdx} OFFSET $${offsetIdx}
  `;

  // KPI strip counts use scope/BU/city filters so clicking a status KPI preserves truthful totals
  const summaryParams = [...params, todayIst];
  const todaySummaryIdx = summaryParams.length;

  const [dataRes, summaryRes] = await Promise.all([
    db.query(dataSql, queryParams),
    includeSummary
      ? db.query(
          `SELECT
             COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE c.is_active = TRUE)::int AS active_count,
             COUNT(*) FILTER (WHERE c.is_active = FALSE)::int AS inactive_count,
             COUNT(*) FILTER (
               WHERE EXISTS (
                 SELECT 1 FROM public.service_jobs sj
                 WHERE sj.customer_id = c.id
                   AND sj.status IN ('pending', 'requested', 'booked', 'assigned', 'scheduled', 'enrolled', 'in_progress')
                   AND sj.scheduled_date >= $${todaySummaryIdx}::date
               )
               OR EXISTS (
                 SELECT 1 FROM public.dcc_daily_jobs dj
                 WHERE dj.customer_id = c.id
                   AND dj.status = 'auto_generated'
                   AND dj.job_date >= $${todaySummaryIdx}::date
               )
               OR EXISTS (
                 SELECT 1 FROM public.contracts ct
                 WHERE ct.customer_id = c.id
                   AND ct.contract_type = 'dcc'
                   AND ct.status = 'active'
                   AND ct.end_date >= $${todaySummaryIdx}::date
               )
               OR EXISTS (
                 SELECT 1 FROM public.work_occurrences wo
                 WHERE wo.customer_id = c.id
                   AND wo.work_status IN ('unassigned', 'assigned', 'scheduled', 'in_progress', 'pending')
                   AND wo.scheduled_date >= $${todaySummaryIdx}::date
               )
             )::int AS upcoming_service_count,
             (
               COALESCE((SELECT COUNT(*)::int FROM public.vehicles v WHERE v.customer_id = ANY(ARRAY_AGG(c.id)) AND v.deleted_at IS NULL), 0) +
               COALESCE((SELECT COUNT(*)::int FROM public.solar_installations si WHERE si.customer_id = ANY(ARRAY_AGG(c.id)) AND si.deleted_at IS NULL), 0)
             )::int AS total_assets,
             COALESCE((SELECT COUNT(DISTINCT ct.customer_id)::int FROM public.contracts ct WHERE ct.customer_id = ANY(ARRAY_AGG(c.id)) AND ct.status = 'active'), 0)::int AS active_contracts
           FROM public.customers c
           ${whereClause}`,
          summaryParams
        ).catch(() => null)
      : Promise.resolve(null)
  ]);

  const rawRows = dataRes.rows || [];
  let total = rawRows.length > 0 ? Number(rawRows[0]._total_count || 0) : 0;
  if (rawRows.length === 0 && offset > 0) {
    if (summaryRes && summaryRes.rows && summaryRes.rows[0]) {
      total = Number(summaryRes.rows[0].total || 0);
    } else {
      const cntRes = await db.query(`SELECT COUNT(*)::int AS total FROM public.customers c ${whereClause}`, params);
      total = Number(cntRes.rows?.[0]?.total || 0);
    }
  } else if (summaryRes && summaryRes.rows && summaryRes.rows[0]) {
    total = Number(summaryRes.rows[0].total ?? total);
  }

  const hydrated = await hydrateCustomerRows(rawRows);
  const totalPages = total === 0 ? 0 : Math.ceil(total / safeLimit);

  const summary = summaryRes && summaryRes.rows && summaryRes.rows[0]
    ? {
        total: Number(summaryRes.rows[0].total || 0),
        activeCount: Number(summaryRes.rows[0].active_count || 0),
        inactiveCount: Number(summaryRes.rows[0].inactive_count || 0),
        upcomingServiceCount: Number(summaryRes.rows[0].upcoming_service_count || 0),
        totalAssets: Number(summaryRes.rows[0].total_assets || 0),
        activeContracts: Number(summaryRes.rows[0].active_contracts || 0)
      }
    : undefined;

  return {
    customers: hydrated,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages,
      hasNext: safePage < totalPages,
      hasPrev: safePage > 1
    },
    ...(summary ? { summary } : {})
  };
}

/**
 * Get detailed customer record by ID
 */
async function getCustomerById(id) {
  const customer = await repos.customers.findById(id);
  if (!customer) return null;

  const locations = await repos.serviceLocations.findByCustomerId(customer.id);
  const vehicles = await repos.vehicles.findByCustomerId(customer.id);
  // BRD v1.0: subscriptions/staffAssignments repos removed — use bookings instead
  const bookings = await repos.bookings.findAll({ customerId: customer.id }).catch(() => []);
  const jobs = await repos.serviceJobs.findAll({ customerId: customer.id });

  return {
    customer: omitLeadAttributionFields(customer),
    locations,
    vehicles,
    subscriptions: [],
    subscriptionVehicles: [],
    assignedStaff: null,
    bookings,
    jobs
  };
}

/**
 * Save Customer Workflow (Transactions + Foreign Key Safeguards + Audit Logging)
 */
async function saveCustomer(custData, adminUser = 'admin', { scope = null, client: externalClient = null } = {}) {
  const isLeadRecord = Boolean(custData.isLead || custData.is_lead || custData.tag === 'lead');
  if (!isLeadRecord && custData.agreedPrice !== undefined && custData.agreedPrice !== null && String(custData.agreedPrice).trim() !== '') {
    return {
      success: false,
      statusCode: 400,
      code: 'CLIENT_PRICE_REJECTED',
      error: 'Free-form agreedPrice is not permitted on Customer Creation; pricing is owned by the canonical SEE catalogue.'
    };
  }
  const rawPhone = (custData.customerNumber || custData.phone || custData.custPhone || custData.mobile || '').toString().trim();
  let normPhone = null;

  if (rawPhone) {
    if (!isValidIndianMobile(rawPhone)) {
      return {
        success: false,
        error: 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9). (Invalid Indian mobile number)'
      };
    }
    normPhone = normalizeIndianMobile(rawPhone);
  } else if (!isLeadRecord) {
    return {
      success: false,
      error: 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9). (Invalid Indian mobile number)'
    };
  }

  const custName = (custData.customerName || custData.name || '').trim();
  if (!custName) {
    return { success: false, error: 'Customer name is required.' };
  }

  if (normPhone) {
    const existingByPhone = await repos.customers.findByPhone(normPhone, externalClient, { includeDeleted: true });
    const conflict = buildPhoneConflictResponse(existingByPhone, { isLeadRecord });
    if (conflict) return conflict;
  }

  let leadAttr = {
    leadSource: null,
    referrerCustomerId: null,
    referrerNameSnapshot: null,
    otherSourceName: null,
    quotationDiscussed: false,
    quotedAmount: null
  };
  if (isLeadRecord) {
    leadAttr = await normalizeLeadAttributionAndQuotation(custData, {
      scope,
      leadBuId: custData.businessUnitId || custData.business_unit_id || null, client: externalClient
    });
    if (!leadAttr.valid) {
      return { success: false, statusCode: leadAttr.statusCode || 400, error: leadAttr.error };
    }
  }

  try {
    const execute = async (client) => {
    // Generate globally sequential customer_code / lead_code via database sequence
    const customerCode = await repos.customers.allocateNextCustomerCode(isLeadRecord, client);

    // Auto-transliterate to Hindi if not explicitly provided
    let nameHi = (custData.nameHi || custData.name_hi || '').trim() || null;
    let addressHi = (custData.addressHi || custData.address_hi || '').trim() || null;
    let secAddressHi = (custData.secondaryAddressHi || custData.secondary_address_hi || '').trim() || null;

    if (!nameHi && custName) {
      try { nameHi = await indicService.transliterateName(custName); } catch (e) { nameHi = custName; }
    }
    const addr = (custData.address || custData.addressText || custData.address_text || custData.location || '').trim();
    if (!addressHi && addr) {
      try { addressHi = await indicService.transliterateAddress(addr); } catch (e) { addressHi = addr; }
    }
    const secAddr = (custData.secondaryAddress || custData.secondAddress || '').trim();
    if (!secAddressHi && secAddr) {
      try { secAddressHi = await indicService.transliterateAddress(secAddr); } catch (e) { secAddressHi = secAddr; }
    }

    const rawLeadNotes = custData.leadNotes || custData.lead_notes || custData.notes || null;
    const choiceFallback = String(custData.serviceChoice || '').toLowerCase() === 'both'
      ? 'Car and Solar'
      : String(custData.serviceChoice || '').toLowerCase() === 'solar'
        ? 'Solar Panel Cleaning'
        : String(custData.serviceChoice || '').toLowerCase() === 'car'
          ? 'Daily Car Cleaning'
          : '';
    const rawCat = (custData.serviceCategory || custData.serviceType || custData.interestedService || choiceFallback).trim();
    const hasService = Boolean(rawCat && rawCat.toLowerCase() !== 'none' && !custData.noService && rawCat !== 'No Service');
    const isBothCategory = hasService && (
      String(custData.serviceChoice || '').toLowerCase() === 'both' ||
      /both|car\s*(?:&|and|\+|\/)\s*solar/i.test(rawCat)
    );
    const interestedService = hasService ? (isBothCategory ? 'Car and Solar' : rawCat) : 'None';
    const wantsSolar = hasService && (isBothCategory || /solar/i.test(interestedService));
    const wantsCar = hasService && (isBothCategory || !wantsSolar);
    const isSolarCustomer = wantsSolar && !wantsCar;
    const rawAssetText = (custData.vehicle || custData.vehicleDetails || '').toString().trim();
    const rawVehicleText = (custData.registrationNo || custData.registration_no || (isBothCategory ? (custData.vehicleModel || '') : rawAssetText)).toString().trim();
    const incomingSolarsRaw = Array.isArray(custData.solarInstallations) ? custData.solarInstallations.filter(s => s && Number(s.panelCount ?? s.panel_count) > 0) : [];
    const firstSolarPanels = incomingSolarsRaw[0] ? parseInt(incomingSolarsRaw[0].panelCount ?? incomingSolarsRaw[0].panel_count, 10) : null;
    const customerPanelCount = firstSolarPanels || (wantsSolar ? (parseInt(custData.panelCount || custData.panel_count, 10) || parseSolarPanelCount(rawAssetText) || null) : null);
    const customerSeaterType = wantsCar ? (custData.seaterType || custData.seater_type || '5_seater') : null;
    const carMake = (custData.carMake || custData.car_make || '').trim() || null;
    const carColor = (custData.carColor || custData.car_color || '').trim() || null;

    const incomingLocations = Array.isArray(custData.locations)
      ? custData.locations.filter(l => l && (l.addressText || l.address || l.houseUnitDetails || l.house_unit_details || l.locality))
      : [];
    const hasCoordsOrMaps = Boolean(
      custData.googleMapsUrl ||
      (custData.latitude != null && custData.latitude !== '' && custData.longitude != null && custData.longitude !== '')
    );
    const willHaveLocation = incomingLocations.length > 0 || Boolean(addr) || hasCoordsOrMaps;
    const assetStoredInSolar = wantsSolar && willHaveLocation && (incomingSolarsRaw.length > 0 || (customerPanelCount && customerPanelCount > 0));
    const assetStoredInVehicle = wantsCar && willHaveLocation && Boolean(rawVehicleText || (Array.isArray(custData.vehicles) && custData.vehicles.length > 0));
    let effectiveNotes = custData.notes || null;
    let leadNotes = rawLeadNotes;
    if (isLeadRecord && rawAssetText && !assetStoredInSolar && !assetStoredInVehicle) {
      const assetTag = `[Asset: ${rawAssetText}]`;
      const baseNote = (effectiveNotes || '').trim();
      effectiveNotes = baseNote ? (baseNote.includes(rawAssetText) ? baseNote : `${baseNote}\n${assetTag}`) : assetTag;
      if (typeof leadNotes === 'string') {
        const ln = leadNotes.trim();
        leadNotes = ln ? (ln.includes(rawAssetText) ? ln : `${ln}\n${assetTag}`) : assetTag;
      } else if (!leadNotes) {
        leadNotes = assetTag;
      }
    }
    if (isLeadRecord && wantsCar && !assetStoredInVehicle && (custData.seaterType || custData.seater_type)) {
      const seaterTag = `[Vehicle Type: ${customerSeaterType}]`;
      if (!effectiveNotes || !effectiveNotes.includes(seaterTag)) {
        effectiveNotes = effectiveNotes ? `${effectiveNotes}\n${seaterTag}` : seaterTag;
      }
      if (typeof leadNotes === 'string' && !leadNotes.includes(seaterTag)) {
        leadNotes = leadNotes ? `${leadNotes}\n${seaterTag}` : seaterTag;
      }
    }

    // 1. Create Customer Master
    const customer = await repos.customers.createCustomer({
      customerCode,
      name: custName,
      phone: normPhone,
      altPhone: custData.altPhone || null,
      email: custData.email || null,
      notes: effectiveNotes,
      sourceSheetName: isLeadRecord ? 'Leads' : (custData.sheetName || 'Daily Clean'),
      sourceRowIndex: 0,
      isActive: custData.isActive !== undefined ? Boolean(custData.isActive) : true,
      nameHi,
      addressHi,
      secondaryAddressHi: secAddressHi,
      isLead: isLeadRecord,
      leadStage: isLeadRecord ? (custData.leadStage || custData.leadStatus || 'open') : null,
      leadSource: isLeadRecord ? leadAttr.leadSource : null,
      referrerCustomerId: isLeadRecord ? leadAttr.referrerCustomerId : null,
      referrerNameSnapshot: isLeadRecord ? leadAttr.referrerNameSnapshot : null,
      otherSourceName: isLeadRecord ? leadAttr.otherSourceName : null,
      quotationDiscussed: isLeadRecord ? leadAttr.quotationDiscussed : false,
      quotedAmount: isLeadRecord ? leadAttr.quotedAmount : null,
      leadNotes: leadNotes,
      interestedService: interestedService,
      businessUnitId: custData.businessUnitId || custData.business_unit_id || null,
      cityId: custData.cityId || custData.city_id || null,
      zoneId: custData.zoneId || custData.zone_id || null,
      carMake,
      carColor,
      panelCount: customerPanelCount
    }, client);

    // 2. Create Service Locations (Multi-Location System)
    let primaryLocation = null;

    if (incomingLocations.length > 0) {
      const hasExplicitPrimary = incomingLocations.some(l => l.isPrimary || l.is_primary);
      for (let idx = 0; idx < incomingLocations.length; idx++) {
        const item = incomingLocations[idx];
        const isPrim = hasExplicitPrimary ? Boolean(item.isPrimary || item.is_primary) : (idx === 0);
        const hasStructuredSignal = Boolean(
          item.addressVersion === 'v1' ||
          item.houseUnitDetails !== undefined || item.house_unit_details !== undefined ||
          item.locality !== undefined ||
          item.addressType !== undefined || item.address_type !== undefined
        );
        const hasLegacyText = Boolean((item.addressText || item.address || '').trim());
        const allowLegacyFallback = !hasStructuredSignal && hasLegacyText && item.addressVersion !== 'v1';

        const validation = addressFoundationService.validateStructuredAddress(
          {
            ...item,
            label: item.label || item.locationName || item.name || (isPrim ? 'Home' : `Location ${idx + 1}`),
            isPrimary: isPrim
          },
          { allowLegacyFallback }
        );
        if (!validation.valid) {
          const err = new Error(validation.message || 'Invalid service address');
          err.statusCode = 400;
          throw err;
        }
        const vData = validation.data;

        const aText = vData.addressText;
        let aHi = (item.addressTextHi || item.addressHi || '').trim() || null;
        if (!aHi && aText) {
          try { aHi = await indicService.transliterateAddress(aText); } catch (e) { aHi = aText; }
        }
        const mUrl = vData.googleMapsUrl;
        let lat = vData.latitude;
        let lng = vData.longitude;
        if ((lat == null || lng == null || isNaN(lat) || isNaN(lng)) && mUrl) {
          const coords = extractCoordinates(mUrl);
          if (coords.latitude != null) {
            lat = coords.latitude;
            lng = coords.longitude;
          }
        }

        const createdLoc = await repos.serviceLocations.createLocation({
          customerId: customer.id,
          label: vData.label,
          locationName: vData.locationName,
          addressType: vData.addressType,
          addressText: aText,
          addressTextHi: aHi,
          houseUnitDetails: vData.houseUnitDetails,
          locality: vData.locality,
          buildingSociety: vData.buildingSociety,
          streetRoad: vData.streetRoad,
          landmark: vData.landmark,
          gateEntryInstructions: vData.gateEntryInstructions,
          addressNotes: vData.addressNotes,
          onsiteContactName: vData.onsiteContactName,
          onsiteContactMobile: vData.onsiteContactMobile,
          legacyAddressText: vData.legacyAddressText,
          needsAddressReview: vData.needsAddressReview,
          googleMapsUrl: mUrl,
          latitude: lat,
          longitude: lng,
          locationSource: vData.locationSource || (lat != null && lng != null ? 'maps_url' : null),
          locationVerifiedAt: vData.locationVerifiedAt || (lat != null && lng != null ? new Date().toISOString() : null),
          parkingDetails: vData.parkingDetails,
          cityId: item.cityId || item.city_id || custData.cityId || custData.city_id || null,
          zoneId: item.zoneId || item.zone_id || custData.zoneId || custData.zone_id || null,
          isPrimary: isPrim,
          isActive: true
        }, client);

        if (isPrim && !primaryLocation) {
          primaryLocation = createdLoc;
        }
      }
      if (!primaryLocation && incomingLocations.length > 0) {
        const allLocs = await repos.serviceLocations.findByCustomerId(customer.id, { client });
        primaryLocation = allLocs[0] || null;
      }
    } else {
      // Legacy single / secondary location fallback
      if (addr || hasCoordsOrMaps) {
        let lat = custData.latitude != null && custData.latitude !== '' ? parseFloat(custData.latitude) : null;
        let lng = custData.longitude != null && custData.longitude !== '' ? parseFloat(custData.longitude) : null;
        if ((lat == null || lng == null || isNaN(lat) || isNaN(lng)) && custData.googleMapsUrl) {
          const coords = extractCoordinates(custData.googleMapsUrl);
          if (coords.latitude != null) { lat = coords.latitude; lng = coords.longitude; }
        }
        primaryLocation = await repos.serviceLocations.createLocation({
          customerId: customer.id,
          label: custData.addressLabel || custData.label || custData.locationName || 'Home',
          locationName: custData.locationName || custData.addressLabel || 'Home',
          addressType: 'primary',
          addressText: addr || 'Varanasi',
          addressTextHi: addressHi,
          googleMapsUrl: custData.googleMapsUrl || null,
          latitude: lat,
          longitude: lng,
          parkingDetails: custData.parkingDetails || null,
          isPrimary: true,
          isActive: true
        }, client);
      }

      // Secondary Location if provided
      if (secAddr) {
        let secLat = custData.secondaryLatitude != null ? parseFloat(custData.secondaryLatitude) : null;
        let secLng = custData.secondaryLongitude != null ? parseFloat(custData.secondaryLongitude) : null;
        const secUrl = custData.secondaryMapsUrl || custData.secondGoogleMapsUrl || null;
        if ((secLat == null || secLng == null || isNaN(secLat) || isNaN(secLng)) && secUrl) {
          const coords = extractCoordinates(secUrl);
          if (coords.latitude != null) { secLat = coords.latitude; secLng = coords.longitude; }
        }
        await repos.serviceLocations.createLocation({
          customerId: customer.id,
          locationName: custData.secondaryLocationName || 'Office / Alternate',
          addressType: 'secondary',
          addressText: secAddr,
          addressTextHi: secAddressHi,
          googleMapsUrl: secUrl,
          latitude: secLat,
          longitude: secLng,
          parkingDetails: custData.secondaryParkingDetails || custData.secondParkingDetails || null,
          isPrimary: false,
          isActive: true
        }, client);
      }
    }

    // 3. Create Vehicles (prefer explicit vehicles[] array when supplied)
    const createdVehicles = [];
    if (Array.isArray(custData.vehicles) && custData.vehicles.length > 0) {
      const seenPlates = new Set();
      for (let i = 0; i < custData.vehicles.length; i++) {
        const vItem = custData.vehicles[i];
        if (!vItem || typeof vItem !== 'object') continue;
        const rawReg = String(vItem.registration_no ?? vItem.registrationNo ?? vItem.reg ?? '').trim();
        const isPendingFlag = Boolean(vItem.platePending || vItem.plate_pending) || isPendingPlate(rawReg) || !rawReg;
        let rawModel = String(vItem.car_model ?? vItem.carModel ?? vItem.brand_or_model ?? vItem.brandOrModel ?? vItem.model ?? '').trim();
        let reg = isPendingFlag ? null : rawReg.toUpperCase().slice(0, 20);
        if (!isPendingFlag && rawReg && !rawModel && /[()\-–—]/.test(rawReg)) {
          const parsed = parseVehicleString(rawReg);
          reg = parsed.reg;
          rawModel = parsed.model;
        }
        if (reg) {
          const compactPlate = reg.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
          if (seenPlates.has(compactPlate)) {
            throw new Error(`Duplicate car registration number '${reg}' is not allowed for the same customer.`);
          }
          seenPlates.add(compactPlate);
          if (!/^(TEST|SEE03)/i.test(compactPlate) && !/TEST/i.test(compactPlate)) {
            const formatted = formatIndianGovtPlate(reg);
            if (!formatted) {
              throw new Error(`Invalid car registration number '${reg}'. Must follow Indian Govt. norms (e.g. UP 65 AP 5055 or 22 BH 1234 AA).`);
            }
            reg = formatted;
          }
        }
        const veh = await repos.vehicles.createVehicle({
          customerId: customer.id,
          defaultLocationId: primaryLocation?.id || null,
          registrationNo: reg,
          platePending: isPendingFlag,
          verificationStatus: isPendingFlag ? 'pending_registration' : 'unverified',
          brandOrModel: rawModel || null,
          vehicleType: vItem.vehicle_type || vItem.vehicleType || 'Car',
          photoUrl: vItem.photo_url || vItem.photoUrl || vItem.photo || (i === 0 ? (custData.photoUrl || custData.photo || null) : null),
          isActive: true,
          carMake: (vItem.car_make ?? vItem.carMake ?? carMake) || null,
          carColor: (vItem.car_color ?? vItem.carColor ?? carColor) || null,
          seaterType: (vItem.seater_type ?? vItem.seaterType ?? customerSeaterType) || '5_seater'
        }, client);
        createdVehicles.push(veh);
      }
    } else if (wantsCar) {
      const rawVehicles = [];
      if (rawVehicleText) {
        rawVehicles.push({
          raw: rawVehicleText,
          photo: custData.photoUrl || custData.photo || ''
        });
      }
      if (custData.secondVehicleDetails || custData.vehicle2) {
        rawVehicles.push({
          raw: custData.secondVehicleDetails || custData.vehicle2,
          photo: custData.secondVehiclePhoto || custData.photo2 || ''
        });
      }
      if (custData.thirdVehicleDetails || custData.vehicle3) {
        rawVehicles.push({
          raw: custData.thirdVehicleDetails || custData.vehicle3,
          photo: custData.thirdVehiclePhoto || custData.photo3 || ''
        });
      }

      for (let i = 0; i < rawVehicles.length; i++) {
        const vItem = rawVehicles[i];
        const parsed = parseVehicleString(vItem.raw);
        if (parsed.reg && (primaryLocation || !isLeadRecord)) {
          const veh = await repos.vehicles.createVehicle({
            customerId: customer.id,
            defaultLocationId: primaryLocation?.id || null,
            registrationNo: parsed.reg,
            brandOrModel: parsed.model || null,
            vehicleType: 'Car',
            photoUrl: vItem.photo || null,
            isActive: true,
            carMake,
            carColor,
            seaterType: customerSeaterType || '5_seater'
          }, client);
          createdVehicles.push(veh);
        }
      }
    }

    // 3b. Create Solar Installations (if provided and primaryLocation exists)
    const createdSolars = [];
    if (primaryLocation) {
      const solarItemsToCreate = incomingSolarsRaw.length > 0
        ? incomingSolarsRaw
        : ((wantsSolar && customerPanelCount && customerPanelCount > 0)
            ? [{ panelCount: customerPanelCount, kwLoad: custData.kwLoad ?? custData.kw_load ?? null, notes: custData.solarNotes || (!isBothCategory ? rawAssetText : null) || null }]
            : []);

      for (const sItem of solarItemsToCreate) {
        const panels = parseInt(sItem.panelCount ?? sItem.panel_count, 10);
        if (!Number.isInteger(panels) || panels <= 0) continue;
        const kwRaw = sItem.kwLoad ?? sItem.kw_load ?? sItem.capacityKw ?? sItem.capacity_kw ?? null;
        const kw = (kwRaw !== null && kwRaw !== undefined && kwRaw !== '' && Number(kwRaw) > 0) ? Number(kwRaw) : null;
        const createdSolar = await repos.solarInstallations.createSolarInstallation({
          customerId: customer.id,
          locationId: primaryLocation.id,
          siteLabel: (sItem.siteLabel || sItem.site_label || '').trim() || null,
          panelCount: panels,
          kwLoad: kw,
          notes: (sItem.notes || '').trim() || null
        }, client);
        createdSolars.push(createdSolar);
      }
    }

    if (isLeadRecord) {
      await repos.auditLogs.logChange({
        entityType: 'customer',
        entityId: customer.id,
        action: 'create_lead',
        changedBy: adminUser,
        afterState: {
          customerCode,
          name: custName,
          phone: normPhone,
          isLead: true,
          leadSource: leadAttr.leadSource,
          quotationDiscussed: leadAttr.quotationDiscussed,
          quotedAmount: leadAttr.quotedAmount
        }
      }, client);

      return {
        success: true,
        id: customer.id,
        customerId: customer.id,
        customerCode: customer.customer_code,
        isLead: true,
        lead: customer,
        customer,
        location: primaryLocation || null,
        message: 'Lead captured successfully'
      };
    }

    // 4. Business Ownership Rule (Section 3.1 / 3.2 / 3.3):
    // Customer creation MUST NOT auto-create bookings, service jobs, staff assignments,
    // route stops, or DCC daily jobs. Bookings & dispatch belong exclusively to Assign Booking / Contracts.

    // 5. Audit Trail
    await repos.auditLogs.logChange({
      entityType: 'customer',
      entityId: customer.id,
      action: 'create',
      changedBy: adminUser,
      afterState: {
        customerCode,
        name: custName,
        phone: normPhone,
        email: custData.email || null,
        businessUnitId: customer.business_unit_id || custData.businessUnitId || null,
        cityId: customer.city_id || custData.cityId || null,
        zoneId: customer.zone_id || custData.zoneId || null,
        locationsCreated: primaryLocation ? (incomingLocations.length || 1) : 0,
        vehiclesCreated: createdVehicles.length,
        solarInstallationsCreated: createdSolars.length
      }
    }, client);

    return {
      success: true,
      id: customer.id,
      customerId: customer.id,
      customerCode: customer.customer_code,
      customer: {
        ...customer,
        id: customer.id,
        customerCode: customer.customer_code
      },
      location: primaryLocation || null,
      vehicles: createdVehicles,
      solarInstallations: createdSolars,
      hasService: false,
      message: 'Customer profile saved successfully'
    };
  };
    return await (externalClient ? execute(externalClient) : db.withTransaction(execute));
  } catch (err) {
    if (externalClient) throw err;
    if (normPhone && isUniquePhoneViolation(err)) {
      return await resolvePhoneUniqueViolation(normPhone, { isLeadRecord });
    }
    throw err;
  }
}

/**
 * Update Customer Workflow
 */
async function updateCustomer(custData, adminUser = 'admin') {
  const custId = custData.id;
  let customer = null;

  if (custId) {
    customer = await repos.customers.findById(custId);
  }
  if (!customer && custData.customerNumber && custData.customerName) {
    const normPhone = normalizeIndianMobile(custData.customerNumber);
    const existing = await repos.customers.findByPhone(normPhone);
    customer = existing.find(c => c.name.toLowerCase() === custData.customerName.toLowerCase()) || null;
  }
  if (!customer && custData.rowIndex) {
    const rowIdx = parseInt(custData.rowIndex, 10);
    if (!isNaN(rowIdx) && rowIdx > 0) {
      const byRow = await db.query('SELECT * FROM public.customers WHERE source_row_index = $1 AND deleted_at IS NULL LIMIT 1', [rowIdx]);
      customer = byRow.rows[0] || null;
    }
  }

  if (!customer) {
    // If updating a record not yet in Neon, create it
    return saveCustomer(custData, adminUser);
  }

  if (custData.agreedPrice !== undefined && custData.agreedPrice !== null && String(custData.agreedPrice).trim() !== '') {
    return {
      success: false,
      statusCode: 400,
      code: 'CLIENT_PRICE_REJECTED',
      error: 'Free-form agreedPrice is not permitted on Customer Update; pricing is owned by the canonical SEE catalogue.'
    };
  }

  const rawIncomingPhone = (custData.customerNumber ?? custData.phone ?? custData.custPhone ?? custData.mobile);
  let validatedIncomingPhone = undefined;
  if (rawIncomingPhone !== undefined && String(rawIncomingPhone).trim() !== '') {
    if (!isValidIndianMobile(rawIncomingPhone)) {
      return {
        success: false,
        statusCode: 400,
        error: 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9). (Invalid Indian mobile number)'
      };
    }
    validatedIncomingPhone = normalizeIndianMobile(rawIncomingPhone);
    if (validatedIncomingPhone !== customer.phone) {
      const existingByPhone = await repos.customers.findByPhone(validatedIncomingPhone, null, { includeDeleted: true });
      const conflict = buildPhoneConflictResponse(existingByPhone, { excludeId: customer.id });
      if (conflict) return conflict;
    }
  }

  try {
    return await db.withTransaction(async (client) => {
    const rawBefore = await getCustomerById(customer.id);

    // 1. Update Customer Core (Strict Partial Update — never clear omitted fields)
    const normPhone = validatedIncomingPhone !== undefined ? validatedIncomingPhone : customer.phone;
    const hasNameInput = custData.customerName !== undefined || custData.name !== undefined;
    const rawNameVal = custData.customerName !== undefined ? custData.customerName : custData.name;
    const finalName = hasNameInput ? String(rawNameVal || '').trim() : customer.name;
    if (hasNameInput && !finalName) {
      return { success: false, statusCode: 400, error: 'Customer name cannot be empty.' };
    }
    const finalNotes = custData.staffNotes !== undefined ? custData.staffNotes : (custData.notes !== undefined ? custData.notes : undefined);

    let nameHi = custData.nameHi !== undefined ? custData.nameHi : custData.name_hi;
    let addressHi = custData.addressHi !== undefined ? custData.addressHi : custData.address_hi;
    let secAddressHi = custData.secondaryAddressHi !== undefined ? custData.secondaryAddressHi : custData.secondary_address_hi;

    if (nameHi === undefined && hasNameInput && finalName) {
      if (customer.name_hi && finalName === customer.name) {
        nameHi = customer.name_hi;
      } else {
        try { nameHi = await indicService.transliterateName(finalName); } catch (e) { nameHi = finalName; }
      }
    }

    const addr = (custData.address || custData.location || '').trim();
    if (addressHi === undefined && addr) {
      try { addressHi = await indicService.transliterateAddress(addr); } catch (e) { addressHi = addr; }
    }

    const secAddr = (custData.secondaryAddress || '').trim();
    if (secAddressHi === undefined && secAddr) {
      try { secAddressHi = await indicService.transliterateAddress(secAddr); } catch (e) { secAddressHi = secAddr; }
    }

    const carMakeUpdate = custData.carMake !== undefined ? custData.carMake : custData.car_make;
    const carColorUpdate = custData.carColor !== undefined ? custData.carColor : custData.car_color;

    const reqCat = (custData.serviceCategory || custData.serviceType || custData.interestedService || '').toString().trim();
    let normCategory = undefined;
    if (!custData.profileOnly && reqCat) {
      if (/solar/i.test(reqCat)) normCategory = 'Solar Panel Cleaning';
      else if (/interior/i.test(reqCat)) normCategory = 'Interior Detailing';
      else if (/exterior/i.test(reqCat)) normCategory = 'Exterior Detailing';
      else if (/wash/i.test(reqCat)) normCategory = 'Car Washing';
      else if (/daily/i.test(reqCat) || /dcc/i.test(reqCat)) normCategory = 'Daily Car Cleaning';
    }

    let resolvedIsActive = undefined;
    if (custData.isActive !== undefined) {
      resolvedIsActive = Boolean(custData.isActive);
    } else if (custData.active !== undefined) {
      resolvedIsActive = custData.active === 'Yes' || custData.active === true;
    } else if (custData.status !== undefined && ['active', 'inactive'].includes(String(custData.status).toLowerCase())) {
      resolvedIsActive = String(custData.status).toLowerCase() === 'active';
    }

    const corePatch = {};
    if (hasNameInput) corePatch.name = finalName;
    if (validatedIncomingPhone !== undefined) corePatch.phone = validatedIncomingPhone;
    if (custData.altPhone !== undefined) corePatch.altPhone = custData.altPhone;
    if (custData.email !== undefined) corePatch.email = custData.email;
    if (finalNotes !== undefined) corePatch.notes = finalNotes;
    if (resolvedIsActive !== undefined) corePatch.isActive = resolvedIsActive;
    if (nameHi !== undefined) corePatch.nameHi = nameHi;
    if (custData.businessUnitId !== undefined || custData.business_unit_id !== undefined) {
      corePatch.businessUnitId = custData.businessUnitId !== undefined ? custData.businessUnitId : custData.business_unit_id;
    }
    if (custData.cityId !== undefined || custData.city_id !== undefined) {
      corePatch.cityId = custData.cityId !== undefined ? custData.cityId : custData.city_id;
    }
    if (custData.zoneId !== undefined || custData.zone_id !== undefined) {
      corePatch.zoneId = custData.zoneId !== undefined ? custData.zoneId : custData.zone_id;
    }
    if (!custData.profileOnly) {
      if (carMakeUpdate !== undefined) corePatch.carMake = carMakeUpdate;
      if (carColorUpdate !== undefined) corePatch.carColor = carColorUpdate;
      if (normCategory !== undefined) corePatch.interestedService = normCategory;
    }
    if (custData.leadStatus !== undefined || custData.lead_status !== undefined) {
      corePatch.leadStatus = custData.leadStatus !== undefined ? custData.leadStatus : custData.lead_status;
    }

    await repos.customers.updateCustomer(customer.id, corePatch, client);

    if (custData.profileOnly) {
      await repos.auditLogs.logChange({
        entityType: 'customer',
        entityId: customer.id,
        action: 'update',
        changedBy: adminUser,
        beforeState: {
          name: rawBefore.customer.name,
          phone: rawBefore.customer.phone,
          email: rawBefore.customer.email || null,
          notes: rawBefore.customer.notes || null,
          isActive: rawBefore.customer.is_active,
          businessUnitId: rawBefore.customer.business_unit_id || null,
          cityId: rawBefore.customer.city_id || null,
          zoneId: rawBefore.customer.zone_id || null
        },
        afterState: {
          name: finalName,
          phone: normPhone,
          email: custData.email !== undefined ? (custData.email || null) : (rawBefore.customer.email || null),
          notes: finalNotes !== undefined ? (finalNotes || null) : (rawBefore.customer.notes || null),
          isActive: resolvedIsActive !== undefined ? resolvedIsActive : rawBefore.customer.is_active,
          businessUnitId: corePatch.businessUnitId !== undefined ? corePatch.businessUnitId : (rawBefore.customer.business_unit_id || null),
          cityId: corePatch.cityId !== undefined ? corePatch.cityId : (rawBefore.customer.city_id || null),
          zoneId: corePatch.zoneId !== undefined ? corePatch.zoneId : (rawBefore.customer.zone_id || null),
          profileOnly: true
        }
      }, client);

      return {
        success: true,
        customerId: customer.id,
        profileOnly: true,
        message: 'Customer profile updated successfully'
      };
    }

    // 2. Synchronize Service Locations (Multi-Location System)
    let primaryLoc = null;
    if (Array.isArray(custData.locations)) {
      const incomingLocations = custData.locations.filter(l => l && (l.addressText || l.address));
      const existingLocs = await repos.serviceLocations.findByCustomerId(customer.id, { client });
      const incomingIds = new Set(incomingLocations.map(l => l.id).filter(Boolean));

      // Soft delete locations not present in incoming list
      for (const exLoc of existingLocs) {
        if (!incomingIds.has(exLoc.id)) {
          await repos.serviceLocations.softDelete(exLoc.id, client);
        }
      }

      let hasExplicitPrimary = incomingLocations.some(l => l.isPrimary || l.is_primary);
      for (let idx = 0; idx < incomingLocations.length; idx++) {
        const item = incomingLocations[idx];
        const isPrim = hasExplicitPrimary ? Boolean(item.isPrimary || item.is_primary) : (idx === 0);
        const lName = (item.locationName || item.name || item.addressType || (isPrim ? 'Home' : `Location ${idx + 1}`)).trim();
        const aType = (item.addressType || (isPrim ? 'primary' : 'other')).trim().toLowerCase();
        const aText = (item.addressText || item.address || '').trim();
        let aHi = (item.addressTextHi || item.addressHi || '').trim() || null;
        if (!aHi && aText) {
          try { aHi = await indicService.transliterateAddress(aText); } catch (e) { aHi = aText; }
        }
        const mUrl = (item.googleMapsUrl || item.mapsUrl || item.mapLink || '').trim() || null;
        let lat = item.latitude != null ? parseFloat(item.latitude) : null;
        let lng = item.longitude != null ? parseFloat(item.longitude) : null;
        if ((lat == null || lng == null || isNaN(lat) || isNaN(lng)) && mUrl) {
          const coords = extractCoordinates(mUrl);
          if (coords.latitude != null) {
            lat = coords.latitude;
            lng = coords.longitude;
          }
        }
        const pDetails = (item.parkingDetails || item.parking || '').trim() || null;

        if (item.id && existingLocs.some(e => e.id === item.id)) {
          const updated = await repos.serviceLocations.updateLocation(item.id, {
            locationName: lName,
            addressType: aType,
            addressText: aText,
            addressTextHi: aHi,
            googleMapsUrl: mUrl,
            latitude: lat,
            longitude: lng,
            parkingDetails: pDetails,
            isPrimary: isPrim,
            isActive: true
          }, client);
          if (isPrim && !primaryLoc) primaryLoc = updated;
        } else {
          const created = await repos.serviceLocations.createLocation({
            customerId: customer.id,
            locationName: lName,
            addressType: aType,
            addressText: aText,
            addressTextHi: aHi,
            googleMapsUrl: mUrl,
            latitude: lat,
            longitude: lng,
            parkingDetails: pDetails,
            isPrimary: isPrim,
            isActive: true
          }, client);
          if (isPrim && !primaryLoc) primaryLoc = created;
        }
      }
      if (!primaryLoc) {
        primaryLoc = await repos.serviceLocations.findPrimaryByCustomerId(customer.id, client);
      }
    } else {
      // Fallback: Update / Upsert Primary Location
      primaryLoc = await repos.serviceLocations.findPrimaryByCustomerId(customer.id, client);
      if (addr) {
        let lat = custData.latitude != null ? parseFloat(custData.latitude) : null;
        let lng = custData.longitude != null ? parseFloat(custData.longitude) : null;
        if ((lat == null || lng == null || isNaN(lat) || isNaN(lng)) && custData.googleMapsUrl) {
          const coords = extractCoordinates(custData.googleMapsUrl);
          if (coords.latitude != null) { lat = coords.latitude; lng = coords.longitude; }
        }
        if (primaryLoc) {
          await repos.serviceLocations.updateLocation(primaryLoc.id, {
            locationName: custData.locationName || primaryLoc.location_name || 'Home',
            addressText: addr,
            addressTextHi: addressHi,
            googleMapsUrl: custData.googleMapsUrl,
            latitude: lat,
            longitude: lng,
            parkingDetails: custData.parkingDetails
          }, client);
        } else {
          primaryLoc = await repos.serviceLocations.createLocation({
            customerId: customer.id,
            locationName: custData.locationName || 'Home',
            addressType: 'primary',
            addressText: addr,
            addressTextHi: addressHi,
            googleMapsUrl: custData.googleMapsUrl,
            latitude: lat,
            longitude: lng,
            parkingDetails: custData.parkingDetails,
            isPrimary: true
          }, client);
        }
      }

      // 2b. Update / Upsert Secondary Location
      const custLocs = await repos.serviceLocations.findByCustomerId(customer.id, { client });
      let secondaryLoc = custLocs.find(l => !l.is_primary) || null;
      if (secAddr) {
        let secLat = custData.secondaryLatitude != null ? parseFloat(custData.secondaryLatitude) : null;
        let secLng = custData.secondaryLongitude != null ? parseFloat(custData.secondaryLongitude) : null;
        const secUrl = custData.secondaryMapsUrl || custData.secondGoogleMapsUrl || '';
        if ((secLat == null || secLng == null || isNaN(secLat) || isNaN(secLng)) && secUrl) {
          const coords = extractCoordinates(secUrl);
          if (coords.latitude != null) { secLat = coords.latitude; secLng = coords.longitude; }
        }
        if (secondaryLoc) {
          await repos.serviceLocations.updateLocation(secondaryLoc.id, {
            locationName: custData.secondaryLocationName || secondaryLoc.location_name || 'Office / Alternate',
            addressText: secAddr,
            addressTextHi: secAddressHi,
            googleMapsUrl: secUrl,
            latitude: secLat,
            longitude: secLng,
            parkingDetails: custData.secondaryParkingDetails || ''
          }, client);
        } else {
          await repos.serviceLocations.createLocation({
            customerId: customer.id,
            locationName: custData.secondaryLocationName || 'Office / Alternate',
            addressType: 'secondary',
            addressText: secAddr,
            addressTextHi: secAddressHi,
            googleMapsUrl: secUrl,
            latitude: secLat,
            longitude: secLng,
            parkingDetails: custData.secondaryParkingDetails || '',
            isPrimary: false
          }, client);
        }
      }
    }

    // 3. Update / Upsert Vehicle (prefer explicit vehicles[] array when supplied)
    if (Array.isArray(custData.vehicles)) {
      const incomingRaw = custData.vehicles.filter(v => v && typeof v === 'object');
      const normalizedIncoming = [];
      const seenPlates = new Set();
      for (const vItem of incomingRaw) {
        const rawReg = String(vItem.registration_no ?? vItem.registrationNo ?? vItem.reg ?? '').trim();
        const isPendingFlag = Boolean(vItem.platePending || vItem.plate_pending) || isPendingPlate(rawReg) || !rawReg;
        let rawModel = String(vItem.car_model ?? vItem.carModel ?? vItem.brand_or_model ?? vItem.brandOrModel ?? vItem.model ?? '').trim();
        let reg = isPendingFlag ? null : rawReg.toUpperCase().slice(0, 20);
        if (!isPendingFlag && rawReg && !rawModel && /[()\-–—]/.test(rawReg)) {
          const parsed = parseVehicleString(rawReg);
          reg = parsed.reg;
          rawModel = parsed.model;
        }
        if (reg) {
          const compactPlate = reg.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
          if (seenPlates.has(compactPlate)) {
            throw new Error(`Duplicate car registration number '${reg}' is not allowed for the same customer.`);
          }
          seenPlates.add(compactPlate);
          if (!/TEST|SEE03/i.test(compactPlate)) {
            const formatted = formatIndianGovtPlate(reg);
            if (!formatted) {
              throw new Error(`Invalid car registration number '${reg}'. Must follow Indian Govt. norms (e.g. UP 65 AP 5055 or 22 BH 1234 AA).`);
            }
            reg = formatted;
          }
        }
        const hasExplicitPhoto =
          vItem.photo_url !== undefined ||
          vItem.photoUrl !== undefined ||
          vItem.photo !== undefined;
        normalizedIncoming.push({
          id: vItem.id || null,
          registrationNo: reg,
          platePending: isPendingFlag,
          verificationStatus: isPendingFlag ? 'pending_registration' : undefined,
          brandOrModel: rawModel || null,
          vehicleType: vItem.vehicle_type || vItem.vehicleType || 'Car',
          photoUrl: hasExplicitPhoto ? (vItem.photo_url || vItem.photoUrl || vItem.photo || null) : undefined,
          carMake: vItem.car_make !== undefined ? vItem.car_make : (vItem.carMake !== undefined ? vItem.carMake : carMakeUpdate),
          carColor: vItem.car_color !== undefined ? vItem.car_color : (vItem.carColor !== undefined ? vItem.carColor : carColorUpdate),
          seaterType: vItem.seater_type || vItem.seaterType || custData.seaterType || custData.seater_type || '5_seater'
        });
      }

      if (normalizedIncoming.length > 0) {
        const existingVehs = await repos.vehicles.findByCustomerId(customer.id, { client });
        const matchedExistingIds = new Set();
        const assignments = new Array(normalizedIncoming.length).fill(null);

        // Pass 1: Match by explicit ID
        normalizedIncoming.forEach((inc, idx) => {
          if (!inc.id) return;
          const match = existingVehs.find(ev => ev.id === inc.id && !matchedExistingIds.has(ev.id));
          if (match) {
            assignments[idx] = match;
            matchedExistingIds.add(match.id);
          }
        });

        // Pass 2: Match by normalized registration_no
        normalizedIncoming.forEach((inc, idx) => {
          if (assignments[idx]) return;
          const normIncReg = inc.registrationNo.replace(/\s+/g, '').toUpperCase();
          const match = existingVehs.find(ev =>
            !matchedExistingIds.has(ev.id) &&
            String(ev.registration_no || '').replace(/\s+/g, '').toUpperCase() === normIncReg
          );
          if (match) {
            assignments[idx] = match;
            matchedExistingIds.add(match.id);
          }
        });

        // Pass 3: Positional pairing for remaining unmatched (preserves vehicle IDs for route_stops & contracts when editing plate)
        const remainingExisting = existingVehs.filter(ev => !matchedExistingIds.has(ev.id));
        let remCursor = 0;
        normalizedIncoming.forEach((inc, idx) => {
          if (!assignments[idx] && remCursor < remainingExisting.length) {
            assignments[idx] = remainingExisting[remCursor++];
            matchedExistingIds.add(assignments[idx].id);
          }
        });

        const customerBookings = await repos.bookings.findByCustomerId(customer.id, client).catch(() => []);
        const activeBookingForVehs = customerBookings.find(b => b.status === 'active' && b.frequency === 'daily') || null;
        const targetPrimLoc = primaryLoc || await repos.serviceLocations.findPrimaryByCustomerId(customer.id, client);

        for (let idx = 0; idx < normalizedIncoming.length; idx++) {
          const inc = normalizedIncoming[idx];
          const existingMatch = assignments[idx];
          if (existingMatch) {
            await repos.vehicles.updateVehicle(existingMatch.id, {
              registrationNo: inc.registrationNo,
              brandOrModel: inc.brandOrModel !== null ? inc.brandOrModel : (inc.carMake !== undefined ? undefined : (existingMatch.car_model ?? existingMatch.brand_or_model)),
              vehicleType: inc.vehicleType || existingMatch.vehicle_type,
              photoUrl: inc.photoUrl !== undefined ? inc.photoUrl : existingMatch.photo_url,
              carMake: inc.carMake !== undefined ? inc.carMake : existingMatch.car_make,
              carColor: inc.carColor !== undefined ? inc.carColor : existingMatch.car_color,
              seaterType: inc.seaterType || existingMatch.seater_type
            }, client);
          } else {
            const createdVeh = await repos.vehicles.createVehicle({
              customerId: customer.id,
              defaultLocationId: targetPrimLoc?.id || null,
              registrationNo: inc.registrationNo,
              brandOrModel: inc.brandOrModel,
              vehicleType: inc.vehicleType || 'Car',
              photoUrl: inc.photoUrl || custData.photoUrl || null,
              carMake: inc.carMake || null,
              carColor: inc.carColor || null,
              seaterType: inc.seaterType || '5_seater'
            }, client);
            if (normCategory === 'Daily Car Cleaning') {
              let dccSvc = null;
              try {
                const svcs = await repos.catalog.findAllServices({ category: 'dcc', activeOnly: true, client });
                dccSvc = svcs && svcs[0] ? svcs[0] : null;
              } catch (e) {}

              let pkg = null;
              if (activeBookingForVehs?.package_id) {
                try { pkg = await repos.catalog.findPackageById(activeBookingForVehs.package_id, client); } catch (e) {}
              } else if (custData.packageId) {
                try { pkg = await repos.catalog.findPackageById(custData.packageId, client); } catch (e) {}
              } else if (custData.package && custData.package !== 'DCC ONLY' && custData.package !== 'None') {
                try {
                  const allPkgs = await repos.catalog.findAllPackages({ activeOnly: true, client });
                  pkg = allPkgs.find(p => p.name.toLowerCase() === String(custData.package).toLowerCase()) || null;
                } catch (e) {}
              }

              if (targetPrimLoc && (dccSvc || pkg)) {
                try {
                  await repos.bookings.createBooking({
                    customerId: customer.id,
                    packageId: pkg ? pkg.id : null,
                    serviceId: pkg ? null : (dccSvc ? dccSvc.id : null),
                    assetType: 'vehicle',
                    vehicleId: createdVeh.id,
                    locationId: targetPrimLoc.id,
                    assignedDccStaffId: activeBookingForVehs?.assigned_dcc_staff_id || null,
                    frequency: 'daily',
                    startDate: custData.startDate || new Date().toISOString().split('T')[0],
                    status: 'active',
                    notes: custData.notes || null
                  }, [], client);
                } catch (bErr) {
                  console.warn('[AdminService] DCC booking creation error for new vehicle:', bErr.message);
                }
              }
            }
          }
        }

        // Soft-delete genuinely removed vehicles and cancel their active bookings
        for (const ev of existingVehs) {
          if (!matchedExistingIds.has(ev.id)) {
            const evBookings = customerBookings.filter(b => b.vehicle_id === ev.id && b.status === 'active');
            for (const eb of evBookings) {
              await repos.bookings.cancelBooking(eb.id, { notes: 'Vehicle removed' }, client).catch(() => null);
              await bookingService.deallocateBookingOperationalState({
                bookingId: eb.id,
                vehicleId: ev.id,
                customerId: customer.id,
                reason: 'Vehicle removed',
                actor: adminUser,
                targetStatus: 'cancelled'
              }, client).catch(() => null);
            }
            await bookingService.deallocateDccVehicleOperationalState({ vehicleId: ev.id }, client).catch(() => null);
            await repos.vehicles.softDelete(ev.id, client);
          }
        }
      }
    } else {
      const rawVeh = (custData.vehicle || custData.vehicleDetails || '').trim();
      if (rawVeh) {
        const parsed = parseVehicleString(rawVeh);
        const existingVehs = await repos.vehicles.findByCustomerId(customer.id, { client });
        if (existingVehs.length > 0) {
          await repos.vehicles.updateVehicle(existingVehs[0].id, {
            registrationNo: parsed.reg,
            brandOrModel: parsed.model || existingVehs[0].brand_or_model,
            photoUrl: custData.photoUrl || existingVehs[0].photo_url,
            carMake: carMakeUpdate !== undefined ? carMakeUpdate : existingVehs[0].car_make,
            carColor: carColorUpdate !== undefined ? carColorUpdate : existingVehs[0].car_color,
            seaterType: custData.seaterType || custData.seater_type || existingVehs[0].seater_type
          }, client);
        } else if (parsed.reg) {
          await repos.vehicles.createVehicle({
            customerId: customer.id,
            defaultLocationId: primaryLoc?.id || null,
            registrationNo: parsed.reg,
            brandOrModel: parsed.model || null,
            photoUrl: custData.photoUrl || null,
            carMake: carMakeUpdate || null,
            carColor: carColorUpdate || null,
            seaterType: custData.seaterType || custData.seater_type || '5_seater'
          }, client);
        }
      } else if (carMakeUpdate !== undefined || carColorUpdate !== undefined || custData.seaterType !== undefined || custData.seater_type !== undefined) {
        const existingVehs = await repos.vehicles.findByCustomerId(customer.id, { client });
        if (existingVehs.length > 0) {
          await repos.vehicles.updateVehicle(existingVehs[0].id, {
            carMake: carMakeUpdate,
            carColor: carColorUpdate,
            seaterType: custData.seaterType || custData.seater_type || existingVehs[0].seater_type
          }, client);
        }
      }
    }

    // 4. Update Staff Assignment
    const hasExplicitStaffField = (custData.staffId !== undefined || custData.staffName !== undefined);
    const sName = (custData.staffName || '').trim();
    const sId = (custData.staffId || '').trim();

    let targetStaff = null;
    if (sId && sId.toLowerCase() !== 'unassigned' && sId.toLowerCase() !== 'none') {
      targetStaff = await repos.staff.findByStaffCode(sId, client);
    } else if (sName && sName.toLowerCase() !== 'unassigned' && sName.toLowerCase() !== 'none') {
      const allStaff = await repos.staff.findAll({ client });
      targetStaff = allStaff.find(s => s.name.toLowerCase() === sName.toLowerCase()) || null;
    }

    // Check existing DCC bookings for customer
    const custBookings = await repos.bookings.findByCustomerId(customer.id, client).catch(() => []);
    const activeDccBookings = custBookings.filter(b => b.status === 'active' && b.frequency === 'daily');

    if (normCategory === 'Daily Car Cleaning') {
      if (activeDccBookings.length > 0) {
        let pkg = null;
        if (!custData.profileOnly && (custData.packageType || custData.packageName)) {
          const reqPkg = custData.packageType || custData.packageName;
          try {
            const allPkgs = await repos.catalog.findAllPackages({ activeOnly: true, client });
            pkg = allPkgs.find(p => p.name.toLowerCase() === String(reqPkg).toLowerCase()) || null;
          } catch (e) {}
        }

        for (const bk of activeDccBookings) {
          const updates = {};
          if (pkg) updates.packageId = pkg.id;
          if (targetStaff) {
            updates.assignedDccStaffId = targetStaff.id;
          } else if (hasExplicitStaffField && (sName.toLowerCase() === 'unassigned' || sId.toLowerCase() === 'unassigned')) {
            updates.assignedDccStaffId = null;
          }
          if (Object.keys(updates).length > 0) {
            await repos.bookings.updateBooking(bk.id, updates, client);
          }
        }
      }
    } else if (!custData.profileOnly) {
      // On-demand service category (Solar, Car Wash, Detailing)
      for (const bk of activeDccBookings) {
        await repos.bookings.cancelBooking(bk.id, { notes: `Changed service category to ${normCategory}` }, client).catch(() => null);
        await bookingService.deallocateBookingOperationalState({
          bookingId: bk.id,
          vehicleId: bk.vehicle_id,
          customerId: customer.id,
          reason: `Changed service category to ${normCategory}`,
          actor: adminUser,
          targetStatus: 'cancelled'
        }, client).catch(() => null);
      }
      const existingJobs = await repos.serviceJobs.findByCustomerId(customer.id, client);
      const isSolar = normCategory === 'Solar Panel Cleaning';
      const sCatId = resolveCanonicalCategory(normCategory);
      const parsedPanelCount = isSolar ? (parseInt(custData.panelCount || custData.panel_count, 10) || customer.panel_count || 10) : null;
      const parsedSeaterType = isSolar ? null : (custData.seaterType || custData.seater_type || '5_seater');

      let targetJobId = null;
      if (existingJobs.length > 0) {
        targetJobId = existingJobs[0].id;
        await repos.serviceJobs.updateJob(targetJobId, {
          serviceCategoryId: sCatId,
          serviceType: custData.serviceType || custData.packageType || normCategory,
          packageDetails: custData.packageType || null,
          seaterType: parsedSeaterType,
          panelCount: parsedPanelCount,
          siteDetails: isSolar ? { panelCount: parsedPanelCount, roofType: 'RCC' } : null,
          status: targetStaff ? 'assigned' : (existingJobs[0].status === 'assigned' && !targetStaff ? 'pending' : existingJobs[0].status),
          specialInstructions: finalNotes || null
        }, client);
      } else {
        const custVehs = await repos.vehicles.findByCustomerId(customer.id, { client });
        const custLocs = await repos.serviceLocations.findByCustomerId(customer.id, { client });
        const createdJob = await repos.serviceJobs.createJob({
          customerId: customer.id,
          vehicleId: custVehs[0]?.id || null,
          locationId: primaryLoc?.id || custLocs[0]?.id || null,
          serviceCategoryId: sCatId,
          serviceType: custData.serviceType || custData.packageType || normCategory,
          packageDetails: custData.packageType || null,
          seaterType: parsedSeaterType,
          panelCount: parsedPanelCount,
          siteDetails: isSolar ? { panelCount: parsedPanelCount, roofType: 'RCC' } : null,
          status: targetStaff ? 'assigned' : 'pending',
          specialInstructions: finalNotes || null
        }, client);
        targetJobId = createdJob.id;
      }

      // Synchronize Staff Assignment for On-Demand Job
      if (targetStaff && targetJobId) {
        await repos.serviceJobs.assignStaff(targetJobId, targetStaff.id, {}, client);
      } else if (targetJobId && hasExplicitStaffField && (sName.toLowerCase() === 'unassigned' || sId.toLowerCase() === 'unassigned')) {
        await repos.serviceJobs.updateJob(targetJobId, { assignedStaffId: null, status: 'pending' }, client);
      }
    } else {
      // Profile-only edits may update staff on an existing on-demand job, but
      // cannot change/create/cancel service or package records.
      const existingJobs = await repos.serviceJobs.findByCustomerId(customer.id, client);
      const existingJob = existingJobs[0];
      if (existingJob && targetStaff) {
        await repos.serviceJobs.assignStaff(existingJob.id, targetStaff.id, {}, client);
      } else if (existingJob && hasExplicitStaffField &&
        (sName.toLowerCase() === 'unassigned' || sId.toLowerCase() === 'unassigned')) {
        await repos.serviceJobs.updateJob(existingJob.id, { assignedStaffId: null, status: 'pending' }, client);
      }
    }

    // 5. Audit Log
    await repos.auditLogs.logChange({
      entityType: 'customer',
      entityId: customer.id,
      action: 'update',
      changedBy: adminUser,
      beforeState: { name: rawBefore.customer.name, phone: rawBefore.customer.phone },
      afterState: { name: custData.customerName || customer.name, phone: normPhone }
    }, client);

    return {
      success: true,
      customerId: customer.id,
      message: 'Customer updated successfully'
    };
  });
  } catch (err) {
    if (validatedIncomingPhone && isUniquePhoneViolation(err)) {
      return await resolvePhoneUniqueViolation(validatedIncomingPhone, { excludeId: customer.id });
    }
    throw err;
  }
}

/**
 * Soft Delete Customer with Mandatory Reason
 */
async function deleteCustomer(id, { reason = 'Administrative deletion', adminUser = 'admin' } = {}) {
  const target = (id || '').toString().trim();
  if (!target) {
    return { success: false, error: 'Customer ID is required.' };
  }

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(target);
  let customer = null;
  if (isUuid) {
    customer = await repos.customers.findById(target);
  }
  if (!customer) {
    customer = await repos.customers.findByCode(target);
  }
  if (!customer) {
    return { success: false, error: 'Customer not found.' };
  }

  return db.withTransaction(async (client) => {
    // 1. Soft delete customer
    await repos.customers.softDelete(customer.id, {
      deletedBy: adminUser,
      deletionReason: reason
    }, client);

    // 2. Cancel active bookings for customer (BRD v1.0)
    const custBookings = await repos.bookings.findAll({ customerId: customer.id, client }).catch(() => []);
    for (const b of custBookings) {
      if (b.status === 'active') {
        await repos.bookings.cancelBooking(b.id, { notes: `Customer deleted: ${reason}` }, client).catch(() => null);
        await bookingService.deallocateBookingOperationalState({
          bookingId: b.id,
          vehicleId: b.vehicle_id,
          customerId: customer.id,
          reason: `Customer deleted: ${reason}`,
          actor: adminUser,
          targetStatus: 'cancelled'
        }, client).catch(() => null);
      }
    }
    await bookingService.deallocateDccVehicleOperationalState({ customerId: customer.id }, client).catch(() => null);

    // 3. Cancel non-verified active jobs
    const jobs = await repos.serviceJobs.findAll({ customerId: customer.id, client }).catch(() => []);
    for (const j of jobs) {
      if (j.status !== 'verified' && j.status !== 'cancelled') {
        await repos.serviceJobs.cancelJob(j.id, { notes: `Customer deleted: ${reason}` }, client).catch(() => null);
      }
    }

    // 4. Soft delete vehicles, solar installations, and locations
    const vehs = await repos.vehicles.findByCustomerId(customer.id, { client }).catch(() => []);
    for (const veh of vehs) {
      await repos.vehicles.softDelete(veh.id, client);
    }
    const solars = await repos.solarInstallations.findByCustomerId(customer.id, { client }).catch(() => []);
    for (const sol of solars) {
      await repos.solarInstallations.softDelete(sol.id, client);
    }
    const locs = await repos.serviceLocations.findByCustomerId(customer.id, { client }).catch(() => []);
    for (const loc of locs) {
      await repos.serviceLocations.softDelete(loc.id, client);
    }

    // 5. Audit Log
    await repos.auditLogs.logChange({
      entityType: 'customer',
      entityId: customer.id,
      action: 'delete',
      changedBy: adminUser,
      beforeState: { name: customer.name, customerCode: customer.customer_code },
      afterState: { deleted: true, reason }
    }, client);

    return { success: true, message: `Customer ${customer.name} deleted successfully.` };
  });
}

/**
 * Safely Deactivate or Reactivate a Customer without deleting or cancelling historical records
 */
async function toggleCustomerActive(id, { isActive, reason = null, adminUser = 'admin' } = {}) {
  const target = (id || '').toString().trim();
  if (!target) {
    return { success: false, statusCode: 400, error: 'Customer ID is required.' };
  }
  const customer = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(target)
    ? await repos.customers.findById(target)
    : await repos.customers.findByCode(target);
  if (!customer) {
    return { success: false, statusCode: 404, error: 'Customer not found.' };
  }

  const nextActive = Boolean(isActive);
  return db.withTransaction(async (client) => {
    const updated = await repos.customers.toggleActive(customer.id, nextActive, client);
    await repos.auditLogs.logChange({
      entityType: 'customer',
      entityId: customer.id,
      action: nextActive ? 'reactivate' : 'deactivate',
      changedBy: adminUser,
      beforeState: { isActive: customer.is_active, name: customer.name },
      afterState: { isActive: nextActive, reason: reason ? String(reason).trim() : null }
    }, client);

    return {
      success: true,
      customerId: customer.id,
      customer: updated,
      isActive: nextActive,
      message: nextActive ? `Customer ${customer.name} reactivated.` : `Customer ${customer.name} deactivated.`
    };
  });
}

/**
 * Guarded Soft-Archive for Customers:
 * Never hard deletes; blocks archiving if customer has active bookings, active contracts,
 * open service jobs, or unconsumed active entitlements.
 */
async function archiveCustomer(id, { reason = 'Administrative archival', adminUser = 'admin' } = {}) {
  const target = (id || '').toString().trim();
  if (!target) {
    return { success: false, statusCode: 400, error: 'Customer ID is required.' };
  }
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    return { success: false, statusCode: 400, error: 'Archive reason is required.' };
  }
  const customer = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(target)
    ? await repos.customers.findById(target)
    : await repos.customers.findByCode(target);
  if (!customer) {
    return { success: false, statusCode: 404, error: 'Customer not found.' };
  }

  return db.withTransaction(async (client) => {
    const [bookingsRes, jobsRes, contractsRes, entRes] = await Promise.all([
      client.query(
        `SELECT COUNT(*)::int AS cnt FROM public.bookings WHERE customer_id = $1 AND status = 'active'`,
        [customer.id]
      ),
      client.query(
        `SELECT COUNT(*)::int AS cnt FROM public.service_jobs WHERE customer_id = $1 AND status IN ('scheduled', 'assigned', 'enrolled', 'in_progress')`,
        [customer.id]
      ),
      client.query(
        `SELECT CASE WHEN to_regclass('public.contracts') IS NOT NULL
           THEN (SELECT COUNT(*)::int FROM public.contracts WHERE customer_id = $1 AND status IN ('active', 'pending_confirmation', 'renewal_pending', 'suspended', 'on_hold'))
           ELSE 0 END AS cnt`,
        [customer.id]
      ),
      client.query(
        `SELECT CASE WHEN to_regclass('public.entitlement_accounts') IS NOT NULL
           THEN (SELECT COUNT(*)::int FROM public.entitlement_accounts WHERE customer_id = $1 AND status = 'active' AND remaining_qty > 0)
           ELSE 0 END AS cnt`,
        [customer.id]
      )
    ]);

    const blockers = {
      activeBookings: Number(bookingsRes.rows[0]?.cnt || 0),
      openServiceJobs: Number(jobsRes.rows[0]?.cnt || 0),
      activeContracts: Number(contractsRes.rows[0]?.cnt || 0),
      activeEntitlements: Number(entRes.rows[0]?.cnt || 0)
    };
    const totalBlockers = blockers.activeBookings + blockers.openServiceJobs + blockers.activeContracts + blockers.activeEntitlements;
    if (totalBlockers > 0) {
      return {
        success: false,
        statusCode: 409,
        code: 'CUSTOMER_HAS_ACTIVE_OBLIGATIONS',
        blockers,
        error: `Cannot archive customer with active obligations (${blockers.activeBookings} active bookings, ${blockers.openServiceJobs} open jobs, ${blockers.activeContracts} active contracts, ${blockers.activeEntitlements} active entitlements). Deactivate customer or settle/cancel active obligations first.`
      };
    }

    const archived = await repos.customers.softDelete(customer.id, {
      deletedBy: adminUser,
      deletionReason: cleanReason
    }, client);

    await repos.auditLogs.logChange({
      entityType: 'customer',
      entityId: customer.id,
      action: 'archive',
      changedBy: adminUser,
      beforeState: { name: customer.name, customerCode: customer.customer_code, isActive: customer.is_active },
      afterState: { archived: true, isActive: false, reason: cleanReason }
    }, client);

    return {
      success: true,
      customerId: customer.id,
      customer: archived,
      message: `Customer ${customer.name} archived safely.`
    };
  });
}

/**
 * Staff List with Role Sanitization (Public hides PIN & Phone; Admin exposes display PIN)
 */
async function getStaffList({ isAdmin = true } = {}) {
  const staffMembers = await repos.staff.findAll({ includeInactive: true });
  const results = [];

  const authByStaff = new Map();
  const activeSessByStaff = new Map();
  const buNameById = new Map();
  const cityNameById = new Map();
  const zoneNameById = new Map();
  const routeNameByStaffId = new Map();
  if (isAdmin && staffMembers.length > 0) {
    const ids = staffMembers.map((s) => s.id);
    const [authRes, sessRes, buRes, cityRes, zoneRes, routeRes] = await Promise.all([
      db.query('SELECT * FROM public.staff_auth WHERE staff_id = ANY($1::uuid[])', [ids]),
      db.query(
        `SELECT DISTINCT ON (staff_id) staff_id, device_id, expires_at
         FROM public.auth_sessions
         WHERE user_type = 'staff' AND staff_id = ANY($1::uuid[])
           AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP
         ORDER BY staff_id, created_at DESC`,
        [ids]
      ),
      db.query('SELECT id, name FROM public.business_units').catch(() => ({ rows: [] })),
      db.query('SELECT id, name FROM public.cities').catch(() => ({ rows: [] })),
      db.query('SELECT id, name FROM public.zones').catch(() => ({ rows: [] })),
      db.query(
        `SELECT staff_id, STRING_AGG(name, ', ' ORDER BY name) AS route_names
         FROM public.routes
         WHERE deleted_at IS NULL AND is_active = TRUE AND staff_id = ANY($1::uuid[])
         GROUP BY staff_id`,
        [ids]
      ).catch(() => ({ rows: [] }))
    ]);
    for (const a of authRes.rows) authByStaff.set(String(a.staff_id), a);
    for (const sess of sessRes.rows) activeSessByStaff.set(String(sess.staff_id), sess);
    for (const b of buRes.rows) buNameById.set(String(b.id), b.name);
    for (const c of cityRes.rows) cityNameById.set(String(c.id), c.name);
    for (const z of zoneRes.rows) zoneNameById.set(String(z.id), z.name);
    for (const r of routeRes.rows) routeNameByStaffId.set(String(r.staff_id), r.route_names);
  }

  const staffById = new Map(staffMembers.map((m) => [String(m.id), m]));

  for (const s of staffMembers) {
    const desig = resolveStaffDesignation(s.designation_id);
    const supervisor = s.reports_to_id ? (staffById.get(String(s.reports_to_id)) || null) : null;
    if (!isAdmin) {
      results.push({
        id: s.id,
        dbId: s.id,
        staffId: s.id,
        staffCode: s.staff_code,
        staff_code: s.staff_code,
        name: s.name,
        photoUrl: s.photo_url || '',
        active: s.is_active ? 'Yes' : 'No',
        isActive: s.is_active
      });
    } else {
      const auth = authByStaff.get(String(s.id)) || null;
      const isLocked = Boolean(auth && auth.locked_until && new Date() < new Date(auth.locked_until));
      const activeSess = activeSessByStaff.get(String(s.id)) || null;
      const kycSummary = mediaSecurityService.buildMaskedKycSummary(s);
      results.push({
        id: s.id,
        dbId: s.id,
        staffId: s.id,
        staffCode: s.staff_code,
        staff_code: s.staff_code,
        name: s.name,
        phone: s.phone,
        photoUrl: s.photo_url || '',
        active: s.is_active ? 'Yes' : 'No',
        isActive: s.is_active,
        status: s.status || (s.is_active ? 'Active' : 'Inactive'),
        isLocked: isLocked,
        hasActiveSession: Boolean(activeSess),
        activeDeviceId: activeSess ? activeSess.device_id : null,
        failedAttempts: auth ? (auth.failed_attempts || 0) : 0,
        lockedUntil: auth && auth.locked_until ? auth.locked_until : null,
        hasPin: Boolean(auth && auth.pin_hash),
        aadharMasked: kycSummary.aadharMasked,
        panMasked: kycSummary.panMasked,
        drivingLicenseMasked: kycSummary.drivingLicenseMasked,
        kycFiles: kycSummary.kycFiles,
        can_dcc: Boolean(s.can_dcc),
        can_car_wash: Boolean(s.can_car_wash),
        can_solar: Boolean(s.can_solar),
        can_detailing: Boolean(s.can_detailing),
        designationId: desig.id,
        designation_id: desig.id,
        designationName: desig.name,
        designationLevel: desig.hierarchyLevel,
        isSupervisory: desig.isSupervisory,
        reportsToId: s.reports_to_id || null,
        reports_to_id: s.reports_to_id || null,
        reportsToName: supervisor ? supervisor.name : '',
        reportsToCode: supervisor ? supervisor.staff_code : '',
        teamName: s.team_name || '',
        team_name: s.team_name || '',
        dateOfJoining: s.date_of_joining ? (s.date_of_joining.toISOString ? s.date_of_joining.toISOString().split('T')[0] : String(s.date_of_joining).split('T')[0]) : '',
        salary: s.salary !== null && s.salary !== undefined ? Number(s.salary) : '',
        address: s.address || '',
        businessUnitId: s.business_unit_id || null,
        businessUnitName: s.business_unit_id ? (buNameById.get(String(s.business_unit_id)) || '') : '',
        cityId: s.city_id || null,
        cityName: s.city_id ? (cityNameById.get(String(s.city_id)) || '') : '',
        zoneId: s.zone_id || null,
        zoneName: s.zone_id ? (zoneNameById.get(String(s.zone_id)) || '') : '',
        routeName: routeNameByStaffId.get(String(s.id)) || '',
        employmentType: s.employment_type || 'full_time',
        employmentStatus: s.employment_status || (s.is_active ? 'active' : 'inactive'),
        emergencyContactName: s.emergency_contact_name || '',
        emergencyContactPhone: s.emergency_contact_phone || '',
        emergencyContactRelation: s.emergency_contact_relation || '',
        workType: staffCapabilityService.getStaffEffectiveCapabilities(s).workType,
        work_type: staffCapabilityService.getStaffEffectiveCapabilities(s).workType,
        serviceCapabilities: staffCapabilityService.getStaffEffectiveCapabilities(s).serviceCapabilities,
        service_capabilities: staffCapabilityService.getStaffEffectiveCapabilities(s).serviceCapabilities,
        createdAt: s.created_at
      });
    }
  }

  return results;
}

function getIstTodayDateString() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
    const y = parts.find(p => p.type === 'year')?.value;
    const m = parts.find(p => p.type === 'month')?.value;
    const d = parts.find(p => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch (_) {}
  return new Date().toISOString().split('T')[0];
}

async function getStaffActiveWorkloadSummary(staffId, client) {
  const todayIst = getIstTodayDateString();
  const q = async (sql, params) => {
    try {
      return await client.query(sql, params);
    } catch (_) {
      return { rows: [] };
    }
  };

  const [routesRes, coverRes, dccDailyRes, jobsRes] = await Promise.all([
    q(
      `SELECT COUNT(*)::int AS cnt, COALESCE(string_agg(name, ', '), '') AS route_names
       FROM public.routes
       WHERE staff_id = $1 AND is_active = TRUE`,
      [staffId]
    ),
    q(
      `SELECT COUNT(*)::int AS cnt
       FROM public.route_temp_assignments
       WHERE cover_staff_id = $1 AND is_active = TRUE AND end_date >= $2::date`,
      [staffId, todayIst]
    ),
    q(
      `SELECT COUNT(*)::int AS cnt
       FROM public.dcc_daily_jobs
       WHERE assigned_staff_id = $1 AND job_date = $2::date AND status = 'auto_generated'`,
      [staffId, todayIst]
    ),
    q(
      `SELECT service_category, COUNT(*)::int AS cnt
       FROM public.service_jobs
       WHERE assigned_staff_id = $1
         AND status IN ('scheduled', 'assigned', 'enrolled', 'in_progress')
       GROUP BY service_category`,
      [staffId]
    )
  ]);

  const activeRouteCount = Number(routesRes.rows[0]?.cnt || 0);
  const activeRouteNames = activeRouteCount > 0 ? String(routesRes.rows[0]?.route_names || '').trim() : '';
  const activeCoverCount = Number(coverRes.rows[0]?.cnt || 0);
  const pendingTodayDccCount = Number(dccDailyRes.rows[0]?.cnt || 0);

  const openJobsByCat = { car_wash: 0, solar: 0, detailing: 0 };
  for (const r of (jobsRes.rows || [])) {
    const cnt = Number(r.cnt || 0);
    if (cnt <= 0 || !r.service_category) continue;
    const cat = String(r.service_category).toLowerCase();
    if (cat === 'car_wash' || cat === 'car_washing') openJobsByCat.car_wash += cnt;
    else if (cat === 'solar' || cat === 'solar_cleaning') openJobsByCat.solar += cnt;
    else if (cat === 'detailing' || cat === 'interior_detailing' || cat === 'exterior_detailing') openJobsByCat.detailing += cnt;
  }

  const totalOpenJobs = openJobsByCat.car_wash + openJobsByCat.solar + openJobsByCat.detailing;
  const hasAnyDccWork = activeRouteCount > 0 || activeCoverCount > 0 || pendingTodayDccCount > 0;

  return {
    activeRouteCount,
    activeRouteNames,
    activeCoverCount,
    pendingTodayDccCount,
    hasAnyDccWork,
    openJobsByCat,
    totalOpenJobs
  };
}

/**
 * Save / Create Staff Member
 */
async function saveStaffMember({
  id,
  staffId,
  staffCode,
  name,
  phone,
  pin,
  photoUrl,
  active = true,
  status,
  address,
  dateOfJoining,
  joining_date,
  salary,
  salary_amount,
  can_dcc,
  can_car_wash,
  can_solar,
  can_detailing,
  workType,
  work_type,
  serviceCapabilities,
  service_capabilities,
  documents,
  designationId,
  designation_id,
  reportsToId,
  reports_to_id,
  teamName,
  team_name,
  businessUnitId,
  business_unit_id,
  cityId,
  city_id,
  zoneId,
  zone_id,
  employmentType,
  employment_type,
  employmentStatus,
  employment_status,
  emergencyContactName,
  emergency_contact_name,
  emergencyContactPhone,
  emergency_contact_phone,
  emergencyContactRelation,
  emergency_contact_relation,
  aadhar,
  aadharNumber,
  aadhar_number,
  pan,
  panNumber,
  pan_number,
  drivingLicense,
  drivingLicenseNumber,
  driving_license_number,
  aadharFile,
  aadharFrontObj,
  aadhaarBackFile,
  aadharBackObj,
  panFile,
  panCardObj,
  drivingLicenseFile,
  drivingLicenseObj,
  bankPassbookFile,
  bankPassbookObj
}, adminUserInput = 'admin') {
  if (!name || !name.trim()) {
    return { success: false, error: 'Staff name is required.' };
  }

  const adminActor = typeof adminUserInput === 'object' && adminUserInput !== null
    ? (adminUserInput.username || adminUserInput.adminUsername || adminUserInput.adminId || 'admin')
    : (adminUserInput || 'admin');
  const adminMeta = typeof adminUserInput === 'object' && adminUserInput !== null
    ? adminUserInput
    : { adminId: null, username: adminActor };

  const rawKycFileInputs = {
    aadhaarFront: aadharFrontObj || aadharFile || null,
    aadhaarBack: aadharBackObj || aadhaarBackFile || null,
    panCard: panCardObj || panFile || null,
    drivingLicense: drivingLicenseObj || drivingLicenseFile || null,
    bankPassbook: bankPassbookObj || bankPassbookFile || null
  };
  const pendingKycUploads = [];
  for (const [docKey, rawFile] of Object.entries(rawKycFileInputs)) {
    if (!rawFile) continue;
    const normalizedPayload = typeof rawFile === 'string'
      ? rawFile
      : {
          base64: rawFile.base64 || rawFile.dataUrl || '',
          mimeType: rawFile.mimeType || rawFile.type || ''
        };
    const check = mediaSecurityService.validateUploadPayload(normalizedPayload, { allowPdf: true });
    if (!check.valid) {
      return { success: false, statusCode: 400, error: `${docKey}: ${check.error}` };
    }
    pendingKycUploads.push({ docKey, payload: normalizedPayload });
  }
  if (pendingKycUploads.length > 0 && !mediaUploadService.isCloudinaryConfigured()) {
    return {
      success: false,
      statusCode: 503,
      error: 'Private KYC storage (Cloudinary) is not configured on the server.'
    };
  }

  const rawAadhar = aadhar_number !== undefined ? aadhar_number : (aadharNumber !== undefined ? aadharNumber : aadhar);
  const effAadhar = rawAadhar !== undefined && rawAadhar !== null && String(rawAadhar).trim() !== ''
    ? String(rawAadhar).trim()
    : undefined;
  const rawPan = pan_number !== undefined ? pan_number : (panNumber !== undefined ? panNumber : pan);
  const effPan = rawPan !== undefined && rawPan !== null && String(rawPan).trim() !== ''
    ? String(rawPan).trim().toUpperCase()
    : undefined;
  const rawDl = driving_license_number !== undefined
    ? driving_license_number
    : (drivingLicenseNumber !== undefined ? drivingLicenseNumber : drivingLicense);
  const effDl = rawDl !== undefined && rawDl !== null && String(rawDl).trim() !== ''
    ? String(rawDl).trim().toUpperCase()
    : undefined;

  const codeInput = (id || staffCode || staffId || '').toString().trim();

  let replacedAssets = [];
  const txResult = await db.withTransaction(async (client) => {
    let staff = null;
    let isNew = false;

    if (codeInput) {
      if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(codeInput)) {
        staff = await repos.staff.findById(codeInput, client);
      }
      if (!staff) {
        staff = await repos.staff.findByStaffCode(codeInput, client);
      }
    }
    const prevPhone = staff ? String(staff.phone || '').trim() : '';
    const prevStatusLower = staff ? String(staff.status || '').trim().toLowerCase() : '';

    const cleanPhone = phone ? normalizeIndianMobile(phone) : (staff ? staff.phone : '');
    if (!cleanPhone || !isValidIndianMobile(cleanPhone)) {
      return { success: false, error: 'Please enter a valid 10-digit Indian mobile number.' };
    }

    // Phone uniqueness check among all staff members
    const existingPhoneStaff = await repos.staff.findByPhone(cleanPhone, client);
    if (existingPhoneStaff && (!staff || existingPhoneStaff.id !== staff.id)) {
      return {
        success: false,
        statusCode: 409,
        error: `Staff phone number already exists (${existingPhoneStaff.name}). Staff mobile number must be unique.`
      };
    }

    const isNowActive = status !== undefined
      ? String(status).toLowerCase() !== 'inactive'
      : (active === true || active === 'Yes' || active === 'yes' || active === 'true');
    const effStatus = isNowActive ? 'Active' : 'Inactive';

    // BRD v1.0: Preserve tri-state for 4 boolean capabilities:
    // undefined (omitted) -> keep existing on update, false on new staff
    // explicit false -> false
    // explicit true -> true
    const hasCapsArray = service_capabilities !== undefined || serviceCapabilities !== undefined;
    const inputCaps = service_capabilities !== undefined ? service_capabilities : serviceCapabilities;
    const capsArr = Array.isArray(inputCaps) ? inputCaps.map(c => String(c).toLowerCase().trim()) : [];

    const resolveCapBool = (explicitVal, capNames, existingVal) => {
      if (explicitVal !== undefined && explicitVal !== null) {
        return explicitVal === true || explicitVal === 1 || explicitVal === 'true';
      }
      if (hasCapsArray) {
        return capNames.some(n => capsArr.includes(n));
      }
      if (staff) {
        return Boolean(existingVal);
      }
      return false;
    };

    let canDcc = resolveCapBool(can_dcc, ['daily_car_cleaning', 'dcc'], staff && staff.can_dcc);
    let canCarWash = resolveCapBool(can_car_wash, ['car_washing', 'car_wash'], staff && staff.can_car_wash);
    let canSolar = resolveCapBool(can_solar, ['solar_cleaning', 'solar'], staff && staff.can_solar);
    let canDetailing = resolveCapBool(can_detailing, ['detailing', 'car_detailing'], staff && staff.can_detailing);

    const effSalary = salary_amount !== undefined ? salary_amount : salary;
    const effJoining = joining_date !== undefined ? joining_date : dateOfJoining;

    const rawDesignation = designation_id !== undefined ? designation_id : designationId;
    let effDesignationId = staff ? (staff.designation_id || 'cleaner') : 'cleaner';
    if (rawDesignation !== undefined && rawDesignation !== null && String(rawDesignation).trim() !== '') {
      const cleanDesig = String(rawDesignation).trim().toLowerCase();
      if (!CANONICAL_STAFF_DESIGNATIONS.some(d => d.id === cleanDesig)) {
        return { success: false, error: `Invalid designation '${rawDesignation}'. Allowed: cleaner, supervisor.` };
      }
      effDesignationId = cleanDesig;
    }

    const hasReportsToInput = reports_to_id !== undefined || reportsToId !== undefined;
    const rawReportsTo = reports_to_id !== undefined ? reports_to_id : reportsToId;
    let effReportsToId = staff ? (staff.reports_to_id || null) : null;
    if (hasReportsToInput) {
      const cleanSup = rawReportsTo ? String(rawReportsTo).trim() : '';
      if (!cleanSup) {
        effReportsToId = null;
      } else {
        let supStaff = null;
        if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(cleanSup)) {
          supStaff = await repos.staff.findById(cleanSup, client);
        }
        if (!supStaff) {
          supStaff = await repos.staff.findByStaffCode(cleanSup, client);
        }
        if (!supStaff || !supStaff.is_active) {
          return { success: false, error: 'Selected supervisor must be an active staff member.' };
        }
        if (staff && String(supStaff.id) === String(staff.id)) {
          return { success: false, error: 'A staff member cannot report to themselves.' };
        }
        if (!resolveStaffDesignation(supStaff.designation_id).isSupervisory) {
          return { success: false, error: `${supStaff.name} is not a Supervisor. Select a staff member with Supervisor designation.` };
        }
        effReportsToId = supStaff.id;
      }
    }

    const hasTeamInput = team_name !== undefined || teamName !== undefined;
    const rawTeam = team_name !== undefined ? team_name : teamName;
    const effTeamName = hasTeamInput ? (rawTeam ? String(rawTeam).trim() : null) : (staff ? (staff.team_name || null) : null);

    const hasBuInput = business_unit_id !== undefined || businessUnitId !== undefined;
    const rawBu = business_unit_id !== undefined ? business_unit_id : businessUnitId;
    const effBuId = hasBuInput ? (rawBu ? String(rawBu).trim() : null) : (staff ? (staff.business_unit_id || null) : null);

    const hasCityInput = city_id !== undefined || cityId !== undefined;
    const rawCity = city_id !== undefined ? city_id : cityId;
    const effCityId = hasCityInput ? (rawCity ? String(rawCity).trim() : null) : (staff ? (staff.city_id || null) : null);

    const hasZoneInput = zone_id !== undefined || zoneId !== undefined;
    const rawZone = zone_id !== undefined ? zone_id : zoneId;
    const effZoneId = hasZoneInput ? (rawZone ? String(rawZone).trim() : null) : (staff ? (staff.zone_id || null) : null);

    if (effBuId || effCityId || effZoneId) {
      const runner = client || require('../db');
      if (effBuId) {
        const buCheck = await runner.query('SELECT id FROM public.business_units WHERE id = $1 LIMIT 1', [effBuId]);
        if (!buCheck.rows[0]) {
          return { success: false, statusCode: 400, error: 'Selected Business Unit does not exist.' };
        }
      }
      if (effCityId) {
        const cityCheck = await runner.query('SELECT id, business_unit_id FROM public.cities WHERE id = $1 LIMIT 1', [effCityId]);
        if (!cityCheck.rows[0]) {
          return { success: false, statusCode: 400, error: 'Selected City does not exist.' };
        }
        if (effBuId && String(cityCheck.rows[0].business_unit_id) !== String(effBuId)) {
          return { success: false, statusCode: 400, error: 'Selected City does not belong to the selected Business Unit.' };
        }
      }
      if (effZoneId) {
        const zoneCheck = await runner.query('SELECT id, city_id FROM public.zones WHERE id = $1 LIMIT 1', [effZoneId]);
        if (!zoneCheck.rows[0]) {
          return { success: false, statusCode: 400, error: 'Selected Zone does not exist.' };
        }
        if (effCityId && String(zoneCheck.rows[0].city_id) !== String(effCityId)) {
          return { success: false, statusCode: 400, error: 'Selected Zone does not belong to the selected City.' };
        }
      }
    }

    const ALLOWED_EMP_TYPES = ['full_time', 'part_time', 'contract', 'trainee', 'daily_wage'];
    const rawEmpType = employment_type !== undefined ? employment_type : employmentType;
    let effEmpType = staff ? (staff.employment_type || 'full_time') : 'full_time';
    if (rawEmpType !== undefined && rawEmpType !== null && String(rawEmpType).trim() !== '') {
      const cleanEmpType = String(rawEmpType).trim().toLowerCase();
      if (!ALLOWED_EMP_TYPES.includes(cleanEmpType)) {
        return { success: false, statusCode: 400, error: `Invalid employment type '${rawEmpType}'.` };
      }
      effEmpType = cleanEmpType;
    }

    const ALLOWED_EMP_STATUSES = ['active', 'inactive', 'suspended', 'terminated', 'training'];
    const rawEmpStatus = employment_status !== undefined ? employment_status : employmentStatus;
    let effEmpStatus = isNowActive ? 'active' : 'inactive';
    if (rawEmpStatus !== undefined && rawEmpStatus !== null && String(rawEmpStatus).trim() !== '') {
      const cleanEmpStatus = String(rawEmpStatus).trim().toLowerCase();
      if (!ALLOWED_EMP_STATUSES.includes(cleanEmpStatus)) {
        return { success: false, statusCode: 400, error: `Invalid employment status '${rawEmpStatus}'.` };
      }
      effEmpStatus = cleanEmpStatus;
    }

    const hasEmgName = emergency_contact_name !== undefined || emergencyContactName !== undefined;
    const rawEmgName = emergency_contact_name !== undefined ? emergency_contact_name : emergencyContactName;
    const effEmgName = hasEmgName ? (rawEmgName ? String(rawEmgName).trim() : null) : undefined;

    const hasEmgPhone = emergency_contact_phone !== undefined || emergencyContactPhone !== undefined;
    const rawEmgPhone = emergency_contact_phone !== undefined ? emergency_contact_phone : emergencyContactPhone;
    const effEmgPhone = hasEmgPhone ? (rawEmgPhone ? String(rawEmgPhone).trim() : null) : undefined;

    const hasEmgRel = emergency_contact_relation !== undefined || emergencyContactRelation !== undefined;
    const rawEmgRel = emergency_contact_relation !== undefined ? emergency_contact_relation : emergencyContactRelation;
    const effEmgRel = hasEmgRel ? (rawEmgRel ? String(rawEmgRel).trim() : null) : undefined;

    const beforeSnapshot = staff ? {
      staffCode: staff.staff_code,
      name: staff.name,
      phone: staff.phone,
      status: staff.status,
      designationId: staff.designation_id || 'cleaner',
      businessUnitId: staff.business_unit_id || null,
      cityId: staff.city_id || null,
      zoneId: staff.zone_id || null,
      employmentType: staff.employment_type || 'full_time',
      employmentStatus: staff.employment_status || 'active',
      can_dcc: Boolean(staff.can_dcc),
      can_car_wash: Boolean(staff.can_car_wash),
      can_solar: Boolean(staff.can_solar),
      can_detailing: Boolean(staff.can_detailing)
    } : null;

    // Workload & role-separation guards on updates / promotions
    const isPromotingToSupervisor = effDesignationId === 'supervisor';
    const removingDcc = Boolean(staff && staff.can_dcc) && !canDcc;
    const removingCarWash = Boolean(staff && staff.can_car_wash) && !canCarWash;
    const removingSolar = Boolean(staff && staff.can_solar) && !canSolar;
    const removingDetailing = Boolean(staff && staff.can_detailing) && !canDetailing;

    if (staff && (isPromotingToSupervisor || removingDcc || removingCarWash || removingSolar || removingDetailing)) {
      const workload = await getStaffActiveWorkloadSummary(staff.id, client);

      if (isPromotingToSupervisor && (workload.hasAnyDccWork || workload.totalOpenJobs > 0)) {
        const reasons = [];
        if (workload.activeRouteCount > 0) reasons.push(`${workload.activeRouteCount} active DCC route(s)${workload.activeRouteNames ? ` (${workload.activeRouteNames})` : ''}`);
        if (workload.activeCoverCount > 0) reasons.push(`${workload.activeCoverCount} active temporary cover assignment(s)`);
        if (workload.pendingTodayDccCount > 0) reasons.push(`${workload.pendingTodayDccCount} pending today's DCC job(s)`);
        if (workload.openJobsByCat.car_wash > 0) reasons.push(`${workload.openJobsByCat.car_wash} open Car Wash job(s)`);
        if (workload.openJobsByCat.solar > 0) reasons.push(`${workload.openJobsByCat.solar} open Solar job(s)`);
        if (workload.openJobsByCat.detailing > 0) reasons.push(`${workload.openJobsByCat.detailing} open Detailing job(s)`);
        return {
          success: false,
          statusCode: 409,
          error: `Cannot set ${staff.name} as Supervisor while active cleaning work is assigned: ${reasons.join(', ')}. Please transfer or complete that work first.`
        };
      }

      if (!isPromotingToSupervisor) {
        if (removingDcc && workload.hasAnyDccWork) {
          const dccReasons = [];
          if (workload.activeRouteCount > 0) dccReasons.push(`active route(s): ${workload.activeRouteNames || workload.activeRouteCount}`);
          if (workload.activeCoverCount > 0) dccReasons.push(`${workload.activeCoverCount} active temp cover(s)`);
          if (workload.pendingTodayDccCount > 0) dccReasons.push(`${workload.pendingTodayDccCount} pending today's DCC job(s)`);
          return {
            success: false,
            statusCode: 409,
            error: `Cannot remove Daily Car Cleaning (DCC) capability while ${staff.name} has ${dccReasons.join(', ')}. Please transfer or unassign DCC work first.`
          };
        }
        if (removingCarWash && workload.openJobsByCat.car_wash > 0) {
          return {
            success: false,
            statusCode: 409,
            error: `Cannot remove Car Wash capability while ${staff.name} has ${workload.openJobsByCat.car_wash} active Car Wash job(s). Please reassign or complete them first.`
          };
        }
        if (removingSolar && workload.openJobsByCat.solar > 0) {
          return {
            success: false,
            statusCode: 409,
            error: `Cannot remove Solar Panel Cleaning capability while ${staff.name} has ${workload.openJobsByCat.solar} active Solar job(s). Please reassign or complete them first.`
          };
        }
        if (removingDetailing && workload.openJobsByCat.detailing > 0) {
          return {
            success: false,
            statusCode: 409,
            error: `Cannot remove Detailing capability while ${staff.name} has ${workload.openJobsByCat.detailing} active Detailing job(s). Please reassign or complete them first.`
          };
        }
      }
    }

    // Supervisors strictly supervise: ensure zero service capabilities and top-level reporting
    if (isPromotingToSupervisor) {
      canDcc = false;
      canCarWash = false;
      canSolar = false;
      canDetailing = false;
      effReportsToId = null;
    }

    if (!staff) {
      isNew = true;
      if (!pin || !/^\d{4,6}$/.test(String(pin).trim())) {
        return { success: false, error: 'PIN must be 4 to 6 numeric digits. (PIN is required for new staff)' };
      }

      const runner = client || require('../db');
      const allCodesRes = await runner.query('SELECT staff_code FROM public.staff');
      const usedCodes = new Set(allCodesRes.rows.map((r) => String(r.staff_code || '').toUpperCase()));
      let code = codeInput && !/^[0-9a-f]{8}-/i.test(codeInput) ? codeInput.toUpperCase() : '';
      if (!code || usedCodes.has(code)) {
        let suffixCounter = allCodesRes.rows.length + 1;
        code = `STF${String(suffixCounter).padStart(2, '0')}`;
        while (usedCodes.has(code)) {
          suffixCounter += 1;
          code = `STF${String(suffixCounter).padStart(2, '0')}`;
        }
      }

      staff = await repos.staff.createStaff({
        staffCode: code,
        name: name.trim(),
        phone: cleanPhone,
        can_dcc: canDcc,
        can_car_wash: canCarWash,
        can_solar: canSolar,
        can_detailing: canDetailing,
        status: effStatus,
        isActive: isNowActive,
        photoUrl: photoUrl !== undefined ? photoUrl : null,
        salaryAmount: effSalary !== undefined ? effSalary : null,
        joiningDate: effJoining !== undefined ? effJoining : null,
        address: address !== undefined ? address : null,
        documents: documents || {},
        designationId: effDesignationId,
        reportsToId: effReportsToId,
        teamName: effTeamName,
        businessUnitId: effBuId,
        cityId: effCityId,
        zoneId: effZoneId,
        employmentType: effEmpType,
        employmentStatus: effEmpStatus,
        emergencyContactName: effEmgName !== undefined ? effEmgName : null,
        emergencyContactPhone: effEmgPhone !== undefined ? effEmgPhone : null,
        emergencyContactRelation: effEmgRel !== undefined ? effEmgRel : null,
        aadharNumber: effAadhar !== undefined ? effAadhar : null,
        panNumber: effPan !== undefined ? effPan : null,
        drivingLicenseNumber: effDl !== undefined ? effDl : null
      }, client);
    } else {
      const updateData = {
        name: name.trim(),
        phone: cleanPhone,
        can_dcc: canDcc,
        can_car_wash: canCarWash,
        can_solar: canSolar,
        can_detailing: canDetailing,
        status: effStatus,
        isActive: isNowActive,
        designationId: effDesignationId,
        employmentType: effEmpType,
        employmentStatus: effEmpStatus
      };
      if (photoUrl !== undefined) updateData.photoUrl = photoUrl;
      if (effJoining !== undefined) updateData.joiningDate = effJoining;
      if (effSalary !== undefined) updateData.salaryAmount = effSalary;
      if (address !== undefined) updateData.address = address;
      if (documents !== undefined) updateData.documents = documents;
      if (hasReportsToInput || isPromotingToSupervisor) updateData.reportsToId = effReportsToId;
      if (hasTeamInput) updateData.teamName = effTeamName;
      if (hasBuInput) updateData.businessUnitId = effBuId;
      if (hasCityInput) updateData.cityId = effCityId;
      if (hasZoneInput) updateData.zoneId = effZoneId;
      if (effEmgName !== undefined) updateData.emergencyContactName = effEmgName;
      if (effEmgPhone !== undefined) updateData.emergencyContactPhone = effEmgPhone;
      if (effEmgRel !== undefined) updateData.emergencyContactRelation = effEmgRel;
      if (effAadhar !== undefined) updateData.aadharNumber = effAadhar;
      if (effPan !== undefined) updateData.panNumber = effPan;
      if (effDl !== undefined) updateData.drivingLicenseNumber = effDl;

      staff = await repos.staff.updateStaff(staff.id, updateData, client);
    }

    // Sync positive staff salary_amount into staff_compensation_configs when BU is assigned
    if (effSalary !== undefined && effSalary !== null && effSalary !== '' && Number(effSalary) > 0 && staff && staff.business_unit_id) {
      try {
        const { createWorkforcePayrollPgRepo } = require('../db/repositories/workforcePayrollPgRepo');
        const runner = client || require('../db');
        if (runner && typeof runner.query === 'function') {
          const wfPg = createWorkforcePayrollPgRepo({ db: runner });
          const existingRule = await wfPg.resolveEffectiveCompensationConfigPg({
            businessUnitId: staff.business_unit_id,
            cityId: staff.city_id || null,
            staffId: staff.id,
            designationCode: staff.designation_id || 'cleaner',
          }, client);
          const alreadySynced = existingRule
            && String(existingRule.staffId || '') === String(staff.id)
            && existingRule.modelType === 'fixed_monthly'
            && Number(existingRule.baseAmount || 0) === Number(effSalary);
          if (!alreadySynced) {
            await wfPg.createCompensationConfig({
              businessUnitId: staff.business_unit_id,
              cityId: staff.city_id || null,
              staffId: staff.id,
              designationCode: staff.designation_id || 'cleaner',
              ruleName: `${staff.name} Monthly Salary`,
              modelType: 'fixed_monthly',
              baseAmount: Number(effSalary),
              actor: adminActor,
            }, client);
          }
        }
      } catch (_) {
        // Non-blocking when compensation tables are not initialized in isolated unit tests
      }
    }

    if (pendingKycUploads.length > 0) {
      const uploadedFilesMap = {};
      for (const item of pendingKycUploads) {
        const up = await mediaSecurityService.uploadPrivateKycAsset(
          mediaUploadService.cloudinary,
          item.payload,
          { staffId: staff.staff_code || staff.id, docType: item.docKey, adminUser: adminMeta }
        );
        uploadedFilesMap[up.docKey] = up.meta;
      }
      const merged = mediaSecurityService.mergeStaffDocumentsJson(staff.documents, uploadedFilesMap);
      replacedAssets = merged.replacedAssets || [];
      staff = await repos.staff.updateStaff(staff.id, { documents: merged.documents }, client);
    }

    // Update PIN if provided and valid (4-6 digits)
    const pinUpdated = Boolean(pin && /^\d{4,6}$/.test(String(pin).trim()));
    if (pinUpdated) {
      const cleanPin = String(pin).trim();
      const pinHash = authService.hashPinScrypt(cleanPin);
      const salt = pinHash.split(':')[1];
      await repos.staffAuth.setPin(staff.id, pinHash, salt, client, cleanPin.length);
    }

    const phoneChanged = Boolean(!isNew && prevPhone && cleanPhone !== prevPhone);
    const deactivated = Boolean(!isNew && !isNowActive && prevStatusLower === 'active');
    let sessionsRevoked = false;
    if (!isNew && staff && staff.id) {
      if (!isNowActive || deactivated) {
        await authService.revokeAllStaffSessions(staff.id, `deactivated_by_${adminActor}`, client);
        sessionsRevoked = true;
      } else if (pinUpdated) {
        await authService.revokeAllStaffSessions(staff.id, `pin_updated_by_${adminActor}`, client);
        sessionsRevoked = true;
      } else if (phoneChanged) {
        await authService.revokeAllStaffSessions(staff.id, `phone_updated_by_${adminActor}`, client);
        sessionsRevoked = true;
      }
    }

    await repos.auditLogs.logChange({
      entityType: 'staff',
      entityId: staff.id,
      action: isNew ? 'create' : 'update',
      changedBy: adminActor,
      beforeState: beforeSnapshot,
      afterState: {
        staffCode: staff.staff_code,
        name: staff.name,
        phone: staff.phone,
        status: staff.status,
        designationId: staff.designation_id || 'cleaner',
        businessUnitId: staff.business_unit_id || null,
        cityId: staff.city_id || null,
        zoneId: staff.zone_id || null,
        employmentType: staff.employment_type || 'full_time',
        employmentStatus: staff.employment_status || 'active',
        can_dcc: Boolean(staff.can_dcc),
        can_car_wash: Boolean(staff.can_car_wash),
        can_solar: Boolean(staff.can_solar),
        can_detailing: Boolean(staff.can_detailing)
      }
    }, client);

    const kycSummary = mediaSecurityService.buildMaskedKycSummary(staff);
    const {
      aadhar_number: _rawAadhar,
      pan_number: _rawPan,
      driving_license_number: _rawDl,
      documents: _rawDocs,
      ...safeStaff
    } = staff;

    return {
      success: true,
      staffId: staff.id,
      staffCode: staff.staff_code,
      sessionsRevoked,
      staff: {
        ...safeStaff,
        ...kycSummary,
        hasPin: true
      },
      message: `Staff member ${staff.name} saved successfully.`
    };
  });

  if (replacedAssets.length > 0) {
    Promise.all(
      replacedAssets.map((a) => mediaSecurityService.deletePrivateKycAsset(mediaUploadService.cloudinary, a))
    ).catch(() => null);
  }
  return txResult;
}

const KYC_UPLOAD_DOC_MAP = {
  aadhaar: { canonicalKey: 'aadhaarFront', numberField: 'aadharNumber' },
  aadhar: { canonicalKey: 'aadhaarFront', numberField: 'aadharNumber' },
  aadhaarfront: { canonicalKey: 'aadhaarFront', numberField: 'aadharNumber' },
  aadharfront: { canonicalKey: 'aadhaarFront', numberField: 'aadharNumber' },
  aadhaarback: { canonicalKey: 'aadhaarBack', numberField: null },
  aadharback: { canonicalKey: 'aadhaarBack', numberField: null },
  pan: { canonicalKey: 'panCard', numberField: 'panNumber' },
  pancard: { canonicalKey: 'panCard', numberField: 'panNumber' },
  drivinglicense: { canonicalKey: 'drivingLicense', numberField: 'drivingLicenseNumber' },
  driving_license: { canonicalKey: 'drivingLicense', numberField: 'drivingLicenseNumber' },
  bankpassbook: { canonicalKey: 'bankPassbook', numberField: null },
  bank_passbook: { canonicalKey: 'bankPassbook', numberField: null }
};

async function uploadStaffKycDocument({
  staffId,
  docType,
  docNumber = null,
  filePayload,
  adminUser = 'admin',
  scope = null,
  cloudinaryClient = null
} = {}) {
  const mapping = KYC_UPLOAD_DOC_MAP[String(docType || '').trim().toLowerCase()];
  if (!mapping) {
    return { success: false, statusCode: 400, error: `Unsupported KYC document type: ${docType}` };
  }

  const normalizedPayload = typeof filePayload === 'string'
    ? filePayload
    : (filePayload && typeof filePayload === 'object'
        ? {
            base64: filePayload.base64 || filePayload.dataUrl || '',
            mimeType: filePayload.mimeType || filePayload.type || ''
          }
        : null);
  const check = mediaSecurityService.validateUploadPayload(normalizedPayload, { allowPdf: true });
  if (!check.valid) {
    return { success: false, statusCode: 400, error: check.error };
  }

  const activeCloudinary = cloudinaryClient || (mediaUploadService.isCloudinaryConfigured() ? mediaUploadService.cloudinary : null);
  if (!activeCloudinary) {
    return {
      success: false,
      statusCode: 503,
      error: 'Private KYC storage (Cloudinary) is not configured on the server.'
    };
  }

  const adminActor = typeof adminUser === 'object' && adminUser !== null
    ? (adminUser.username || adminUser.adminUsername || adminUser.adminId || 'admin')
    : (adminUser || 'admin');
  const adminMeta = typeof adminUser === 'object' && adminUser !== null
    ? adminUser
    : { adminId: null, username: adminActor };

  let staff = null;
  const targetRef = String(staffId || '').trim();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(targetRef)) {
    staff = await repos.staff.findById(targetRef);
  }
  if (!staff) {
    staff = await repos.staff.findByStaffCode(targetRef);
  }
  if (!staff) {
    return { success: false, statusCode: 404, error: 'Staff member not found.' };
  }

  if (scope && !scope.isSuperadmin) {
    if (staff.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, staff.business_unit_id);
    if (scope.role === 'city_manager' && staff.city_id) orgScopeService.assertCityAccess(scope, staff.city_id, staff.business_unit_id || null);
    if (scope.role === 'supervisor' && staff.zone_id) orgScopeService.assertZoneAccess(scope, staff.zone_id);
  }

  const uploaded = await mediaSecurityService.uploadPrivateKycAsset(
    activeCloudinary,
    normalizedPayload,
    { staffId: staff.staff_code || staff.id, docType: mapping.canonicalKey, adminUser: adminMeta }
  );

  let replacedAssets = [];
  const updatedStaff = await db.withTransaction(async (client) => {
    const fresh = await repos.staff.findById(staff.id, client);
    const merged = mediaSecurityService.mergeStaffDocumentsJson(fresh?.documents || staff.documents, {
      [uploaded.docKey]: uploaded.meta
    });
    replacedAssets = merged.replacedAssets || [];

    const patch = { documents: merged.documents };
    if (mapping.numberField && docNumber && String(docNumber).trim()) {
      patch[mapping.numberField] = String(docNumber).trim();
    }
    const saved = await repos.staff.updateStaff(staff.id, patch, client);

    await repos.auditLogs.logChange({
      entityType: 'staff_kyc',
      entityId: staff.id,
      action: 'kyc_document_uploaded',
      changedBy: adminActor,
      afterState: {
        docType: uploaded.docKey,
        format: uploaded.meta.format,
        byteSize: uploaded.meta.byteSize
      }
    }, client);

    return saved;
  });

  if (replacedAssets.length > 0) {
    Promise.all(
      replacedAssets.map((a) => mediaSecurityService.deletePrivateKycAsset(activeCloudinary, a))
    ).catch(() => null);
  }

  const kycSummary = mediaSecurityService.buildMaskedKycSummary(updatedStaff);
  return {
    success: true,
    docType: uploaded.docKey,
    kycSummary,
    message: 'KYC document uploaded securely.'
  };
}

/**
 * Delete Staff Member (Soft Delete with Session Revocation & Audit Logging)
 */
async function deleteStaffMember(staffCodeOrId, adminUser = 'admin') {
  const target = (staffCodeOrId || '').toString().trim();
  if (!target) {
    return { success: false, error: 'Staff ID or Code is required.' };
  }

  let staff = await repos.staff.findByStaffCode(target);
  if (!staff) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(target);
    if (isUuid) {
      staff = await repos.staff.findById(target);
    }
  }
  if (!staff) {
    return { success: false, error: 'Staff member not found.' };
  }

  return db.withTransaction(async (client) => {
    // 1. Soft delete staff record
    await repos.staff.softDelete(staff.id, client);

    // 2. Revoke all active sessions for this staff member
    await authService.revokeAllStaffSessions(staff.id, `deleted_by_${adminUser}`);

    // 3. Unassign from non-terminal service_jobs & routes (BRD v1.0)
    await client.query(
      `UPDATE public.service_jobs SET assigned_staff_id = NULL, status = 'scheduled', updated_at = CURRENT_TIMESTAMP
       WHERE assigned_staff_id = $1 AND status IN ('assigned', 'enrolled')`,
      [staff.id]
    );
    await client.query(
      `UPDATE public.routes SET staff_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE staff_id = $1`,
      [staff.id]
    );

    // 4. Audit Log
    await repos.auditLogs.logChange({
      entityType: 'staff',
      entityId: staff.id,
      action: 'delete',
      changedBy: adminUser,
      beforeState: { staffCode: staff.staff_code, name: staff.name, phone: staff.phone },
      afterState: { deleted: true }
    }, client);

    return {
      success: true,
      staffId: staff.id,
      staffCode: staff.staff_code,
      message: `Staff member ${staff.name} deleted successfully.`
    };
  });
}

/**
 * Toggle Staff Active / Inactive
 */
async function toggleStaffActive(staffCodeOrId, isActive, adminUser = 'admin') {
  let staff = null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(staffCodeOrId || ''))) {
    staff = await repos.staff.findById(staffCodeOrId);
  }
  if (!staff) {
    staff = await repos.staff.findByStaffCode(staffCodeOrId);
  }
  if (!staff) {
    return { success: false, error: 'Staff member not found.' };
  }

  const updated = await repos.staff.toggleActive(staff.id, isActive);
  if (!isActive) {
    await authService.revokeAllStaffSessions(staff.id, `deactivated_by_${adminUser}`);
  }

  await repos.auditLogs.logChange({
    entityType: 'staff',
    entityId: staff.id,
    action: 'toggle_active',
    changedBy: adminUser,
    afterState: { staffCode: staff.staff_code, is_active: isActive }
  });

  return {
    success: true,
    staffId: staff.id,
    staffCode: staff.staff_code,
    status: updated ? updated.status : (isActive ? 'Active' : 'Inactive'),
    active: isActive ? 'Yes' : 'No',
    message: `Staff ${staff.name} is now ${isActive ? 'Active' : 'Inactive'}.`
  };
}

async function backfillHindiCustomerData(adminUser = 'admin') {
  const allCusts = await repos.customers.findAll({ includeDeleted: false, limit: 1000 });
  let updatedCount = 0;

  for (const c of allCusts) {
    let needsUpdate = false;
    let nameHi = c.name_hi;
    let addrHi = c.address_hi;
    let secAddrHi = c.secondary_address_hi;

    if (!nameHi && c.name) {
      try {
        nameHi = await indicService.transliterateName(c.name);
        needsUpdate = true;
      } catch (e) {
        nameHi = c.name;
      }
    }

    const locs = await repos.serviceLocations.findByCustomerId(c.id);
    const primaryLoc = locs.find(l => l.is_primary) || locs[0] || null;
    const secLoc = locs.find(l => !l.is_primary) || (locs.length > 1 ? locs[1] : null);

    if (primaryLoc && (!primaryLoc.address_text_hi || !addrHi)) {
      try {
        const trans = await indicService.transliterateAddress(primaryLoc.address_text);
        addrHi = trans;
        await repos.serviceLocations.updateLocation(primaryLoc.id, { addressTextHi: trans });
        needsUpdate = true;
      } catch (e) {
        addrHi = primaryLoc.address_text;
      }
    }

    if (secLoc && (!secLoc.address_text_hi || !secAddrHi)) {
      try {
        const transSec = await indicService.transliterateAddress(secLoc.address_text);
        secAddrHi = transSec;
        await repos.serviceLocations.updateLocation(secLoc.id, { addressTextHi: transSec });
        needsUpdate = true;
      } catch (e) {
        secAddrHi = secLoc.address_text;
      }
    }

    if (needsUpdate) {
      await repos.customers.updateCustomer(c.id, {
        nameHi,
        addressHi: addrHi,
        secondaryAddressHi: secAddrHi
      });
      updatedCount++;
    }
  }

  try {
    await repos.auditLogs.logChange({
      entityType: 'customers',
      entityId: 'ALL_CUSTOMERS',
      action: 'backfill_hindi',
      changedBy: adminUser,
      afterState: { total: allCusts.length, updated: updatedCount }
    });
  } catch (auditErr) {
    console.warn('[Audit] backfill log skipped:', auditErr.message);
  }

  return { success: true, total: allCusts.length, updated: updatedCount };
}

const PENDING_PLATE_REGEX = /^PENDING(?:[-_\s]?[A-Z0-9]+)?$/i;

function isPendingPlate(raw) {
  return PENDING_PLATE_REGEX.test(String(raw || '').trim());
}

function generateNextPendingPlate(existingSet) {
  let idx = 1;
  while (idx < 1000) {
    const candidate = `PENDING-${idx}`;
    const compact = candidate.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (!existingSet || (!existingSet.has(candidate) && !existingSet.has(compact))) {
      return candidate;
    }
    idx++;
  }
  return `PENDING-${Date.now().toString().slice(-4)}`;
}

function formatPhoneMatchRecord(row) {
  if (!row) return null;
  return {
    id: row.id,
    customerCode: row.customer_code || null,
    name: row.name || '',
    phone: row.phone || '',
    isLead: Boolean(row.is_lead),
    isDeleted: Boolean(row.deleted_at),
    leadStatus: row.lead_stage || row.lead_status || (row.is_lead ? 'open' : null),
    interestedService: row.interested_service || null
  };
}

/**
 * Cross-check a mobile number against Customers and Leads (including soft-deleted permanent identities).
 * Mobile number is the primary identity source.
 */
async function lookupPhoneMatch(rawPhone, { excludeId = null } = {}) {
  const cleanRaw = String(rawPhone || '').trim();
  if (!cleanRaw || !isValidIndianMobile(cleanRaw)) {
    return { success: true, valid: false, phone: '', customer: null, lead: null };
  }
  const normPhone = normalizeIndianMobile(cleanRaw);
  const rows = await repos.customers.findByPhone(normPhone, null, { includeDeleted: true });
  const filteredRows = (rows || []).filter(c => {
    if (excludeId && (c.id === excludeId || c.customer_code === excludeId)) return false;
    return true;
  });
  const matchedCustomer = filteredRows.find(c => !c.is_lead && !c.deleted_at) || filteredRows.find(c => !c.is_lead) || null;
  const matchedLead = filteredRows.find(c => c.is_lead && !c.deleted_at) || filteredRows.find(c => c.is_lead) || null;

  return {
    success: true,
    valid: true,
    phone: normPhone,
    customer: formatPhoneMatchRecord(matchedCustomer),
    lead: formatPhoneMatchRecord(matchedLead)
  };
}

/**
 * Retrieve all Leads
 */
async function getLeads({ search = '', limit = 500, offset = 0 } = {}) {
  return getAllCustomers({ search, limit, offset, isLead: true });
}

/**
 * Update Lead Details Workflow
 */
async function updateLead(leadData, adminUser = 'admin', { scope = null } = {}) {
  const leadId = leadData.id || leadData.customerId || leadData.leadId;
  if (!leadId) {
    return { success: false, error: 'Lead ID is required for update.' };
  }

  let customer = null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(leadId)) {
    customer = await repos.customers.findById(leadId);
  } else {
    customer = await repos.customers.findByCode(leadId);
  }

  if (!customer) {
    return { success: false, error: 'Lead not found.' };
  }

  let normPhone = customer.phone;
  const rawPhone = (leadData.customerNumber || leadData.phone || '').toString().trim();
  if (rawPhone) {
    if (!isValidIndianMobile(rawPhone)) {
      return {
        success: false,
        statusCode: 400,
        error: 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9).'
      };
    }
    normPhone = normalizeIndianMobile(rawPhone);
    const existingByPhone = await repos.customers.findByPhone(normPhone, null, { includeDeleted: true });
    const conflict = buildPhoneConflictResponse(existingByPhone, { excludeId: customer.id, isLeadRecord: true });
    if (conflict) return conflict;
  } else if (leadData.customerNumber === '' || leadData.phone === '') {
    normPhone = null;
  }

  const leadAttr = await normalizeLeadAttributionAndQuotation(leadData, {
    existingLead: customer,
    scope,
    leadBuId: customer.business_unit_id || null
  });
  if (!leadAttr.valid) {
    return { success: false, statusCode: leadAttr.statusCode || 400, error: leadAttr.error };
  }

  try {
    return await db.withTransaction(async (client) => {
      const rawName = (leadData.customerName || leadData.name || customer.name).toString().trim();

    let nameHi = leadData.nameHi !== undefined ? leadData.nameHi : leadData.name_hi;
    if (nameHi === undefined && rawName) {
      if (customer.name_hi && rawName === customer.name) {
        nameHi = customer.name_hi;
      } else {
        try { nameHi = await indicService.transliterateName(rawName); } catch (e) { nameHi = rawName; }
      }
    }

    let addressHi = leadData.addressHi !== undefined ? leadData.addressHi : leadData.address_hi;
    const addr = (leadData.address || leadData.location || '').toString().trim();
    if (addressHi === undefined && addr) {
      try { addressHi = await indicService.transliterateAddress(addr); } catch (e) { addressHi = addr; }
    }

    const finalNotes = leadData.leadNotes !== undefined ? leadData.leadNotes : (leadData.notes !== undefined ? leadData.notes : customer.lead_notes || customer.notes);
    const carMakeVal = leadData.carMake !== undefined ? leadData.carMake : leadData.car_make;
    const carColorVal = leadData.carColor !== undefined ? leadData.carColor : leadData.car_color;
    const rawCat = (leadData.serviceCategory || leadData.interestedService || leadData.serviceType || customer.interested_service || 'Daily Car Cleaning').toString().trim();
    const isBothLead = String(leadData.serviceChoice || '').toLowerCase() === 'both' || /both|car\s*(?:&|and|\+|\/)\s*solar/i.test(rawCat);
    const interestedService = rawCat && rawCat.toLowerCase() !== 'none' && rawCat !== 'No Service'
      ? (isBothLead ? 'Car and Solar' : (CANONICAL_CATEGORIES[resolveCanonicalCategory(rawCat)]?.name || rawCat))
      : 'None';
    const wantsSolarLead = isBothLead || /solar/i.test(interestedService);
    const wantsCarLead = isBothLead || !wantsSolarLead;
    const isSolarLead = wantsSolarLead && !wantsCarLead;
    const leadStage = (leadData.leadStatus || leadData.stage || customer.lead_status || 'open').toString().trim().toLowerCase();

    // 1. Update customer record
    await repos.customers.updateCustomer(customer.id, {
      name: rawName,
      nameHi,
      phone: normPhone,
      ...(leadData.email !== undefined ? { email: leadData.email ? String(leadData.email).trim() : null } : {}),
      addressHi,
      notes: finalNotes,
      leadNotes: finalNotes,
      interestedService,
      leadStatus: leadStage,
      leadSource: leadAttr.leadSource,
      referrerCustomerId: leadAttr.referrerCustomerId,
      referrerNameSnapshot: leadAttr.referrerNameSnapshot,
      otherSourceName: leadAttr.otherSourceName,
      quotationDiscussed: leadAttr.quotationDiscussed,
      quotedAmount: leadAttr.quotedAmount,
      carMake: carMakeVal,
      carColor: carColorVal
    }, client);

    // 2. Update / Upsert Primary Location (supports both structured V1 locations[] and legacy address string; optional for leads)
    const incomingLocs = Array.isArray(leadData.locations)
      ? leadData.locations.filter((l) => l && (
          l.addressText || l.address || l.houseUnitDetails || l.house_unit_details || l.locality || l.googleMapsUrl || l.google_maps_url
        ))
      : [];
    const rawMapsUrl = (leadData.googleMapsUrl || leadData.mapsUrl || '').toString().trim();
    let primaryLoc = await repos.serviceLocations.findPrimaryByCustomerId(customer.id, client);

    if (incomingLocs.length > 0) {
      const item = incomingLocs.find((l) => l.isPrimary || l.is_primary) || incomingLocs[0];
      const hasStructuredSignal = Boolean(
        item.addressVersion === 'v1' ||
        item.houseUnitDetails !== undefined || item.house_unit_details !== undefined ||
        item.locality !== undefined ||
        item.addressType !== undefined || item.address_type !== undefined
      );
      const hasLegacyText = Boolean((item.addressText || item.address || '').trim());
      const allowLegacyFallback = !hasStructuredSignal && hasLegacyText && item.addressVersion !== 'v1';

      const validation = addressFoundationService.validateStructuredAddress(
        {
          ...item,
          label: item.label || item.locationName || item.name || 'Home',
          isPrimary: true,
        },
        { allowLegacyFallback }
      );
      if (!validation.valid) {
        const err = new Error(validation.message || 'Invalid service address');
        err.statusCode = 400;
        throw err;
      }
      const vData = validation.data;
      const aText = vData.addressText;
      let aHi = (item.addressTextHi || item.addressHi || '').trim() || null;
      if (!aHi && aText) {
        try { aHi = await indicService.transliterateAddress(aText); } catch (e) { aHi = aText; }
      }
      const mUrl = vData.googleMapsUrl;
      let lat = vData.latitude;
      let lng = vData.longitude;
      if ((lat == null || lng == null || isNaN(lat) || isNaN(lng)) && mUrl) {
        const coords = extractCoordinates(mUrl);
        if (coords.latitude != null) {
          lat = coords.latitude;
          lng = coords.longitude;
        }
      }
      const locPayload = {
        label: vData.label,
        locationName: vData.locationName,
        addressType: vData.addressType,
        addressText: aText,
        addressTextHi: aHi,
        houseUnitDetails: vData.houseUnitDetails,
        locality: vData.locality,
        buildingSociety: vData.buildingSociety,
        streetRoad: vData.streetRoad,
        landmark: vData.landmark,
        gateEntryInstructions: vData.gateEntryInstructions,
        addressNotes: vData.addressNotes,
        onsiteContactName: vData.onsiteContactName,
        onsiteContactMobile: vData.onsiteContactMobile,
        legacyAddressText: vData.legacyAddressText,
        needsAddressReview: vData.needsAddressReview,
        googleMapsUrl: mUrl,
        latitude: lat,
        longitude: lng,
        locationSource: vData.locationSource || (lat != null && lng != null ? 'maps_url' : null),
        locationVerifiedAt: vData.locationVerifiedAt || (lat != null && lng != null ? new Date().toISOString() : null),
        parkingDetails: vData.parkingDetails,
        isPrimary: true,
      };
      if (primaryLoc) {
        primaryLoc = await repos.serviceLocations.updateLocation(primaryLoc.id, locPayload, client);
      } else {
        primaryLoc = await repos.serviceLocations.createLocation({
          customerId: customer.id,
          cityId: item.cityId || item.city_id || customer.city_id || null,
          zoneId: item.zoneId || item.zone_id || customer.zone_id || null,
          isActive: true,
          ...locPayload,
        }, client);
      }
    } else if (addr || rawMapsUrl) {
      if (primaryLoc) {
        await repos.serviceLocations.updateLocation(primaryLoc.id, {
          addressText: addr || primaryLoc.address_text,
          addressTextHi: addressHi || primaryLoc.address_text_hi,
          googleMapsUrl: rawMapsUrl || primaryLoc.google_maps_url
        }, client);
      } else {
        primaryLoc = await repos.serviceLocations.createLocation({
          customerId: customer.id,
          addressType: 'primary',
          addressText: addr,
          addressTextHi: addressHi || null,
          googleMapsUrl: rawMapsUrl || null,
          isPrimary: true
        }, client);
      }
    }

    // 3. Update / Upsert Vehicle or Solar Installation
    const rawVeh = (leadData.registrationNo || leadData.registration_no || (isBothLead ? (leadData.vehicleModel || '') : (leadData.vehicle || leadData.vehicleDetails || ''))).toString().trim();
    if (wantsSolarLead) {
      const parsedPanelCount = parseInt(leadData.panelCount || leadData.panel_count, 10) || parseSolarPanelCount(leadData.vehicle || leadData.vehicleDetails || '') || null;
      const rawKw = leadData.kwLoad ?? leadData.kw_load ?? leadData.capacityKw ?? leadData.capacity_kw;
      const parsedKw = (rawKw !== undefined && rawKw !== null && rawKw !== '' && Number(rawKw) > 0) ? Number(rawKw) : undefined;
      if (parsedPanelCount && parsedPanelCount > 0 && primaryLoc) {
        const existingSolars = await repos.solarInstallations.findByCustomerId(customer.id, { client });
        if (existingSolars.length > 0) {
          await repos.solarInstallations.updateSolarInstallation(existingSolars[0].id, {
            locationId: primaryLoc.id,
            panelCount: parsedPanelCount,
            ...(parsedKw !== undefined ? { kwLoad: parsedKw } : {}),
            notes: rawVeh || existingSolars[0].notes
          }, client);
        } else {
          await repos.solarInstallations.createSolarInstallation({
            customerId: customer.id,
            locationId: primaryLoc.id,
            panelCount: parsedPanelCount,
            ...(parsedKw !== undefined ? { kwLoad: parsedKw } : {}),
            notes: rawVeh || null
          }, client);
        }
      }
    }
    if (wantsCarLead && (rawVeh || carMakeVal || carColorVal)) {
      const parsed = parseVehicleString(rawVeh);
      const existingVehs = await repos.vehicles.findByCustomerId(customer.id, { client });
      if (existingVehs.length > 0) {
        await repos.vehicles.updateVehicle(existingVehs[0].id, {
          registrationNo: parsed.reg || existingVehs[0].registration_no || rawVeh,
          brandOrModel: parsed.model || existingVehs[0].car_model,
          carMake: carMakeVal || existingVehs[0].car_make,
          carColor: carColorVal || existingVehs[0].car_color
        }, client);
      } else if (rawVeh) {
        if (!primaryLoc) {
          primaryLoc = await repos.serviceLocations.createLocation({
            customerId: customer.id,
            addressType: 'primary',
            addressText: addr || 'Varanasi',
            addressTextHi: addressHi || null,
            googleMapsUrl: rawMapsUrl || null,
            isPrimary: true
          }, client);
        }
        await repos.vehicles.createVehicle({
          customerId: customer.id,
          locationId: primaryLoc.id,
          registrationNo: parsed.reg || rawVeh,
          seaterType: leadData.seaterType || leadData.seater_type || '5_seater',
          brandOrModel: parsed.model || null,
          carMake: carMakeVal || null,
          carColor: carColorVal || null
        }, client);
      }
    }

    // 4. Audit Log
    try {
      await repos.auditLogs.logChange({
        entityType: 'customers',
        entityId: customer.id,
        action: 'update_lead',
        changedBy: adminUser,
        beforeState: {
          name: customer.name,
          phone: customer.phone,
          lead_status: customer.lead_status,
          lead_source: customer.lead_source || null,
          quotation_discussed: Boolean(customer.quotation_discussed),
          quoted_amount: customer.quoted_amount ?? null
        },
        afterState: {
          name: rawName,
          phone: normPhone,
          lead_status: leadStage,
          lead_source: leadAttr.leadSource,
          quotation_discussed: leadAttr.quotationDiscussed,
          quoted_amount: leadAttr.quotedAmount
        }
      }, client);
    } catch (auditErr) {
      console.warn('[Audit] lead update log skipped:', auditErr.message);
    }

    return { success: true, customerId: customer.id, message: 'Lead updated successfully' };
  });
  } catch (err) {
    if (normPhone && isUniquePhoneViolation(err)) {
      return await resolvePhoneUniqueViolation(normPhone, { excludeId: customer.id, isLeadRecord: true });
    }
    throw err;
  }
}

async function createConversionBooking({
  customer,
  primaryLocation,
  vehicle,
  solarInstallation,
  packageId,
  serviceId,
  isSolar,
  convertData,
  client
}) {
  const pkg = packageId ? await repos.catalog.findPackageById(packageId, client) : null;
  const svc = (!pkg && serviceId) ? await repos.catalog.findServiceById(serviceId, client) : null;
  if (!pkg && !svc) {
    const err = new Error('Selected package or service was not found.');
    err.statusCode = 400;
    throw err;
  }

  const items = pkg
    ? (pkg.items || [])
    : [{ service_id: svc.id, service_category: svc.category, quantity: 1, frequency: convertData.frequency || null }];
  const itemCat = (it) => it && (it.service_category || it.category);
  const hasDcc = items.some((it) => itemCat(it) === 'dcc');
  const dccItem = items.find((it) => itemCat(it) === 'dcc');
  const rawFreq = convertData.frequency || (dccItem && dccItem.frequency) || (items[0] && items[0].frequency) || null;
  const frequency = (!hasDcc && (rawFreq === 'daily' || rawFreq === 'alternate')) ? 'one_time' : rawFreq;
  const assetType = (pkg ? (pkg.includes_solar && !pkg.includes_car) : (svc.category === 'solar' || isSolar))
    ? 'solar'
    : 'vehicle';

  if (assetType === 'solar' && (!solarInstallation || Number(solarInstallation.panel_count) <= 0)) {
    const err = new Error('Solar panel count (> 0) is required to book a solar package or service.');
    err.statusCode = 400;
    throw err;
  }
  if (assetType === 'vehicle' && !vehicle) {
    const err = new Error('Vehicle registration number is required to book a vehicle package or service.');
    err.statusCode = 400;
    throw err;
  }

  let assignedDccStaffId = null;
  if (hasDcc) {
    const rawStaffId = convertData.staffId || convertData.assignedDccStaffId || null;
    let dccStaff = null;
    if (rawStaffId) {
      dccStaff = await repos.staff.findById(rawStaffId, client);
      if (!dccStaff) dccStaff = await repos.staff.findByStaffCode(rawStaffId, client);
    }
    if (!dccStaff || !dccStaff.is_active || !dccStaff.can_dcc) {
      const err = new Error('Daily Car Cleaning bookings require an active assigned staff member with DCC capability.');
      err.statusCode = 400;
      throw err;
    }
    assignedDccStaffId = dccStaff.id;
  }

  const validityDays = pkg ? (pkg.validity_days || 30) : Number(convertData.validityDays || 30);
  let baseAmount = 0;
  let resolvedSolarVisitCount = null;
  if (pkg) {
    if (assetType === 'vehicle' && pkg.price_5_seater !== null) {
      baseAmount = vehicle.seater_type === '5_plus_seater'
        ? Number(pkg.price_5_plus_seater ?? pkg.price_5_seater)
        : Number(pkg.price_5_seater);
    } else {
      const solarItem = items.find((it) => itemCat(it) === 'solar');
      const solarFreq = (solarItem && solarItem.frequency) || frequency;
      const isAmc = Boolean(solarFreq && solarFreq !== 'one_time');
      const visitCount = repos.catalog.resolveSolarVisitCount({
        frequency: solarFreq,
        quantity: solarItem && solarItem.quantity,
        validityDays
      });
      resolvedSolarVisitCount = visitCount;
      const quote = await repos.catalog.calculateSolarQuote({
        panelCount: solarInstallation.panel_count,
        isAmc,
        visitCount
      }, client);
      baseAmount = quote ? Number(quote.totalAmount || 0) : 0;
    }
  } else if (svc.category === 'solar') {
    const isAmc = Boolean(frequency && frequency !== 'one_time');
    const visitCount = repos.catalog.resolveSolarVisitCount({
      frequency,
      quantity: convertData.visitCount || convertData.quantity,
      validityDays
    });
    resolvedSolarVisitCount = visitCount;
    const quote = await repos.catalog.calculateSolarQuote({
      panelCount: solarInstallation.panel_count,
      isAmc,
      visitCount
    }, client);
    baseAmount = quote ? Number(quote.totalAmount || 0) : 0;
  } else if (svc.price_5_seater !== null && svc.price_5_seater !== undefined) {
    baseAmount = vehicle.seater_type === '5_plus_seater'
      ? Number(svc.price_5_plus_seater ?? svc.price_5_seater)
      : Number(svc.price_5_seater);
  } else {
    baseAmount = vehicle.seater_type === '5_plus_seater' ? 800 : 500;
  }

  const nonDccCount = !pkg && svc && svc.category === 'solar' && resolvedSolarVisitCount
    ? resolvedSolarVisitCount
    : items
      .filter((it) => itemCat(it) !== 'dcc')
      .reduce((acc, it) => {
        if (itemCat(it) === 'solar') {
          return acc + repos.catalog.resolveSolarVisitCount({
            frequency: it.frequency || frequency,
            quantity: it.quantity,
            validityDays
          });
        }
        return acc + Number(it.quantity || 1);
      }, 0);
  const startDate = convertData.startDate || repos.routes.getTodayIstDate();
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endDate = new Date(startMs + validityDays * 86400000).toISOString().slice(0, 10);

  const booking = await repos.bookings.createBooking({
    customerId: customer.id,
    packageId: pkg ? pkg.id : null,
    serviceId: svc ? svc.id : null,
    assetType,
    vehicleId: assetType === 'vehicle' ? vehicle.id : null,
    solarId: assetType === 'solar' ? solarInstallation.id : null,
    locationId: primaryLocation.id,
    assignedDccStaffId,
    frequency,
    startDate,
    endDate,
    totalAmount: baseAmount,
    paymentStatus: 'unpaid',
    totalCount: nonDccCount > 0 ? nonDccCount : 30,
    remainingCount: nonDccCount > 0 ? nonDccCount : 30,
    status: 'active',
    notes: convertData.notes || null
  }, [], client);

  if (assetType === 'vehicle' && hasDcc && assignedDccStaffId && vehicle) {
    try {
      const existingStop = await repos.routes.findActiveStopByVehicleId(vehicle.id, client);
      if (!existingStop) {
        const staffRoutesRes = await client.query(
          'SELECT id FROM public.routes WHERE staff_id = $1 AND is_active = TRUE ORDER BY created_at ASC LIMIT 1',
          [assignedDccStaffId]
        );
        if (staffRoutesRes.rows[0]) {
          await repos.routes.addStopToRoute({
            routeId: staffRoutesRes.rows[0].id,
            vehicleId: vehicle.id,
            bookingId: booking.id
          }, client);
        }
      }
    } catch (routeSyncErr) {
      console.warn('[AdminService] convertLead route auto-sync warning:', routeSyncErr.message);
    }
  }

  return booking;
}

/**
 * Convert a Lead into an active customer (DCC or other service)
 */
async function convertLeadToCustomer(leadId, convertData = {}, adminUser = 'admin') {
  return db.withTransaction(async (client) => {
    let customer = null;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(leadId)) {
      customer = await repos.customers.findById(leadId, client);
    } else {
      customer = await repos.customers.findByCode(leadId, client);
    }

    if (!customer) {
      return { success: false, error: 'Lead not found.' };
    }

    // 1. Mark as converted & remove lead flag
    await repos.customers.convertLeadToCustomer(customer.id, {}, client);

    const sCategory = convertData.serviceCategory || customer.interested_service || 'Daily Car Cleaning';
    const isDaily = sCategory === 'Daily Car Cleaning' || sCategory === 'Daily Clean' || sCategory === 'daily_car_cleaning' || sCategory === 'dcc';
    const isSolar = sCategory === 'Solar Panel Cleaning' || sCategory === 'solar_cleaning' || sCategory === 'solar';
    const parsedPanelCount = isSolar ? (parseInt(convertData.panelCount || convertData.panel_count, 10) || null) : null;
    const parsedSeaterType = isSolar ? null : (convertData.seaterType || convertData.seater_type || '5_seater');

    // Notes & attributes
    let updatedNotes = customer.notes || '';
    if (convertData.notes && convertData.notes.trim()) {
      const ts = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
      updatedNotes = updatedNotes ? `${updatedNotes}\n[Converted ${ts}] ${convertData.notes.trim()}` : `[Converted ${ts}] ${convertData.notes.trim()}`;
    }

    // Carry over vehicle make, color from lead if the customer record doesn't already have them
    const incomingCarMake = (convertData.carMake || convertData.car_make || '').trim() || customer.car_make || null;
    const incomingCarColor = (convertData.carColor || convertData.car_color || '').trim() || customer.car_color || null;

    const customerUpdatePayload = {
      sourceSheetName: isDaily ? 'Daily Clean' : 'All Other Work',
      panelCount: parsedPanelCount,
      carMake: incomingCarMake,
      car_make: incomingCarMake,
      carColor: incomingCarColor,
      car_color: incomingCarColor,
    };
    if (updatedNotes !== (customer.notes || '')) {
      customerUpdatePayload.notes = updatedNotes;
    }
    await repos.customers.updateCustomer(customer.id, customerUpdatePayload, client);

    // 2. Resolve or create locations, vehicles & solar installations (BRD v1.0)
    const locations = await repos.serviceLocations.findByCustomerId(customer.id, { client });
    let primaryLocation = locations.find(l => l.is_primary) || locations[0] || null;
    if (!primaryLocation) {
      const addrText = (convertData.addressText || convertData.address || customer.address || 'Varanasi').trim();
      const mapsUrl = (convertData.googleMapsUrl || convertData.mapsUrl || '').trim() || null;
      let lat = convertData.latitude ?? null;
      let lng = convertData.longitude ?? null;
      if ((lat == null || lng == null) && mapsUrl) {
        const coords = extractCoordinates(mapsUrl);
        if (coords.latitude != null) { lat = coords.latitude; lng = coords.longitude; }
      }
      primaryLocation = await repos.serviceLocations.createLocation({
        customerId: customer.id,
        label: convertData.addressLabel || 'Primary',
        locationName: convertData.addressLabel || 'Home',
        addressText: addrText,
        googleMapsUrl: mapsUrl,
        latitude: lat,
        longitude: lng,
        isPrimary: true,
        isActive: true
      }, client);
    }

    let vehicle = null;
    const isPendingConvert = Boolean(convertData.platePending || convertData.plate_pending);
    let incomingRegNo = (convertData.vehicle || convertData.vehicleDetails || convertData.registrationNo || '').trim();
    if (!isSolar && !incomingRegNo && isPendingConvert) {
      const existingVehs = await repos.vehicles.findByCustomerId(customer.id, { client });
      const existingSet = new Set((existingVehs || []).map(v => String(v.registration_no || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()));
      incomingRegNo = generateNextPendingPlate(existingSet);
    }
    if (!isSolar && incomingRegNo && primaryLocation) {
      vehicle = await repos.vehicles.findByCustomerAndReg(customer.id, incomingRegNo, client);
      if (!vehicle) {
        vehicle = await repos.vehicles.createVehicle({
          customerId: customer.id,
          locationId: primaryLocation.id,
          registrationNo: incomingRegNo,
          seaterType: parsedSeaterType || '5_seater',
          carMake: incomingCarMake,
          carModel: (convertData.carModel || convertData.car_model || '').trim() || null,
          carColor: incomingCarColor
        }, client);
      }
    }

    let solarInstallation = null;
    if (isSolar && Number(convertData.panelCount) > 0) {
      solarInstallation = await repos.solarInstallations.createSolarInstallation({
        customerId: customer.id,
        locationId: primaryLocation.id,
        panelCount: Number(convertData.panelCount),
        kwLoad: convertData.kwLoad ?? null,
        notes: convertData.notes || null
      }, client);
    }

    let booking = null;
    const reqPkgId = convertData.packageId || convertData.package_id || null;
    const reqSvcId = convertData.serviceId || convertData.service_id || null;
    if (reqPkgId || reqSvcId) {
      booking = await createConversionBooking({
        customer,
        primaryLocation,
        vehicle,
        solarInstallation,
        packageId: reqPkgId,
        serviceId: reqSvcId,
        isSolar,
        convertData,
        client
      });
    }

    // 3. Audit Log
    await repos.auditLogs.logChange({
      entityType: 'customer',
      entityId: customer.id,
      action: 'convert_lead',
      changedBy: adminUser,
      afterState: {
        customerCode: customer.customer_code,
        name: customer.name,
        bookingId: booking ? booking.id : null
      }
    }, client);

    return {
      success: true,
      customerId: customer.id,
      customerCode: customer.customer_code,
      customer,
      location: primaryLocation,
      vehicle,
      solarInstallation,
      booking,
      message: 'Lead converted to active customer successfully'
    };
  });
}

/**
 * Append a timestamped note to a Lead
 */
async function addLeadNote(leadId, noteText, adminUser = 'admin') {
  if (!noteText || !noteText.trim()) {
    return { success: false, error: 'Note text cannot be empty.' };
  }
  let targetId = leadId;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(leadId)) {
    const found = await repos.customers.findByCode(leadId);
    if (!found) return { success: false, error: 'Customer not found.' };
    targetId = found.id;
  }

  const ts = new Date().toLocaleDateString('en-IN', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
  });
  const formatted = `[${ts}] ${noteText.trim()}`;

  const updated = await repos.customers.appendLeadNote(targetId, formatted);
  if (!updated) {
    return { success: false, error: 'Customer not found or failed to update note.' };
  }

  await repos.auditLogs.logChange({
    entityType: 'customer',
    entityId: targetId,
    action: 'add_lead_note',
    changedBy: adminUser,
    afterState: { leadNotes: updated.lead_notes }
  });

  return {
    success: true,
    customerId: targetId,
    leadNotes: updated.lead_notes,
    notes: updated.notes
  };
}

/**
 * Assign Special / On-Demand Service Job (Solar Cleaning, Car Washing, Detailing)
 * Supports assigning to an existing customer or creating a new customer on the fly
 */
async function assignSpecialJob(params = {}, adminUser = 'admin') {
  const jobId = params.jobId || params.id || null;
  const staffTarget = params.staffId || params.toStaffId || params.newStaffId || null;

  if (!staffTarget) {
    return { success: false, statusCode: 400, error: 'Staff assignment is required.' };
  }

  let targetStaff = null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(staffTarget))) {
    targetStaff = await repos.staff.findById(staffTarget);
  }
  if (!targetStaff) {
    targetStaff = await repos.staff.findByStaffCode(staffTarget);
  }
  if (!targetStaff) {
    return { success: false, statusCode: 404, error: `Staff member '${staffTarget}' not found.` };
  }
  if (!targetStaff.is_active) {
    return { success: false, statusCode: 400, error: `Cannot assign job to inactive staff '${targetStaff.name}'.` };
  }

  if (jobId) {
    const schedulingPolicy = require('./schedulingPolicyService');
    return db.withTransaction(async (client) => {
      const existingJobRes = await client.query(`SELECT * FROM public.service_jobs WHERE id = $1 FOR UPDATE`, [jobId]);
      const existingJob = existingJobRes.rows[0];
      if (!existingJob) {
        return { success: false, statusCode: 404, error: `Service job '${jobId}' not found.` };
      }
      const nextDate = params.scheduledDate || existingJob.scheduled_date || operationalCalendarService.formatIstDate();
      const nextTime = params.scheduledTime || existingJob.scheduled_time || null;
      const effTime = nextTime ? String(nextTime).slice(0, 5) : null;
      try {
        const policyRes = await schedulingPolicy.validateAndLockSchedule(client, {
          serviceId: existingJob.service_id || null,
          serviceCategory: existingJob.service_category || null,
          scheduledDate: nextDate,
          scheduledTime: effTime,
          durationMinutes: existingJob.duration_minutes || null,
          staffId: targetStaff.id,
          excludeJobId: existingJob.id,
          excludeReservationId: existingJob.slot_reservation_id || null,
          checkCalendar: true,
          checkSlotCapacity: false,
          checkLeave: true,
          checkOverlap: Boolean(effTime),
          allowMissingDuration: !effTime,
        });
        if (effTime) {
          await schedulingPolicy.syncStaffTimeReservation(client, {
            staffId: policyRes.staffRow ? policyRes.staffRow.id : targetStaff.id,
            sourceType: 'service_job',
            sourceId: existingJob.id,
            bookingId: existingJob.booking_id || null,
            scheduledDate: policyRes.dateYmd,
            scheduledTime: effTime,
            durationMinutes: policyRes.durationMinutes,
            bufferBeforeMinutes: policyRes.bufferBeforeMinutes,
            bufferAfterMinutes: policyRes.bufferAfterMinutes,
            status: 'confirmed',
          });
        }
      } catch (pErr) {
        return { success: false, statusCode: pErr.statusCode || 409, code: pErr.code || 'STAFF_TIME_CONFLICT', error: pErr.message };
      }
      const updatedJob = await repos.serviceJobs.assignStaff(existingJob.id, targetStaff.id, {
        scheduledDate: params.scheduledDate || null,
        scheduledTime: params.scheduledTime || null,
        notes: params.notes || params.specialInstructions || null
      }, client);
      if (!updatedJob) {
        return {
          success: false,
          statusCode: 409,
          error: `Cannot assign job in status '${existingJob.status}'.`
        };
      }
      const hydrated = await repos.serviceJobs.findById(existingJob.id, client);
      return {
        success: true,
        job: hydrated || updatedJob,
        message: `Job assigned to ${targetStaff.name} successfully.`
      };
    });
  }

  // Create-and-assign flow if no existing jobId supplied
  const rawCat = params.serviceCategoryId || params.serviceCategory || params.category || 'car_wash';
  const catNorm = String(rawCat).toLowerCase().trim().replace(/[\s-]+/g, '_');
  const serviceCategory = catNorm.includes('solar') ? 'solar' : (catNorm.includes('detail') ? 'detailing' : 'car_wash');

  if (!staffCapabilityService.hasServiceCapability(targetStaff, serviceCategory)) {
    return {
      success: false,
      statusCode: 403,
      error: `Staff member '${targetStaff.name}' lacks capability for '${serviceCategory}'.`
    };
  }

  const job = await repos.serviceJobs.createJob({
    bookingId: params.bookingId || null,
    customerId: params.customerId,
    serviceCategory,
    serviceId: params.serviceId || null,
    assetType: serviceCategory === 'solar' ? 'solar' : 'vehicle',
    vehicleId: params.vehicleId || null,
    solarId: params.solarId || null,
    locationId: params.locationId,
    assignedStaffId: targetStaff.id,
    status: 'assigned',
    scheduledDate: params.scheduledDate || null,
    notes: params.notes || params.specialInstructions || null
  });
  const hydrated = await repos.serviceJobs.findById(job.id);
  return {
    success: true,
    job: hydrated || job,
    message: `Job assigned to ${targetStaff.name} successfully.`
  };
}

/**
 * Reassign an existing special / on-demand job to another staff member
 */
async function reassignSpecialJob(params = {}, maybeAdminUser = null) {
  const jobId = params.jobId || params.id;
  const staffTarget = params.newStaffId || params.toStaffId || params.targetStaffId || params.staffId;
  const adminUser = maybeAdminUser || params.adminUser || 'admin';
  const isUnassignRequest = (staffTarget === 'unassigned' || params.unassign === true);

  if (!jobId) {
    return { success: false, statusCode: 400, error: 'Job ID is required for reassignment.' };
  }
  if (!staffTarget && !isUnassignRequest) {
    return { success: false, statusCode: 400, error: 'Target staff member is required for reassignment.' };
  }

  const job = await repos.serviceJobs.findById(jobId);
  if (!job) {
    return { success: false, statusCode: 404, error: `Job '${jobId}' not found.` };
  }
  const TERMINAL_JOB_STATUSES = ['completed', 'verified', 'cancelled', 'in_progress'];
  if (TERMINAL_JOB_STATUSES.includes(job.status)) {
    return { success: false, statusCode: 409, error: `Cannot reassign a job in status '${job.status}'.` };
  }

  if (isUnassignRequest) {
    const isUuidJobId = /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(job.id));
    if (!process.env.DATABASE_URL || !isUuidJobId) {
      const updated = await repos.serviceJobs.updateJob(job.id, { assignedStaffId: null, status: 'scheduled' });
      return { success: true, job: updated || { ...job, assigned_staff_id: null, status: 'scheduled' }, jobId: job.id, unassigned: true, status: 'scheduled' };
    }
    const schedulingPolicy = require('./schedulingPolicyService');
    return db.withTransaction(async (client) => {
      await client.query(`SELECT id FROM public.service_jobs WHERE id = $1 FOR UPDATE`, [job.id]);
      await schedulingPolicy.releaseStaffTimeReservation(client, {
        sourceType: 'service_job',
        sourceId: job.id,
        status: 'released',
      });
      const updated = await repos.serviceJobs.updateJob(job.id, { assignedStaffId: null, status: 'scheduled' }, client);
      await client.query(`UPDATE public.service_jobs SET enrolled_at = NULL WHERE id = $1`, [job.id]);
      return { success: true, job: updated || { ...job, assigned_staff_id: null, status: 'scheduled' }, jobId: job.id, unassigned: true, status: 'scheduled' };
    });
  }

  let targetStaff = null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(staffTarget))) {
    targetStaff = await repos.staff.findById(staffTarget);
  }
  if (!targetStaff) {
    targetStaff = await repos.staff.findByStaffCode(staffTarget);
  }
  if (!targetStaff) {
    return { success: false, statusCode: 404, error: `Staff member '${staffTarget}' not found.` };
  }
  if (!targetStaff.is_active) {
    return { success: false, statusCode: 400, error: `Cannot reassign service job to inactive staff member '${targetStaff.name}'.` };
  }
  if (!staffCapabilityService.hasServiceCapability(targetStaff, job.service_category)) {
    return {
      success: false,
      statusCode: 403,
      error: `Staff member '${targetStaff.name}' does not have the capability for '${job.service_category}'.`
    };
  }

  const isUuidJobId = /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(job.id));
  if (!process.env.DATABASE_URL || !isUuidJobId) {
    const updated = await repos.serviceJobs.assignStaff(job.id, targetStaff.id, { allowEnrolled: true });
    if (!updated) {
      return {
        success: false,
        statusCode: 409,
        error: `Cannot reassign job in status '${job.status}'.`
      };
    }
    const hydrated = await repos.serviceJobs.findById(job.id);
    return {
      success: true,
      jobId: job.id,
      job: hydrated || updated,
      message: `Job successfully reassigned to ${targetStaff.name}.`
    };
  }

  const schedulingPolicy = require('./schedulingPolicyService');
  return db.withTransaction(async (client) => {
    const lockedRes = await client.query(`SELECT * FROM public.service_jobs WHERE id = $1 FOR UPDATE`, [job.id]);
    const lockedJob = lockedRes.rows[0] || job;
    const effTime = lockedJob.scheduled_time ? String(lockedJob.scheduled_time).slice(0, 5) : null;
    const effDate = lockedJob.scheduled_date || operationalCalendarService.formatIstDate();
    try {
      const policyRes = await schedulingPolicy.validateAndLockSchedule(client, {
        serviceId: lockedJob.service_id || null,
        serviceCategory: lockedJob.service_category || null,
        scheduledDate: effDate,
        scheduledTime: effTime,
        durationMinutes: lockedJob.duration_minutes || null,
        staffId: targetStaff.id,
        excludeJobId: lockedJob.id,
        excludeReservationId: lockedJob.slot_reservation_id || null,
        checkCalendar: true,
        checkSlotCapacity: false,
        checkLeave: true,
        checkOverlap: Boolean(effTime),
        allowMissingDuration: !effTime,
      });
      if (effTime) {
        await schedulingPolicy.syncStaffTimeReservation(client, {
          staffId: policyRes.staffRow ? policyRes.staffRow.id : targetStaff.id,
          sourceType: 'service_job',
          sourceId: lockedJob.id,
          bookingId: lockedJob.booking_id || null,
          scheduledDate: policyRes.dateYmd,
          scheduledTime: effTime,
          durationMinutes: policyRes.durationMinutes,
          bufferBeforeMinutes: policyRes.bufferBeforeMinutes,
          bufferAfterMinutes: policyRes.bufferAfterMinutes,
          status: 'confirmed',
        });
      }
    } catch (pErr) {
      return { success: false, statusCode: pErr.statusCode || 409, code: pErr.code || 'STAFF_TIME_CONFLICT', error: pErr.message };
    }

    const updated = await repos.serviceJobs.assignStaff(lockedJob.id, targetStaff.id, { allowEnrolled: true }, client);
    if (!updated) {
      return {
        success: false,
        statusCode: 409,
        error: `Cannot reassign job in status '${lockedJob.status}'.`
      };
    }
    const hydrated = await repos.serviceJobs.findById(lockedJob.id, client);
    return {
      success: true,
      jobId: lockedJob.id,
      job: hydrated || updated,
      message: `Job successfully reassigned to ${targetStaff.name}.`
    };
  });
}

function normalizeSpecialJobForApi(job) {
  if (!job || typeof job !== 'object') return job;
  const rawCat = job.service_category_id || job.service_category || job.serviceCategoryId || job.serviceCategory || '';
  const normCat = String(rawCat).toLowerCase().trim().replace(/[\s-]+/g, '_');
  const serviceCategoryId = (normCat === 'car_wash' || normCat === 'car_washing')
    ? 'car_washing'
    : ((normCat === 'solar' || normCat === 'solar_cleaning' || normCat === 'solar_panel_cleaning')
      ? 'solar_cleaning'
      : ((normCat === 'detailing' || normCat.includes('detail')) ? 'detailing' : (rawCat || 'car_washing')));
  const serviceCategoryLabel = serviceCategoryId === 'car_washing'
    ? 'Car Wash'
    : (serviceCategoryId === 'solar_cleaning'
      ? 'Solar Panel Cleaning'
      : (serviceCategoryId === 'detailing' ? 'Detailing' : (job.serviceCategory || 'Service')));

  const staffCode = job.assigned_staff_code || job.staff_code || null;
  const staffDbId = job.assigned_staff_id || job.staff_db_id || job.staff_id || null;
  const staffName = job.assigned_staff_name || (job.staffName && job.staffName !== 'Unassigned' ? job.staffName : null) || null;
  const regNo = job.registration_no || job.registrationNo || null;
  const model = job.car_model || job.brandOrModel || null;
  const vehicle = job.vehicle || [regNo, model].filter(Boolean).join(' · ') || null;

  return {
    ...job,
    id: job.id,
    jobId: job.jobId || job.id,
    customerId: job.customer_id || job.customerId || null,
    customerName: job.customer_name || job.customerName || null,
    customerPhone: job.customer_phone || job.customerPhone || null,
    customerCode: job.customer_code || job.customerCode || null,
    serviceCategoryId,
    serviceCategory: serviceCategoryLabel,
    serviceType: job.service_type || job.service_name || job.service_name_snapshot || job.serviceType || serviceCategoryLabel,
    vehicleId: job.vehicle_id || job.vehicleId || null,
    registrationNo: regNo,
    brandOrModel: model,
    vehicle,
    seaterType: job.seater_type || job.seaterType || null,
    panelCount: job.panel_count ?? job.panelCount ?? null,
    address: job.address || job.address_text || job.location_label || null,
    googleMapsUrl: job.google_maps_url || job.googleMapsUrl || null,
    parkingDetails: job.parking_details || job.parkingDetails || null,
    scheduledDate: job.scheduled_date || job.scheduledDate || null,
    scheduledTime: job.scheduled_time || job.scheduledTime || '',
    tentativeTime: job.scheduled_time || job.tentativeTime || '',
    sequenceOrder: job.sequence_order ?? job.sequenceOrder ?? null,
    staff_id: staffCode || staffDbId || null,
    staff_db_id: staffDbId,
    staffId: staffCode || staffDbId || '',
    staffName: staffName || 'Unassigned',
    assignedStaffId: staffCode || staffDbId || null,
    assignedStaffName: staffName,
    assignedAt: job.assigned_at || job.assignedAt || null,
    startedAt: job.started_at || job.startedAt || null,
    completedAt: job.completed_at || job.completedAt || null,
    specialInstructions: job.special_instructions || job.notes || job.specialInstructions || null,
    completionNotes: job.completion_notes || job.completionNotes || null,
    beforePhotos: Array.isArray(job.beforePhotos) ? job.beforePhotos : (Array.isArray(job.before_photos) ? job.before_photos : []),
    afterPhotos: Array.isArray(job.afterPhotos) ? job.afterPhotos : (Array.isArray(job.after_photos) ? job.after_photos : [])
  };
}

/**
 * Query Special / On-Demand Service Jobs for Admin Dashboard
 */
async function getSpecialJobsAdmin({ status = null, serviceCategoryId = null, category = null, staffId = null, scheduledDate = null, limit = 200, offset = 0 } = {}) {
  const rawCat = category || serviceCategoryId;
  let resolvedStaffId = staffId;
  if (staffId && staffId !== 'all' && !/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(String(staffId))) {
    const stf = await repos.staff.findByStaffCode(staffId);
    if (stf) resolvedStaffId = stf.id;
  }
  const rows = await repos.serviceJobs.findAll({
    status: status || null,
    serviceCategory: (rawCat && rawCat !== 'all') ? rawCat : null,
    staffId: (resolvedStaffId && resolvedStaffId !== 'all') ? resolvedStaffId : null,
    dateFrom: scheduledDate || null,
    dateTo: scheduledDate || null,
    limit,
    offset
  });
  const jobs = (rows || []).map(normalizeSpecialJobForApi);
  return { success: true, jobs };
}

function calculateConsecutiveTimes(logs) {
  if (!Array.isArray(logs) || logs.length === 0) return [];
  const parseSafeTime = (d) => {
    if (!d) return 0;
    const t = new Date(d).getTime();
    return isNaN(t) ? 0 : t;
  };
  const sorted = [...logs].sort((a, b) => parseSafeTime(a.completed_at_device || a.created_at) - parseSafeTime(b.completed_at_device || b.created_at));
  const staffMap = {};
  sorted.forEach(l => {
    const sId = l.staff_id || l.staff_code || 'all';
    if (!staffMap[sId]) staffMap[sId] = [];
    staffMap[sId].push(l);
  });

  const output = [];
  Object.values(staffMap).forEach(list => {
    list.forEach((curr, idx) => {
      const cleanDuration = (curr.device_metadata && curr.device_metadata.durationMinutes) ? curr.device_metadata.durationMinutes : (curr.cleaningDurationMinutes || 15);
      curr.cleaningDurationMinutes = cleanDuration;
      if (idx === 0) {
        curr.transitDurationMinutes = 0;
        curr.prevLocation = null;
        curr.previousVehicleNum = null;
      } else {
        const prev = list[idx - 1];
        const prevTime = parseSafeTime(prev.completed_at_device || prev.created_at);
        const currTime = parseSafeTime(curr.completed_at_device || curr.created_at);
        if (prevTime > 0 && currTime >= prevTime) {
          const diffMs = currTime - prevTime;
          const totalMinutes = Math.max(0, Math.round(diffMs / 60000));
          curr.transitDurationMinutes = Math.max(1, totalMinutes - cleanDuration);
        } else {
          curr.transitDurationMinutes = 0;
        }
        curr.prevLocation = prev.address_text || prev.parking_details || null;
        curr.previousVehicleNum = prev.vehicle_num || prev.registration_no || null;
      }
      output.push(curr);
    });
  });
  return output;
}

function computeWashSolarElapsed(job, nowTime) {
  if (!job) return 0;
  const parseSafeTime = (d, fallback) => {
    if (!d) return fallback;
    const t = (typeof d === 'number') ? d : new Date(d).getTime();
    return isNaN(t) ? fallback : t;
  };
  const now = parseSafeTime(nowTime, Date.now());
  const status = job.status || 'assigned';
  if (status === 'in_progress') {
    const start = parseSafeTime(job.started_at, (job.assigned_at ? parseSafeTime(job.assigned_at, now) : now));
    return Math.max(1, Math.round((now - start) / 60000));
  } else if (status === 'completed') {
    const start = parseSafeTime(job.started_at, (job.assigned_at ? parseSafeTime(job.assigned_at, now) : now));
    const end = parseSafeTime(job.completed_at, now);
    return Math.max(1, Math.round((end - start) / 60000));
  } else if (status === 'assigned') {
    const assigned = parseSafeTime(job.assigned_at, now);
    return Math.max(0, Math.round((now - assigned) / 60000));
  }
  return 0;
}

/**
 * Designation & Hierarchy Management for Admin
 */
async function getDesignationsList() {
  const designations = await staffDesignationService.getAllDesignations({ includeInactive: true });
  const allStaff = await repos.staff.findAll({ includeInactive: true });
  const countsByDesig = {};
  for (const s of allStaff) {
    const dId = (s.designation_id || 'cleaner').toLowerCase();
    countsByDesig[dId] = (countsByDesig[dId] || 0) + 1;
  }
  return designations.map(d => ({
    ...d,
    staffCount: countsByDesig[d.id.toLowerCase()] || 0
  }));
}

async function saveDesignation(data, adminUser = 'admin') {
  return await staffDesignationService.saveDesignation(data, adminUser);
}

async function deleteDesignation(id, adminUser = 'admin') {
  return await staffDesignationService.deleteDesignation(id, adminUser);
}

async function getStaffHierarchy() {
  const staffList = await getStaffList({ isAdmin: true });
  const activeStaff = staffList.filter(s => s.isActive);
  
  const staffById = new Map();
  const subordinatesMap = new Map();

  for (const s of activeStaff) {
    staffById.set(s.dbId || s.id, s);
    subordinatesMap.set(s.dbId || s.id, []);
  }

  const roots = [];
  for (const s of activeStaff) {
    const managerId = s.reportsToId;
    if (managerId && staffById.has(managerId)) {
      subordinatesMap.get(managerId).push(s);
    } else {
      roots.push(s);
    }
  }

  function buildNode(staffMember) {
    const subs = subordinatesMap.get(staffMember.dbId || staffMember.id) || [];
    return {
      id: staffMember.id,
      dbId: staffMember.dbId,
      name: staffMember.name,
      phone: staffMember.phone,
      photoUrl: staffMember.photoUrl,
      designationId: staffMember.designationId,
      designationName: staffMember.designationName,
      designationLevel: staffMember.designationLevel,
      isSupervisory: staffMember.isSupervisory,
      authorities: staffMember.authorities,
      workType: staffMember.workType,
      serviceCapabilities: staffMember.serviceCapabilities,
      reportsToId: staffMember.reportsToId,
      reportsToName: staffMember.reportsToName,
      teamName: staffMember.teamName,
      operationalScope: staffMember.operationalScope,
      subordinateCount: subs.length,
      subordinates: subs.map(buildNode)
    };
  }

  const tree = roots.map(buildNode);

  return {
    success: true,
    totalStaff: activeStaff.length,
    rootCount: roots.length,
    hierarchyTree: tree,
    flatStaff: activeStaff.map(s => ({
      ...s,
      directSubordinateCount: (subordinatesMap.get(s.dbId || s.id) || []).length
    }))
  };
}

async function getDashboardSummary({ date = null } = {}) {
  const todayIst = date || repos.dccDailyJobs.getTodayIstDate();
  const business = {
    activeSubscriptionsCount: 0,
    activePortfolioValue: 0,
    unpaidBookingsCount: 0,
    unpaidBookingsAmount: 0,
    expiringRenewals7d: 0,
    expiredStillActive: 0,
    todayBookingsRevenue: 0,
    completedSpecialRevenueToday: 0,
    repeatCarNotAvailableCount: 0
  };

  const [bookingsRes, cnaStreakRes, specialRevRes] = await Promise.allSettled([
    db.query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'active')::int AS active_subscriptions_count,
         COALESCE(SUM(total_amount) FILTER (WHERE status = 'active'), 0)::numeric AS active_portfolio_value,
         COUNT(*) FILTER (
           WHERE status = 'active'
             AND LOWER(COALESCE(payment_status, 'unpaid')) IN ('unpaid', 'partial')
         )::int AS unpaid_bookings_count,
         COALESCE(SUM(total_amount) FILTER (
           WHERE status = 'active'
             AND LOWER(COALESCE(payment_status, 'unpaid')) IN ('unpaid', 'partial')
         ), 0)::numeric AS unpaid_bookings_amount,
         COUNT(*) FILTER (
           WHERE status = 'active'
             AND end_date IS NOT NULL
             AND end_date >= $1::date
             AND end_date <= ($1::date + INTERVAL '7 days')
         )::int AS expiring_renewals_7d,
         COUNT(*) FILTER (
           WHERE status = 'active'
             AND end_date IS NOT NULL
             AND end_date < $1::date
         )::int AS expired_still_active,
         COALESCE(SUM(total_amount) FILTER (
           WHERE status <> 'cancelled'
             AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = $1::date
         ), 0)::numeric AS today_bookings_revenue
       FROM public.bookings`,
      [todayIst]
    ),
    db.query(
      `SELECT COUNT(*)::int AS repeat_cna_vehicles
       FROM (
         SELECT vehicle_id
         FROM public.dcc_daily_jobs
         WHERE job_date >= ($1::date - INTERVAL '2 days')
           AND job_date <= $1::date
           AND status = 'car_not_available'
         GROUP BY vehicle_id
         HAVING COUNT(*) >= 2
       ) sub`,
      [todayIst]
    ),
    db.query(
      `SELECT COALESCE(SUM(COALESCE(b.total_amount, 0)), 0)::numeric AS completed_today_value
       FROM public.service_jobs j
       LEFT JOIN public.bookings b ON j.booking_id = b.id
       WHERE j.status IN ('completed', 'verified')
         AND (COALESCE(j.completed_at, j.updated_at, j.created_at) AT TIME ZONE 'Asia/Kolkata')::date = $1::date`,
      [todayIst]
    )
  ]);

  if (bookingsRes.status === 'fulfilled' && bookingsRes.value && bookingsRes.value.rows[0]) {
    const r = bookingsRes.value.rows[0];
    business.activeSubscriptionsCount = Number(r.active_subscriptions_count || 0);
    business.activePortfolioValue = Number(r.active_portfolio_value || 0);
    business.unpaidBookingsCount = Number(r.unpaid_bookings_count || 0);
    business.unpaidBookingsAmount = Number(r.unpaid_bookings_amount || 0);
    business.expiringRenewals7d = Number(r.expiring_renewals_7d || 0);
    business.expiredStillActive = Number(r.expired_still_active || 0);
    business.todayBookingsRevenue = Number(r.today_bookings_revenue || 0);
  }
  if (cnaStreakRes.status === 'fulfilled' && cnaStreakRes.value && cnaStreakRes.value.rows[0]) {
    business.repeatCarNotAvailableCount = Number(cnaStreakRes.value.rows[0].repeat_cna_vehicles || 0);
  }
  if (specialRevRes.status === 'fulfilled' && specialRevRes.value && specialRevRes.value.rows[0]) {
    business.completedSpecialRevenueToday = Number(specialRevRes.value.rows[0].completed_today_value || 0);
  }

  return {
    success: true,
    operationalDate: todayIst,
    fetchedAt: new Date().toISOString(),
    business
  };
}

module.exports = {
  createCustomer: saveCustomer,
  normalizeIndianMobile,
  isValidIndianMobile,
  parseVehicleString,
  getAllCustomers,
  listCustomersPaginated,
  getCustomerById,
  saveCustomer,
  updateCustomer,
  deleteCustomer,
  toggleCustomerActive,
  archiveCustomer,
  getStaffList,
  saveStaffMember,
  uploadStaffKycDocument,
  deleteStaffMember,
  toggleStaffActive,
  calculateConsecutiveTimes,
  computeWashSolarElapsed,
  getDashboardSummary,
  backfillHindiCustomerData,
  getLeads,
  lookupPhoneMatch,
  updateLead,
  normalizeLeadAttributionAndQuotation,
  omitLeadAttributionFields,
  convertLeadToCustomer,
  addLeadNote,
  assignSpecialJob,
  reassignSpecialJob,
  getSpecialJobsAdmin,
  getDesignationsList,
  saveDesignation,
  deleteDesignation,
  getStaffHierarchy,
  getServiceCatalog: () => serviceCatalog
};
