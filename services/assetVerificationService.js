/**
 * Unified On-Site Asset Verification Service (Vehicle + Solar)
 *
 * Single canonical domain service for:
 *   - Vehicle registration capture, unreadable/unavailable exceptions, verified correction proposals
 *   - Solar panel count verification, server-authoritative revised quote calculation, customer ack/dispute
 *   - Unified Admin Asset Verification queue (approve / correct_and_approve / reject / recheck)
 *   - Canonical Finance reconciliation (standard_service_bill, debit/credit adjustment notes,
 *     customer_credit_balances — NEVER mutating immutable purchase_snapshots or issued documents)
 *   - Controlled Solar AMC amendment proposals (NEVER silently repricing active contracts)
 *   - Legacy vehicle reconciliation report
 *   - Domain outbox events for future Customer App consumption (no real external notifications sent)
 */
'use strict';

const crypto = require('crypto');
const defaultDb = require('../db');
const defaultRepos = require('../db/repositories');
const orgScopeService = require('./orgScopeService');
const operationalCalendarService = require('./operationalCalendarService');
const pricingService = require('./pricingService');
const { getIndianFinancialYear } = require('./cycleCalendarService');
const { createBillingSeriesService } = require('./billingSeriesService');
const { createBillingEngineService } = require('./billingEngineService');

const STD_INDIAN_REG_RE = /^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}$/;
const BH_SERIES_REG_RE = /^[0-9]{2}BH[0-9]{4}[A-Z]{1,2}$/;
const PLACEHOLDER_RE = /^(PENDING([-_\s]*\d+)?|PLATE[-_\s]*PENDING([-_\s]*\d+)?|N\/?A|TBD|UNKNOWN|NO[-_\s]*PLATE|TEMP([-_\s]*\d+)?|0+)$/i;

