/**
 * Billing v2.3 Sub-Router (/api/v1/finance/*)
 *
 * Handles:
 * - Central Document Register (/documents, /documents/:id, /documents/preview, /documents/:id/*)
 * - Server-controlled HTML/PDF rendering (/documents/:id/render, /my/documents/:id/render)
 * - Customer Credit Pools & Events (/customer-credits, /customer-credits/:id/*)
 * - Split Refund Workflow (/refunds, /refunds/:id/approve, /refunds/:id/execute, /refunds/:id/reverse)
 * - One-Time Billing Series Setup & FY Rollover (/series, /series/:id/*)
 * - Canonical Branding Settings (/branding-settings)
 * - Supplier GST Registrations (/supplier-registrations, /supplier-registrations/:id)
 * - Receiving Accounts Report (/reports/receiving-accounts)
 * - Payment Reversal & Correction (/payments/:id/reverse)
 */
'use strict';

const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const adminStepUpService = require('../../services/adminStepUpService');
const operationalCalendarService = require('../../services/operationalCalendarService');
const { createBillingSeriesService, normalizeIsoDateOnly, isStatutoryDocType } = require('../../services/billingSeriesService');
const { createBillingEngineService } = require('../../services/billingEngineService');
const { createCreditAndRefundService } = require('../../services/creditAndRefundService');
const { createCommunicationEngineService } = require('../../services/communications/communicationEngineService');
const { renderDocumentHtml, renderDocumentPdfBuffer } = require('../../services/documentRenderService');
const { validateGstinFormat, GST_STATE_CODES } = require('../../services/gstinLookupService');
const { requireIdempotencyKey, runWithDbIdempotency } = require('../../services/idempotencyPgHelper');

function enrichDocumentDerivedFields(doc, todayIst) {
  if (!doc) return doc;
  const out = Number(doc.outstanding_balance || 0);
  const dueStr = doc.due_date ? normalizeIsoDateOnly(doc.due_date) : null;
  let derivedStatus = doc.settlement_status || 'unpaid';
  if (doc.document_status === 'cancelled') {
    derivedStatus = 'cancelled';
  } else if (doc.document_status === 'void_draft') {
    derivedStatus = 'void_draft';
  } else if (doc.document_status === 'draft') {
    derivedStatus = 'draft';
  } else if (
    doc.document_status === 'issued'
    && ['unpaid', 'partially_paid'].includes(doc.settlement_status)
    && out > 0
    && dueStr
    && dueStr < todayIst
  ) {
    derivedStatus = 'overdue';
  }
  return {
    ...doc,
    derived_status: derivedStatus,
  };
}

function assertDocScopeAccess(scope, doc) {
  if (!doc || scope.isSuperadmin) return;
  if (doc.business_unit_id) {
    orgScopeService.assertBusinessUnitAccess(scope, doc.business_unit_id);
  } else if (scope.businessUnitIds && scope.businessUnitIds.size > 0) {
    const err = new Error('Forbidden: Document is outside assigned business unit scope');
    err.statusCode = 403;
    err.code = 'SCOPE_FORBIDDEN';
    throw err;
  }
  if (scope.role === 'city_manager') {
    if (!doc.city_id || !scope.cityIds.has(String(doc.city_id))) {
      const err = new Error('Forbidden: Document is outside assigned city scope');
      err.statusCode = 403;
      err.code = 'SCOPE_FORBIDDEN';
      throw err;
    }
  }
}

