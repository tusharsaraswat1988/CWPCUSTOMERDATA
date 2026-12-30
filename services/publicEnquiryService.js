'use strict';

/**
 * Canonical Public Service Enquiry Domain Service.
 *
 * Integrates public /book submissions directly into CWP's existing CRM tables:
 *  - public.customers (is_lead = TRUE for new leads; never overwrites verified customers)
 *  - public.service_locations (structured separate locality & address fields)
 *  - public.public_enquiry_submissions (idempotency, repeat enquiries, expansion intelligence)
 *
 * Never creates confirmed bookings, customer accounts, jobs, subscriptions, or invoices.
 * Never discloses whether a mobile number already exists in the CRM.
 */

const crypto = require('node:crypto');
const db = require('../db');
const customersRepo = require('../db/repositories/customersRepo');
const coverageService = require('./publicCoverageService');
const { sha256 } = require('./publicEnquirySecurity');
const { getCityById } = require('./indianCityDirectoryService');

const SERVICE_LABELS = Object.freeze({
  car: 'Car Care',
  solar: 'Solar Care',
  both: 'Both — Car & Solar',
});

const CLOSED_LEAD_STAGES = new Set(['lost', 'closed', 'cancelled', 'archived', 'disqualified']);

function generateEnquiryRef() {
  const year = new Date().getUTCFullYear();
  const token = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `ENQ-${year}-${token}`;
}

function buildPublicWhatsappUrl({ whatsappNumber = '917054007733', name, serviceChoice, cityName, enquiryRef }) {
  const cleanNum = String(whatsappNumber || '917054007733').replace(/\D/g, '') || '917054007733';
  const serviceLabel = SERVICE_LABELS[serviceChoice] || 'Service';
  const lines = [
    'Hi CWP Detailers,',
    `I have submitted a service enquiry (Ref: ${enquiryRef}).`,
    `Name: ${name}`,
    `Service: ${serviceLabel}`,
  ];
  if (cityName) {
    lines.push(`City: ${cityName}`);
  }
  // Explicitly omit GPS coordinates and full street address from WhatsApp URL!
  return `https://wa.me/${cleanNum}?text=${encodeURIComponent(lines.join('\n'))}`;
}

function mergeServiceInterest(existingRaw, incomingChoice) {
  const existing = String(existingRaw || '').toLowerCase();
  const hasCar = existing.includes('car') || existing.includes('dcc') || existing.includes('wash') || existing.includes('detail') || incomingChoice === 'car' || incomingChoice === 'both';
  const hasSolar = existing.includes('solar') || incomingChoice === 'solar' || incomingChoice === 'both';
  if (hasCar && hasSolar) return 'Car and Solar';
  if (hasSolar) return 'Solar Care';
  return 'Car Care';
}

function buildSafePublicResponse(row, whatsappNumber, idempotentReplay = false) {
  const coverageStatus = row.service_coverage_status || 'unknown';
  const cityName = row.city_name || null;
  const serviceChoice = row.service_choice || 'car';
  return {
    enquiryRef: row.enquiry_ref,
    serviceChoice,
    serviceLabel: SERVICE_LABELS[serviceChoice] || serviceChoice,
    cityId: row.city_canonical_id || null,
    cityName,
    stateName: row.state_name || null,
    coverageStatus,
    coverageDetail: row.coverage_detail || null,
    status: coverageStatus === 'expansion_interest' ? 'interest_registered' : 'enquiry_received',
    whatsappUrl: buildPublicWhatsappUrl({
      whatsappNumber,
      name: row.submitted_name,
      serviceChoice,
      cityName,
      enquiryRef: row.enquiry_ref,
    }),
    submittedAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    idempotentReplay,
  };
}

