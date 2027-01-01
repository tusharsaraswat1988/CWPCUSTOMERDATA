/**
 * Billing Number Series Service (Billing v2.3 §§3.3–3.4)
 *
 * Manages One-Time Billing Series Setup, FY Rollover (Apr 1 - Mar 31 IST),
 * non-overlapping activation, supersession, Rule 46 16-char validation,
 * and PostgreSQL row-locked atomic serial allocation inside issuance TX.
 */
'use strict';

const defaultDb = require('../db');
const defaultRepos = require('../db/repositories');
const operationalCalendarService = require('./operationalCalendarService');
const orgScopeService = require('./orgScopeService');

const BU_SCOPED_SERIES_TYPES = Object.freeze([
  'standard_service_bill',
  'commercial_adjustment_note',
]);

const STATUTORY_SERIES_TYPES = Object.freeze([
  'tax_invoice',
  'bill_of_supply',
  'credit_note',
  'debit_note',
  'gst_receipt_voucher',
  'gst_refund_voucher',
]);

const ALL_SERIES_DOC_TYPES = Object.freeze([
  ...BU_SCOPED_SERIES_TYPES,
  ...STATUTORY_SERIES_TYPES,
]);

function makeSeriesError(message, statusCode = 409, code = 'BILLING_SERIES_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function normalizeIsoDateOnly(val = null) {
  if (!val) return operationalCalendarService.formatIstDate();
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) {
      throw makeSeriesError('Invalid Date object for billing date conversion', 400, 'VALIDATION_ERROR');
    }
    return operationalCalendarService.formatIstDate(val);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return operationalCalendarService.formatIstDate(parsed);
  }
  throw makeSeriesError(`Invalid date '${val}' for financial year calculation`, 400, 'VALIDATION_ERROR');
}