async function handleBillingV23Route({ method, subPath, query, req, res, authContext, scope, actorName, db, deps = {} }) {
  const repos = deps.repos || require('../../db/repositories');
  const seriesSvc = deps.billingSeriesService || createBillingSeriesService({ db, repos });
  const engineSvc = deps.billingEngineService || createBillingEngineService({ db, repos, seriesService: seriesSvc });
  const crSvc = deps.creditAndRefundService || createCreditAndRefundService({ db, repos });
  const todayIst = operationalCalendarService.formatIstDate();

  // -----------------------------------------------------------------------
  // 1. Customer Self-Scoped Document Render: GET /api/v1/finance/my/documents/:id/render
  // -----------------------------------------------------------------------
  const myRenderMatch = subPath.match(/^\/my\/documents\/([^/]+)\/render$/);
  if (method === 'GET' && myRenderMatch) {
    orgScopeService.assertPermission(scope, 'portal.self.read');
    const docId = decodeURIComponent(myRenderMatch[1]);
    const docRes = await db.query(
      `SELECT bd.*, c.name AS customer_name, c.phone AS customer_phone
       FROM public.billing_documents bd
       JOIN public.customers c ON c.id = bd.customer_id
       WHERE bd.id = $1 LIMIT 1`,
      [docId]
    );
    const doc = docRes.rows[0];
    if (!doc) return sendError(res, 'Document not found', 404, 'DOCUMENT_NOT_FOUND');
    if (!scope.customerId || String(doc.customer_id) !== String(scope.customerId)) {
      return sendError(res, 'Forbidden: Cannot access another customer document', 403, 'SCOPE_FORBIDDEN');
    }
    if (query && query.get('expiresAt')) {
      const exp = new Date(query.get('expiresAt')).getTime();
      if (Number.isFinite(exp) && Date.now() > exp) {
        return sendError(res, 'Download link has expired', 410, 'DOWNLOAD_LINK_EXPIRED');
      }
    }

    const format = String((query && query.get('format')) || 'html').toLowerCase() === 'pdf' ? 'pdf' : 'html';
    const paper = String((query && query.get('paper')) || doc.paper_size_default || 'A4').toUpperCase() === 'A5' ? 'A5' : 'A4';

    const [linesRes, allocRes, parentRes] = await Promise.all([
      db.query(`SELECT * FROM public.invoice_lines WHERE invoice_id = $1 ORDER BY line_order ASC`, [doc.id]),
      db.query(
        `SELECT pa.*, p.receipt_number, p.payment_date
         FROM public.payment_allocations pa
         JOIN public.payments p ON p.id = pa.payment_id
         WHERE pa.invoice_id = $1
         ORDER BY pa.allocated_at ASC`,
        [doc.id]
      ),
      doc.parent_document_id
        ? db.query(`SELECT id, document_number, issue_date, total_amount FROM public.billing_documents WHERE id = $1 LIMIT 1`, [doc.parent_document_id])
        : Promise.resolve({ rows: [] }),
    ]);

    // Strictly strip internal_notes before rendering
    const sanitizedDoc = { ...doc, internal_notes: null };

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'billing_document',
        entityId: doc.id,
        action: format === 'pdf' ? 'DOCUMENT_DOWNLOADED' : 'DOCUMENT_RENDERED',
        changedBy: actorName,
        afterState: { format, paper, customerSelfAccess: true },
      }).catch(() => null);
    }

    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Pragma', 'no-cache');

    if (format === 'pdf') {
      const pdfBuf = await renderDocumentPdfBuffer({
        document: enrichDocumentDerivedFields(sanitizedDoc, todayIst),
        lines: linesRes.rows,
        allocations: allocRes.rows,
        parentDocument: parentRes.rows[0] || null,
        paper,
      });
      const safeName = String(doc.document_number || doc.id).replace(/[^a-zA-Z0-9_-]/g, '_');
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${safeName}.pdf"`,
        'Cache-Control': 'no-store, private',
        'Pragma': 'no-cache',
      });
      res.end(pdfBuf);
      return true;
    }

    const html = renderDocumentHtml({
      document: enrichDocumentDerivedFields(sanitizedDoc, todayIst),
      lines: linesRes.rows,
      allocations: allocRes.rows,
      parentDocument: parentRes.rows[0] || null,
      paper,
    });
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, private',
      'Pragma': 'no-cache',
    });
    res.end(html);
    return true;
  }

  // All remaining routes require admin actor
  if (authContext.actorType !== 'admin' && scope.role === 'customer') {
    return sendError(res, 'Forbidden: Admin access required', 403, 'ROLE_PERMISSION_DENIED');
  }

  // -----------------------------------------------------------------------
  // 2. Receiving Accounts Report: GET /api/v1/finance/reports/receiving-accounts
  // -----------------------------------------------------------------------
  if (method === 'GET' && subPath === '/policies/discount') {
    if (!scope.isSuperadmin) {
      try {
        orgScopeService.assertPermission(scope, 'finance.ar.view');
      } catch (_) {
        orgScopeService.assertPermission(scope, 'finance.discount.approve');
      }
    }
    const buId = query && query.get('businessUnitId') && query.get('businessUnitId') !== 'all'
      ? query.get('businessUnitId')
      : null;
    if (buId) orgScopeService.assertBusinessUnitAccess(scope, buId);
    const params = [];
    let where = `WHERE policy_key = 'discount_policy'`;
    if (buId) {
      params.push(buId);
      where += ` AND (business_unit_id = $1 OR business_unit_id IS NULL)`;
    }
    const polRes = await db.query(
      `SELECT id, business_unit_id, policy_key, is_configured, policy_json, approved_by, approved_at, updated_at
       FROM public.billing_policy_configs
       ${where}
       ORDER BY (business_unit_id IS NOT NULL) DESC, updated_at DESC`,
      params
    );
    return sendSuccess(res, { policies: polRes.rows });
  }

  if (method === 'PUT' && subPath === '/policies/discount') {
    orgScopeService.assertPermission(scope, 'finance.gst.policy.manage');
    const body = await readJsonBody(req);
    const buId = body.businessUnitId && body.businessUnitId !== 'all' ? String(body.businessUnitId).trim() : null;
    const rawCaps = body.roleCapsPct && typeof body.roleCapsPct === 'object' ? body.roleCapsPct : {};
    const sanitizedCaps = {};
    for (const role of ['superadmin', 'finance_admin', 'business_unit_admin', 'city_manager', 'supervisor']) {
      if (rawCaps[role] !== undefined && rawCaps[role] !== '') {
        const v = Number(rawCaps[role]);
        if (!Number.isFinite(v) || v < 0 || v > 100) {
          return sendError(res, `Invalid cap percentage for role '${role}' (must be 0-100)`, 400, 'VALIDATION_ERROR');
        }
        sanitizedCaps[role] = Number(v.toFixed(2));
      }
    }
    const rawFixedCaps = body.roleCapsFixed && typeof body.roleCapsFixed === 'object' ? body.roleCapsFixed : {};
    const sanitizedFixedCaps = {};
    for (const role of ['superadmin', 'finance_admin', 'business_unit_admin', 'city_manager', 'supervisor']) {
      if (rawFixedCaps[role] !== undefined && rawFixedCaps[role] !== '') {
        const v = Number(rawFixedCaps[role]);
        if (!Number.isFinite(v) || v < 0) {
          return sendError(res, `Invalid fixed cap amount for role '${role}'`, 400, 'VALIDATION_ERROR');
        }
        sanitizedFixedCaps[role] = Number(v.toFixed(2));
      }
    }
    const policyJson = { roleCapsPct: sanitizedCaps, roleCapsFixed: sanitizedFixedCaps };
    const isConfigured = body.isConfigured !== false;
    const existing = await db.query(
      `SELECT id FROM public.billing_policy_configs
       WHERE policy_key = 'discount_policy' AND COALESCE(business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE($1::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
       LIMIT 1`,
      [buId]
    );
    let saved;
    if (existing.rows[0]) {
      saved = (await db.query(
        `UPDATE public.billing_policy_configs
         SET is_configured = $2, policy_json = $3::jsonb, approved_by = $4, approved_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [existing.rows[0].id, isConfigured, JSON.stringify(policyJson), actorName]
      )).rows[0];
    } else {
      saved = (await db.query(
        `INSERT INTO public.billing_policy_configs (
           business_unit_id, policy_key, is_configured, policy_json, approved_by, approved_at
         ) VALUES ($1, 'discount_policy', $2, $3::jsonb, $4, CURRENT_TIMESTAMP)
         RETURNING *`,
        [buId, isConfigured, JSON.stringify(policyJson), actorName]
      )).rows[0];
    }
    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'billing_policy_config',
        entityId: saved.id,
        action: 'DISCOUNT_POLICY_UPDATED',
        changedBy: actorName,
        afterState: { businessUnitId: buId, isConfigured, policyJson },
      }).catch(() => null);
    }
    return sendSuccess(res, { policy: saved });
  }

  if (method === 'GET' && subPath === '/reports/receiving-accounts') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const buId = query && query.get('businessUnitId') && query.get('businessUnitId') !== 'all'
      ? query.get('businessUnitId')
      : null;
    if (buId) orgScopeService.assertBusinessUnitAccess(scope, buId);

    const includeInactive = !query || query.get('includeInactiveAccounts') !== 'false';
    const fromDate = query && query.get('fromDate') ? query.get('fromDate') : null;
    const toDate = query && query.get('toDate') ? query.get('toDate') : null;

    const raConds = [];
    const raParams = [];
    if (buId) {
      raParams.push(buId);
      raConds.push(`ra.business_unit_id = $${raParams.length}`);
    } else if (!scope.isSuperadmin && scope.businessUnitIds?.size > 0) {
      raParams.push(Array.from(scope.businessUnitIds));
      raConds.push(`ra.business_unit_id = ANY($${raParams.length}::uuid[])`);
    }
    if (!includeInactive) raConds.push(`ra.is_active = TRUE`);
    const raWhere = raConds.length ? `WHERE ${raConds.join(' AND ')}` : '';

    const payConds = [];
    if (fromDate) {
      raParams.push(fromDate);
      payConds.push(`vpe.effective_payment_date >= $${raParams.length}::date`);
    }
    if (toDate) {
      raParams.push(toDate);
      payConds.push(`vpe.effective_payment_date <= $${raParams.length}::date`);
    }
    const payFilter = payConds.length ? `AND ${payConds.join(' AND ')}` : '';

    const canViewSensitiveDetails = Boolean(scope.isSuperadmin || scope.role === 'finance_admin');

    const r = await db.query(
      `SELECT ra.id AS receiving_account_id,
              ra.business_unit_id,
              bu.name AS business_unit_name,
              bu.code AS business_unit_code,
              ra.name,
              ra.account_type,
              ra.account_identifier,
              ra.ifsc_code,
              ra.upi_id,
              ra.is_default,
              ra.is_active,
              ra.created_at,
              ra.updated_at,
              COALESCE(SUM(CASE WHEN vpe.verification_status = 'confirmed' THEN vpe.amount ELSE 0 END), 0)::numeric(12,2) AS confirmed_total,
              COALESCE(SUM(CASE WHEN vpe.verification_status = 'pending_verification' THEN vpe.amount ELSE 0 END), 0)::numeric(12,2) AS pending_total,
              COALESCE(SUM(CASE WHEN vpe.verification_status = 'reversed' THEN vpe.amount ELSE 0 END), 0)::numeric(12,2) AS reversed_total,
              COUNT(vpe.id)::int AS transaction_count
       FROM public.receiving_accounts ra
       LEFT JOIN public.business_units bu
         ON bu.id = ra.business_unit_id
       LEFT JOIN public.v_payments_effective vpe
         ON vpe.effective_receiving_account_id = ra.id ${payFilter}
       ${raWhere}
       GROUP BY ra.id, ra.business_unit_id, bu.name, bu.code, ra.name, ra.account_type,
                ra.account_identifier, ra.ifsc_code, ra.upi_id, ra.is_default, ra.is_active,
                ra.created_at, ra.updated_at
       ORDER BY bu.name ASC NULLS LAST, ra.is_active DESC, ra.is_default DESC, ra.account_type ASC, ra.name ASC`,
      raParams
    );

    return sendSuccess(res, {
      accounts: r.rows.map((row) => ({
        receivingAccountId: row.receiving_account_id,
        businessUnitId: row.business_unit_id,
        businessUnitName: row.business_unit_name || null,
        businessUnitCode: row.business_unit_code || null,
        name: row.name,
        accountType: row.account_type,
        accountIdentifier: canViewSensitiveDetails ? (row.account_identifier || null) : null,
        ifscCode: canViewSensitiveDetails ? (row.ifsc_code || null) : null,
        upiId: canViewSensitiveDetails ? (row.upi_id || null) : null,
        isDefault: Boolean(row.is_default),
        isActive: Boolean(row.is_active),
        createdAt: row.created_at || null,
        updatedAt: row.updated_at || null,
        confirmedTotal: Number(row.confirmed_total || 0),
        pendingTotal: Number(row.pending_total || 0),
        reversedTotal: Number(row.reversed_total || 0),
        transactionCount: Number(row.transaction_count || 0),
      })),
    });
  }

  // -----------------------------------------------------------------------
  // 3. Payment Reversal & Correction: POST /api/v1/finance/payments/:id/reverse
  // -----------------------------------------------------------------------
  const payReverseMatch = subPath.match(/^\/payments\/([^/]+)\/reverse$/);
  if (method === 'POST' && payReverseMatch) {
    orgScopeService.assertPermission(scope, 'finance.payment.reverse');
    const paymentId = decodeURIComponent(payReverseMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const pLookup = await db.query(`SELECT id, business_unit_id FROM public.payments WHERE id = $1 LIMIT 1`, [paymentId]);
    if (!pLookup.rows[0]) return sendError(res, 'Payment not found', 404, 'NOT_FOUND');
    orgScopeService.assertBusinessUnitAccess(scope, pLookup.rows[0].business_unit_id);

    const revPayStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'finance.payment.reverse', targetResourceId: paymentId, payload: body,
    });
    if (!revPayStep.ok) {
      return sendError(res, revPayStep.error, revPayStep.statusCode || 403, revPayStep.code || 'STEP_UP_REQUIRED', revPayStep.policy);
    }

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'reverse_payment',
        scopeId: paymentId,
        idempotencyKey,
        payload: { paymentId, ...body },
        statusCode: 200,
        handler: () => crSvc.reverseOrCorrectPayment(client, {
          paymentId,
          eventType: body.eventType,
          effectiveReceivingAccountId: body.effectiveReceivingAccountId || null,
          effectivePaymentDate: body.effectivePaymentDate || null,
          reason: body.reason,
          idempotencyKey,
          actor: actorName,
        }),
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  // -----------------------------------------------------------------------
  // 4. Document Register & Preview: /documents, /documents/preview
  // -----------------------------------------------------------------------
  if (method === 'POST' && subPath === '/documents/preview') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const buId = body.businessUnitId;
    if (!buId) return sendError(res, 'businessUnitId is required', 400, 'VALIDATION_ERROR');
    orgScopeService.assertBusinessUnitAccess(scope, buId);

    const result = await db.withTransaction((client) =>
      engineSvc.previewDocument(client, {
        docType: body.docType || 'standard_service_bill',
        businessUnitId: buId,
        customerId: body.customerId,
        customerGstRegistrationId: body.customerGstRegistrationId || null,
        serviceCode: body.serviceCode || null,
        bookingId: body.bookingId || null,
        contractId: body.contractId || null,
        paymentId: body.paymentId || null,
        refundRequestId: body.refundRequestId || null,
        parentDocumentId: body.parentDocumentId || null,
        issueDate: body.issueDate || null,
        overallDiscount: body.overallDiscount || null,
        lines: body.lines || [],
      })
    );
    return sendSuccess(res, result);
  }

  if (method === 'GET' && subPath === '/documents') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const conds = ['1=1'];
    const params = [];

    const buId = query && query.get('businessUnitId') && query.get('businessUnitId') !== 'all'
      ? query.get('businessUnitId')
      : null;
    if (buId) {
      orgScopeService.assertBusinessUnitAccess(scope, buId);
      params.push(buId);
      conds.push(`bd.business_unit_id = $${params.length}`);
    } else if (!scope.isSuperadmin) {
      const buList = Array.from(scope.businessUnitIds || []);
      if (buList.length === 0) return sendError(res, 'Forbidden: BU scope required', 403, 'SCOPE_FORBIDDEN');
      params.push(buList);
      conds.push(`bd.business_unit_id = ANY($${params.length}::uuid[])`);
    }

    if (!scope.isSuperadmin && scope.role === 'city_manager') {
      const cityList = Array.from(scope.cityIds || []);
      if (cityList.length === 0) return sendError(res, 'Forbidden: City scope required', 403, 'SCOPE_FORBIDDEN');
      params.push(cityList);
      conds.push(`bd.city_id = ANY($${params.length}::uuid[])`);
    }

    const docType = query && query.get('docType');
    if (docType && docType !== 'all') { params.push(docType); conds.push(`bd.doc_type = $${params.length}`); }
    const docStatus = query && query.get('documentStatus');
    if (docStatus && docStatus !== 'all') { params.push(docStatus); conds.push(`bd.document_status = $${params.length}`); }
    const fy = query && query.get('financialYear');
    if (fy && fy !== 'all') { params.push(fy); conds.push(`bd.financial_year = $${params.length}`); }
    const customerId = query && query.get('customerId');
    if (customerId) { params.push(customerId); conds.push(`bd.customer_id = $${params.length}`); }

    const settleStatus = query && query.get('settlementStatus');
    if (settleStatus && settleStatus !== 'all') {
      if (settleStatus === 'overdue') {
        params.push(todayIst);
        conds.push(`bd.document_status = 'issued' AND bd.settlement_status IN ('unpaid', 'partially_paid') AND bd.outstanding_balance > 0 AND bd.due_date < $${params.length}::date`);
      } else {
        params.push(settleStatus);
        conds.push(`bd.settlement_status = $${params.length}`);
      }
    }

    const search = query && query.get('search') ? query.get('search').trim() : '';
    if (search) {
      params.push(`%${search.toLowerCase()}%`);
      const idx = params.length;
      conds.push(`(LOWER(COALESCE(bd.document_number, '')) LIKE $${idx} OR LOWER(COALESCE(c.name, '')) LIKE $${idx} OR COALESCE(c.phone, '') LIKE $${idx})`);
    }

    const limit = Math.min(200, Math.max(1, Number((query && query.get('limit')) || 50)));
    const offset = Math.max(0, Number((query && query.get('offset')) || 0));

    const countRes = await db.query(
      `SELECT COUNT(*)::int AS total
       FROM public.billing_documents bd
       LEFT JOIN public.customers c ON c.id = bd.customer_id
       WHERE ${conds.join(' AND ')}`,
      params
    );
    const total = Number(countRes.rows[0]?.total || 0);

    params.push(limit, offset);
    const listRes = await db.query(
      `SELECT bd.*,
              c.name AS customer_name,
              c.phone AS customer_phone,
              c.customer_code,
              bu.code AS business_unit_code,
              bu.name AS business_unit_name
       FROM public.billing_documents bd
       LEFT JOIN public.customers c ON c.id = bd.customer_id
       LEFT JOIN public.business_units bu ON bu.id = bd.business_unit_id
       WHERE ${conds.join(' AND ')}
       ORDER BY bd.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    return sendSuccess(res, {
      documents: listRes.rows.map((d) => enrichDocumentDerivedFields(d, todayIst)),
      total,
      pagination: { limit, offset, total },
    });
  }

  if (method === 'POST' && subPath === '/documents') {
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const mode = String(body.mode || 'draft').toLowerCase().trim();
    const docType = String(body.docType || 'standard_service_bill').trim();
    const permNeeded = mode === 'draft'
      ? 'finance.bill.draft.edit'
      : (docType === 'standard_service_bill' ? 'finance.bill.standard.issue' : 'finance.invoice.statutory.issue');
    orgScopeService.assertPermission(scope, permNeeded);

    const buId = body.businessUnitId;
    if (!buId) return sendError(res, 'businessUnitId is required', 400, 'VALIDATION_ERROR');
    orgScopeService.assertBusinessUnitAccess(scope, buId);
    if (body.cityId) orgScopeService.assertCityAccess(scope, body.cityId, buId);

    const idempotencyKey = requireIdempotencyKey(req, body);

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'create_billing_document',
        scopeId: buId,
        idempotencyKey,
        payload: { ...body, mode, docType },
        statusCode: 201,
        handler: () => engineSvc.createDocument(client, {
          ...body,
          mode,
          docType,
          businessUnitId: buId,
          actor: actorName,
          actorRole: scope.role,
        }),
      });
    });

    return sendSuccess(res, out.body, out.statusCode);
  }

  // -----------------------------------------------------------------------
  // 5. Document Detail, Edit, Void, Discount Approval, Issue, Cancel, Adjustments, Write-Off, Render
  // -----------------------------------------------------------------------
  const docRenderMatch = subPath.match(/^\/documents\/([^/]+)\/render$/);
  if (method === 'GET' && docRenderMatch) {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const docId = decodeURIComponent(docRenderMatch[1]);
    const docRes = await db.query(
      `SELECT bd.*, c.name AS customer_name, c.phone AS customer_phone
       FROM public.billing_documents bd
       JOIN public.customers c ON c.id = bd.customer_id
       WHERE bd.id = $1 LIMIT 1`,
      [docId]
    );
    const doc = docRes.rows[0];
    if (!doc) return sendError(res, 'Document not found', 404, 'DOCUMENT_NOT_FOUND');
    assertDocScopeAccess(scope, doc);

    if (query && query.get('expiresAt')) {
      const exp = new Date(query.get('expiresAt')).getTime();
      if (Number.isFinite(exp) && Date.now() > exp) {
        return sendError(res, 'Download link has expired', 410, 'DOWNLOAD_LINK_EXPIRED');
      }
    }

    const format = String((query && query.get('format')) || 'html').toLowerCase() === 'pdf' ? 'pdf' : 'html';
    const paper = String((query && query.get('paper')) || doc.paper_size_default || 'A4').toUpperCase() === 'A5' ? 'A5' : 'A4';

    const [linesRes, allocRes, parentRes] = await Promise.all([
      db.query(`SELECT * FROM public.invoice_lines WHERE invoice_id = $1 ORDER BY line_order ASC`, [doc.id]),
      db.query(
        `SELECT pa.*, p.receipt_number, p.payment_date
         FROM public.payment_allocations pa
         JOIN public.payments p ON p.id = pa.payment_id
         WHERE pa.invoice_id = $1
         ORDER BY pa.allocated_at ASC`,
        [doc.id]
      ),
      doc.parent_document_id
        ? db.query(`SELECT id, document_number, issue_date, total_amount FROM public.billing_documents WHERE id = $1 LIMIT 1`, [doc.parent_document_id])
        : Promise.resolve({ rows: [] }),
    ]);

    // Strictly strip internal_notes from rendered/printable/PDF output
    const sanitizedDoc = { ...doc, internal_notes: null };

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'billing_document',
        entityId: doc.id,
        action: format === 'pdf' ? 'DOCUMENT_DOWNLOADED' : 'DOCUMENT_RENDERED',
        changedBy: actorName,
        afterState: { format, paper },
      }).catch(() => null);
    }

    if (format === 'pdf') {
      const pdfBuf = await renderDocumentPdfBuffer({
        document: enrichDocumentDerivedFields(sanitizedDoc, todayIst),
        lines: linesRes.rows,
        allocations: allocRes.rows,
        parentDocument: parentRes.rows[0] || null,
        paper,
      });
      const safeName = String(doc.document_number || doc.id).replace(/[^a-zA-Z0-9_-]/g, '_');
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${safeName}.pdf"`,
        'Cache-Control': 'no-store, private',
        'Pragma': 'no-cache',
      });
      res.end(pdfBuf);
      return true;
    }

    const html = renderDocumentHtml({
      document: enrichDocumentDerivedFields(sanitizedDoc, todayIst),
      lines: linesRes.rows,
      allocations: allocRes.rows,
      parentDocument: parentRes.rows[0] || null,
      paper,
    });
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, private',
      'Pragma': 'no-cache',
    });
    res.end(html);
    return true;
  }

  // POST /api/v1/finance/documents/:id/send (Authorized contextual bill delivery via Communication Engine)
  const docSendMatch = subPath.match(/^\/documents\/([^/]+)\/send$/);
  if (method === 'POST' && docSendMatch) {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const canIssueAny =
      orgScopeService.evaluatePermission(scope, 'finance.bill.standard.issue').allowed ||
      orgScopeService.evaluatePermission(scope, 'finance.invoice.statutory.issue').allowed;
    if (!canIssueAny) {
      return sendError(res, 'Forbidden: Issuing permission is required to send billing documents', 403, 'ROLE_PERMISSION_DENIED');
    }
    const docId = decodeURIComponent(docSendMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const docRes = await db.query(
      `SELECT bd.*, c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email
       FROM public.billing_documents bd
       JOIN public.customers c ON c.id = bd.customer_id
       WHERE bd.id = $1 LIMIT 1`,
      [docId]
    );
    const doc = docRes.rows[0];
    if (!doc) return sendError(res, 'Document not found', 404, 'DOCUMENT_NOT_FOUND');
    assertDocScopeAccess(scope, doc);

    if (doc.document_status !== 'issued') {
      return sendError(
        res,
        `Only issued documents can be sent to customers (current status: ${doc.document_status})`,
        400,
        'DOCUMENT_NOT_ISSUED'
      );
    }

    if (!doc.customer_phone && !doc.customer_email) {
      return sendError(
        res,
        'Customer has no phone number or email on file for bill delivery',
        400,
        'RECIPIENT_CONTACT_MISSING'
      );
    }

    const language = body.language === 'hi' ? 'hi' : 'en';
    const messageType = doc.doc_type === 'payment_receipt' ? 'payment.received' : 'invoice.issued';
    const idempotencyKey =
      (req.headers && req.headers['idempotency-key']) ||
      body.idempotencyKey ||
      `bill-send:${doc.id}:${language}:${Date.now()}`;

    const commEngine = createCommunicationEngineService({ db });
    const dispatch = await commEngine.enqueueDispatch({
      messageType,
      recipient: {
        partyType: 'customer',
        customerId: doc.customer_id,
        name: doc.customer_name || 'Customer',
        phone: doc.customer_phone || null,
        email: doc.customer_email || null,
      },
      variables: {
        customerName: doc.customer_name || 'Customer',
        invoiceNo: doc.document_number || doc.id,
        receiptNo: doc.document_number || doc.id,
        amount: String(doc.total_amount ?? 0),
        dueDate: doc.due_date ? normalizeIsoDateOnly(doc.due_date) : '',
      },
      language,
      businessUnitId: doc.business_unit_id || null,
      cityId: doc.city_id || null,
      linkedEntityType: 'billing_document',
      linkedEntityId: doc.id,
      idempotencyKey,
      metadata: {
        source: 'finance_document_toolbar',
        docType: doc.doc_type,
        documentNumber: doc.document_number,
        requestedBy: actorName,
      },
      actor: actorName,
    });

    if (repos?.auditLogs?.logChange) {
      await repos.auditLogs.logChange({
        entityType: 'billing_document',
        entityId: doc.id,
        action: 'DOCUMENT_SEND_REQUESTED',
        changedBy: actorName,
        afterState: {
          messageType,
          language,
          suppressed: Boolean(dispatch?.suppressed),
          reason: dispatch?.reason || null,
          dispatchGroupId: dispatch?.dispatchGroupId || null,
          messageCount: Array.isArray(dispatch?.messages) ? dispatch.messages.length : 0,
        },
      }).catch(() => null);
    }

    return sendSuccess(res, {
      sent: !dispatch?.suppressed,
      suppressed: Boolean(dispatch?.suppressed),
      reason: dispatch?.reason || null,
      dispatchGroupId: dispatch?.dispatchGroupId || null,
      messages: Array.isArray(dispatch?.messages) ? dispatch.messages : [],
    }, dispatch?.suppressed ? 200 : 202);
  }

  const docDetailMatch = subPath.match(/^\/documents\/([^/]+)$/);
  if (method === 'GET' && docDetailMatch && docDetailMatch[1] !== 'preview') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const docId = decodeURIComponent(docDetailMatch[1]);
    const docRes = await db.query(
      `SELECT bd.*,
              c.name AS customer_name,
              c.phone AS customer_phone,
              c.customer_code,
              bu.code AS business_unit_code,
              bu.name AS business_unit_name
       FROM public.billing_documents bd
       LEFT JOIN public.customers c ON c.id = bd.customer_id
       LEFT JOIN public.business_units bu ON bu.id = bd.business_unit_id
       WHERE bd.id = $1 LIMIT 1`,
      [docId]
    );
    const doc = docRes.rows[0];
    if (!doc) return sendError(res, 'Document not found', 404, 'DOCUMENT_NOT_FOUND');
    assertDocScopeAccess(scope, doc);

    const [linesRes, allocRes, linkedRes, parentRes, poolRes, eventsRes, writeOffRes] = await Promise.all([
      db.query(`SELECT * FROM public.invoice_lines WHERE invoice_id = $1 ORDER BY line_order ASC`, [doc.id]),
      db.query(
        `SELECT pa.*, p.receipt_number, p.payment_mode, p.payment_date, p.receiving_account_id,
                ra.name AS receiving_account_name, p.reference_no
         FROM public.payment_allocations pa
         JOIN public.payments p ON p.id = pa.payment_id
         LEFT JOIN public.receiving_accounts ra ON ra.id = p.receiving_account_id
         WHERE pa.invoice_id = $1
         ORDER BY pa.allocated_at DESC`,
        [doc.id]
      ),
      db.query(
        `SELECT id, document_number, doc_type, adjustment_direction, document_status, settlement_status, total_amount, issue_date, created_at
         FROM public.billing_documents
         WHERE parent_document_id = $1 OR supersedes_document_id = $1
         ORDER BY created_at DESC`,
        [doc.id]
      ),
      doc.parent_document_id
        ? db.query(`SELECT id, document_number, doc_type, document_status, total_amount, issue_date FROM public.billing_documents WHERE id = $1 LIMIT 1`, [doc.parent_document_id])
        : Promise.resolve({ rows: [] }),
      db.query(
        `SELECT * FROM public.customer_credit_balances
         WHERE source_credit_document_id = $1 OR parent_document_id = $1
         ORDER BY created_at ASC`,
        [doc.id]
      ),
      db.query(
        `SELECT cce.*, td.document_number AS target_document_number
         FROM public.customer_credit_events cce
         LEFT JOIN public.billing_documents td ON td.id = cce.target_document_id
         WHERE cce.credit_document_id = $1 OR cce.parent_document_id = $1 OR cce.target_document_id = $1
         ORDER BY cce.created_at ASC, cce.id ASC`,
        [doc.id]
      ),
      db.query(`SELECT * FROM public.write_off_records WHERE invoice_id = $1 ORDER BY created_at DESC`, [doc.id]),
    ]);

    return sendSuccess(res, {
      document: enrichDocumentDerivedFields(doc, todayIst),
      lines: linesRes.rows,
      allocations: allocRes.rows,
      linkedDocuments: linkedRes.rows,
      parentDocument: parentRes.rows[0] || null,
      creditPool: poolRes.rows[0] || null,
      creditPools: poolRes.rows,
      creditEvents: eventsRes.rows,
      writeOffs: writeOffRes.rows,
    });
  }

  if (method === 'PATCH' && docDetailMatch) {
    orgScopeService.assertPermission(scope, 'finance.bill.draft.edit');
    const docId = decodeURIComponent(docDetailMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const existing = await db.query(`SELECT id, business_unit_id, city_id FROM public.billing_documents WHERE id = $1 LIMIT 1`, [docId]);
    if (!existing.rows[0]) return sendError(res, 'Document not found', 404, 'DOCUMENT_NOT_FOUND');
    assertDocScopeAccess(scope, existing.rows[0]);

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'patch_billing_draft',
        scopeId: docId,
        idempotencyKey,
        payload: { docId, ...body },
        statusCode: 200,
        handler: () => engineSvc.updateDraftDocument(client, {
          documentId: docId,
          version: body.version,
          patch: body,
          actor: actorName,
          actorRole: scope.role,
        }),
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  const voidMatch = subPath.match(/^\/documents\/([^/]+)\/void-draft$/);
  if (method === 'POST' && voidMatch) {
    orgScopeService.assertPermission(scope, 'finance.bill.draft.edit');
    const docId = decodeURIComponent(voidMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const existing = await db.query(`SELECT id, business_unit_id, city_id FROM public.billing_documents WHERE id = $1 LIMIT 1`, [docId]);
    if (!existing.rows[0]) return sendError(res, 'Document not found', 404, 'DOCUMENT_NOT_FOUND');
    assertDocScopeAccess(scope, existing.rows[0]);

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'void_billing_draft',
        scopeId: docId,
        idempotencyKey,
        payload: { docId, ...body },
        statusCode: 200,
        handler: () => engineSvc.voidDraftDocument(client, {
          documentId: docId,
          expectedVersion: body.expectedVersion,
          reason: body.reason || null,
          actor: actorName,
        }),
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  const discAppMatch = subPath.match(/^\/documents\/([^/]+)\/discount-approval$/);
  if (method === 'POST' && discAppMatch) {
    const docId = decodeURIComponent(discAppMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const action = String(body.action || '').toLowerCase().trim();
    orgScopeService.assertPermission(scope, action === 'request' ? 'finance.discount.apply' : 'finance.discount.approve');
    const idempotencyKey = requireIdempotencyKey(req, body);

    const existing = await db.query(`SELECT id, business_unit_id, city_id FROM public.billing_documents WHERE id = $1 LIMIT 1`, [docId]);
    if (!existing.rows[0]) return sendError(res, 'Document not found', 404, 'DOCUMENT_NOT_FOUND');
    assertDocScopeAccess(scope, existing.rows[0]);

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'discount_approval',
        scopeId: docId,
        idempotencyKey,
        payload: { docId, ...body },
        statusCode: 200,
        handler: () => engineSvc.handleDiscountApproval(client, {
          documentId: docId,
          action,
          reason: body.reason || null,
          actor: actorName,
          actorRole: scope.role,
        }),
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  const issueMatch = subPath.match(/^\/documents\/([^/]+)\/issue$/);
  if (method === 'POST' && issueMatch) {
    const docId = decodeURIComponent(issueMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const existing = await db.query(`SELECT id, doc_type, business_unit_id, city_id FROM public.billing_documents WHERE id = $1 LIMIT 1`, [docId]);
    if (!existing.rows[0]) return sendError(res, 'Document not found', 404, 'DOCUMENT_NOT_FOUND');

    const permNeeded = existing.rows[0].doc_type === 'standard_service_bill'
      ? 'finance.bill.standard.issue'
      : 'finance.invoice.statutory.issue';
    orgScopeService.assertPermission(scope, permNeeded);
    assertDocScopeAccess(scope, existing.rows[0]);

    const idempotencyKey = requireIdempotencyKey(req, body);

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'issue_billing_document',
        scopeId: docId,
        idempotencyKey,
        payload: { docId, ...body },
        statusCode: 200,
        handler: () => engineSvc.issueDraftDocument(client, {
          documentId: docId,
          expectedVersion: body.expectedVersion,
          issueDate: body.issueDate || null,
          dueDate: body.dueDate || null,
          actor: actorName,
          actorRole: scope.role,
        }),
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  const cancelMatch = subPath.match(/^\/documents\/([^/]+)\/cancel$/);
  if (method === 'POST' && cancelMatch) {
    orgScopeService.assertPermission(scope, 'finance.invoice.cancel');
    const docId = decodeURIComponent(cancelMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const existing = await db.query(`SELECT id, business_unit_id FROM public.billing_documents WHERE id = $1 LIMIT 1`, [docId]);
    if (!existing.rows[0]) return sendError(res, 'Document not found', 404, 'DOCUMENT_NOT_FOUND');
    orgScopeService.assertBusinessUnitAccess(scope, existing.rows[0].business_unit_id);

    const cancelStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'finance.invoice.cancel', targetResourceId: docId, payload: body,
    });
    if (!cancelStep.ok) {
      return sendError(res, cancelStep.error, cancelStep.statusCode || 403, cancelStep.code || 'STEP_UP_REQUIRED', cancelStep.policy);
    }

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'cancel_billing_document',
        scopeId: docId,
        idempotencyKey,
        payload: { docId, ...body },
        statusCode: 200,
        handler: () => engineSvc.cancelDocument(client, {
          documentId: docId,
          reason: body.reason,
          actor: actorName,
        }),
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  const docWoMatch = subPath.match(/^\/documents\/([^/]+)\/write-off$/);
  if (method === 'POST' && docWoMatch) {
    orgScopeService.assertPermission(scope, 'finance.writeoff.approve');
    const docId = decodeURIComponent(docWoMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const existing = await db.query(`SELECT id, business_unit_id FROM public.billing_documents WHERE id = $1 LIMIT 1`, [docId]);
    if (!existing.rows[0]) return sendError(res, 'Document not found', 404, 'DOCUMENT_NOT_FOUND');
    orgScopeService.assertBusinessUnitAccess(scope, existing.rows[0].business_unit_id);

    const woStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'finance.writeoff.approve', targetResourceId: docId, payload: body, alwaysRequire: true,
    });
    if (!woStep.ok) {
      return sendError(res, woStep.error, woStep.statusCode || 403, woStep.code || 'STEP_UP_REQUIRED', woStep.policy);
    }

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'write_off_document',
        scopeId: docId,
        idempotencyKey,
        payload: { docId, ...body },
        statusCode: 201,
        handler: () => crSvc.writeOffDocument(client, {
          documentId: docId,
          amount: body.amount,
          reason: body.reason,
          idempotencyKey,
          actor: actorName,
        }),
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  const docCnMatch = subPath.match(/^\/documents\/([^/]+)\/credit-note$/);
  if (method === 'POST' && docCnMatch) {
    orgScopeService.assertPermission(scope, 'finance.invoice.statutory.issue');
    const parentId = decodeURIComponent(docCnMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const existing = await db.query(`SELECT id, business_unit_id FROM public.billing_documents WHERE id = $1 LIMIT 1`, [parentId]);
    if (!existing.rows[0]) return sendError(res, 'Parent document not found', 404, 'DOCUMENT_NOT_FOUND');
    orgScopeService.assertBusinessUnitAccess(scope, existing.rows[0].business_unit_id);

    const cnStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'finance.credit_note.issue', targetResourceId: parentId, payload: body,
    });
    if (!cnStep.ok) {
      return sendError(res, cnStep.error, cnStep.statusCode || 403, cnStep.code || 'STEP_UP_REQUIRED', cnStep.policy);
    }

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'issue_credit_note',
        scopeId: parentId,
        idempotencyKey,
        payload: { parentId, ...body },
        statusCode: 201,
        handler: async () => {
          const r = await engineSvc.issueLinkedAdjustment(client, {
            parentDocumentId: parentId,
            docType: 'credit_note',
            direction: 'credit',
            reason: body.reason,
            lines: body.lines || [],
            issueDate: body.issueDate || null,
            idempotencyKey,
            actor: actorName,
          });
          return {
            creditNote: r.document,
            parentDocument: r.parentDocument,
            creditPool: r.creditPool || null,
            creditAppliedToReceivable: r.creditAppliedToReceivable,
            excessCreditGenerated: r.excessCreditGenerated,
            creditEvents: r.creditEvents,
          };
        },
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  const docDnMatch = subPath.match(/^\/documents\/([^/]+)\/debit-note$/);
  if (method === 'POST' && docDnMatch) {
    orgScopeService.assertPermission(scope, 'finance.invoice.statutory.issue');
    const parentId = decodeURIComponent(docDnMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const existing = await db.query(`SELECT id, business_unit_id FROM public.billing_documents WHERE id = $1 LIMIT 1`, [parentId]);
    if (!existing.rows[0]) return sendError(res, 'Parent document not found', 404, 'DOCUMENT_NOT_FOUND');
    orgScopeService.assertBusinessUnitAccess(scope, existing.rows[0].business_unit_id);

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'issue_debit_note',
        scopeId: parentId,
        idempotencyKey,
        payload: { parentId, ...body },
        statusCode: 201,
        handler: async () => {
          const r = await engineSvc.issueLinkedAdjustment(client, {
            parentDocumentId: parentId,
            docType: 'debit_note',
            direction: 'debit',
            reason: body.reason,
            lines: body.lines || [],
            issueDate: body.issueDate || null,
            idempotencyKey,
            actor: actorName,
          });
          return { debitNote: r.document, parentDocument: r.parentDocument };
        },
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  const docCommAdjMatch = subPath.match(/^\/documents\/([^/]+)\/commercial-adjustment$/);
  if (method === 'POST' && docCommAdjMatch) {
    orgScopeService.assertPermission(scope, 'finance.bill.standard.issue');
    const parentId = decodeURIComponent(docCommAdjMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const existing = await db.query(`SELECT id, business_unit_id FROM public.billing_documents WHERE id = $1 LIMIT 1`, [parentId]);
    if (!existing.rows[0]) return sendError(res, 'Parent document not found', 404, 'DOCUMENT_NOT_FOUND');
    orgScopeService.assertBusinessUnitAccess(scope, existing.rows[0].business_unit_id);

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'issue_commercial_adjustment',
        scopeId: parentId,
        idempotencyKey,
        payload: { parentId, ...body },
        statusCode: 201,
        handler: async () => {
          const r = await engineSvc.issueLinkedAdjustment(client, {
            parentDocumentId: parentId,
            docType: 'commercial_adjustment_note',
            direction: body.direction,
            reason: body.reason,
            lines: body.lines || [],
            issueDate: body.issueDate || null,
            idempotencyKey,
            actor: actorName,
          });
          return {
            adjustmentDocument: r.document,
            parentDocument: r.parentDocument,
            creditPool: r.creditPool ?? null,
            creditAppliedToReceivable: r.creditAppliedToReceivable,
            excessCreditGenerated: r.excessCreditGenerated,
            creditEvents: r.creditEvents,
          };
        },
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  // -----------------------------------------------------------------------
  // 6. Customer Credit Pools & Events: /customer-credits*
  // -----------------------------------------------------------------------
  if (method === 'GET' && subPath === '/customer-credits') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const buId = query && query.get('businessUnitId') && query.get('businessUnitId') !== 'all'
      ? query.get('businessUnitId')
      : null;
    if (buId) orgScopeService.assertBusinessUnitAccess(scope, buId);
    const credits = await crSvc.listCustomerCredits({
      customerId: (query && query.get('customerId')) || null,
      businessUnitId: buId,
      scope,
    });
    return sendSuccess(res, { credits });
  }

  const creditEventsMatch = subPath.match(/^\/customer-credits\/([^/]+)\/events$/);
  if (method === 'GET' && creditEventsMatch) {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const creditId = decodeURIComponent(creditEventsMatch[1]);
    const data = await crSvc.getCustomerCreditEvents(creditId);
    orgScopeService.assertBusinessUnitAccess(scope, data.credit.business_unit_id);
    return sendSuccess(res, data);
  }

  const creditApplyMatch = subPath.match(/^\/customer-credits\/([^/]+)\/apply$/);
  if (method === 'POST' && creditApplyMatch) {
    orgScopeService.assertPermission(scope, 'finance.customer_credit.apply');
    const creditId = decodeURIComponent(creditApplyMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const poolRow = await db.query(`SELECT business_unit_id FROM public.customer_credit_balances WHERE id = $1 LIMIT 1`, [creditId]);
    if (!poolRow.rows[0]) return sendError(res, 'Customer credit pool not found', 404, 'CREDIT_NOT_FOUND');
    orgScopeService.assertBusinessUnitAccess(scope, poolRow.rows[0].business_unit_id);

    const applyCredStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'finance.customer_credit.apply', targetResourceId: creditId, payload: { ...body, operation: 'apply' }, alwaysRequire: true,
    });
    if (!applyCredStep.ok) {
      return sendError(res, applyCredStep.error, applyCredStep.statusCode || 403, applyCredStep.code || 'STEP_UP_REQUIRED', applyCredStep.policy);
    }

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'apply_customer_credit',
        scopeId: creditId,
        idempotencyKey,
        payload: { creditId, ...body },
        statusCode: 200,
        handler: () => crSvc.applyCreditToOtherDoc(client, {
          creditId,
          targetDocumentId: body.targetDocumentId,
          amount: body.amount,
          idempotencyKey,
          actor: actorName,
        }),
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  const creditReapplyMatch = subPath.match(/^\/customer-credits\/([^/]+)\/reapply-to-parent$/);
  if (method === 'POST' && creditReapplyMatch) {
    orgScopeService.assertPermission(scope, 'finance.customer_credit.apply');
    const creditId = decodeURIComponent(creditReapplyMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const poolRow = await db.query(`SELECT business_unit_id FROM public.customer_credit_balances WHERE id = $1 LIMIT 1`, [creditId]);
    if (!poolRow.rows[0]) return sendError(res, 'Customer credit pool not found', 404, 'CREDIT_NOT_FOUND');
    orgScopeService.assertBusinessUnitAccess(scope, poolRow.rows[0].business_unit_id);

    const reapplyCredStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'finance.customer_credit.apply', targetResourceId: creditId, payload: { ...body, operation: 'reapply_to_parent' }, alwaysRequire: true,
    });
    if (!reapplyCredStep.ok) {
      return sendError(res, reapplyCredStep.error, reapplyCredStep.statusCode || 403, reapplyCredStep.code || 'STEP_UP_REQUIRED', reapplyCredStep.policy);
    }

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'reapply_customer_credit',
        scopeId: creditId,
        idempotencyKey,
        payload: { creditId, ...body },
        statusCode: 200,
        handler: () => crSvc.reapplyCreditToParent(client, {
          creditId,
          amount: body.amount,
          reason: body.reason,
          idempotencyKey,
          actor: actorName,
        }),
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  const creditRevAppMatch = subPath.match(/^\/customer-credits\/([^/]+)\/reverse-application$/);
  if (method === 'POST' && creditRevAppMatch) {
    orgScopeService.assertPermission(scope, 'finance.customer_credit.apply');
    const creditId = decodeURIComponent(creditRevAppMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const poolRow = await db.query(`SELECT business_unit_id FROM public.customer_credit_balances WHERE id = $1 LIMIT 1`, [creditId]);
    if (!poolRow.rows[0]) return sendError(res, 'Customer credit pool not found', 404, 'CREDIT_NOT_FOUND');
    orgScopeService.assertBusinessUnitAccess(scope, poolRow.rows[0].business_unit_id);

    const revCredStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'finance.customer_credit.apply', targetResourceId: creditId, payload: { ...body, operation: 'reverse_application' }, alwaysRequire: true,
    });
    if (!revCredStep.ok) {
      return sendError(res, revCredStep.error, revCredStep.statusCode || 403, revCredStep.code || 'STEP_UP_REQUIRED', revCredStep.policy);
    }

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'reverse_credit_application',
        scopeId: creditId,
        idempotencyKey,
        payload: { creditId, ...body },
        statusCode: 200,
        handler: () => crSvc.reverseCreditApplication(client, {
          creditId,
          applicationEventId: body.applicationEventId,
          reason: body.reason,
          idempotencyKey,
          actor: actorName,
        }),
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  // -----------------------------------------------------------------------
  // 7. Refunds List + Split Execute / Reverse: /refunds*
  // -----------------------------------------------------------------------
  if (method === 'GET' && subPath === '/refunds') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const buId = query && query.get('businessUnitId') && query.get('businessUnitId') !== 'all'
      ? query.get('businessUnitId')
      : null;
    if (buId) orgScopeService.assertBusinessUnitAccess(scope, buId);

    const conds = ['1=1'];
    const params = [];
    if (buId) { params.push(buId); conds.push(`rr.business_unit_id = $${params.length}`); }
    else if (!scope.isSuperadmin && scope.businessUnitIds?.size > 0) {
      params.push(Array.from(scope.businessUnitIds));
      conds.push(`rr.business_unit_id = ANY($${params.length}::uuid[])`);
    }
    const customerId = query && query.get('customerId');
    if (customerId) { params.push(customerId); conds.push(`rr.customer_id = $${params.length}`); }

    const r = await db.query(
      `SELECT rr.*, c.name AS customer_name, c.phone AS customer_phone
       FROM public.refund_requests rr
       LEFT JOIN public.customers c ON c.id = rr.customer_id
       WHERE ${conds.join(' AND ')}
       ORDER BY rr.created_at DESC
       LIMIT 200`,
      params
    );
    return sendSuccess(res, { refunds: r.rows });
  }

  const execRefMatch = subPath.match(/^\/refunds\/([^/]+)\/execute$/);
  if (method === 'POST' && execRefMatch) {
    orgScopeService.assertPermission(scope, 'finance.refund.execute');
    const refundId = decodeURIComponent(execRefMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const refRow = await db.query(`SELECT id, business_unit_id FROM public.refund_requests WHERE id = $1 LIMIT 1`, [refundId]);
    if (!refRow.rows[0]) return sendError(res, 'Refund request not found', 404, 'NOT_FOUND');
    orgScopeService.assertBusinessUnitAccess(scope, refRow.rows[0].business_unit_id);

    const execRefStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'finance.refund.execute', targetResourceId: refundId, payload: { ...body, operation: 'execute_refund' }, alwaysRequire: true,
    });
    if (!execRefStep.ok) {
      return sendError(res, execRefStep.error, execRefStep.statusCode || 403, execRefStep.code || 'STEP_UP_REQUIRED', execRefStep.policy);
    }

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'execute_refund',
        scopeId: refundId,
        idempotencyKey,
        payload: { refundId, ...body },
        statusCode: 200,
        handler: () => crSvc.executeRefund(client, {
          refundId,
          refundMode: body.refundMode,
          payoutReference: body.payoutReference,
          executionDate: body.executionDate || null,
          idempotencyKey,
          actor: actorName,
        }),
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  const revRefMatch = subPath.match(/^\/refunds\/([^/]+)\/reverse$/);
  if (method === 'POST' && revRefMatch) {
    orgScopeService.assertPermission(scope, 'finance.refund.execute');
    const refundId = decodeURIComponent(revRefMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const refRow = await db.query(`SELECT id, business_unit_id FROM public.refund_requests WHERE id = $1 LIMIT 1`, [refundId]);
    if (!refRow.rows[0]) return sendError(res, 'Refund request not found', 404, 'NOT_FOUND');
    orgScopeService.assertBusinessUnitAccess(scope, refRow.rows[0].business_unit_id);

    const revRefStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'finance.refund.execute', targetResourceId: refundId, payload: { ...body, operation: 'reverse_refund' }, alwaysRequire: true,
    });
    if (!revRefStep.ok) {
      return sendError(res, revRefStep.error, revRefStep.statusCode || 403, revRefStep.code || 'STEP_UP_REQUIRED', revRefStep.policy);
    }

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'reverse_refund',
        scopeId: refundId,
        idempotencyKey,
        payload: { refundId, ...body },
        statusCode: 200,
        handler: () => crSvc.reverseRefund(client, {
          refundId,
          reason: body.reason,
          payoutFailureReference: body.payoutFailureReference || null,
          idempotencyKey,
          actor: actorName,
        }),
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  // -----------------------------------------------------------------------
  // 8. Billing Number Series: /series, /series/:id/activate|supersede|close-fy
  // -----------------------------------------------------------------------
  if (method === 'GET' && subPath === '/series') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const series = await seriesSvc.listSeries({
      docType: (query && query.get('docType')) || null,
      scopeType: (query && query.get('scopeType')) || null,
      scopeId: (query && query.get('scopeId')) || null,
      financialYear: (query && query.get('financialYear')) || null,
      status: (query && query.get('status')) || null,
      scope,
    });
    return sendSuccess(res, { series });
  }

  if (method === 'POST' && subPath === '/series') {
    orgScopeService.assertPermission(scope, 'finance.series.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    if (!isStatutoryDocType(body.docType) && body.scopeId) {
      orgScopeService.assertBusinessUnitAccess(scope, body.scopeId);
    }

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'create_billing_series',
        scopeId: body.scopeId || 'global',
        idempotencyKey,
        payload: body,
        statusCode: 201,
        handler: () => seriesSvc.createSeries(client, {
          ...body,
          actor: actorName,
          scope,
        }),
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  const seriesDraftMatch = subPath.match(/^\/series\/([^/]+)\/(edit-draft|discard-draft)$/);
  if (method === 'POST' && seriesDraftMatch) {
    orgScopeService.assertPermission(scope, 'finance.series.manage');
    const seriesId = decodeURIComponent(seriesDraftMatch[1]);
    const action = seriesDraftMatch[2];
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);
    const out = await db.withTransaction(async (client) => runWithDbIdempotency(client, {
      operation: action === 'edit-draft' ? 'edit_billing_series_draft' : 'discard_billing_series_draft',
      scopeId: seriesId, idempotencyKey, payload: { seriesId, ...body }, statusCode: 200,
      handler: () => action === 'edit-draft'
        ? seriesSvc.updateDraftSeries(client, {
            seriesId, expectedUpdatedAt: body.expectedUpdatedAt, financialYear: body.financialYear,
            prefix: body.prefix, startingSerial: body.startingSerial, paddingWidth: body.paddingWidth,
            maxSerial: body.maxSerial, actor: actorName, scope,
          })
        : seriesSvc.discardDraftSeries(client, {
            seriesId, expectedUpdatedAt: body.expectedUpdatedAt, reason: body.reason, actor: actorName, scope,
          }),
    }));
    return sendSuccess(res, out.body, out.statusCode);
  }

  const seriesActMatch = subPath.match(/^\/series\/([^/]+)\/activate$/);
  if (method === 'POST' && seriesActMatch) {
    orgScopeService.assertPermission(scope, 'finance.series.manage');
    const seriesId = decodeURIComponent(seriesActMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const existing = await db.query(`SELECT * FROM public.billing_number_series WHERE id = $1 LIMIT 1`, [seriesId]);
    if (!existing.rows[0]) return sendError(res, 'Billing series not found', 404, 'NOT_FOUND');
    if (existing.rows[0].scope_type === 'business_unit') {
      orgScopeService.assertBusinessUnitAccess(scope, existing.rows[0].scope_id);
    }

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'activate_billing_series',
        scopeId: seriesId,
        idempotencyKey,
        payload: body.expectedUpdatedAt ? { seriesId, expectedUpdatedAt: body.expectedUpdatedAt } : { seriesId },
        statusCode: 200,
        handler: () => seriesSvc.activateSeries(client, { seriesId, actor: actorName, scope, expectedUpdatedAt: body.expectedUpdatedAt || null }),
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  const seriesSupMatch = subPath.match(/^\/series\/([^/]+)\/supersede$/);
  if (method === 'POST' && seriesSupMatch) {
    orgScopeService.assertPermission(scope, 'finance.series.manage');
    const seriesId = decodeURIComponent(seriesSupMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const existing = await db.query(`SELECT * FROM public.billing_number_series WHERE id = $1 LIMIT 1`, [seriesId]);
    if (!existing.rows[0]) return sendError(res, 'Billing series not found', 404, 'NOT_FOUND');
    if (existing.rows[0].scope_type === 'business_unit') {
      orgScopeService.assertBusinessUnitAccess(scope, existing.rows[0].scope_id);
    }

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'supersede_billing_series',
        scopeId: seriesId,
        idempotencyKey,
        payload: { seriesId, ...body },
        statusCode: 200,
        handler: () => seriesSvc.supersedeSeries(client, {
          seriesId,
          reason: body.reason,
          replacementPrefix: body.replacementPrefix,
          replacementStartingSerial: body.replacementStartingSerial,
          paddingWidth: body.paddingWidth,
          maxSerial: body.maxSerial,
          actor: actorName,
          scope,
        }),
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  const seriesCloseMatch = subPath.match(/^\/series\/([^/]+)\/close-fy$/);
  if (method === 'POST' && seriesCloseMatch) {
    orgScopeService.assertPermission(scope, 'finance.series.manage');
    const seriesId = decodeURIComponent(seriesCloseMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);

    const existing = await db.query(`SELECT * FROM public.billing_number_series WHERE id = $1 LIMIT 1`, [seriesId]);
    if (!existing.rows[0]) return sendError(res, 'Billing series not found', 404, 'NOT_FOUND');
    if (existing.rows[0].scope_type === 'business_unit') {
      orgScopeService.assertBusinessUnitAccess(scope, existing.rows[0].scope_id);
    }

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'close_fy_billing_series',
        scopeId: seriesId,
        idempotencyKey,
        payload: { seriesId, ...body },
        statusCode: 200,
        handler: () => seriesSvc.closeFySeries(client, {
          seriesId,
          reason: body.reason || null,
          actor: actorName,
          scope,
        }),
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  // -----------------------------------------------------------------------
  // 9. Canonical Branding Settings: GET/PUT /branding-settings
  // -----------------------------------------------------------------------
  if (method === 'GET' && subPath === '/branding-settings') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const supplierGstRegistrationId = (query && query.get('supplierGstRegistrationId')) || null;
    const businessUnitId = (query && query.get('businessUnitId')) || null;
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    const result = await engineSvc.resolveBrandingSettings(db, { supplierGstRegistrationId, businessUnitId });
    return sendSuccess(res, result);
  }

  if (method === 'PUT' && subPath === '/branding-settings') {
    orgScopeService.assertPermission(scope, 'finance.branding.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);
    const scopeType = body.supplierGstRegistrationId ? 'supplier_gst_registration' : 'business_unit';
    const scopeId = body.supplierGstRegistrationId || body.businessUnitId;
    if (!scopeId) return sendError(res, 'supplierGstRegistrationId or businessUnitId is required', 400, 'VALIDATION_ERROR');
    if (body.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, body.businessUnitId);

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'upsert_branding_settings',
        scopeId,
        idempotencyKey,
        payload: body,
        statusCode: 200,
        handler: async () => {
          const existingRes = await client.query(
            `SELECT * FROM public.billing_branding_settings WHERE scope_type = $1 AND scope_id = $2 FOR UPDATE`,
            [scopeType, scopeId]
          );
          const existing = existingRes.rows[0];
          if (existing && body.expectedVersion !== undefined && Number(existing.branding_version) !== Number(body.expectedVersion)) {
            const err = new Error(`Branding settings version mismatch (expected ${body.expectedVersion}, current ${existing.branding_version})`);
            err.statusCode = 409;
            err.code = 'CONCURRENT_MODIFICATION';
            throw err;
          }

          const paperSize = body.defaultPaperSize === 'A5' ? 'A5' : 'A4';
          const upRes = await client.query(
            `INSERT INTO public.billing_branding_settings (
               scope_type, scope_id, supplier_gst_registration_id, business_unit_id,
               logo_asset_url, brand_name, brand_tagline, contact_info, footer_notes,
               terms_text, default_paper_size, supplier_payment_instructions, branding_version, updated_by
             ) VALUES (
               $1, $2, $3, $4,
               $5, $6, $7, $8, $9,
               $10, $11, $12::jsonb, 1, $13
             )
             ON CONFLICT (scope_type, scope_id) DO UPDATE SET
               logo_asset_url = EXCLUDED.logo_asset_url,
               brand_name = EXCLUDED.brand_name,
               brand_tagline = EXCLUDED.brand_tagline,
               contact_info = EXCLUDED.contact_info,
               footer_notes = EXCLUDED.footer_notes,
               terms_text = EXCLUDED.terms_text,
               default_paper_size = EXCLUDED.default_paper_size,
               supplier_payment_instructions = EXCLUDED.supplier_payment_instructions,
               branding_version = public.billing_branding_settings.branding_version + 1,
               updated_by = EXCLUDED.updated_by,
               updated_at = CURRENT_TIMESTAMP
             RETURNING *`,
            [
              scopeType,
              scopeId,
              body.supplierGstRegistrationId || null,
              body.businessUnitId || null,
              body.logoAssetUrl || null,
              String(body.brandName || 'CWP Detailers & Motors').trim(),
              body.brandTagline || null,
              body.contactInfo || null,
              body.footerNotes || null,
              body.termsText || null,
              paperSize,
              JSON.stringify(body.supplierPaymentInstructions || {}),
              actorName,
            ]
          );

          if (repos?.auditLogs?.logChange) {
            await repos.auditLogs.logChange({
              entityType: 'billing_branding_settings',
              entityId: upRes.rows[0].id,
              action: 'BRANDING_SETTINGS_UPDATED',
              changedBy: actorName,
              beforeState: existing || null,
              afterState: upRes.rows[0],
            }, client);
          }

          return { settings: upRes.rows[0] };
        },
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  // -----------------------------------------------------------------------
  // 10. Supplier GST Registrations: GET/POST/PATCH /supplier-registrations
  // -----------------------------------------------------------------------
  if (method === 'GET' && subPath === '/supplier-registrations') {
    orgScopeService.assertPermission(scope, 'finance.ar.view');
    const buId = query && query.get('businessUnitId') && query.get('businessUnitId') !== 'all'
      ? query.get('businessUnitId')
      : null;
    if (buId) orgScopeService.assertBusinessUnitAccess(scope, buId);

    const conds = ['1=1'];
    const params = [];
    if (query && query.get('isActive') === 'true') conds.push(`sgr.is_active = TRUE`);
    if (buId) {
      params.push(buId);
      conds.push(`EXISTS (SELECT 1 FROM public.business_unit_supplier_gst_mappings m WHERE m.supplier_gst_registration_id = sgr.id AND m.business_unit_id = $${params.length} AND m.is_active = TRUE)`);
    } else if (!scope.isSuperadmin && scope.businessUnitIds?.size > 0) {
      params.push(Array.from(scope.businessUnitIds));
      conds.push(`EXISTS (SELECT 1 FROM public.business_unit_supplier_gst_mappings m WHERE m.supplier_gst_registration_id = sgr.id AND m.business_unit_id = ANY($${params.length}::uuid[]) AND m.is_active = TRUE)`);
    }

    const r = await db.query(
      `SELECT sgr.*,
              COALESCE(
                (SELECT json_agg(m.business_unit_id)
                 FROM public.business_unit_supplier_gst_mappings m
                 WHERE m.supplier_gst_registration_id = sgr.id AND m.is_active = TRUE),
                '[]'::json
              ) AS business_unit_ids
       FROM public.supplier_gst_registrations sgr
       WHERE ${conds.join(' AND ')}
       ORDER BY sgr.is_active DESC, sgr.created_at DESC`,
      params
    );
    return sendSuccess(res, { registrations: r.rows });
  }

  if (method === 'POST' && subPath === '/supplier-registrations') {
    orgScopeService.assertPermission(scope, 'finance.gst.policy.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);
    const { gstin, stateCode, stateName } = validateGstinFormat(body.gstin);
    if (body.stateCode && String(body.stateCode).trim() !== stateCode) {
      return sendError(res, 'stateCode does not match GSTIN prefix', 400, 'VALIDATION_ERROR');
    }

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'create_supplier_registration',
        scopeId: 'global',
        idempotencyKey,
        payload: body,
        statusCode: 201,
        handler: async () => {
          const dup = await client.query(`SELECT id FROM public.supplier_gst_registrations WHERE gstin = $1 LIMIT 1`, [gstin]);
          if (dup.rows[0]) {
            const err = new Error(`Supplier GSTIN ${gstin} already exists`);
            err.statusCode = 409;
            err.code = 'DUPLICATE_SUPPLIER_GSTIN';
            throw err;
          }

          const ins = await client.query(
            `INSERT INTO public.supplier_gst_registrations (
               legal_entity_name, trade_name, gstin, state_code, state_name,
               registration_type, registered_address, contact_phone, contact_email,
               effective_from, effective_to, is_active, created_by
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::date, $11::date, TRUE, $12)
             RETURNING *`,
            [
              String(body.legalEntityName || '').trim(),
              body.tradeName || null,
              gstin,
              stateCode,
              GST_STATE_CODES[stateCode] || stateName,
              body.registrationType === 'composition' ? 'composition' : 'regular',
              body.registeredAddress || '',
              body.contactPhone || null,
              body.contactEmail || null,
              body.effectiveFrom || todayIst,
              body.effectiveTo || null,
              actorName,
            ]
          );
          const reg = ins.rows[0];
          const buIds = Array.isArray(body.businessUnitIds) ? body.businessUnitIds : [];
          for (const buId of buIds) {
            await client.query(
              `INSERT INTO public.business_unit_supplier_gst_mappings (business_unit_id, supplier_gst_registration_id, effective_from)
               VALUES ($1, $2, $3::date)
               ON CONFLICT (business_unit_id, supplier_gst_registration_id) DO UPDATE SET is_active = TRUE`,
              [buId, reg.id, body.effectiveFrom || todayIst]
            );
          }
          if (repos?.auditLogs?.logChange) {
            await repos.auditLogs.logChange({
              entityType: 'supplier_gst_registration',
              entityId: reg.id,
              action: 'SUPPLIER_GSTIN_CREATED',
              changedBy: actorName,
              afterState: { gstin, legalEntityName: reg.legal_entity_name, businessUnitIds: buIds },
            }, client);
          }
          return { registration: reg };
        },
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  const supPatchMatch = subPath.match(/^\/supplier-registrations\/([^/]+)$/);
  if (method === 'PATCH' && supPatchMatch) {
    orgScopeService.assertPermission(scope, 'finance.gst.policy.manage');
    const regId = decodeURIComponent(supPatchMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = requireIdempotencyKey(req, body);
    if (!body.reason || !String(body.reason).trim()) {
      return sendError(res, 'Update reason is required', 400, 'REASON_REQUIRED');
    }

    const out = await db.withTransaction(async (client) => {
      return runWithDbIdempotency(client, {
        operation: 'patch_supplier_registration',
        scopeId: regId,
        idempotencyKey,
        payload: { regId, ...body },
        statusCode: 200,
        handler: async () => {
          const exRes = await client.query(`SELECT * FROM public.supplier_gst_registrations WHERE id = $1 FOR UPDATE`, [regId]);
          const ex = exRes.rows[0];
          if (!ex) {
            const err = new Error('Supplier registration not found');
            err.statusCode = 404;
            err.code = 'NOT_FOUND';
            throw err;
          }
          if (body.expectedVersion !== undefined && Number(ex.version) !== Number(body.expectedVersion)) {
            const err = new Error('Supplier registration modified concurrently');
            err.statusCode = 409;
            err.code = 'CONCURRENT_MODIFICATION';
            throw err;
          }
          const upd = await client.query(
            `UPDATE public.supplier_gst_registrations
             SET is_active = COALESCE($2, is_active),
                 effective_to = COALESCE($3::date, effective_to),
                 deactivation_reason = CASE WHEN $2 = FALSE THEN $4 ELSE deactivation_reason END,
                 updated_by = $5,
                 version = version + 1,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $1
             RETURNING *`,
            [regId, body.isActive !== undefined ? Boolean(body.isActive) : null, body.effectiveTo || null, String(body.reason).trim(), actorName]
          );
          if (repos?.auditLogs?.logChange) {
            await repos.auditLogs.logChange({
              entityType: 'supplier_gst_registration',
              entityId: regId,
              action: 'SUPPLIER_GSTIN_UPDATED',
              changedBy: actorName,
              beforeState: { isActive: ex.is_active, effectiveTo: ex.effective_to },
              afterState: { isActive: upd.rows[0].is_active, effectiveTo: upd.rows[0].effective_to, reason: body.reason },
            }, client);
          }
          return { registration: upd.rows[0] };
        },
      });
    });
    return sendSuccess(res, out.body, out.statusCode);
  }

  return false;
}

module.exports = {
  handleBillingV23Route,
};