function buildEnquiryNoteLine(data, enquiryRef, coverageStatus) {
  const parts = [`[${enquiryRef}] Website enquiry (${SERVICE_LABELS[data.serviceChoice] || data.serviceChoice})`];
  if (data.cityName) {
    parts.push(`City: ${data.cityName}, ${data.stateName}${data.cityConfirmedByUser ? '' : ' (default)'}`);
  }
  if (coverageStatus === 'expansion_interest') parts.push('[Expansion Interest]');
  else if (coverageStatus === 'partial') parts.push('[Partial Coverage]');
  if (data.locality) parts.push(`Locality: ${data.locality}`);
  if (data.seaterType) parts.push(`Vehicle: ${data.seaterType}`);
  if (data.registrationNo) parts.push(`Reg: ${data.registrationNo}`);
  if (data.panelCount) parts.push(`Panels: ${data.panelCount}`);
  if (data.kwLoad) parts.push(`Capacity: ${data.kwLoad} kW`);
  if (data.leadSource) {
    const srcText = data.leadSource === 'other' && data.otherSourceName
      ? `other (${data.otherSourceName})`
      : data.leadSource;
    parts.push(`Source: ${srcText}`);
  }
  if (data.notes) parts.push(`Notes: ${data.notes}`);
  return parts.join(' | ');
}

function composeStructuredAddressText(data) {
  return [data.addressLine, data.locality, data.cityName, data.stateName].filter(Boolean).join(', ');
}

/**
 * Transactionally persists a validated public service enquiry.
 *
 * Uses pg_advisory_xact_lock keyed by normalized phone hash to prevent concurrent
 * race conditions and duplicate lead creation.
 */