const VEHICLE_EXCEPTION_CODES = new Set([
  'plate_missing',
  'plate_obscured',
  'plate_unreadable',
  'plate_damaged',
]);

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function createAvError(message, statusCode = 400, code = 'ASSET_VERIFICATION_ERROR', extra = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function normalizeReg(raw) {
  if (raw === null || raw === undefined) return '';
  return String(raw).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function formatRegDisplay(raw) {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw).trim().toUpperCase().replace(/\s+/g, ' ');
  return cleaned || null;
}

function isArtificialPlaceholder(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  return PLACEHOLDER_RE.test(s);
}

/**
 * Validates Indian standard, BH series, and flags uncommon formats for review
 * instead of blindly rejecting legitimate special/diplomatic/temporary plates.
 */
function validateRegistrationInput(raw) {
  const display = formatRegDisplay(raw);
  const normalized = normalizeReg(raw);
  if (!display || !normalized) {
    return { valid: false, reason: 'Registration number is required.', formatType: 'empty', needsFormatReview: false };
  }
  if (isArtificialPlaceholder(display)) {
    return {
      valid: false,
      reason: 'Placeholder values like PENDING or 0000 are not allowed. Use the unavailable plate exception instead.',
      formatType: 'placeholder',
      needsFormatReview: false,
    };
  }
  if (normalized.length < 4 || normalized.length > 15) {
    return {
      valid: false,
      reason: 'Registration number must be between 4 and 15 alphanumeric characters.',
      formatType: 'invalid_length',
      needsFormatReview: false,
    };
  }
  if (/^0+$/.test(normalized)) {
    return { valid: false, reason: 'All-zero registration number is invalid.', formatType: 'zeros', needsFormatReview: false };
  }
  if (STD_INDIAN_REG_RE.test(normalized)) {
    return { valid: true, display, normalized, formatType: 'indian_standard', needsFormatReview: false };
  }
  if (BH_SERIES_REG_RE.test(normalized)) {
    return { valid: true, display, normalized, formatType: 'bh_series', needsFormatReview: false };
  }
  // Allow uncommon legitimate formats (e.g. older state series, EV/CD/temp) when they contain both letters & digits
  if (/[A-Z]/.test(normalized) && /[0-9]/.test(normalized)) {
    return { valid: true, display, normalized, formatType: 'uncommon', needsFormatReview: true };
  }
  return {
    valid: false,
    reason: 'Please enter a valid vehicle registration number (letters and digits, e.g. UP32AB1234 or 22BH1234AA).',
    formatType: 'malformed',
    needsFormatReview: false,
  };
}

function makeRequestNumber(assetType) {
  const prefix = assetType === 'solar' ? 'AVR-SOL' : 'AVR-VEH';
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

async function emitDomainEvent(client, { eventType, aggregateType, aggregateId, payload, actor = 'system', idempotencyKey = null }) {
  try {
    await client.query('SAVEPOINT sp_av_outbox');
    await client.query(
      `INSERT INTO public.domain_outbox_events (
         event_type, aggregate_type, aggregate_id, payload, status, idempotency_key
       ) VALUES ($1, $2, $3, $4::jsonb, 'pending', $5)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        eventType,
        aggregateType,
        String(aggregateId),
        JSON.stringify({ ...payload, actor, emittedAt: new Date().toISOString() }),
        idempotencyKey || `${eventType}:${aggregateId}:${Date.now()}`,
      ]
    );
    await client.query('RELEASE SAVEPOINT sp_av_outbox');
  } catch (_) {
    await client.query('ROLLBACK TO SAVEPOINT sp_av_outbox').catch(() => {});
  }
}

async function logAudit(client, { entityType, entityId, action, changedBy, beforeState = null, afterState = null }) {
  try {
    await client.query('SAVEPOINT sp_av_audit');
    await client.query(
      `INSERT INTO public.audit_logs (
         entity_type, entity_id, action, changed_by, before_state, after_state
       ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
      [
        entityType,
        String(entityId),
        action,
        String(changedBy || 'system'),
        beforeState ? JSON.stringify(beforeState) : null,
        afterState ? JSON.stringify(afterState) : null,
      ]
    );
    await client.query('RELEASE SAVEPOINT sp_av_audit');
  } catch (_) {
    await client.query('ROLLBACK TO SAVEPOINT sp_av_audit').catch(() => {});
    try {
      await client.query('SAVEPOINT sp_av_audit2');
      await client.query(
        `INSERT INTO public.audit_logs (
           entity_type, entity_id, action, changed_by, old_values, new_values
         ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
        [
          entityType,
          String(entityId),
          action,
          String(changedBy || 'system'),
          beforeState ? JSON.stringify(beforeState) : null,
          afterState ? JSON.stringify(afterState) : null,
        ]
      );
      await client.query('RELEASE SAVEPOINT sp_av_audit2');
    } catch (_) {
      await client.query('ROLLBACK TO SAVEPOINT sp_av_audit2').catch(() => {});
    }
  }
}

function assertScopeForRow(scope, row) {
  if (!scope || scope.isSuperadmin || !row) return;
  const buId = row.business_unit_id || null;
  const cityId = row.city_id || null;
  if (scope.businessUnitIds?.size > 0 && buId && !scope.businessUnitIds.has(String(buId))) {
    throw createAvError('Forbidden: Record is outside your assigned Business Unit scope.', 403, 'CROSS_BU_DENIED');
  }
  if (['city_manager', 'supervisor'].includes(scope.role) && cityId && scope.cityIds?.size > 0 && !scope.cityIds.has(String(cityId))) {
    throw createAvError('Forbidden: Record is outside your assigned City scope.', 403, 'CROSS_CITY_DENIED');
  }
}

/**
 * Resolves staff record from authenticated staff context (id or staffCode).
 */
async function resolveStaff(client, staffIdOrCode) {
  if (!staffIdOrCode) return null;
  const s = String(staffIdOrCode).trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
  const res = await client.query(
    isUuid
      ? `SELECT id, staff_code, name, is_active, business_unit_id, city_id FROM public.staff WHERE id = $1::uuid LIMIT 1`
      : `SELECT id, staff_code, name, is_active, business_unit_id, city_id FROM public.staff WHERE UPPER(staff_code) = UPPER($1) LIMIT 1`,
    [s]
  );
  return res.rows[0] || null;
}

/**
 * Verifies that the authenticated staff member is genuinely assigned to the given
 * DCC daily job, service job, or solar AMC work occurrence for this exact asset.
 */
async function verifyStaffJobAssignment(client, {
  staff,
  assetType,
  assetId,
  dccDailyJobId = null,
  serviceJobId = null,
  workOccurrenceId = null,
}) {
  if (!staff || !staff.is_active) {
    throw createAvError('Active staff identity required.', 403, 'STAFF_REQUIRED');
  }

  if (dccDailyJobId) {
    const r = await client.query(
      `SELECT dj.*, rs.route_id AS stop_route_id, rt.staff_id AS route_staff_id
       FROM public.dcc_daily_jobs dj
       LEFT JOIN public.route_stops rs ON rs.id = dj.route_stop_id
       LEFT JOIN public.routes rt ON rt.id = COALESCE(dj.route_id, rs.route_id)
       WHERE dj.id = $1::uuid LIMIT 1`,
      [dccDailyJobId]
    );
    const dj = r.rows[0];
    if (!dj) throw createAvError('DCC job not found.', 404, 'JOB_NOT_FOUND');
    if (assetType !== 'vehicle' || String(dj.vehicle_id) !== String(assetId)) {
      throw createAvError('Vehicle does not match the specified DCC job.', 403, 'ASSET_JOB_MISMATCH');
    }
    const isDirect = String(dj.assigned_staff_id || '') === String(staff.id) || String(dj.route_staff_id || '') === String(staff.id);
    if (!isDirect) {
      const cov = await client.query(
        `SELECT 1 FROM public.route_temp_assignments
         WHERE route_id = $1 AND cover_staff_id = $2 AND is_active = TRUE
           AND start_date <= dj.job_date AND end_date >= dj.job_date
         LIMIT 1`.replace('dj.job_date', '$3::date').replace('dj.job_date', '$3::date'),
        [dj.route_id || dj.stop_route_id, staff.id, dj.job_date]
      ).catch(() => ({ rows: [] }));
      if (!cov.rows.length) {
        throw createAvError('Forbidden: You are not assigned to this DCC job.', 403, 'STAFF_IDOR_FORBIDDEN');
      }
    }
    return { sourceChannel: 'staff_dcc', bookingId: dj.booking_id || null, contractId: null, job: dj };
  }

  if (serviceJobId) {
    const r = await client.query(
      `SELECT * FROM public.service_jobs WHERE id = $1::uuid AND deleted_at IS NULL LIMIT 1`,
      [serviceJobId]
    );
    const j = r.rows[0];
    if (!j) throw createAvError('Service job not found.', 404, 'JOB_NOT_FOUND');
    if (String(j.assigned_staff_id || '') !== String(staff.id)) {
      throw createAvError('Forbidden: You are not assigned to this service job.', 403, 'STAFF_IDOR_FORBIDDEN');
    }
    const jobAssetId = assetType === 'solar' ? j.solar_id : j.vehicle_id;
    if (String(jobAssetId || '') !== String(assetId)) {
      throw createAvError('Asset does not match the specified service job.', 403, 'ASSET_JOB_MISMATCH');
    }
    return { sourceChannel: 'staff_job', bookingId: j.booking_id || null, contractId: null, job: j };
  }

  if (workOccurrenceId) {
    const r = await client.query(
      `SELECT * FROM public.work_occurrences WHERE id = $1::uuid LIMIT 1`,
      [workOccurrenceId]
    );
    const wo = r.rows[0];
    if (!wo) throw createAvError('Solar visit not found.', 404, 'VISIT_NOT_FOUND');
    if (String(wo.assigned_staff_id || '') !== String(staff.id)) {
      throw createAvError('Forbidden: You are not assigned to this solar visit.', 403, 'STAFF_IDOR_FORBIDDEN');
    }
    if (assetType !== 'solar' || String(wo.solar_installation_id || '') !== String(assetId)) {
      throw createAvError('Solar installation does not match the specified visit.', 403, 'ASSET_JOB_MISMATCH');
    }
    return { sourceChannel: 'staff_solar_visit', bookingId: wo.booking_id || null, contractId: wo.contract_id || null, job: wo };
  }

  throw createAvError('A valid assigned job reference (dccDailyJobId, serviceJobId, or workOccurrenceId) is required.', 400, 'JOB_REFERENCE_REQUIRED');
}

/**
 * Server-authoritative Solar quote calculator reusing canonical solar_plan_slabs & pricingService.
 * Never invents rates or uses a hardcoded calculator.
 */
async function calculateAuthoritativeSolarQuote(client, {
  panelCount,
  serviceId = null,
  packageId = null,
  contractId = null,
  visitCount = 1,
  discountAmount = 0,
  taxRatePct = null,
  cityId = null,
  businessUnitId = null,
}) {
  const panels = Number(panelCount);
  if (!Number.isInteger(panels) || panels <= 0) {
    throw createAvError('Panel count must be a positive integer.', 400, 'INVALID_PANEL_COUNT');
  }
  const visits = Math.max(1, Number(visitCount) || 1);

  let packageVersionId = null;
  let serviceVersionId = null;
  let planConfig = {};
  let slabRows = [];

  if (contractId) {
    const cRes = await client.query(`SELECT catalogue_version_id, commercial_snapshot, pricing_model, planned_visits FROM public.contracts WHERE id = $1 LIMIT 1`, [contractId]);
    const c = cRes.rows[0];
    if (c?.catalogue_version_id) {
      const pvRes = await client.query(`SELECT * FROM public.package_versions WHERE id = $1 LIMIT 1`, [c.catalogue_version_id]);
      if (pvRes.rows[0]) {
        packageVersionId = pvRes.rows[0].id;
        planConfig = pvRes.rows[0].pricing_json?.planConfig || {};
      } else {
        const svRes = await client.query(`SELECT * FROM public.service_versions WHERE id = $1 LIMIT 1`, [c.catalogue_version_id]);
        if (svRes.rows[0]) {
          serviceVersionId = svRes.rows[0].id;
          planConfig = svRes.rows[0].config_json || {};
        }
      }
    }
  }

  if (!packageVersionId && packageId) {
    const pvRes = await client.query(
      `SELECT pv.* FROM public.package_versions pv WHERE pv.package_id = $1 AND pv.status = 'published' ORDER BY pv.version_number DESC LIMIT 1`,
      [packageId]
    );
    if (pvRes.rows[0]) {
      packageVersionId = pvRes.rows[0].id;
      planConfig = pvRes.rows[0].pricing_json?.planConfig || {};
    }
  }
  if (!serviceVersionId && !packageVersionId && serviceId) {
    const svRes = await client.query(
      `SELECT sv.* FROM public.service_versions sv WHERE sv.service_id = $1 AND sv.status = 'published' ORDER BY sv.version_number DESC LIMIT 1`,
      [serviceId]
    );
    if (svRes.rows[0]) {
      serviceVersionId = svRes.rows[0].id;
      planConfig = svRes.rows[0].config_json || {};
    }
  }

  if (packageVersionId) {
    const r = await client.query(
      `SELECT * FROM public.solar_plan_slabs WHERE package_version_id = $1 AND is_active = TRUE ORDER BY min_panels ASC`,
      [packageVersionId]
    );
    slabRows = r.rows;
  } else if (serviceVersionId) {
    const r = await client.query(
      `SELECT * FROM public.solar_plan_slabs WHERE service_version_id = $1 AND is_active = TRUE ORDER BY min_panels ASC`,
      [serviceVersionId]
    );
    slabRows = r.rows;
  }

  // Fallback to any active published one-time solar slabs if service/package version has no dedicated slabs
  if (slabRows.length === 0) {
    const r = await client.query(
      `SELECT s.*, COALESCE(sv.config_json, pv.pricing_json->'planConfig', '{}'::jsonb) AS plan_cfg
       FROM public.solar_plan_slabs s
       LEFT JOIN public.service_versions sv ON sv.id = s.service_version_id AND sv.status = 'published'
       LEFT JOIN public.package_versions pv ON pv.id = s.package_version_id AND pv.status = 'published'
         AND COALESCE(pv.pricing_json->'planConfig'->>'plan_type', '') = 'one_time'
       WHERE s.is_active = TRUE AND (sv.id IS NOT NULL OR pv.id IS NOT NULL)
       ORDER BY (sv.id IS NOT NULL) DESC, s.min_panels ASC`
    );
    if (r.rows.length > 0) {
      slabRows = r.rows;
      if (!Object.keys(planConfig).length) planConfig = r.rows[0].plan_cfg || {};
    }
  }

  // Secondary fallback to legacy solar_pricing_tiers via pricingService
  if (slabRows.length === 0) {
    const tRes = await client.query(`SELECT * FROM public.solar_pricing_tiers WHERE is_active = TRUE ORDER BY min_panels ASC`).catch(() => ({ rows: [] }));
    if (tRes.rows.length > 0) {
      const legacy = pricingService.calculateSolarPrice({ panelCount: panels, tiers: tRes.rows, mode: 'single_slab', isAmc: Boolean(contractId), visitCount: visits });
      const disc = Math.min(Number(discountAmount || 0), legacy.baseAmount);
      const taxable = round2(Math.max(0, legacy.baseAmount - disc));
      const effTaxPct = taxRatePct !== null ? Number(taxRatePct) : 0;
      const taxAmt = round2(taxable * (effTaxPct / 100));
      return {
        source: 'solar_pricing_tiers',
        panelCount: panels,
        visitCount: visits,
        requiresNegotiatedQuote: false,
        baseAmount: legacy.baseAmount,
        discountAmount: disc,
        taxableSubtotal: taxable,
        taxRatePct: effTaxPct,
        taxAmount: taxAmt,
        totalAmount: round2(taxable + taxAmt),
        tierName: legacy.tierName,
        minFloorApplied: legacy.minFloorApplied,
        perPanelRate: null,
      };
    }
    throw createAvError('No active Solar pricing slabs configured.', 409, 'SOLAR_PRICING_NOT_CONFIGURED');
  }

  const matched = slabRows.find((s) => panels >= Number(s.min_panels) && (s.max_panels == null || panels <= Number(s.max_panels))) || null;
  if (!matched) {
    return {
      source: 'solar_plan_slabs',
      panelCount: panels,
      visitCount: visits,
      requiresNegotiatedQuote: true,
      baseAmount: null,
      discountAmount: 0,
      taxableSubtotal: null,
      taxRatePct: 0,
      taxAmount: 0,
      totalAmount: null,
      tierName: 'Custom / Unconfigured Tier',
      minFloorApplied: false,
      perPanelRate: null,
    };
  }
  if (matched.requires_negotiated_quote) {
    return {
      source: 'solar_plan_slabs',
      panelCount: panels,
      visitCount: visits,
      requiresNegotiatedQuote: true,
      baseAmount: null,
      discountAmount: 0,
      taxableSubtotal: null,
      taxRatePct: 0,
      taxAmount: 0,
      totalAmount: null,
      tierName: matched.slab_label || `${matched.min_panels}+ panels (Negotiated Quote Required)`,
      minFloorApplied: false,
      perPanelRate: null,
    };
  }

  const calc = pricingService.calculateSolarPlanPrice({
    panelCount: panels,
    planConfig,
    slabs: slabRows,
    visitCount: visits,
    cityId,
    businessUnitId,
  });
  const disc = round2(Math.min(Math.max(0, Number(discountAmount || 0)), calc.baseAmount));
  const taxable = round2(Math.max(0, calc.baseAmount - disc));
  const effTaxPct = taxRatePct !== null ? Number(taxRatePct) : 0;
  const taxAmt = round2(taxable * (effTaxPct / 100));
  return {
    source: 'solar_plan_slabs',
    panelCount: panels,
    visitCount: visits,
    requiresNegotiatedQuote: false,
    baseAmount: calc.baseAmount,
    perVisitAmount: calc.perVisitAmount,
    perPanelRate: calc.perPanelRate,
    minBillingAmount: calc.minBillingAmount,
    minFloorApplied: calc.minFloorApplied,
    discountAmount: disc,
    taxableSubtotal: taxable,
    taxRatePct: effTaxPct,
    taxAmount: taxAmt,
    totalAmount: round2(taxable + taxAmt),
    tierName: calc.tierName,
    slabBreakdown: calc.slabBreakdown,
  };
}

/**
 * Checks whether an issued billing_document exists for a booking, returning effective totals & payments.
 */
async function getBookingBillingState(client, bookingId) {
  if (!bookingId) return { hasIssuedBill: false, primaryDoc: null, paidAmount: 0 };
  const bdRes = await client.query(
    `SELECT * FROM public.billing_documents
     WHERE booking_id = $1
       AND doc_type IN ('standard_service_bill', 'tax_invoice', 'bill_of_supply')
       AND document_status IN ('issued', 'partially_paid', 'paid')
     ORDER BY created_at DESC
     LIMIT 1`,
    [bookingId]
  ).catch(() => ({ rows: [] }));
  const primaryDoc = bdRes.rows[0] || null;
  if (!primaryDoc) return { hasIssuedBill: false, primaryDoc: null, paidAmount: 0 };
  return {
    hasIssuedBill: true,
    primaryDoc,
    paidAmount: round2(Number(primaryDoc.allocated_amount || 0)),
    docTotal: round2(Number(primaryDoc.total_amount || 0)),
    taxRatePct: primaryDoc.taxable_value > 0
      ? round2(((Number(primaryDoc.cgst_amount || 0) + Number(primaryDoc.sgst_amount || 0) + Number(primaryDoc.igst_amount || 0)) / Number(primaryDoc.taxable_value)) * 100)
      : 0,
  };
}

/**
 * Creates a canonical billing_documents row via billingEngineService (createDocument / issueLinkedAdjustment).
 * ZERO raw inserts into billing_documents, customer_credit_balances, or financial_ledger_entries.
 * Never mutates immutable purchase_snapshots or issued documents.
 */
function getCanonicalBillingEngine(db) {
  const seriesService = createBillingSeriesService({ db, repos: defaultRepos });
  return createBillingEngineService({ db, repos: defaultRepos, seriesService });
}

async function createReconciliationBillingDoc(client, db, {
  booking,
  customer,
  primaryDoc = null,
  docType,
  adjustmentDirection = null,
  amount,
  reason,
  actor,
  actorRole = 'superadmin',
  idempotencyKey,
}) {
  const cleanAmount = round2(Math.abs(Number(amount || 0)));
  if (cleanAmount <= 0) return null;

  const existing = await client.query(
    `SELECT * FROM public.billing_documents WHERE idempotency_key = $1 LIMIT 1`,
    [idempotencyKey]
  ).catch(() => ({ rows: [] }));
  if (existing.rows[0]) {
    return { doc: existing.rows[0], creditPool: null, idempotentReplay: true };
  }

  const billingEngine = getCanonicalBillingEngine(db);
  const todayIst = operationalCalendarService.formatIstDate();
  const buId = booking?.business_unit_id || customer?.business_unit_id || null;

  if (primaryDoc) {
    // Select canonical linked adjustment type based on parent doc_type:
    //   standard_service_bill -> commercial_adjustment_note (debit | credit)
    //   tax_invoice / bill_of_supply -> statutory debit_note | credit_note
    const isStatutoryParent = ['tax_invoice', 'bill_of_supply'].includes(primaryDoc.doc_type);
    const effAdjType = isStatutoryParent
      ? (adjustmentDirection === 'credit' ? 'credit_note' : 'debit_note')
      : 'commercial_adjustment_note';

    // If statutory parent is GST-inclusive, pass taxable unit price derived from parent tax rate
    const parentSnap = primaryDoc.tax_policy_snapshot && typeof primaryDoc.tax_policy_snapshot === 'object'
      ? primaryDoc.tax_policy_snapshot
      : {};
    const parentRate = isStatutoryParent ? Number(parentSnap.ratePct || 0) : 0;
    const isParentInclusive = isStatutoryParent && parentSnap.taxMode === 'inclusive';
    const unitPrice = isStatutoryParent && !isParentInclusive && parentRate > 0
      ? round2(cleanAmount / (1 + parentRate / 100))
      : cleanAmount;

    await client.query('SAVEPOINT sp_av_fin_adj');
    try {
      const adjRes = await billingEngine.issueLinkedAdjustment(client, {
        parentDocumentId: primaryDoc.id,
        docType: effAdjType,
        direction: effAdjType === 'commercial_adjustment_note' ? adjustmentDirection : null,
        reason,
        lines: [{
          itemName: 'Solar Panel Count Reconciliation',
          description: reason,
          quantity: 1,
          unitPrice,
        }],
        issueDate: todayIst,
        idempotencyKey,
        actor,
      });
      await client.query('RELEASE SAVEPOINT sp_av_fin_adj');
      return {
        doc: adjRes?.document || null,
        parentDocument: adjRes?.parentDocument || primaryDoc,
        creditPool: adjRes?.creditPool || null,
        creditAppliedToReceivable: adjRes?.creditAppliedToReceivable || 0,
        excessCreditGenerated: adjRes?.excessCreditGenerated || 0,
        creditEvents: adjRes?.creditEvents || [],
        idempotentReplay: false,
      };
    } catch (err) {
      await client.query('ROLLBACK TO SAVEPOINT sp_av_fin_adj').catch(() => {});
      return { doc: null, blockerError: err.message, blockerCode: err.code || 'BILLING_ENGINE_ERROR' };
    }
  }

  // Primary bill creation (no issued bill yet) via canonical billingEngine.createDocument
  await client.query('SAVEPOINT sp_av_fin_create');
  try {
    const docRes = await billingEngine.createDocument(client, {
      mode: 'issue',
      docType: docType || 'standard_service_bill',
      businessUnitId: buId,
      customerId: customer.id,
      bookingId: booking?.id || null,
      lines: [{
        itemName: 'Solar Cleaning (Verified Panel Count)',
        description: reason,
        quantity: 1,
        unitPrice: cleanAmount,
      }],
      issueDate: todayIst,
      dueDate: todayIst,
      customerNotes: reason,
      internalNotes: `Issued via Asset Verification (${idempotencyKey})`,
      actor,
      actorRole,
    });
    await client.query('RELEASE SAVEPOINT sp_av_fin_create');
    return { doc: docRes?.document || null, creditPool: null, idempotentReplay: false };
  } catch (err) {
    await client.query('ROLLBACK TO SAVEPOINT sp_av_fin_create').catch(() => {});
    return { doc: null, blockerError: err.message, blockerCode: err.code || 'BILLING_ENGINE_ERROR' };
  }
}

/**
 * Staff submits Vehicle verification (pending capture, unavailable exception, or correction proposal).
 */
async function submitVehicleVerification(db, {
  staffIdOrCode,
  vehicleId,
  dccDailyJobId = null,
  serviceJobId = null,
  registrationNo = null,
  exceptionCode = null,
  reason = null,
  evidenceId = null,
  evidenceUrl = null,
  idempotencyKey = null,
}) {
  if (!vehicleId) throw createAvError('vehicleId is required.', 400, 'VEHICLE_REQUIRED');
  const effIdem = idempotencyKey || `av-veh:${vehicleId}:${dccDailyJobId || serviceJobId || 'job'}:${normalizeReg(registrationNo) || exceptionCode || 'exc'}`;

  return db.withTransaction(async (client) => {
    const existingIdem = await client.query(
      `SELECT * FROM public.asset_verification_requests WHERE idempotency_key = $1 LIMIT 1`,
      [effIdem]
    );
    if (existingIdem.rows[0]) {
      return { request: existingIdem.rows[0], idempotentReplay: true };
    }

    const staff = await resolveStaff(client, staffIdOrCode);
    const assignment = await verifyStaffJobAssignment(client, {
      staff,
      assetType: 'vehicle',
      assetId: vehicleId,
      dccDailyJobId,
      serviceJobId,
    });

    const vRes = await client.query(
      `SELECT v.*, c.business_unit_id, c.city_id, c.zone_id, c.name AS customer_name
       FROM public.vehicles v
       JOIN public.customers c ON c.id = v.customer_id
       WHERE v.id = $1::uuid AND v.deleted_at IS NULL
       FOR UPDATE`,
      [vehicleId]
    );
    const vehicle = vRes.rows[0];
    if (!vehicle) throw createAvError('Vehicle not found.', 404, 'VEHICLE_NOT_FOUND');

    const isException = Boolean(exceptionCode);
    if (isException && !VEHICLE_EXCEPTION_CODES.has(exceptionCode)) {
      throw createAvError(`Invalid exceptionCode '${exceptionCode}'.`, 400, 'INVALID_EXCEPTION_CODE');
    }

    if (isException) {
      if (!String(reason || '').trim()) {
        throw createAvError('A clear reason is required when the number plate is unavailable/unreadable.', 400, 'REASON_REQUIRED');
      }
      if (!evidenceId && !evidenceUrl) {
        throw createAvError('Photo evidence is required for a plate-unavailable exception.', 400, 'EVIDENCE_REQUIRED');
      }
      const reqNum = makeRequestNumber('vehicle');
      const ins = await client.query(
        `INSERT INTO public.asset_verification_requests (
           request_number, asset_type, vehicle_id, customer_id,
           business_unit_id, city_id, zone_id, booking_id, service_job_id, dcc_daily_job_id,
           source_channel, request_kind, status, old_value_json, proposed_value_json,
           evidence_id, evidence_url, reason, exception_code,
           submitted_by_staff_id, submitted_by, idempotency_key
         ) VALUES (
           $1, 'vehicle', $2, $3,
           $4, $5, $6, $7, $8, $9,
           $10, 'plate_unavailable_exception', 'pending_review', $11::jsonb, $12::jsonb,
           $13, $14, $15, $16,
           $17, $18, $19
         ) RETURNING *`,
        [
          reqNum, vehicle.id, vehicle.customer_id,
          vehicle.business_unit_id || null, vehicle.city_id || null, vehicle.zone_id || null,
          assignment.bookingId, serviceJobId || null, dccDailyJobId || null,
          assignment.sourceChannel,
          JSON.stringify({ registrationNo: vehicle.registration_no, verificationStatus: vehicle.verification_status }),
          JSON.stringify({ registrationNo: null, exceptionCode }),
          evidenceId || null, evidenceUrl || null, String(reason).trim(), exceptionCode,
          staff.id, staff.staff_code || staff.name, effIdem,
        ]
      );
      await client.query(
        `UPDATE public.vehicles
         SET verification_status = CASE WHEN verification_status = 'verified' THEN 'recheck_required' ELSE 'exception_pending' END,
             last_verification_request_id = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [vehicle.id, ins.rows[0].id]
      );
      await logAudit(client, {
        entityType: 'vehicle',
        entityId: vehicle.id,
        action: 'PLATE_EXCEPTION_SUBMITTED',
        changedBy: staff.staff_code || staff.name,
        afterState: { requestId: ins.rows[0].id, exceptionCode, reason: String(reason).trim() },
      });
      await emitDomainEvent(client, {
        eventType: 'asset.verification.submitted',
        aggregateType: 'vehicle',
        aggregateId: vehicle.id,
        payload: { requestId: ins.rows[0].id, customerId: vehicle.customer_id, requestKind: 'plate_unavailable_exception', status: 'pending_review' },
        actor: staff.staff_code || staff.name,
        idempotencyKey: `evt:${ins.rows[0].id}:submitted`,
      });
      return { request: ins.rows[0], autoVerified: false, idempotentReplay: false };
    }

    // Standard registration capture or correction proposal
    const val = validateRegistrationInput(registrationNo);
    if (!val.valid) {
      throw createAvError(val.reason, 400, 'INVALID_REGISTRATION');
    }

    const isMissingOrPending = !vehicle.registration_no
      || ['pending_registration', 'exception_pending', 'unverified', 'recheck_required'].includes(vehicle.verification_status);
    const isVerifiedCorrection = vehicle.verification_status === 'verified' && normalizeReg(vehicle.registration_no) !== val.normalized;

    if (!evidenceId && !evidenceUrl) {
      throw createAvError('A live number plate photo is required.', 400, 'EVIDENCE_REQUIRED');
    }
    if (isVerifiedCorrection && !String(reason || '').trim()) {
      throw createAvError('Please provide a reason when reporting a correction to a verified number plate.', 400, 'REASON_REQUIRED');
    }

    // Race-safe duplicate check across normalized registrations (never expose other customer info to staff!)
    const dupRes = await client.query(
      `SELECT id, customer_id, registration_no FROM public.vehicles
       WHERE deleted_at IS NULL
         AND id <> $1::uuid
         AND registration_no IS NOT NULL
         AND UPPER(REGEXP_REPLACE(TRIM(registration_no), '[^A-Za-z0-9]', '', 'g')) = $2
       LIMIT 1`,
      [vehicle.id, val.normalized]
    );
    const dupRow = dupRes.rows[0] || null;
    if (dupRow && String(dupRow.customer_id) === String(vehicle.customer_id)) {
      const reqNum = makeRequestNumber('vehicle');
      const ins = await client.query(
        `INSERT INTO public.asset_verification_requests (
           request_number, asset_type, vehicle_id, customer_id,
           business_unit_id, city_id, zone_id, booking_id, service_job_id, dcc_daily_job_id,
           source_channel, request_kind, status, old_value_json, proposed_value_json,
           evidence_id, evidence_url, reason, exception_code, conflict_vehicle_id, conflict_scope,
           submitted_by_staff_id, submitted_by, idempotency_key
         ) VALUES (
           $1, 'vehicle', $2, $3,
           $4, $5, $6, $7, $8, $9,
           $10, $11, 'conflict_review', $12::jsonb, $13::jsonb,
           $14, $15, $16, 'duplicate_same_customer', $17, 'same_customer',
           $18, $19, $20
         ) RETURNING id, request_number, asset_type, vehicle_id, status, request_kind, conflict_scope, submitted_at`,
        [
          reqNum, vehicle.id, vehicle.customer_id,
          vehicle.business_unit_id || null, vehicle.city_id || null, vehicle.zone_id || null,
          assignment.bookingId, serviceJobId || null, dccDailyJobId || null,
          assignment.sourceChannel,
          isVerifiedCorrection ? 'plate_correction' : 'pending_plate_capture',
          JSON.stringify({ registrationNo: vehicle.registration_no, verificationStatus: vehicle.verification_status }),
          JSON.stringify({ registrationNo: val.display, normalized: val.normalized, formatType: val.formatType }),
          evidenceId || null, evidenceUrl || null, reason ? String(reason).trim() : 'Duplicate registration detected for same customer',
          dupRow.id, staff.id, staff.staff_code || staff.name, effIdem,
        ]
      );
      return {
        request: ins.rows[0],
        autoVerified: false,
        duplicateSameCustomer: true,
        conflictFlaggedForReview: true,
        message: 'This registration number already exists on another vehicle for this customer. Sent for Admin review.',
        idempotentReplay: false,
      };
    }

    if (dupRow && String(dupRow.customer_id) !== String(vehicle.customer_id)) {
      const reqNum = makeRequestNumber('vehicle');
      const ins = await client.query(
        `INSERT INTO public.asset_verification_requests (
           request_number, asset_type, vehicle_id, customer_id,
           business_unit_id, city_id, zone_id, booking_id, service_job_id, dcc_daily_job_id,
           source_channel, request_kind, status, old_value_json, proposed_value_json,
           evidence_id, evidence_url, reason, exception_code, conflict_vehicle_id, conflict_scope,
           submitted_by_staff_id, submitted_by, idempotency_key
         ) VALUES (
           $1, 'vehicle', $2, $3,
           $4, $5, $6, $7, $8, $9,
           $10, $11, 'conflict_review', $12::jsonb, $13::jsonb,
           $14, $15, $16, 'duplicate_other_customer', $17, 'other_customer',
           $18, $19, $20
         ) RETURNING id, request_number, asset_type, vehicle_id, status, request_kind, conflict_scope, submitted_at`,
        [
          reqNum, vehicle.id, vehicle.customer_id,
          vehicle.business_unit_id || null, vehicle.city_id || null, vehicle.zone_id || null,
          assignment.bookingId, serviceJobId || null, dccDailyJobId || null,
          assignment.sourceChannel,
          isVerifiedCorrection ? 'plate_correction' : 'pending_plate_capture',
          JSON.stringify({ registrationNo: vehicle.registration_no, verificationStatus: vehicle.verification_status }),
          JSON.stringify({ registrationNo: val.display, normalized: val.normalized, formatType: val.formatType }),
          evidenceId || null, evidenceUrl || null, reason ? String(reason).trim() : 'Duplicate registration conflict flagged for Admin review',
          dupRow.id, staff.id, staff.staff_code || staff.name, effIdem,
        ]
      );
      await client.query(
        `UPDATE public.vehicles SET verification_status = 'pending_review', last_verification_request_id = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [vehicle.id, ins.rows[0].id]
      );
      // Do NOT expose the other customer's identity or private data to staff!
      return {
        request: ins.rows[0],
        autoVerified: false,
        conflictFlaggedForReview: true,
        message: 'Registration number requires Admin verification review. You may proceed only after Admin review or continue per instructions.',
        idempotentReplay: false,
      };
    }

    // Verified correction or uncommon format -> route to Admin approval without silently overwriting master!
    if (isVerifiedCorrection || val.needsFormatReview || vehicle.verification_status === 'recheck_required') {
      const reqNum = makeRequestNumber('vehicle');
      const requestKind = isVerifiedCorrection ? 'plate_correction' : 'pending_plate_capture';
      const ins = await client.query(
        `INSERT INTO public.asset_verification_requests (
           request_number, asset_type, vehicle_id, customer_id,
           business_unit_id, city_id, zone_id, booking_id, service_job_id, dcc_daily_job_id,
           source_channel, request_kind, status, old_value_json, proposed_value_json,
           evidence_id, evidence_url, reason,
           submitted_by_staff_id, submitted_by, idempotency_key
         ) VALUES (
           $1, 'vehicle', $2, $3,
           $4, $5, $6, $7, $8, $9,
           $10, $11, 'pending_review', $12::jsonb, $13::jsonb,
           $14, $15, $16,
           $17, $18, $19
         ) RETURNING id, request_number, asset_type, vehicle_id, status, request_kind, proposed_value_json, submitted_at`,
        [
          reqNum, vehicle.id, vehicle.customer_id,
          vehicle.business_unit_id || null, vehicle.city_id || null, vehicle.zone_id || null,
          assignment.bookingId, serviceJobId || null, dccDailyJobId || null,
          assignment.sourceChannel, requestKind,
          JSON.stringify({ registrationNo: vehicle.registration_no, verificationStatus: vehicle.verification_status }),
          JSON.stringify({ registrationNo: val.display, normalized: val.normalized, formatType: val.formatType, needsFormatReview: val.needsFormatReview }),
          evidenceId || null, evidenceUrl || null, reason ? String(reason).trim() : null,
          staff.id, staff.staff_code || staff.name, effIdem,
        ]
      );
      if (isMissingOrPending) {
        await client.query(
          `UPDATE public.vehicles SET verification_status = 'pending_review', last_verification_request_id = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [vehicle.id, ins.rows[0].id]
        );
      }
      await emitDomainEvent(client, {
        eventType: 'asset.verification.submitted',
        aggregateType: 'vehicle',
        aggregateId: vehicle.id,
        payload: { requestId: ins.rows[0].id, customerId: vehicle.customer_id, requestKind, status: 'pending_review' },
        actor: staff.staff_code || staff.name,
        idempotencyKey: `evt:${ins.rows[0].id}:submitted`,
      });
      return {
        request: ins.rows[0],
        autoVerified: false,
        pendingAdminApproval: true,
        idempotentReplay: false,
      };
    }

    // Clean missing/pending/unverified registration capture with valid Indian/BH format + evidence -> auto-verify same asset!
    const reqNum = makeRequestNumber('vehicle');
    const ins = await client.query(
      `INSERT INTO public.asset_verification_requests (
         request_number, asset_type, vehicle_id, customer_id,
         business_unit_id, city_id, zone_id, booking_id, service_job_id, dcc_daily_job_id,
         source_channel, request_kind, status, old_value_json, proposed_value_json, approved_value_json,
         evidence_id, evidence_url, reason,
         submitted_by_staff_id, submitted_by, reviewed_by, reviewed_at, review_reason, idempotency_key
       ) VALUES (
         $1, 'vehicle', $2, $3,
         $4, $5, $6, $7, $8, $9,
         $10, 'pending_plate_capture', 'approved', $11::jsonb, $12::jsonb, $12::jsonb,
         $13, $14, $15,
         $16, $17, $17, CURRENT_TIMESTAMP, 'Auto-verified on valid first capture with evidence', $18
       ) RETURNING *`,
      [
        reqNum, vehicle.id, vehicle.customer_id,
        vehicle.business_unit_id || null, vehicle.city_id || null, vehicle.zone_id || null,
        assignment.bookingId, serviceJobId || null, dccDailyJobId || null,
        assignment.sourceChannel,
        JSON.stringify({ registrationNo: vehicle.registration_no, verificationStatus: vehicle.verification_status }),
        JSON.stringify({ registrationNo: val.display, normalized: val.normalized, formatType: val.formatType }),
        evidenceId || null, evidenceUrl || null, reason ? String(reason).trim() : 'Captured on site during assigned service',
        staff.id, staff.staff_code || staff.name, effIdem,
      ]
    );

    const updV = await client.query(
      `UPDATE public.vehicles
       SET registration_no = $2::varchar,
           registration_normalized = $3::varchar,
           verification_status = 'verified',
           verified_at = CURRENT_TIMESTAMP,
           verified_by = $4::varchar,
           last_verification_request_id = $5::uuid,
           legacy_raw_registration = COALESCE(legacy_raw_registration, CASE WHEN $6::text IS NOT NULL AND $6::text <> $2::text THEN $6::text ELSE NULL END),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING id, customer_id, registration_no, registration_normalized, car_model, car_color, seater_type, verification_status, verified_at`,
      [vehicle.id, val.display, val.normalized, staff.staff_code || staff.name, ins.rows[0].id, vehicle.registration_no]
    );

    await logAudit(client, {
      entityType: 'vehicle',
      entityId: vehicle.id,
      action: 'VEHICLE_REGISTRATION_VERIFIED',
      changedBy: staff.staff_code || staff.name,
      beforeState: { registrationNo: vehicle.registration_no, verificationStatus: vehicle.verification_status },
      afterState: { registrationNo: val.display, verificationStatus: 'verified', requestId: ins.rows[0].id },
    });
    await emitDomainEvent(client, {
      eventType: 'asset.verification.approved',
      aggregateType: 'vehicle',
      aggregateId: vehicle.id,
      payload: { requestId: ins.rows[0].id, customerId: vehicle.customer_id, registrationNo: val.display, status: 'verified' },
      actor: staff.staff_code || staff.name,
      idempotencyKey: `evt:${ins.rows[0].id}:approved`,
    });

    return {
      request: ins.rows[0],
      vehicle: updV.rows[0],
      autoVerified: true,
      idempotentReplay: false,
    };
  });
}

/**
 * Staff submits Solar panel count verification or change proposal.
 * Strictly preserves installed master count until Admin approval whenever changed!
 */
async function submitSolarVerification(db, {
  staffIdOrCode,
  solarId,
  serviceJobId = null,
  workOccurrenceId = null,
  observedPanelCount,
  reason = null,
  evidenceId = null,
  evidenceUrl = null,
  customerAckStatus = null,
  customerAckNotes = null,
  idempotencyKey = null,
}) {
  if (!solarId) throw createAvError('solarId is required.', 400, 'SOLAR_REQUIRED');
  const observed = Number(observedPanelCount);
  if (!Number.isInteger(observed) || observed <= 0) {
    throw createAvError('Observed panel count must be a positive whole number.', 400, 'INVALID_PANEL_COUNT');
  }
  const effIdem = idempotencyKey || `av-sol:${solarId}:${serviceJobId || workOccurrenceId || 'visit'}:${observed}`;

  return db.withTransaction(async (client) => {
    const existingIdem = await client.query(
      `SELECT * FROM public.asset_verification_requests WHERE idempotency_key = $1 LIMIT 1`,
      [effIdem]
    );
    if (existingIdem.rows[0]) {
      return { request: existingIdem.rows[0], idempotentReplay: true };
    }

    const staff = await resolveStaff(client, staffIdOrCode);
    const assignment = await verifyStaffJobAssignment(client, {
      staff,
      assetType: 'solar',
      assetId: solarId,
      serviceJobId,
      workOccurrenceId,
    });

    const sRes = await client.query(
      `SELECT si.*, c.business_unit_id AS cust_bu_id, c.city_id AS cust_city_id, c.zone_id AS cust_zone_id
       FROM public.solar_installations si
       JOIN public.customers c ON c.id = si.customer_id
       WHERE si.id = $1::uuid AND si.deleted_at IS NULL
       FOR UPDATE`,
      [solarId]
    );
    const solar = sRes.rows[0];
    if (!solar) throw createAvError('Solar installation not found.', 404, 'SOLAR_NOT_FOUND');

    const oldCount = Number(solar.panel_count);
    const changed = observed !== oldCount;
    if (changed && !String(reason || '').trim()) {
      throw createAvError('Reason is required when the observed panel count differs from the recorded count.', 400, 'REASON_REQUIRED');
    }
    if (changed && !evidenceId && !evidenceUrl) {
      throw createAvError('Site photo evidence is required when reporting a panel count change.', 400, 'EVIDENCE_REQUIRED');
    }

    // Load linked booking/contract pricing context for server-authoritative revised quote
    let booking = null;
    if (assignment.bookingId) {
      const bRes = await client.query(`SELECT * FROM public.bookings WHERE id = $1 LIMIT 1`, [assignment.bookingId]);
      booking = bRes.rows[0] || null;
    }

    const origQuote = booking ? round2(Number(booking.total_amount || 0)) : null;
    let revisedQuoteObj = null;
    let revisedAmt = null;
    let priceDelta = null;
    let requiresNegotiated = false;

    if (changed) {
      try {
        const billingState = booking ? await getBookingBillingState(client, booking.id) : { taxRatePct: 0 };
        revisedQuoteObj = await calculateAuthoritativeSolarQuote(client, {
          panelCount: observed,
          serviceId: booking?.service_id || null,
          packageId: booking?.package_id || null,
          contractId: assignment.contractId || booking?.contract_id || null,
          visitCount: assignment.contractId ? (Number(booking?.total_count || 1)) : 1,
          taxRatePct: billingState.taxRatePct || 0,
          cityId: solar.city_id || solar.cust_city_id || null,
          businessUnitId: solar.business_unit_id || solar.cust_bu_id || null,
        });
        requiresNegotiated = Boolean(revisedQuoteObj.requiresNegotiatedQuote);
        revisedAmt = revisedQuoteObj.totalAmount;
        if (origQuote !== null && revisedAmt !== null) {
          priceDelta = round2(revisedAmt - origQuote);
        }
      } catch (qErr) {
        revisedQuoteObj = { error: qErr.message, requiresNegotiatedQuote: true };
        requiresNegotiated = true;
      }
    }

    // Determine acknowledgment status (ALWAYS honor explicit refused/disputed from staff!)
    const allowedAck = ['not_required', 'pending', 'accepted', 'refused', 'disputed'];
    let effAck = 'not_required';
    if (changed && ['refused', 'disputed'].includes(customerAckStatus)) {
      effAck = customerAckStatus;
    } else if (changed && (priceDelta > 0 || requiresNegotiated)) {
      effAck = allowedAck.includes(customerAckStatus) ? customerAckStatus : 'pending';
    }

    const reqNum = makeRequestNumber('solar');
    const isUnchangedConfirm = !changed && solar.verification_status !== 'verified';
    const requestKind = !changed
      ? 'solar_count_confirm'
      : (solar.verification_status === 'recheck_required' ? 'solar_recheck' : 'solar_count_change');
    const initialStatus = !changed ? 'approved' : 'pending_review';

    const ins = await client.query(
      `INSERT INTO public.asset_verification_requests (
         request_number, asset_type, solar_installation_id, customer_id,
         business_unit_id, city_id, zone_id, booking_id, service_job_id, work_occurrence_id, contract_id,
         source_channel, request_kind, status, old_value_json, proposed_value_json, approved_value_json,
         evidence_id, evidence_url, reason,
         original_quote_amount, revised_quote_amount, price_delta, pricing_snapshot_json,
         requires_negotiated_quote, customer_ack_status, customer_ack_at, customer_ack_by, customer_ack_notes,
         finance_action_status,
         submitted_by_staff_id, submitted_by, reviewed_by, reviewed_at, review_reason, idempotency_key
       ) VALUES (
         $1, 'solar', $2, $3,
         $4, $5, $6, $7, $8, $9, $10,
         $11, $12, $13, $14::jsonb, $15::jsonb, $16::jsonb,
         $17, $18, $19,
         $20, $21, $22, $23::jsonb,
         $24, $25, $26, $27, $28,
         $29,
         $30, $31, $32, $33, $34, $35
       ) RETURNING *`,
      [
        reqNum, solar.id, solar.customer_id,
        solar.business_unit_id || solar.cust_bu_id || null,
        solar.city_id || solar.cust_city_id || null,
        solar.zone_id || solar.cust_zone_id || null,
        assignment.bookingId, serviceJobId || null, workOccurrenceId || null, assignment.contractId,
        assignment.sourceChannel, requestKind, initialStatus,
        JSON.stringify({ panelCount: oldCount, isEstimated: Boolean(solar.is_estimated), verificationStatus: solar.verification_status }),
        JSON.stringify({ panelCount: observed, delta: observed - oldCount }),
        !changed ? JSON.stringify({ panelCount: observed, delta: 0 }) : null,
        evidenceId || null, evidenceUrl || null, reason ? String(reason).trim() : (changed ? null : 'Count confirmed unchanged on site'),
        origQuote, revisedAmt, priceDelta, revisedQuoteObj ? JSON.stringify(revisedQuoteObj) : null,
        requiresNegotiated, effAck,
        effAck === 'accepted' || effAck === 'refused' || effAck === 'disputed' ? new Date().toISOString() : null,
        effAck !== 'not_required' && effAck !== 'pending' ? (staff.staff_code || staff.name) : null,
        customerAckNotes ? String(customerAckNotes).trim() : null,
        changed ? 'pending_finance_review' : 'no_change',
        staff.id, staff.staff_code || staff.name,
        !changed ? (staff.staff_code || staff.name) : null,
        !changed ? new Date().toISOString() : null,
        !changed ? 'Confirmed unchanged on site without commercial change' : null,
        effIdem,
      ]
    );

    if (!changed) {
      await client.query(
        `UPDATE public.solar_installations
         SET verification_status = 'verified',
             is_estimated = FALSE,
             verified_at = CURRENT_TIMESTAMP,
             verified_by = $2,
             last_verification_request_id = $3,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [solar.id, staff.staff_code || staff.name, ins.rows[0].id]
      );
      if (booking) {
        await client.query(
          `UPDATE public.bookings
           SET verified_panel_count = $2,
               commercial_status = CASE WHEN commercial_status = 'provisional_estimate' THEN 'confirmed' ELSE commercial_status END,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [booking.id, observed]
        );
      }
    } else {
      // Do NOT overwrite installed master count yet! Wait for Admin approval.
      await client.query(
        `UPDATE public.solar_installations
         SET verification_status = 'pending_review',
             last_verification_request_id = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [solar.id, ins.rows[0].id]
      );
      if (booking) {
        const nextCommStatus = (effAck === 'refused' || effAck === 'disputed' || requiresNegotiated)
          ? 'awaiting_customer_ack'
          : 'pending_verification';
        await client.query(
          `UPDATE public.bookings
           SET estimated_panel_count = COALESCE(estimated_panel_count, $2),
               revised_quote_amount = $3,
               commercial_status = $4,
               customer_ack_status = $5,
               customer_ack_notes = COALESCE($6, customer_ack_notes),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [booking.id, oldCount, revisedAmt, nextCommStatus, effAck, customerAckNotes ? String(customerAckNotes).trim() : null]
        );
      }
    }

    await emitDomainEvent(client, {
      eventType: changed ? 'asset.solar_quote.revised' : 'asset.verification.approved',
      aggregateType: 'solar',
      aggregateId: solar.id,
      payload: {
        requestId: ins.rows[0].id,
        customerId: solar.customer_id,
        bookingId: assignment.bookingId,
        estimatedPanelCount: oldCount,
        observedPanelCount: observed,
        originalQuoteAmount: origQuote,
        revisedQuoteAmount: revisedAmt,
        priceDelta,
        requiresNegotiatedQuote: requiresNegotiated,
        customerAckStatus: effAck,
        status: initialStatus,
      },
      actor: staff.staff_code || staff.name,
      idempotencyKey: `evt:${ins.rows[0].id}:solar`,
    });

    // Return operational + quote preview to staff WITHOUT exposing payroll/internal cost data
    return {
      request: ins.rows[0],
      autoVerified: !changed,
      pendingAdminApproval: changed,
      requiresNegotiatedQuote: requiresNegotiated,
      canProceedWithWork: !changed || (!requiresNegotiated && effAck !== 'refused' && effAck !== 'disputed'),
      isUnchangedConfirm,
      idempotentReplay: false,
    };
  });
}