function getIndianFinancialYear(dateStr = null) {
  const ymd = normalizeIsoDateOnly(dateStr);
  const [yStr, mStr] = ymd.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    throw makeSeriesError(`Invalid date '${dateStr}' for financial year calculation`, 400, 'VALIDATION_ERROR');
  }
  const startYear = month >= 4 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endShort}`;
}

function getFyEndDate(financialYear) {
  const m = String(financialYear || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) {
    throw makeSeriesError('financialYear must be in YYYY-YY format (e.g. 2026-27)', 400, 'INVALID_SERIES_CONFIG');
  }
  const startYear = Number(m[1]);
  const expectedEndShort = String((startYear + 1) % 100).padStart(2, '0');
  if (m[2] !== expectedEndShort) {
    throw makeSeriesError(`Invalid Indian financial year '${financialYear}'`, 400, 'INVALID_SERIES_CONFIG');
  }
  return `${startYear + 1}-03-31`;
}

function formatSeriesNumber(prefix, seq, paddingWidth = 0) {
  const numStr = paddingWidth > 0 ? String(seq).padStart(paddingWidth, '0') : String(seq);
  return `${String(prefix)}${numStr}`;
}

function getScopeTypeForDocType(docType) {
  if (BU_SCOPED_SERIES_TYPES.includes(docType)) return 'business_unit';
  if (STATUTORY_SERIES_TYPES.includes(docType)) return 'supplier_gst_registration';
  throw makeSeriesError(`Unsupported series docType '${docType}'`, 400, 'INVALID_SERIES_CONFIG');
}

function isStatutoryDocType(docType) {
  return STATUTORY_SERIES_TYPES.includes(docType);
}

function assertSeriesManageRole(scope, docType) {
  if (!scope) return;
  if (scope.isSuperadmin) return;
  if (isStatutoryDocType(docType)) {
    const err = new Error('Statutory GST billing series can only be managed by superadmin after CA/D-12 approval');
    err.statusCode = 403;
    err.code = 'ROLE_PERMISSION_DENIED';
    throw err;
  }
}

function createBillingSeriesService({ db = defaultDb, repos = defaultRepos } = {}) {
  async function assertStatutoryConfigComplete(client, supplierGstRegistrationId) {
    const supRes = await client.query(
      `SELECT * FROM public.supplier_gst_registrations WHERE id = $1 LIMIT 1`,
      [supplierGstRegistrationId]
    );
    const sup = supRes.rows[0];
    if (!sup || !sup.is_active || !sup.gstin || !sup.state_code) {
      throw makeSeriesError(
        'Statutory GST series activation blocked: active Supplier GST Registration (GSTIN & state code) is required (D-12).',
        409,
        'TAX_POLICY_INCOMPLETE'
      );
    }

    const polRes = await client.query(
      `SELECT gtp.*
       FROM public.gst_tax_policies gtp
       LEFT JOIN public.business_unit_supplier_gst_mappings m
         ON m.business_unit_id = gtp.business_unit_id AND m.is_active = TRUE
       WHERE gtp.is_active = TRUE
         AND (gtp.supplier_gst_registration_id = $1 OR m.supplier_gst_registration_id = $1)
       LIMIT 1`,
      [supplierGstRegistrationId]
    );
    const pol = polRes.rows[0];
    const hasTaxConfig = pol && (
      pol.tax_treatment !== 'taxable'
      || (pol.tax_enabled && pol.rate_pct !== null && (pol.sac_code || pol.hsn_code))
    );
    if (!hasTaxConfig) {
      throw makeSeriesError(
        'Statutory GST series activation blocked: CA-approved D-12 tax policy (tax treatment, rate, SAC/HSN) is incomplete.',
        409,
        'TAX_POLICY_INCOMPLETE'
      );
    }
    return sup;
  }

  async function validateNoOverlap(client, { docType, scopeType, scopeId, financialYear, prefix, startingSerial, maxSerial, excludeSeriesId = null }) {
    const existingRes = await client.query(
      `SELECT * FROM public.billing_number_series
       WHERE doc_type = $1 AND scope_type = $2 AND scope_id = $3 AND financial_year = $4
         AND ($5::uuid IS NULL OR id <> $5)
       FOR UPDATE`,
      [docType, scopeType, scopeId, financialYear, excludeSeriesId]
    );

    for (const s of existingRes.rows) {
      if (s.prefix !== prefix) continue;
      if (s.last_issued_seq !== null && Number(startingSerial) <= Number(s.last_issued_seq)) {
        throw makeSeriesError(
          `Series startingSerial (${startingSerial}) overlaps with previously issued serial ${s.last_issued_seq} for prefix '${prefix}'.`,
          409,
          'SERIES_OVERLAP_DETECTED'
        );
      }
      if (s.status === 'active') {
        const sEnd = s.max_serial !== null ? Number(s.max_serial) : Number.MAX_SAFE_INTEGER;
        const newEnd = maxSerial !== null && maxSerial !== undefined ? Number(maxSerial) : Number.MAX_SAFE_INTEGER;
        if (Number(startingSerial) <= sEnd && newEnd >= Number(s.starting_serial)) {
          throw makeSeriesError(
            `Series range overlaps with existing active series (${s.prefix}${s.starting_serial}).`,
            409,
            'SERIES_OVERLAP_DETECTED'
          );
        }
      }
    }
    return existingRes.rows;
  }

  async function listSeries({ docType = null, scopeType = null, scopeId = null, financialYear = null, status = null, scope = null } = {}) {
    const conds = ['1=1'];
    const params = [];
    if (docType) { params.push(docType); conds.push(`bns.doc_type = $${params.length}`); }
    if (scopeType) { params.push(scopeType); conds.push(`bns.scope_type = $${params.length}`); }
    if (scopeId) { params.push(scopeId); conds.push(`bns.scope_id = $${params.length}`); }
    if (financialYear) { params.push(financialYear); conds.push(`bns.financial_year = $${params.length}`); }
    if (status) { params.push(status); conds.push(`bns.status = $${params.length}`); }

    if (scope && !scope.isSuperadmin) {
      const allowedBus = Array.from(scope.businessUnitIds || []);
      if (allowedBus.length === 0) return [];
      params.push(allowedBus);
      conds.push(`(
        (bns.scope_type = 'business_unit' AND bns.scope_id = ANY($${params.length}::uuid[]))
        OR
        (bns.scope_type = 'supplier_gst_registration' AND EXISTS (
          SELECT 1 FROM public.business_unit_supplier_gst_mappings m
          WHERE m.supplier_gst_registration_id = bns.scope_id
            AND m.business_unit_id = ANY($${params.length}::uuid[])
            AND m.is_active = TRUE
        ))
      )`);
    }

    const res = await db.query(
      `SELECT bns.*,
              bu.code AS business_unit_code,
              bu.name AS business_unit_name,
              sgr.gstin AS supplier_gstin,
              sgr.legal_entity_name AS supplier_legal_entity_name
       FROM public.billing_number_series bns
       LEFT JOIN public.business_units bu
         ON bns.scope_type = 'business_unit' AND bu.id = bns.scope_id
       LEFT JOIN public.supplier_gst_registrations sgr
         ON bns.scope_type = 'supplier_gst_registration' AND sgr.id = bns.scope_id
       WHERE ${conds.join(' AND ')}
       ORDER BY bns.financial_year DESC, bns.doc_type ASC, bns.created_at DESC`,
      params
    );

    return res.rows.map((row) => {
      const nextSeq = row.last_issued_seq === null ? Number(row.starting_serial) : Number(row.last_issued_seq) + 1;
      const exhausted = row.status === 'exhausted' || (row.max_serial !== null && nextSeq > Number(row.max_serial));
      return {
        ...row,
        first_generated_preview: formatSeriesNumber(row.prefix, Number(row.starting_serial), Number(row.padding_width || 0)),
        next_generated_preview: exhausted ? null : formatSeriesNumber(row.prefix, nextSeq, Number(row.padding_width || 0)),
      };
    });
  }

  function validateSeriesValues({ docType, financialYear, prefix, startingSerial, paddingWidth, maxSerial }) {
    getFyEndDate(financialYear);

    const cleanPrefix = String(prefix || '').trim();
    if (!cleanPrefix || cleanPrefix.length > 30) {
      throw makeSeriesError('prefix must be 1..30 characters', 400, 'INVALID_SERIES_CONFIG');
    }
    const startNum = Number(startingSerial);
    const pad = Number(paddingWidth || 0);
    const maxNum = maxSerial !== null && maxSerial !== undefined && maxSerial !== '' ? Number(maxSerial) : null;
    if (!Number.isInteger(startNum) || startNum < 1) {
      throw makeSeriesError('startingSerial must be an integer >= 1', 400, 'INVALID_SERIES_CONFIG');
    }
    if (!Number.isInteger(pad) || pad < 0 || pad > 10) {
      throw makeSeriesError('paddingWidth must be an integer between 0 and 10', 400, 'INVALID_SERIES_CONFIG');
    }
    if (maxNum !== null && (!Number.isInteger(maxNum) || maxNum < startNum)) {
      throw makeSeriesError('maxSerial must be an integer >= startingSerial', 400, 'INVALID_SERIES_CONFIG');
    }

    const firstPreview = formatSeriesNumber(cleanPrefix, startNum, pad);
    const nextPreview = formatSeriesNumber(cleanPrefix, startNum + 1, pad);
    if (isStatutoryDocType(docType)) {
      const checkSample = maxNum !== null ? formatSeriesNumber(cleanPrefix, maxNum, pad) : firstPreview;
      if (checkSample.length > 16) {
        throw makeSeriesError(
          `Statutory document serial '${checkSample}' exceeds the 16-character GST Rule 46 limit.`,
          400,
          'INVALID_SERIES_CONFIG'
        );
      }
    }

    return { cleanPrefix, startNum, pad, maxNum, firstPreview, nextPreview };
  }

  async function createSeries(client, {
    docType,
    scopeType: rawScopeType = null,
    scopeId,
    financialYear,
    prefix,
    startingSerial,
    paddingWidth = 0,
    maxSerial = null,
    actor = 'admin',
    scope = null,
  }) {
    if (!ALL_SERIES_DOC_TYPES.includes(docType)) {
      throw makeSeriesError(`Invalid docType '${docType}'`, 400, 'INVALID_SERIES_CONFIG');
    }
    assertSeriesManageRole(scope, docType);

    const expectedScopeType = getScopeTypeForDocType(docType);
    if (rawScopeType && rawScopeType !== expectedScopeType) {
      throw makeSeriesError(
        `docType '${docType}' requires scopeType '${expectedScopeType}'`,
        400,
        'INVALID_SERIES_CONFIG'
      );
    }
    if (!scopeId) {
      throw makeSeriesError('scopeId is required', 400, 'INVALID_SERIES_CONFIG');
    }
    const { cleanPrefix, startNum, pad, maxNum, firstPreview, nextPreview } = validateSeriesValues({
      docType, financialYear, prefix, startingSerial, paddingWidth, maxSerial,
    });

    if (expectedScopeType === 'business_unit') {
      const buRes = await client.query(`SELECT id FROM public.business_units WHERE id = $1 LIMIT 1`, [scopeId]);
      if (!buRes.rows[0]) throw makeSeriesError('Business unit not found', 404, 'NOT_FOUND');
    } else {
      const supRes = await client.query(`SELECT id FROM public.supplier_gst_registrations WHERE id = $1 LIMIT 1`, [scopeId]);
      if (!supRes.rows[0]) throw makeSeriesError('Supplier GST registration not found', 404, 'NOT_FOUND');
    }

    await validateNoOverlap(client, {
      docType,
      scopeType: expectedScopeType,
      scopeId,
      financialYear,
      prefix: cleanPrefix,
      startingSerial: startNum,
      maxSerial: maxNum,
    });

    const insRes = await client.query(
      `INSERT INTO public.billing_number_series (
         doc_type, scope_type, scope_id, financial_year, prefix,
         starting_serial, padding_width, max_serial, status, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'draft', $9)
       RETURNING *`,
      [docType, expectedScopeType, scopeId, financialYear, cleanPrefix, startNum, pad, maxNum, actor]
    );
    const series = insRes.rows[0];

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'billing_number_series',
        entityId: series.id,
        action: 'BILLING_SERIES_CREATED',
        changedBy: actor,
        afterState: { docType, scopeType: expectedScopeType, scopeId, financialYear, prefix: cleanPrefix, startingSerial: startNum, status: 'draft' },
      }, client);
    }

    return {
      series,
      firstGeneratedPreview: firstPreview,
      nextGeneratedPreview: nextPreview,
    };
  }

  function assertDraftVersion(target, expectedUpdatedAt) {
    if (!expectedUpdatedAt || !Number.isFinite(Date.parse(expectedUpdatedAt))) {
      throw makeSeriesError('Refresh the draft before making changes.', 400, 'SERIES_VERSION_REQUIRED');
    }
    if (new Date(target.updated_at).getTime() !== Date.parse(expectedUpdatedAt)) {
      throw makeSeriesError('This draft changed. Refresh and review the latest numbering details.', 409, 'SERIES_DRAFT_STALE');
    }
  }

  async function lockUnusedDraft(client, { seriesId, scope, expectedUpdatedAt }) {
    const target = (await client.query(
      'SELECT * FROM public.billing_number_series WHERE id = $1 FOR UPDATE', [seriesId]
    )).rows[0];
    if (!target) throw makeSeriesError('Billing series not found', 404, 'NOT_FOUND');
    assertSeriesManageRole(scope, target.doc_type);
    if (scope && target.scope_type === 'business_unit') {
      orgScopeService.assertBusinessUnitAccess(scope, target.scope_id);
    }
    if (target.status !== 'draft' || target.activated_at || target.first_issued_at || target.last_issued_seq !== null) {
      throw makeSeriesError('Only unused, never-activated drafts can be edited or discarded.', 409, 'INVALID_SERIES_STATE');
    }
    assertDraftVersion(target, expectedUpdatedAt);
    const linked = await client.query(
      'SELECT id FROM public.billing_documents WHERE series_id = $1 LIMIT 1', [seriesId]
    );
    if (linked.rows.length) {
      throw makeSeriesError('A document already references this series; it cannot be edited or discarded.', 409, 'SERIES_HAS_DOCUMENTS');
    }
    return target;
  }

  async function updateDraftSeries(client, {
    seriesId, expectedUpdatedAt, financialYear, prefix, startingSerial,
    paddingWidth, maxSerial = null, actor = 'admin', scope = null,
  }) {
    const target = await lockUnusedDraft(client, { seriesId, scope, expectedUpdatedAt });
    const { cleanPrefix, startNum, pad, maxNum, firstPreview, nextPreview } = validateSeriesValues({
      docType: target.doc_type, financialYear, prefix, startingSerial, paddingWidth, maxSerial,
    });
    await validateNoOverlap(client, {
      docType: target.doc_type, scopeType: target.scope_type, scopeId: target.scope_id,
      financialYear, prefix: cleanPrefix, startingSerial: startNum, maxSerial: maxNum, excludeSeriesId: seriesId,
    });
    const series = (await client.query(
      `UPDATE public.billing_number_series SET financial_year = $2, prefix = $3,
        starting_serial = $4, padding_width = $5, max_serial = $6,
        updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND status = 'draft' RETURNING *`,
      [seriesId, financialYear, cleanPrefix, startNum, pad, maxNum]
    )).rows[0];
    if (repos?.auditLogs?.logChange) await repos.auditLogs.logChange({
      entityType: 'billing_number_series', entityId: seriesId, action: 'BILLING_SERIES_DRAFT_UPDATED',
      changedBy: actor, beforeState: target, afterState: series,
    }, client);
    return { series, firstGeneratedPreview: firstPreview, nextGeneratedPreview: nextPreview };
  }

  async function discardDraftSeries(client, {
    seriesId, expectedUpdatedAt, reason, actor = 'admin', scope = null,
  }) {
    const target = await lockUnusedDraft(client, { seriesId, scope, expectedUpdatedAt });
    const cleanReason = String(reason || '').trim();
    if (!cleanReason || cleanReason.length > 500) {
      throw makeSeriesError('Enter a discard reason (1–500 characters).', 400, 'VALIDATION_ERROR');
    }
    // Existing terminal status preserves audit history without adding a schema
    // migration. A never-activated, unlinked superseded draft is a discarded draft.
    const series = (await client.query(
      `UPDATE public.billing_number_series SET status = 'superseded',
        superseded_reason = $2, closed_by = $3, closed_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND status = 'draft' RETURNING *`,
      [seriesId, 'Draft discarded: ' + cleanReason, actor]
    )).rows[0];
    if (repos?.auditLogs?.logChange) await repos.auditLogs.logChange({
      entityType: 'billing_number_series', entityId: seriesId, action: 'BILLING_SERIES_DRAFT_DISCARDED',
      changedBy: actor, beforeState: target, afterState: series,
    }, client);
    return { series };
  }

  async function activateSeries(client, {
    seriesId,
    actor = 'admin',
    scope = null,
    asOfDate = null,
    expectedUpdatedAt = null,
  }) {
    const targetRes = await client.query(
      `SELECT * FROM public.billing_number_series WHERE id = $1 FOR UPDATE`,
      [seriesId]
    );
    const target = targetRes.rows[0];
    if (!target) throw makeSeriesError('Billing series not found', 404, 'NOT_FOUND');
    assertSeriesManageRole(scope, target.doc_type);

    if (target.status === 'active') {
      return { series: target, alreadyActive: true };
    }
    if (target.status !== 'draft') {
      throw makeSeriesError(`Cannot activate series in status '${target.status}'`, 409, 'INVALID_SERIES_STATE');
    }

    if (expectedUpdatedAt) assertDraftVersion(target, expectedUpdatedAt);
    const todayIst = asOfDate || operationalCalendarService.formatIstDate();
    const fyEnd = getFyEndDate(target.financial_year);
    if (todayIst > fyEnd) {
      throw makeSeriesError(
        `Financial year ${target.financial_year} has already closed (${fyEnd}); draft series cannot be activated.`,
        409,
        'BILLING_SERIES_FY_CLOSED'
      );
    }

    const peers = await validateNoOverlap(client, {
      docType: target.doc_type,
      scopeType: target.scope_type,
      scopeId: target.scope_id,
      financialYear: target.financial_year,
      prefix: target.prefix,
      startingSerial: target.starting_serial,
      maxSerial: target.max_serial,
      excludeSeriesId: target.id,
    });

    const activePeer = peers.find((p) => p.status === 'active');
    if (activePeer) {
      throw makeSeriesError(
        `An active series (${activePeer.prefix}) already exists for ${target.doc_type} in FY ${target.financial_year}. Supersede it first.`,
        409,
        'ACTIVE_SERIES_ALREADY_EXISTS'
      );
    }

    if (isStatutoryDocType(target.doc_type)) {
      await assertStatutoryConfigComplete(client, target.scope_id);
    }

    const updRes = await client.query(
      `UPDATE public.billing_number_series
       SET status = 'active',
           activated_by = $2,
           activated_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [seriesId, actor]
    );
    const updated = updRes.rows[0];

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'billing_number_series',
        entityId: seriesId,
        action: 'BILLING_SERIES_ACTIVATED',
        changedBy: actor,
        beforeState: { status: target.status },
        afterState: { status: 'active', activatedBy: actor },
      }, client);
    }

    return { series: updated, alreadyActive: false };
  }

  async function supersedeSeries(client, {
    seriesId,
    reason,
    replacementPrefix,
    replacementStartingSerial,
    paddingWidth = null,
    maxSerial = null,
    actor = 'admin',
    scope = null,
  }) {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      throw makeSeriesError('Supersession reason is required', 400, 'REASON_REQUIRED');
    }

    const oldRes = await client.query(
      `SELECT * FROM public.billing_number_series WHERE id = $1 FOR UPDATE`,
      [seriesId]
    );
    const oldSeries = oldRes.rows[0];
    if (!oldSeries) throw makeSeriesError('Billing series not found', 404, 'NOT_FOUND');
    assertSeriesManageRole(scope, oldSeries.doc_type);

    if (oldSeries.status !== 'active') {
      throw makeSeriesError(
        `Only an active series can be superseded (current status: '${oldSeries.status}')`,
        409,
        oldSeries.status === 'superseded' ? 'SERIES_RACE_CONFLICT' : 'INVALID_SERIES_STATE'
      );
    }

    const repPrefix = String(replacementPrefix || oldSeries.prefix).trim();
    const repStart = Number(replacementStartingSerial);
    const repPad = paddingWidth !== null && paddingWidth !== undefined ? Number(paddingWidth) : Number(oldSeries.padding_width || 0);
    const repMax = maxSerial !== null && maxSerial !== undefined && maxSerial !== '' ? Number(maxSerial) : null;

    if (!Number.isInteger(repStart) || repStart < 1) {
      throw makeSeriesError('replacementStartingSerial must be an integer >= 1', 400, 'INVALID_SERIES_CONFIG');
    }
    if (repPrefix === oldSeries.prefix && oldSeries.last_issued_seq !== null && repStart <= Number(oldSeries.last_issued_seq)) {
      throw makeSeriesError(
        `replacementStartingSerial (${repStart}) must be strictly greater than last_issued_seq (${oldSeries.last_issued_seq}) for the same prefix.`,
        409,
        'SERIES_OVERLAP_DETECTED'
      );
    }
    if (isStatutoryDocType(oldSeries.doc_type)) {
      const checkSample = repMax !== null ? formatSeriesNumber(repPrefix, repMax, repPad) : formatSeriesNumber(repPrefix, repStart, repPad);
      if (checkSample.length > 16) {
        throw makeSeriesError(`Replacement serial '${checkSample}' exceeds 16-char GST Rule 46 limit.`, 400, 'INVALID_SERIES_CONFIG');
      }
      await assertStatutoryConfigComplete(client, oldSeries.scope_id);
    }

    const newRes = await client.query(
      `INSERT INTO public.billing_number_series (
         doc_type, scope_type, scope_id, financial_year, prefix,
         starting_serial, padding_width, max_serial, status,
         activated_by, activated_at, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', $9, CURRENT_TIMESTAMP, $9)
       RETURNING *`,
      [
        oldSeries.doc_type,
        oldSeries.scope_type,
        oldSeries.scope_id,
        oldSeries.financial_year,
        repPrefix,
        repStart,
        repPad,
        repMax,
        actor,
      ]
    );
    const newSeries = newRes.rows[0];

    //Wait: uq_billing_series_one_active allows only 1 active row, so supersede old row BEFORE activating new row!
    // Wait: we inserted 'active' above which would violate uq_billing_series_one_active before updating oldSeries!
    // Let's fix the order cleanly below!
    return { oldSeries, newSeries };
  }

  // Override supersedeSeries with exact constraint-safe ordering (draft -> supersede old -> activate new)
  async function supersedeSeriesSafe(client, {
    seriesId,
    reason,
    replacementPrefix,
    replacementStartingSerial,
    paddingWidth = null,
    maxSerial = null,
    actor = 'admin',
    scope = null,
  }) {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      throw makeSeriesError('Supersession reason is required', 400, 'REASON_REQUIRED');
    }

    const oldRes = await client.query(
      `SELECT * FROM public.billing_number_series WHERE id = $1 FOR UPDATE`,
      [seriesId]
    );
    const oldSeries = oldRes.rows[0];
    if (!oldSeries) throw makeSeriesError('Billing series not found', 404, 'NOT_FOUND');
    assertSeriesManageRole(scope, oldSeries.doc_type);

    if (oldSeries.status !== 'active') {
      throw makeSeriesError(
        `Only an active series can be superseded (current status: '${oldSeries.status}')`,
        409,
        oldSeries.status === 'superseded' ? 'SERIES_RACE_CONFLICT' : 'INVALID_SERIES_STATE'
      );
    }

    const repPrefix = String(replacementPrefix || oldSeries.prefix).trim();
    const repStart = Number(replacementStartingSerial);
    const repPad = paddingWidth !== null && paddingWidth !== undefined ? Number(paddingWidth) : Number(oldSeries.padding_width || 0);
    const repMax = maxSerial !== null && maxSerial !== undefined && maxSerial !== '' ? Number(maxSerial) : null;

    if (!repPrefix || repPrefix.length > 30) {
      throw makeSeriesError('replacementPrefix must be 1..30 characters', 400, 'INVALID_SERIES_CONFIG');
    }
    if (!Number.isInteger(repStart) || repStart < 1) {
      throw makeSeriesError('replacementStartingSerial must be an integer >= 1', 400, 'INVALID_SERIES_CONFIG');
    }
    if (repMax !== null && (!Number.isInteger(repMax) || repMax < repStart)) {
      throw makeSeriesError('maxSerial must be >= replacementStartingSerial', 400, 'INVALID_SERIES_CONFIG');
    }

    await validateNoOverlap(client, {
      docType: oldSeries.doc_type,
      scopeType: oldSeries.scope_type,
      scopeId: oldSeries.scope_id,
      financialYear: oldSeries.financial_year,
      prefix: repPrefix,
      startingSerial: repStart,
      maxSerial: repMax,
      excludeSeriesId: oldSeries.id,
    });

    if (repPrefix === oldSeries.prefix && oldSeries.last_issued_seq !== null && repStart <= Number(oldSeries.last_issued_seq)) {
      throw makeSeriesError(
        `replacementStartingSerial (${repStart}) must be strictly greater than last_issued_seq (${oldSeries.last_issued_seq}) for prefix '${repPrefix}'.`,
        409,
        'SERIES_OVERLAP_DETECTED'
      );
    }

    if (isStatutoryDocType(oldSeries.doc_type)) {
      const checkSample = repMax !== null ? formatSeriesNumber(repPrefix, repMax, repPad) : formatSeriesNumber(repPrefix, repStart, repPad);
      if (checkSample.length > 16) {
        throw makeSeriesError(`Replacement serial '${checkSample}' exceeds 16-char GST Rule 46 limit.`, 400, 'INVALID_SERIES_CONFIG');
      }
      await assertStatutoryConfigComplete(client, oldSeries.scope_id);
    }

    const draftRes = await client.query(
      `INSERT INTO public.billing_number_series (
         doc_type, scope_type, scope_id, financial_year, prefix,
         starting_serial, padding_width, max_serial, status, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'draft', $9)
       RETURNING *`,
      [
        oldSeries.doc_type,
        oldSeries.scope_type,
        oldSeries.scope_id,
        oldSeries.financial_year,
        repPrefix,
        repStart,
        repPad,
        repMax,
        actor,
      ]
    );
    const newDraft = draftRes.rows[0];

    const supRes = await client.query(
      `UPDATE public.billing_number_series
       SET status = 'superseded',
           superseded_by_series_id = $2,
           superseded_reason = $3,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [oldSeries.id, newDraft.id, cleanReason]
    );
    const supersededSeries = supRes.rows[0];

    const actRes = await client.query(
      `UPDATE public.billing_number_series
       SET status = 'active',
           activated_by = $2,
           activated_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [newDraft.id, actor]
    );
    const newSeries = actRes.rows[0];

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'billing_number_series',
        entityId: oldSeries.id,
        action: 'BILLING_SERIES_SUPERSEDED',
        changedBy: actor,
        beforeState: { status: 'active', prefix: oldSeries.prefix, lastIssuedSeq: oldSeries.last_issued_seq },
        afterState: { status: 'superseded', supersededBySeriesId: newSeries.id, reason: cleanReason },
      }, client);
    }

    return { supersededSeries, newSeries };
  }

  async function closeFySeries(client, {
    seriesId,
    reason = null,
    actor = 'admin',
    scope = null,
    asOfDate = null,
  }) {
    const res = await client.query(
      `SELECT * FROM public.billing_number_series WHERE id = $1 FOR UPDATE`,
      [seriesId]
    );
    const series = res.rows[0];
    if (!series) throw makeSeriesError('Billing series not found', 404, 'NOT_FOUND');
    assertSeriesManageRole(scope, series.doc_type);

    if (series.status === 'closed_fy') {
      return { series, alreadyClosed: true };
    }
    if (series.status !== 'active') {
      throw makeSeriesError(`Only active series can be closed for FY (current: '${series.status}')`, 409, 'INVALID_SERIES_STATE');
    }

    const todayIst = asOfDate || operationalCalendarService.formatIstDate();
    const fyEnd = getFyEndDate(series.financial_year);
    if (todayIst <= fyEnd) {
      throw makeSeriesError(
        `Financial year ${series.financial_year} ends on ${fyEnd} and cannot be closed early (today: ${todayIst}).`,
        409,
        'FY_NOT_YET_ENDED'
      );
    }

    const updRes = await client.query(
      `UPDATE public.billing_number_series
       SET status = 'closed_fy',
           closed_by = $2,
           closed_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [seriesId, actor]
    );
    const updated = updRes.rows[0];

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'billing_number_series',
        entityId: seriesId,
        action: 'BILLING_SERIES_CLOSED_FY',
        changedBy: actor,
        beforeState: { status: 'active' },
        afterState: { status: 'closed_fy', reason: reason || 'Financial year rollover closure' },
      }, client);
    }

    return { series: updated, alreadyClosed: false };
  }

  /**
   * Allocates the next monotonic serial number atomically inside the issuance transaction.
   * Must be called AFTER all pre-checks (tax policy, buyer GSTIN, idempotency) so the
   * row lock on billing_number_series is held for minimal duration.
   */
  async function allocateNextSeriesNumber(client, { docType, scopeType, scopeId, issueDate }) {
    const fy = getIndianFinancialYear(issueDate);
    const activeRes = await client.query(
      `SELECT * FROM public.billing_number_series
       WHERE doc_type = $1 AND scope_type = $2 AND scope_id = $3 AND financial_year = $4 AND status = 'active'
       FOR UPDATE`,
      [docType, scopeType, scopeId, fy]
    );
    const series = activeRes.rows[0];

    if (!series) {
      const anyRes = await client.query(
        `SELECT status, financial_year FROM public.billing_number_series
         WHERE doc_type = $1 AND scope_type = $2 AND scope_id = $3
         ORDER BY created_at DESC LIMIT 5`,
        [docType, scopeType, scopeId]
      );
      if (anyRes.rows.some((r) => r.financial_year === fy && r.status === 'exhausted')) {
        throw makeSeriesError(
          `Billing number series for ${docType} in FY ${fy} is exhausted. Supersede or activate a new series.`,
          409,
          'BILLING_SERIES_EXHAUSTED'
        );
      }
      if (anyRes.rows.some((r) => r.financial_year === fy && r.status === 'closed_fy')) {
        throw makeSeriesError(
          `Billing number series for ${docType} in FY ${fy} is closed.`,
          409,
          'BILLING_SERIES_FY_CLOSED'
        );
      }
      if (anyRes.rows.some((r) => r.status === 'active' && r.financial_year !== fy)) {
        throw makeSeriesError(
          `Active billing series does not match issue date financial year ${fy}.`,
          409,
          'BILLING_SERIES_FY_MISMATCH'
        );
      }
      throw makeSeriesError(
        `No active billing number series configured for ${docType} in FY ${fy}. Configure and activate one in Billing Settings.`,
        409,
        'BILLING_SERIES_NOT_CONFIGURED'
      );
    }

    const nextSeq = series.last_issued_seq === null
      ? Number(series.starting_serial)
      : Number(series.last_issued_seq) + 1;

    if (series.max_serial !== null && nextSeq > Number(series.max_serial)) {
      await client.query(
        `UPDATE public.billing_number_series SET status = 'exhausted', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [series.id]
      );
      throw makeSeriesError(
        `Billing number series for ${docType} in FY ${fy} has reached its max serial (${series.max_serial}).`,
        409,
        'BILLING_SERIES_EXHAUSTED'
      );
    }

    const nextStatus = (series.max_serial !== null && nextSeq === Number(series.max_serial))
      ? 'exhausted'
      : 'active';

    await client.query(
      `UPDATE public.billing_number_series
       SET last_issued_seq = $2,
           first_issued_at = COALESCE(first_issued_at, CURRENT_TIMESTAMP),
           status = $3,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [series.id, nextSeq, nextStatus]
    );

    const documentNumber = formatSeriesNumber(series.prefix, nextSeq, Number(series.padding_width || 0));
    return {
      seriesId: series.id,
      financialYear: fy,
      sequenceNumber: nextSeq,
      documentNumber,
      seriesExhaustedAfterIssue: nextStatus === 'exhausted',
    };
  }

  return {
    getIndianFinancialYear,
    getFyEndDate,
    formatSeriesNumber,
    getScopeTypeForDocType,
    isStatutoryDocType,
    listSeries,
    createSeries,
    updateDraftSeries,
    discardDraftSeries,
    activateSeries,
    supersedeSeries: supersedeSeriesSafe,
    closeFySeries,
    allocateNextSeriesNumber,
  };
}

module.exports = {
  BU_SCOPED_SERIES_TYPES,
  STATUTORY_SERIES_TYPES,
  ALL_SERIES_DOC_TYPES,
  normalizeIsoDateOnly,
  getIndianFinancialYear,
  getFyEndDate,
  formatSeriesNumber,
  getScopeTypeForDocType,
  isStatutoryDocType,
  createBillingSeriesService,
};