async function submitPublicEnquiry(validatedData, {
  clientIp = '',
  userAgent = '',
  requestId = null,
  whatsappNumber = '917054007733',
  database = db,
} = {}) {
  const coverageCfg = await coverageService.getCoverageConfig();
  const coverage = coverageService.evaluateCoverage(coverageCfg, validatedData.cityId, validatedData.serviceChoice);
  const ipHash = clientIp ? sha256(clientIp) : null;
  const uaHash = userAgent ? sha256(userAgent) : null;

  return database.withTransaction(async (client) => {
    // 1. Check idempotency key FIRST (replay-safe network retry / double-click)
    if (validatedData.idempotencyKey) {
      const existingIdem = await client.query(
        `SELECT * FROM public.public_enquiry_submissions WHERE idempotency_key = $1 LIMIT 1`,
        [validatedData.idempotencyKey]
      );
      if (existingIdem.rows[0]) {
        const row = existingIdem.rows[0];
        if (row.submitted_phone !== validatedData.phone || row.service_choice !== validatedData.serviceChoice) {
          throw Object.assign(new Error('Idempotency key was already used for a different enquiry payload.'), {
            statusCode: 409,
            code: 'IDEMPOTENCY_CONFLICT',
          });
        }
        return buildSafePublicResponse(row, whatsappNumber, true);
      }
    }

    // 2. Serialize concurrent enquiries for the same normalized mobile number
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`cwp_pub_enq:${validatedData.phone}`]);

    // Re-check idempotency inside lock
    if (validatedData.idempotencyKey) {
      const existingIdem2 = await client.query(
        `SELECT * FROM public.public_enquiry_submissions WHERE idempotency_key = $1 LIMIT 1`,
        [validatedData.idempotencyKey]
      );
      if (existingIdem2.rows[0]) {
        const row2 = existingIdem2.rows[0];
        if (row2.submitted_phone !== validatedData.phone || row2.service_choice !== validatedData.serviceChoice) {
          throw Object.assign(new Error('Idempotency key was already used for a different enquiry payload.'), {
            statusCode: 409,
            code: 'IDEMPOTENCY_CONFLICT',
          });
        }
        return buildSafePublicResponse(row2, whatsappNumber, true);
      }
    }

    const enquiryRef = generateEnquiryRef();
    const noteLine = buildEnquiryNoteLine(validatedData, enquiryRef, coverage.status);

    // 3. Look up existing active customer or lead by normalized phone
    const existingRes = await client.query(
      `SELECT * FROM public.customers
       WHERE phone = $1 AND deleted_at IS NULL
       ORDER BY is_lead ASC, created_at ASC
       LIMIT 1
       FOR UPDATE`,
      [validatedData.phone]
    );
    const existing = existingRes.rows[0] || null;

    let customerId = null;
    let matchedExistingType = 'new_lead';

    if (existing) {
      customerId = existing.id;
      if (!existing.is_lead) {
        // Verified existing customer: NEVER overwrite verified fields!
        matchedExistingType = 'existing_customer';
      } else {
        const currentStage = String(existing.lead_stage || 'new').toLowerCase();
        const isClosed = CLOSED_LEAD_STAGES.has(currentStage);
        matchedExistingType = isClosed ? 'existing_closed_lead' : 'existing_open_lead';

        const mergedInterest = mergeServiceInterest(existing.interested_service, validatedData.serviceChoice);
        const appendedNotes = existing.lead_notes
          ? `${existing.lead_notes}\n${noteLine}`
          : noteLine;

        await client.query(
          `UPDATE public.customers
           SET interested_service = $2,
               lead_notes = $3,
               lead_stage = CASE WHEN $4 THEN 'new' ELSE lead_stage END,
               lead_status = CASE WHEN $4 THEN 'open' ELSE lead_status END,
               enquiry_city_id = COALESCE(enquiry_city_id, $5),
               enquiry_city_name = COALESCE(enquiry_city_name, $6),
               enquiry_state_name = COALESCE(enquiry_state_name, $7),
               service_coverage_status = COALESCE(service_coverage_status, $8),
               panel_count = COALESCE(panel_count, $9),
               solar_kw_load = COALESCE(solar_kw_load, $10),
               preferred_seater_type = COALESCE(preferred_seater_type, $11),
               last_enquiry_ref = $12,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [
            existing.id,
            mergedInterest,
            appendedNotes,
            isClosed,
            coverage.cityId,
            coverage.cityName,
            coverage.stateName,
            coverage.status,
            validatedData.panelCount,
            validatedData.kwLoad,
            validatedData.seaterType && validatedData.seaterType !== 'not_sure' ? validatedData.seaterType : null,
            enquiryRef,
          ]
        );
      }
    } else {
      // 4. Create new CRM lead in public.customers
      const leadCode = await customersRepo.allocateNextCustomerCode(true, client);
      const interestedService = SERVICE_LABELS[validatedData.serviceChoice] || 'Car Care';
      const resolvedLeadSource = validatedData.leadSource || 'website';
      const resolvedOtherSource = resolvedLeadSource === 'other' ? (validatedData.otherSourceName || null) : null;
      const insertCust = await client.query(
        `INSERT INTO public.customers (
           customer_code, name, phone, email, notes, lead_notes,
           is_active, is_lead, lead_status, lead_stage, lead_source, other_source_name,
           interested_service, preferred_seater_type, panel_count, solar_kw_load,
           enquiry_city_id, enquiry_city_name, enquiry_state_name, city_confirmed_by_user,
           service_coverage_status, enquiry_source_channel, campaign_attribution,
           last_enquiry_ref
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           TRUE, TRUE, 'open', 'new', $7, $8,
           $9, $10, $11, $12,
           $13, $14, $15, $16,
           $17, 'public_web_book', $18::jsonb,
           $19
         )
         RETURNING id`,
        [
          leadCode,
          validatedData.name,
          validatedData.phone,
          validatedData.email,
          validatedData.notes || null,
          noteLine,
          resolvedLeadSource,
          resolvedOtherSource,
          interestedService,
          validatedData.seaterType && validatedData.seaterType !== 'not_sure' ? validatedData.seaterType : null,
          validatedData.panelCount,
          validatedData.kwLoad,
          coverage.cityId,
          coverage.cityName,
          coverage.stateName,
          validatedData.cityConfirmedByUser,
          coverage.status,
          validatedData.campaignAttribution ? JSON.stringify(validatedData.campaignAttribution) : null,
          enquiryRef,
        ]
      );
      customerId = insertCust.rows[0].id;

      // 5. Persist structured service_location if customer provided locality, address, or coordinates
      const hasLocationData = Boolean(
        validatedData.locality ||
        validatedData.addressLine ||
        (validatedData.latitude !== null && validatedData.longitude !== null)
      );
      if (hasLocationData) {
        const addressText = composeStructuredAddressText(validatedData) || validatedData.cityName || 'Enquiry location';
        const mapsUrl = validatedData.googleMapsUrl || (
          validatedData.latitude !== null && validatedData.longitude !== null
            ? `https://www.google.com/maps/search/?api=1&query=${validatedData.latitude},${validatedData.longitude}`
            : null
        );
        const mappedSource = validatedData.locationSource === 'search_select'
          ? 'manual_pin'
          : validatedData.locationSource;
        await client.query(
          `INSERT INTO public.service_locations (
             customer_id, label, address_type, address_text, locality,
             house_unit_details, city_canonical_id, city_name, state_name,
             latitude, longitude, location_accuracy_m, location_source,
             location_verified_at, google_maps_url, is_primary, is_active,
             needs_address_review
           ) VALUES (
             $1, 'Enquiry Address', 'other', $2, $3,
             $4, $5, $6, $7,
             $8, $9, $10, $11,
             $12, $13, TRUE, TRUE,
             FALSE
           )`,
          [
            customerId,
            addressText,
            validatedData.locality,
            validatedData.addressLine,
            coverage.cityId,
            coverage.cityName,
            coverage.stateName,
            validatedData.latitude,
            validatedData.longitude,
            validatedData.locationAccuracyM,
            mappedSource,
            validatedData.latitude !== null && validatedData.longitude !== null ? new Date() : null,
            mapsUrl,
          ]
        );
      }
    }

    // 6. Always insert into public_enquiry_submissions for full audit, idempotency & analytics
    const subRes = await client.query(
      `INSERT INTO public.public_enquiry_submissions (
         enquiry_ref, idempotency_key, customer_id, matched_existing_type,
         service_choice, service_coverage_status, coverage_detail,
         city_canonical_id, city_name, state_name, city_confirmed_by_user,
         locality_id, locality_name, address_text,
         latitude, longitude, location_accuracy_m, location_source,
         submitted_name, submitted_phone, submitted_email,
         seater_type, registration_no, panel_count, kw_load,
         notes, campaign_attribution,
         client_ip_hash, user_agent_hash, request_id
       ) VALUES (
         $1, $2, $3, $4,
         $5, $6, $7::jsonb,
         $8, $9, $10, $11,
         $12, $13, $14,
         $15, $16, $17, $18,
         $19, $20, $21,
         $22, $23, $24, $25,
         $26, $27::jsonb,
         $28, $29, $30
       )
       RETURNING *`,
      [
        enquiryRef,
        validatedData.idempotencyKey,
        customerId,
        matchedExistingType,
        validatedData.serviceChoice,
        coverage.status,
        JSON.stringify({ car: coverage.car, solar: coverage.solar }),
        coverage.cityId,
        coverage.cityName,
        coverage.stateName,
        validatedData.cityConfirmedByUser,
        validatedData.localityId,
        validatedData.locality,
        validatedData.addressLine,
        validatedData.latitude,
        validatedData.longitude,
        validatedData.locationAccuracyM,
        validatedData.locationSource,
        validatedData.name,
        validatedData.phone,
        validatedData.email,
        validatedData.seaterType,
        validatedData.registrationNo,
        validatedData.panelCount,
        validatedData.kwLoad,
        validatedData.notes,
        validatedData.campaignAttribution ? JSON.stringify(validatedData.campaignAttribution) : null,
        ipHash,
        uaHash,
        requestId,
      ]
    );

    return buildSafePublicResponse(subRes.rows[0], whatsappNumber, false);
  });
}