/**
 * Admin reviews (approve | correct_and_approve | reject | recheck) a verification request.
 * Enforces optimistic locking (expectedRevision), idempotency, D-17 org scope, and canonical Finance/AMC handling.
 */
async function reviewVerificationRequest(db, {
  requestId,
  decision, // 'approve' | 'correct_and_approve' | 'reject' | 'recheck'
  correctedRegistrationNo = null,
  correctedPanelCount = null,
  reviewReason = null,
  expectedRevision = null,
  actor = 'admin',
  scope = null,
}) {
  const allowedDecisions = ['approve', 'correct_and_approve', 'reject', 'recheck'];
  if (!allowedDecisions.includes(decision)) {
    throw createAvError(`Invalid decision '${decision}'.`, 400, 'INVALID_DECISION');
  }
  if (['reject', 'recheck'].includes(decision) && !String(reviewReason || '').trim()) {
    throw createAvError('A clear reason is required when rejecting or requesting a recheck.', 400, 'REASON_REQUIRED');
  }

  return db.withTransaction(async (client) => {
    const rRes = await client.query(
      `SELECT * FROM public.asset_verification_requests WHERE id = $1::uuid FOR UPDATE`,
      [requestId]
    );
    const reqRow = rRes.rows[0];
    if (!reqRow) throw createAvError('Verification request not found.', 404, 'REQUEST_NOT_FOUND');
    assertScopeForRow(scope, reqRow);

    if (expectedRevision !== null && expectedRevision !== undefined && Number(expectedRevision) !== Number(reqRow.revision)) {
      throw createAvError(
        'This verification request was modified by another reviewer. Refresh and try again.',
        409,
        'STALE_REVISION'
      );
    }

    // Idempotent terminal replay safety
    if (['approved', 'corrected_and_approved', 'rejected', 'recheck_requested', 'cancelled'].includes(reqRow.status)) {
      if ((decision === 'approve' && reqRow.status === 'approved') || (decision === 'correct_and_approve' && reqRow.status === 'corrected_and_approved')) {
        return { request: reqRow, idempotentReplay: true };
      }
      throw createAvError(`Cannot review request already in status '${reqRow.status}'.`, 409, 'INVALID_STATE');
    }

    if (decision === 'reject' || decision === 'recheck') {
      const nextReqStatus = decision === 'reject' ? 'rejected' : 'recheck_requested';
      const nextAssetStatus = decision === 'recheck'
        ? 'recheck_required'
        : (reqRow.asset_type === 'vehicle' ? 'pending_registration' : 'estimated');
      const upd = await client.query(
        `UPDATE public.asset_verification_requests
         SET status = $2, reviewed_by = $3, reviewed_at = CURRENT_TIMESTAMP, review_reason = $4,
             revision = revision + 1, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 RETURNING *`,
        [reqRow.id, nextReqStatus, actor, String(reviewReason).trim()]
      );
      if (reqRow.asset_type === 'vehicle') {
        await client.query(
          `UPDATE public.vehicles
           SET verification_status = CASE WHEN registration_no IS NULL THEN 'pending_registration' ELSE $2 END,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [reqRow.vehicle_id, decision === 'recheck' ? 'recheck_required' : 'unverified']
        );
      } else {
        await client.query(
          `UPDATE public.solar_installations
           SET verification_status = $2, updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [reqRow.solar_installation_id, nextAssetStatus]
        );
      }
      await emitDomainEvent(client, {
        eventType: decision === 'recheck' ? 'asset.verification.recheck_requested' : 'asset.verification.rejected',
        aggregateType: reqRow.asset_type,
        aggregateId: reqRow.vehicle_id || reqRow.solar_installation_id,
        payload: { requestId: reqRow.id, customerId: reqRow.customer_id, reason: String(reviewReason).trim() },
        actor,
        idempotencyKey: `evt:${reqRow.id}:${nextReqStatus}`,
      });
      return { request: upd.rows[0], idempotentReplay: false };
    }

    // APPROVE / CORRECT_AND_APPROVE
    const nextStatus = decision === 'correct_and_approve' ? 'corrected_and_approved' : 'approved';

    if (reqRow.asset_type === 'vehicle') {
      const targetRawReg = decision === 'correct_and_approve'
        ? correctedRegistrationNo
        : (reqRow.proposed_value_json?.registrationNo || null);

      const vRes = await client.query(`SELECT * FROM public.vehicles WHERE id = $1::uuid FOR UPDATE`, [reqRow.vehicle_id]);
      const vehicle = vRes.rows[0];
      if (!vehicle) throw createAvError('Vehicle not found.', 404, 'VEHICLE_NOT_FOUND');

      if (!targetRawReg && reqRow.request_kind === 'plate_unavailable_exception') {
        // Admin acknowledges exception while keeping vehicle explicitly in exception_pending
        const updReq = await client.query(
          `UPDATE public.asset_verification_requests
           SET status = $2, approved_value_json = $3::jsonb, reviewed_by = $4, reviewed_at = CURRENT_TIMESTAMP,
               review_reason = $5, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
           WHERE id = $1 RETURNING *`,
          [reqRow.id, nextStatus, JSON.stringify({ registrationNo: null, exceptionAcknowledged: true }), actor, reviewReason || 'Plate unavailable exception acknowledged']
        );
        return { request: updReq.rows[0], vehicle, idempotentReplay: false };
      }

      const val = validateRegistrationInput(targetRawReg);
      if (!val.valid) throw createAvError(val.reason, 400, 'INVALID_REGISTRATION');

      const dupSameCust = await client.query(
        `SELECT id FROM public.vehicles
         WHERE deleted_at IS NULL AND id <> $1 AND customer_id = $2
           AND registration_no IS NOT NULL
           AND UPPER(REGEXP_REPLACE(TRIM(registration_no), '[^A-Za-z0-9]', '', 'g')) = $3
         LIMIT 1`,
        [vehicle.id, vehicle.customer_id, val.normalized]
      );
      if (dupSameCust.rows[0]) {
        throw createAvError(
          'Cannot approve: another active vehicle for this customer already has this registration number.',
          409,
          'DUPLICATE_SAME_CUSTOMER'
        );
      }

      const updV = await client.query(
        `UPDATE public.vehicles
         SET registration_no = $2::varchar,
             registration_normalized = $3::varchar,
             verification_status = 'verified',
             verified_at = CURRENT_TIMESTAMP,
             verified_by = $4::varchar,
             last_verification_request_id = $5::uuid,
             legacy_raw_registration = COALESCE(legacy_raw_registration, CASE WHEN $6::text IS NOT NULL AND $6::text <> $2::text THEN $6::text ELSE NULL END),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [vehicle.id, val.display, val.normalized, actor, reqRow.id, vehicle.registration_no]
      );

      const updReq = await client.query(
        `UPDATE public.asset_verification_requests
         SET status = $2,
             approved_value_json = $3::jsonb,
             reviewed_by = $4,
             reviewed_at = CURRENT_TIMESTAMP,
             review_reason = $5,
             revision = revision + 1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 RETURNING *`,
        [reqRow.id, nextStatus, JSON.stringify({ registrationNo: val.display, normalized: val.normalized }), actor, reviewReason || null]
      );

      await logAudit(client, {
        entityType: 'vehicle',
        entityId: vehicle.id,
        action: 'VEHICLE_VERIFICATION_APPROVED',
        changedBy: actor,
        beforeState: { registrationNo: vehicle.registration_no, verificationStatus: vehicle.verification_status },
        afterState: { registrationNo: val.display, verificationStatus: 'verified', requestId: reqRow.id, decision },
      });
      await emitDomainEvent(client, {
        eventType: 'asset.verification.approved',
        aggregateType: 'vehicle',
        aggregateId: vehicle.id,
        payload: { requestId: reqRow.id, customerId: vehicle.customer_id, registrationNo: val.display, status: 'verified' },
        actor,
        idempotencyKey: `evt:${reqRow.id}:approved`,
      });
      return { request: updReq.rows[0], vehicle: updV.rows[0], idempotentReplay: false };
    }

    // SOLAR APPROVAL + COMMERCIAL/FINANCE/AMC RECONCILIATION
    const targetPanels = decision === 'correct_and_approve'
      ? Number(correctedPanelCount)
      : Number(reqRow.proposed_value_json?.panelCount);
    if (!Number.isInteger(targetPanels) || targetPanels <= 0) {
      throw createAvError('Approved panel count must be a positive integer.', 400, 'INVALID_PANEL_COUNT');
    }

    const sRes = await client.query(`SELECT * FROM public.solar_installations WHERE id = $1::uuid FOR UPDATE`, [reqRow.solar_installation_id]);
    const solar = sRes.rows[0];
    if (!solar) throw createAvError('Solar installation not found.', 404, 'SOLAR_NOT_FOUND');

    const prevCount = Number(solar.panel_count);
    const custRes = await client.query(`SELECT * FROM public.customers WHERE id = $1::uuid LIMIT 1`, [reqRow.customer_id]);
    const customer = custRes.rows[0];

    await client.query(
      `UPDATE public.solar_installations
       SET panel_count = $2,
           verification_status = 'verified',
           is_estimated = FALSE,
           verified_at = CURRENT_TIMESTAMP,
           verified_by = $3,
           last_verification_request_id = $4,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [solar.id, targetPanels, actor, reqRow.id]
    );

    if (prevCount !== targetPanels) {
      try {
        await client.query('SAVEPOINT sp_av_sol_hist');
        await client.query(
          `INSERT INTO public.solar_panel_count_history (
             solar_installation_id, customer_id, previous_panel_count, new_panel_count, reason, changed_by
           ) VALUES ($1, $2, $3, $4, $5, $6)`,
          [solar.id, solar.customer_id, prevCount, targetPanels, reviewReason || reqRow.reason || `Verified via ${reqRow.request_number}`, actor]
        );
        await client.query('RELEASE SAVEPOINT sp_av_sol_hist');
      } catch (_) {
        await client.query('ROLLBACK TO SAVEPOINT sp_av_sol_hist').catch(() => {});
      }
    }

    let financeActionStatus = 'no_change';
    let financeDocumentId = null;
    let financeNote = null;
    let amendmentRow = null;
    let billingDoc = null;
    let customerCredit = null;
    let finalRevisedQuote = null;

    const booking = reqRow.booking_id
      ? (await client.query(`SELECT * FROM public.bookings WHERE id = $1::uuid FOR UPDATE`, [reqRow.booking_id])).rows[0]
      : null;
    const contract = reqRow.contract_id
      ? (await client.query(`SELECT * FROM public.contracts WHERE id = $1::uuid FOR UPDATE`, [reqRow.contract_id])).rows[0]
      : null;

    if (contract && contract.contract_type === 'solar_amc') {
      // Active Solar AMC: create a controlled amendment PROPOSAL — NEVER silently reprice active contract!
      const remRes = await client.query(
        `SELECT COUNT(*)::int AS remaining_visits
         FROM public.work_occurrences
         WHERE contract_id = $1 AND work_status IN ('unassigned', 'assigned', 'rescheduled', 'in_progress')`,
        [contract.id]
      );
      const remainingVisits = Number(remRes.rows[0]?.remaining_visits || 0);
      const oldTotal = round2(Number(contract.commercial_snapshot?.totalAmount || 0));
      let newTotal = oldTotal;
      try {
        const calc = await calculateAuthoritativeSolarQuote(client, {
          panelCount: targetPanels,
          contractId: contract.id,
          visitCount: Math.max(1, Number(contract.planned_visits || remainingVisits || 1)),
          cityId: contract.city_id || solar.city_id || null,
          businessUnitId: contract.business_unit_id || solar.business_unit_id || null,
        });
        if (!calc.requiresNegotiatedQuote && calc.totalAmount !== null) {
          newTotal = round2(calc.totalAmount);
        }
      } catch (_) {}
      const delta = round2(newTotal - oldTotal);
      finalRevisedQuote = newTotal;

      const amendIdem = `av-amc-prop:${reqRow.id}`;
      const existingAmend = await client.query(`SELECT * FROM public.contract_amendments WHERE idempotency_key = $1 LIMIT 1`, [amendIdem]);
      if (existingAmend.rows[0]) {
        amendmentRow = existingAmend.rows[0];
      } else {
        const aIns = await client.query(
          `INSERT INTO public.contract_amendments (
             contract_id, amendment_type, before_snapshot, after_snapshot, price_delta, reason, idempotency_key, amended_by
           ) VALUES ($1, 'asset_update', $2::jsonb, $3::jsonb, $4, $5, $6, $7)
           RETURNING *`,
          [
            contract.id,
            JSON.stringify({ panelCount: prevCount, totalAmount: oldTotal, remainingVisits }),
            JSON.stringify({ panelCount: targetPanels, totalAmount: newTotal, remainingVisits, status: 'pending_owner_approval', effectiveDate: operationalCalendarService.formatIstDate() }),
            delta,
            reviewReason || reqRow.reason || `Panel count verified ${prevCount} -> ${targetPanels} via ${reqRow.request_number}`,
            amendIdem,
            actor,
          ]
        );
        amendmentRow = aIns.rows[0];
      }
      financeActionStatus = 'contract_amendment_proposed';
      financeNote = `Active Solar AMC amendment proposed (${prevCount} → ${targetPanels} panels, Δ ₹${delta.toFixed(2)}). Existing contract terms unchanged until explicitly applied.`;
    } else if (booking) {
      // One-Time Solar Cleaning reconciliation
      const billingState = await getBookingBillingState(client, booking.id);
      const origAmt = billingState.hasIssuedBill ? billingState.docTotal : round2(Number(booking.total_amount || 0));
      let newQuoteCalc = null;
      try {
        newQuoteCalc = await calculateAuthoritativeSolarQuote(client, {
          panelCount: targetPanels,
          serviceId: booking.service_id || null,
          packageId: booking.package_id || null,
          visitCount: 1,
          taxRatePct: billingState.taxRatePct || 0,
          cityId: booking.city_id || solar.city_id || null,
          businessUnitId: booking.business_unit_id || solar.business_unit_id || null,
        });
      } catch (e) {
        newQuoteCalc = { requiresNegotiatedQuote: true, totalAmount: null };
      }

      if (newQuoteCalc.requiresNegotiatedQuote || newQuoteCalc.totalAmount === null) {
        financeActionStatus = 'pending_finance_review';
        financeNote = 'Verified panel count falls in a negotiated quote tier; commercial bill held for Finance review.';
        await client.query(
          `UPDATE public.bookings
           SET verified_panel_count = $2, commercial_status = 'pending_finance_settlement', updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [booking.id, targetPanels]
        );
      } else {
        finalRevisedQuote = round2(newQuoteCalc.totalAmount);
        // Compute EXACT cumulative net billed baseline across primaryDoc + all prior issued linked adjustments
        // so sequential corrections (e.g. 20 -> 24 -> 18) never double-bill or under-credit!
        let cumulativeBase = origAmt;
        if (billingState.hasIssuedBill && billingState.primaryDoc) {
          const cumRes = await client.query(
            `SELECT
               COALESCE(SUM(
                 CASE
                   WHEN id = $1::uuid THEN COALESCE(total_amount, 0)
                   WHEN doc_type = 'debit_note' THEN COALESCE(total_amount, 0)
                   WHEN doc_type = 'credit_note' THEN -COALESCE(total_amount, 0)
                   WHEN doc_type = 'commercial_adjustment_note' AND adjustment_direction = 'debit' THEN COALESCE(total_amount, 0)
                   WHEN doc_type = 'commercial_adjustment_note' AND adjustment_direction = 'credit' THEN -COALESCE(total_amount, 0)
                   ELSE 0
                 END
               ), 0)::numeric AS net_billed
             FROM public.billing_documents
             WHERE (id = $1::uuid OR parent_document_id = $1::uuid)
               AND document_status = 'issued'`,
            [billingState.primaryDoc.id]
          );
          if (cumRes.rows[0] && cumRes.rows[0].net_billed !== null) {
            cumulativeBase = round2(Number(cumRes.rows[0].net_billed));
          }
        }
        const delta = round2(finalRevisedQuote - cumulativeBase);

        if (!billingState.hasIssuedBill) {
          // Case A: No bill issued yet -> canonical billingEngineService.createDocument
          const created = await createReconciliationBillingDoc(client, db, {
            booking,
            customer,
            docType: 'standard_service_bill',
            amount: finalRevisedQuote,
            reason: `Finalized solar cleaning bill (${targetPanels} verified panels, ref ${reqRow.request_number})`,
            actor,
            actorRole: (scope && scope.role) || 'superadmin',
            idempotencyKey: `av-bill:${reqRow.id}`,
          });
          if (created?.blockerError) {
            financeActionStatus = 'pending_finance_review';
            financeNote = `Held for Finance review: ${created.blockerError}`;
            await client.query(
              `UPDATE public.bookings SET verified_panel_count = $2, revised_quote_amount = $3, commercial_status = 'pending_finance_settlement', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
              [booking.id, targetPanels, finalRevisedQuote]
            );
          } else {
            billingDoc = created?.doc || null;
            financeActionStatus = 'bill_created';
            financeDocumentId = billingDoc?.id || null;
            financeNote = `Finalized bill ${billingDoc?.document_number || ''} created via canonical Finance engine for ₹${finalRevisedQuote.toFixed(2)}.`;
            await client.query(
              `UPDATE public.bookings
               SET total_amount = $2,
                   due_amount = GREATEST(0, $2 - COALESCE(paid_amount, 0)),
                   verified_panel_count = $3,
                   revised_quote_amount = $2,
                   commercial_status = 'reconciled',
                   invoice_status = 'issued',
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = $1`,
              [booking.id, finalRevisedQuote, targetPanels]
            );
          }
        } else if (delta > 0.009) {
          // Case B: Bill already issued and amount increased -> canonical linked debit adjustment note
          const created = await createReconciliationBillingDoc(client, db, {
            booking,
            customer,
            primaryDoc: billingState.primaryDoc,
            docType: ['tax_invoice', 'bill_of_supply'].includes(billingState.primaryDoc.doc_type) ? 'debit_note' : 'commercial_adjustment_note',
            adjustmentDirection: 'debit',
            amount: delta,
            reason: `Additional solar charge (${prevCount} → ${targetPanels} verified panels, ref ${reqRow.request_number})`,
            actor,
            actorRole: (scope && scope.role) || 'superadmin',
            idempotencyKey: `av-dn:${reqRow.id}`,
          });
          if (created?.blockerError) {
            financeActionStatus = 'pending_finance_review';
            financeNote = `Debit adjustment held for Finance review: ${created.blockerError}`;
            await client.query(
              `UPDATE public.bookings SET verified_panel_count = $2, revised_quote_amount = $3, commercial_status = 'pending_finance_settlement', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
              [booking.id, targetPanels, finalRevisedQuote]
            );
          } else {
            billingDoc = created?.doc || null;
            financeActionStatus = 'debit_note_created';
            financeDocumentId = billingDoc?.id || null;
            financeNote = `${billingDoc?.doc_type === 'debit_note' ? 'Debit Note' : 'Commercial Debit Note'} ${billingDoc?.document_number || ''} created via canonical Finance engine for additional ₹${delta.toFixed(2)} (original ${billingState.primaryDoc.document_number} preserved).`;
            await client.query(
              `UPDATE public.bookings
               SET verified_panel_count = $2,
                   revised_quote_amount = $3,
                   due_amount = GREATEST(0, COALESCE(due_amount, 0) + $4),
                   commercial_status = 'reconciled',
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = $1`,
              [booking.id, targetPanels, finalRevisedQuote, delta]
            );
          }
        } else if (delta < -0.009) {
          // Case C: Bill already issued and amount decreased -> canonical linked credit note (engine creates credit pool if excess > 0!)
          const creditAmt = round2(Math.abs(delta));
          const created = await createReconciliationBillingDoc(client, db, {
            booking,
            customer,
            primaryDoc: billingState.primaryDoc,
            docType: ['tax_invoice', 'bill_of_supply'].includes(billingState.primaryDoc.doc_type) ? 'credit_note' : 'commercial_adjustment_note',
            adjustmentDirection: 'credit',
            amount: creditAmt,
            reason: `Solar panel count reduction credit (${prevCount} → ${targetPanels} verified panels, ref ${reqRow.request_number})`,
            actor,
            actorRole: (scope && scope.role) || 'superadmin',
            idempotencyKey: `av-cn:${reqRow.id}`,
          });
          if (created?.blockerError) {
            financeActionStatus = 'pending_finance_review';
            financeNote = `Credit adjustment held for Finance review: ${created.blockerError}`;
            await client.query(
              `UPDATE public.bookings SET verified_panel_count = $2, revised_quote_amount = $3, commercial_status = 'pending_finance_settlement', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
              [booking.id, targetPanels, finalRevisedQuote]
            );
          } else {
            billingDoc = created?.doc || null;
            financeDocumentId = billingDoc?.id || null;
            customerCredit = created?.creditPool || null;
            const excessCreated = Number(created?.excessCreditGenerated || 0);
            if (customerCredit && excessCreated > 0.009) {
              financeActionStatus = 'customer_credit_created';
              financeNote = `${billingDoc?.doc_type === 'credit_note' ? 'Credit Note' : 'Commercial Credit Note'} ${billingDoc.document_number} issued via canonical Finance engine for ₹${creditAmt.toFixed(2)}; excess payment ₹${excessCreated.toFixed(2)} held in customer_credit_balances (no auto-refund).`;
            } else {
              financeActionStatus = 'credit_note_created';
              financeNote = `${billingDoc?.doc_type === 'credit_note' ? 'Credit Note' : 'Commercial Credit Note'} ${billingDoc?.document_number || ''} issued via canonical Finance engine for ₹${creditAmt.toFixed(2)} (original ${billingState.primaryDoc.document_number} preserved).`;
            }
            await client.query(
              `UPDATE public.bookings
               SET verified_panel_count = $2,
                   revised_quote_amount = $3,
                   due_amount = GREATEST(0, $3 - COALESCE(paid_amount, 0)),
                   commercial_status = 'reconciled',
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = $1`,
              [booking.id, targetPanels, finalRevisedQuote]
            );
          }
        } else {
          financeActionStatus = 'no_change';
          financeNote = 'No commercial difference after verification.';
          await client.query(
            `UPDATE public.bookings SET verified_panel_count = $2, commercial_status = 'reconciled', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
            [booking.id, targetPanels]
          );
        }
      }
    }

    const updReq = await client.query(
      `UPDATE public.asset_verification_requests
       SET status = $2,
           approved_value_json = $3::jsonb,
           revised_quote_amount = COALESCE($4, revised_quote_amount),
           price_delta = CASE WHEN original_quote_amount IS NOT NULL AND $4 IS NOT NULL THEN ($4 - original_quote_amount) ELSE price_delta END,
           finance_action_status = $5,
           finance_document_id = $6,
           finance_note = $7,
           reviewed_by = $8,
           reviewed_at = CURRENT_TIMESTAMP,
           review_reason = $9,
           revision = revision + 1,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 RETURNING *`,
      [
        reqRow.id, nextStatus,
        JSON.stringify({ panelCount: targetPanels, previousPanelCount: prevCount, delta: targetPanels - prevCount }),
        finalRevisedQuote,
        financeActionStatus, financeDocumentId, financeNote,
        actor, reviewReason || null,
      ]
    );

    await logAudit(client, {
      entityType: 'solar_installation',
      entityId: solar.id,
      action: 'SOLAR_VERIFICATION_APPROVED',
      changedBy: actor,
      beforeState: { panelCount: prevCount },
      afterState: { panelCount: targetPanels, financeActionStatus, financeDocumentId, requestId: reqRow.id },
    });
    await emitDomainEvent(client, {
      eventType: 'asset.verification.approved',
      aggregateType: 'solar',
      aggregateId: solar.id,
      payload: {
        requestId: reqRow.id,
        customerId: solar.customer_id,
        previousPanelCount: prevCount,
        verifiedPanelCount: targetPanels,
        revisedQuoteAmount: finalRevisedQuote,
        financeActionStatus,
        status: 'verified',
      },
      actor,
      idempotencyKey: `evt:${reqRow.id}:approved`,
    });

    return {
      request: updReq.rows[0],
      financeActionStatus,
      billingDocument: billingDoc,
      customerCredit,
      amendmentProposal: amendmentRow,
      idempotentReplay: false,
    };
  });
}

/**
 * Explicit Admin action to apply a proposed Solar AMC panel count amendment.
 * Preserves completed visits, original contract snapshot, and logs full amendment audit.
 */
async function applySolarAmcAmendment(db, { contractId, amendmentId, actor = 'admin', scope = null }) {
  return db.withTransaction(async (client) => {
    const cRes = await client.query(`SELECT * FROM public.contracts WHERE id = $1::uuid FOR UPDATE`, [contractId]);
    const contract = cRes.rows[0];
    if (!contract) throw createAvError('Contract not found.', 404, 'CONTRACT_NOT_FOUND');
    assertScopeForRow(scope, contract);

    const aRes = await client.query(
      `SELECT * FROM public.contract_amendments WHERE id = $1::uuid AND contract_id = $2::uuid FOR UPDATE`,
      [amendmentId, contract.id]
    );
    const amend = aRes.rows[0];
    if (!amend) throw createAvError('Contract amendment proposal not found.', 404, 'AMENDMENT_NOT_FOUND');
    if (amend.after_snapshot?.status === 'applied') {
      return { contract, amendment: amend, idempotentReplay: true };
    }

    const nextPanels = Number(amend.after_snapshot?.panelCount);
    const nextTotal = Number(amend.after_snapshot?.totalAmount);
    const nextSnap = {
      ...(contract.commercial_snapshot || {}),
      panelCountSnapshot: nextPanels,
      totalAmount: nextTotal,
      lastAmendmentId: amend.id,
      amendedAt: new Date().toISOString(),
      amendedBy: actor,
    };

    const updC = await client.query(
      `UPDATE public.contracts
       SET panel_count_snapshot = $2,
           commercial_snapshot = $3::jsonb,
           version_number = COALESCE(version_number, 1) + 1,
           updated_by = $4,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 RETURNING *`,
      [contract.id, nextPanels, JSON.stringify(nextSnap), actor]
    );
    const updA = await client.query(
      `UPDATE public.contract_amendments
       SET after_snapshot = jsonb_set(after_snapshot, '{status}', '"applied"'),
           amended_by = $2,
           amended_at = CURRENT_TIMESTAMP
       WHERE id = $1 RETURNING *`,
      [amend.id, actor]
    );
    await client.query(
      `INSERT INTO public.contract_events (contract_id, event_type, from_status, to_status, actor, reason, metadata)
       VALUES ($1, 'panel_count_amended', $2, $2, $3, $4, $5::jsonb)`,
      [contract.id, contract.status, actor, amend.reason || 'Solar AMC amendment applied', JSON.stringify({ amendmentId: amend.id, nextPanels, nextTotal })]
    );
    return { contract: updC.rows[0], amendment: updA.rows[0], idempotentReplay: false };
  });
}

/**
 * Admin flags an existing vehicle or solar installation for re-verification on next assigned job.
 */
async function flagAssetForRecheck(db, { assetType, assetId, reason, actor = 'admin', scope = null }) {
  if (!['vehicle', 'solar'].includes(assetType)) {
    throw createAvError('assetType must be vehicle or solar.', 400, 'INVALID_ASSET_TYPE');
  }
  return db.withTransaction(async (client) => {
    const tbl = assetType === 'vehicle' ? 'public.vehicles' : 'public.solar_installations';
    const res = await client.query(
      `SELECT a.*, c.business_unit_id AS cust_bu_id, c.city_id AS cust_city_id
       FROM ${tbl} a
       JOIN public.customers c ON c.id = a.customer_id
       WHERE a.id = $1::uuid AND a.deleted_at IS NULL FOR UPDATE`,
      [assetId]
    );
    const asset = res.rows[0];
    if (!asset) throw createAvError(`${assetType} not found.`, 404, 'ASSET_NOT_FOUND');
    assertScopeForRow(scope, {
      business_unit_id: asset.business_unit_id || asset.cust_bu_id,
      city_id: asset.city_id || asset.cust_city_id,
    });

    const upd = await client.query(
      `UPDATE ${tbl}
       SET verification_status = 'recheck_required',
           verification_notes = $2,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 RETURNING *`,
      [asset.id, reason ? String(reason).trim() : 'Flagged for re-verification by Admin']
    );
    await logAudit(client, {
      entityType: assetType === 'vehicle' ? 'vehicle' : 'solar_installation',
      entityId: asset.id,
      action: 'FLAGGED_FOR_RECHECK',
      changedBy: actor,
      beforeState: { verificationStatus: asset.verification_status },
      afterState: { verificationStatus: 'recheck_required', reason: reason || null },
    });
    return { asset: upd.rows[0] };
  });
}

/**
 * Legacy vehicle reconciliation report (scoped, categorized, non-destructive).
 */
async function getLegacyVehicleReconciliationReport(db, { scope = null } = {}) {
  const conds = ['v.deleted_at IS NULL'];
  const params = [];
  if (scope && !scope.isSuperadmin) {
    if (scope.businessUnitIds?.size > 0) {
      params.push(Array.from(scope.businessUnitIds));
      conds.push(`(c.business_unit_id IS NULL OR c.business_unit_id = ANY($${params.length}::uuid[]))`);
    }
    if (scope.role === 'city_manager' && scope.cityIds?.size > 0) {
      params.push(Array.from(scope.cityIds));
      conds.push(`(c.city_id IS NULL OR c.city_id = ANY($${params.length}::uuid[]))`);
    }
  }
  const r = await db.query(
    `SELECT v.id, v.customer_id, c.name AS customer_name, c.customer_code,
            v.registration_no, v.legacy_raw_registration, v.registration_normalized,
            v.car_model, v.car_color, v.verification_status, v.is_active
     FROM public.vehicles v
     JOIN public.customers c ON c.id = v.customer_id
     WHERE ${conds.join(' AND ')}
     ORDER BY v.created_at DESC`,
    params
  );

  const normCounts = new Map();
  for (const row of r.rows) {
    const n = normalizeReg(row.registration_no);
    if (n) normCounts.set(n, (normCounts.get(n) || 0) + 1);
  }

  const duplicateNormalizedGroups = Array.from(normCounts.values()).filter((c) => c > 1).length;
  const summary = {
    total: r.rows.length,
    pendingRegistration: 0,
    validIndian: 0,
    validBh: 0,
    uncommonOrSuspicious: 0,
    alphaOnlyModelLike: 0,
    manyZeros: 0,
    duplicateNormalized: 0,
    duplicateNormalizedGroups,
  };
  const candidates = [];

  for (const row of r.rows) {
    const raw = row.registration_no || '';
    const norm = normalizeReg(raw);
    const flags = [];

    if (!raw || row.verification_status === 'pending_registration') {
      summary.pendingRegistration++;
      flags.push('pending_registration');
    } else if (STD_INDIAN_REG_RE.test(norm)) {
      summary.validIndian++;
    } else if (BH_SERIES_REG_RE.test(norm)) {
      summary.validBh++;
    } else {
      summary.uncommonOrSuspicious++;
      flags.push('non_standard_format');
    }
    if (raw && !/[0-9]/.test(raw)) {
      summary.alphaOnlyModelLike++;
      flags.push('no_digits_model_like');
    }
    if (/0000/.test(norm)) {
      summary.manyZeros++;
      flags.push('contains_0000');
    }
    if (norm && normCounts.get(norm) > 1) {
      summary.duplicateNormalized++;
      flags.push('duplicate_normalized');
    }

    if (flags.length > 0 || row.legacy_raw_registration) {
      candidates.push({
        id: row.id,
        customerId: row.customer_id,
        customerName: row.customer_name,
        customerCode: row.customer_code,
        registrationNo: row.registration_no,
        legacyRawRegistration: row.legacy_raw_registration,
        carModel: row.car_model,
        carColor: row.car_color,
        verificationStatus: row.verification_status,
        flags,
      });
    }
  }

  return { summary, candidates };
}

module.exports = {
  normalizeReg,
  formatRegDisplay,
  isArtificialPlaceholder,
  validateRegistrationInput,
  calculateAuthoritativeSolarQuote,
  submitVehicleVerification,
  submitSolarVerification,
  reviewVerificationRequest,
  applySolarAmcAmendment,
  flagAssetForRecheck,
  getLegacyVehicleReconciliationReport,
  assertScopeForRow,
  VEHICLE_EXCEPTION_CODES,
};