async function recordWhatsappClick(enquiryRef, database = db) {
  const cleanRef = String(enquiryRef || '').trim().toUpperCase();
  if (!/^ENQ-\d{4}-[A-F0-9]{8}$/.test(cleanRef)) {
    return { updated: false };
  }
  const res = await database.query(
    `UPDATE public.public_enquiry_submissions
     SET whatsapp_clicked_at = COALESCE(whatsapp_clicked_at, CURRENT_TIMESTAMP)
     WHERE enquiry_ref = $1`,
    [cleanRef]
  );
  return { updated: (res.rowCount || 0) > 0 };
}

/**
 * Lightweight city-wise expansion demand summary derived from persisted records.
 * Ensures customers selecting 'Both' are NOT double-counted in unique prospective customers.
 */
async function getDemandSummary({ fromDate = null, toDate = null, coverageStatus = null } = {}, database = db) {
  const params = [];
  const where = [];

  if (fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
    params.push(`${fromDate}T00:00:00+05:30`);
    where.push(`created_at >= $${params.length}::timestamptz`);
  }
  if (toDate && /^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
    params.push(`${toDate}T23:59:59.999+05:30`);
    where.push(`created_at <= $${params.length}::timestamptz`);
  }
  if (coverageStatus && ['operational', 'partial', 'expansion_interest', 'unknown'].includes(coverageStatus)) {
    params.push(coverageStatus);
    where.push(`service_coverage_status = $${params.length}`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const res = await database.query(
    `SELECT
       COALESCE(city_canonical_id, '__unknown__') AS city_id,
       COALESCE(city_name, 'Not Specified') AS city_name,
       COALESCE(state_name, '—') AS state_name,
       service_coverage_status,
       COUNT(*)::int AS enquiry_count,
       COUNT(DISTINCT submitted_phone)::int AS unique_prospects,
       COUNT(*) FILTER (WHERE service_choice = 'car')::int AS car_count,
       COUNT(*) FILTER (WHERE service_choice = 'solar')::int AS solar_count,
       COUNT(*) FILTER (WHERE service_choice = 'both')::int AS both_count,
       COUNT(*) FILTER (WHERE city_confirmed_by_user = TRUE)::int AS confirmed_city_count,
       MAX(created_at) AS latest_enquiry_at
     FROM public.public_enquiry_submissions
     ${whereSql}
     GROUP BY 1, 2, 3, 4
     ORDER BY unique_prospects DESC, enquiry_count DESC, city_name ASC
     LIMIT 100`,
    params
  );

  const totalsRes = await database.query(
    `SELECT
       COUNT(*)::int AS total_enquiries,
       COUNT(DISTINCT submitted_phone)::int AS total_unique_prospects,
       COUNT(*) FILTER (WHERE service_choice = 'car')::int AS car_count,
       COUNT(*) FILTER (WHERE service_choice = 'solar')::int AS solar_count,
       COUNT(*) FILTER (WHERE service_choice = 'both')::int AS both_count,
       COUNT(*) FILTER (WHERE service_coverage_status = 'expansion_interest')::int AS expansion_count,
       COUNT(*) FILTER (WHERE service_coverage_status = 'operational')::int AS operational_count,
       COUNT(*) FILTER (WHERE service_coverage_status = 'partial')::int AS partial_count,
       COUNT(*) FILTER (WHERE service_coverage_status = 'unknown')::int AS unknown_count
     FROM public.public_enquiry_submissions
     ${whereSql}`,
    params
  );

  return {
    totals: totalsRes.rows[0] || {
      total_enquiries: 0,
      total_unique_prospects: 0,
      car_count: 0,
      solar_count: 0,
      both_count: 0,
      expansion_count: 0,
      operational_count: 0,
      partial_count: 0,
      unknown_count: 0,
    },
    byCity: res.rows,
  };
}

module.exports = {
  SERVICE_LABELS,
  generateEnquiryRef,
  buildPublicWhatsappUrl,
  submitPublicEnquiry,
  recordWhatsappClick,
  getDemandSummary,
  getCityById,
};
