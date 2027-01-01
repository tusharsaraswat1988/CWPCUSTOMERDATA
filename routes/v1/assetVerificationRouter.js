/**
 * /api/v1/asset-verifications Domain Router
 * Unified Admin Verification Queue for Vehicle Registrations & Solar Panel Counts.
 * Strictly enforces D-17 RBAC, BU/City scoping, CSRF (via central router), and idempotency.
 */
'use strict';

const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const defaultDb = require('../../db');
const avService = require('../../services/assetVerificationService');

function buildScopeWhere(scope, alias, params) {
  const conds = [];
  if (!scope || scope.isSuperadmin) return conds;
  if (scope.businessUnitIds?.size > 0) {
    params.push(Array.from(scope.businessUnitIds));
    conds.push(`(${alias}.business_unit_id IS NULL OR ${alias}.business_unit_id = ANY($${params.length}::uuid[]))`);
  }
  if (['city_manager', 'supervisor'].includes(scope.role) && scope.cityIds?.size > 0) {
    params.push(Array.from(scope.cityIds));
    conds.push(`(${alias}.city_id IS NULL OR ${alias}.city_id = ANY($${params.length}::uuid[]))`);
  }
  return conds;
}

async function handleAssetVerificationRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }
  if (authContext.actorType !== 'admin') {
    return sendError(res, 'Admin session required', 403, 'FORBIDDEN');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const actorName = scope.username || 'admin';
  const db = deps.db || defaultDb;

  // GET /api/v1/asset-verifications/summary
  if (method === 'GET' && subPath === '/summary') {
    orgScopeService.assertPermission(scope, 'org.read');
    const params = [];
    const conds = buildScopeWhere(scope, 'avr', params);
    const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const r = await db.query(
      `SELECT
         COUNT(*) FILTER (WHERE avr.status = 'pending_review')::int AS pending_review,
         COUNT(*) FILTER (WHERE avr.status = 'conflict_review')::int AS conflict_review,
         COUNT(*) FILTER (WHERE avr.status IN ('pending_review','conflict_review') AND avr.asset_type = 'vehicle')::int AS vehicle_pending,
         COUNT(*) FILTER (WHERE avr.status IN ('pending_review','conflict_review') AND avr.asset_type = 'solar')::int AS solar_pending,
         COUNT(*) FILTER (WHERE avr.status IN ('approved','corrected_and_approved'))::int AS approved,
         COUNT(*) FILTER (WHERE avr.status IN ('rejected','recheck_requested'))::int AS rejected_or_recheck
       FROM public.asset_verification_requests avr
       ${whereSql}`,
      params
    );
    const vPend = await db.query(
      `SELECT COUNT(*)::int AS cnt FROM public.vehicles WHERE deleted_at IS NULL AND verification_status IN ('pending_registration','exception_pending','recheck_required')`
    );
    const sPend = await db.query(
      `SELECT COUNT(*)::int AS cnt FROM public.solar_installations WHERE deleted_at IS NULL AND (is_estimated = TRUE OR verification_status IN ('estimated','recheck_required'))`
    );
    return sendSuccess(res, {
      summary: {
        ...(r.rows[0] || {}),
        pendingVehiclesTotal: vPend.rows[0]?.cnt || 0,
        estimatedSolarTotal: sPend.rows[0]?.cnt || 0,
      },
    });
  }

  // GET /api/v1/asset-verifications/reconciliation/vehicles
  if (method === 'GET' && subPath === '/reconciliation/vehicles') {
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    const report = await avService.getLegacyVehicleReconciliationReport(db, { scope });
    return sendSuccess(res, report);
  }

  // POST /api/v1/asset-verifications/solar/quote-preview
  if (method === 'POST' && subPath === '/solar/quote-preview') {
    orgScopeService.assertPermission(scope, 'org.read');
    const body = await readJsonBody(req);
    const quote = await avService.calculateAuthoritativeSolarQuote(db, {
      panelCount: body.panelCount,
      serviceId: body.serviceId || null,
      packageId: body.packageId || null,
      contractId: body.contractId || null,
      visitCount: body.visitCount || 1,
      discountAmount: body.discountAmount || 0,
      taxRatePct: body.taxRatePct !== undefined ? Number(body.taxRatePct) : 0,
      cityId: body.cityId || null,
      businessUnitId: body.businessUnitId || null,
    });
    return sendSuccess(res, { quote });
  }

  // POST /api/v1/asset-verifications/assets/:assetType/:assetId/flag-recheck
  const flagMatch = subPath.match(/^\/assets\/(vehicle|solar)\/([^/]+)\/flag-recheck$/);
  if (method === 'POST' && flagMatch) {
    orgScopeService.assertPermission(scope, 'ops.work.verify');
    const assetType = flagMatch[1];
    const assetId = decodeURIComponent(flagMatch[2]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const result = await avService.flagAssetForRecheck(db, {
      assetType,
      assetId,
      reason: body.reason || null,
      actor: actorName,
      scope,
    });
    return sendSuccess(res, result);
  }

  // POST /api/v1/asset-verifications/contracts/:contractId/amendment-apply
  const amendMatch = subPath.match(/^\/contracts\/([^/]+)\/amendment-apply$/);
  if (method === 'POST' && amendMatch) {
    orgScopeService.assertPermission(scope, 'ops.contracts.manage');
    const contractId = decodeURIComponent(amendMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (!body.amendmentId) {
      return sendError(res, 'amendmentId is required', 400, 'VALIDATION_ERROR');
    }
    const result = await avService.applySolarAmcAmendment(db, {
      contractId,
      amendmentId: body.amendmentId,
      actor: actorName,
      scope,
    });
    return sendSuccess(res, result);
  }

  // GET /api/v1/asset-verifications (queue listing)
  if (method === 'GET' && (subPath === '' || subPath === '/')) {
    orgScopeService.assertPermission(scope, 'org.read');
    const params = [];
    const conds = buildScopeWhere(scope, 'avr', params);
    const statusFilter = query?.get('status');
    if (statusFilter && statusFilter !== 'all') {
      if (statusFilter === 'open') {
        conds.push(`avr.status IN ('pending_review', 'conflict_review')`);
      } else {
        params.push(statusFilter);
        conds.push(`avr.status = $${params.length}`);
      }
    }
    const assetType = query?.get('assetType');
    if (assetType && ['vehicle', 'solar'].includes(assetType)) {
      params.push(assetType);
      conds.push(`avr.asset_type = $${params.length}`);
    }
    const search = (query?.get('search') || '').trim().toLowerCase();
    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conds.push(`(
        LOWER(COALESCE(c.name, '')) LIKE $${idx} OR
        COALESCE(c.phone, '') LIKE $${idx} OR
        LOWER(COALESCE(avr.request_number, '')) LIKE $${idx} OR
        LOWER(COALESCE(v.registration_no, '')) LIKE $${idx} OR
        LOWER(COALESCE(v.car_model, '')) LIKE $${idx} OR
        LOWER(COALESCE(si.site_label, '')) LIKE $${idx}
      )`);
    }
    const limit = Math.min(200, Math.max(1, Number(query?.get('limit') || 50)));
    const offset = Math.max(0, Number(query?.get('offset') || 0));
    const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const r = await db.query(
      `SELECT avr.*,
              c.name AS customer_name, c.phone AS customer_phone, c.customer_code,
              v.registration_no AS current_registration_no, v.car_model, v.car_color, v.seater_type, v.verification_status AS vehicle_verification_status,
              si.site_label, si.panel_count AS current_panel_count, si.kw_load, si.is_estimated, si.verification_status AS solar_verification_status,
              loc.label AS location_label, loc.address_text,
              b.booking_status, b.total_amount AS booking_total_amount, b.paid_amount AS booking_paid_amount, b.commercial_status,
              cnt.contract_number, cnt.status AS contract_status,
              cv.registration_no AS conflict_registration_no,
              cc.name AS conflict_customer_name,
              st.name AS staff_name, st.staff_code AS staff_code,
              bd.document_number AS finance_document_number,
              ca.id AS amendment_id, ca.after_snapshot AS amendment_after_snapshot, ca.price_delta AS amendment_price_delta
       FROM public.asset_verification_requests avr
       JOIN public.customers c ON c.id = avr.customer_id
       LEFT JOIN public.vehicles v ON v.id = avr.vehicle_id
       LEFT JOIN public.solar_installations si ON si.id = avr.solar_installation_id
       LEFT JOIN public.service_locations loc ON loc.id = COALESCE(v.location_id, si.location_id)
       LEFT JOIN public.bookings b ON b.id = avr.booking_id
       LEFT JOIN public.contracts cnt ON cnt.id = avr.contract_id
       LEFT JOIN public.vehicles cv ON cv.id = avr.conflict_vehicle_id
       LEFT JOIN public.customers cc ON cc.id = cv.customer_id
       LEFT JOIN public.staff st ON st.id = avr.submitted_by_staff_id
       LEFT JOIN public.billing_documents bd ON bd.id = avr.finance_document_id
       LEFT JOIN LATERAL (
         SELECT id, after_snapshot, price_delta FROM public.contract_amendments
         WHERE idempotency_key = ('av-amc-prop:' || avr.id::text)
         LIMIT 1
       ) ca ON TRUE
       ${whereSql}
       ORDER BY
         CASE avr.status WHEN 'conflict_review' THEN 0 WHEN 'pending_review' THEN 1 ELSE 2 END,
         avr.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );
    return sendSuccess(res, { requests: r.rows });
  }

  // GET /api/v1/asset-verifications/:id
  const detailMatch = subPath.match(/^\/([^/]+)$/);
  if (method === 'GET' && detailMatch) {
    orgScopeService.assertPermission(scope, 'org.read');
    const id = decodeURIComponent(detailMatch[1]);
    const r = await db.query(
      `SELECT avr.*,
              c.name AS customer_name, c.phone AS customer_phone, c.customer_code,
              v.registration_no AS current_registration_no, v.car_model, v.car_color, v.verification_status AS vehicle_verification_status,
              si.site_label, si.panel_count AS current_panel_count, si.kw_load, si.is_estimated,
              st.name AS staff_name, st.staff_code
       FROM public.asset_verification_requests avr
       JOIN public.customers c ON c.id = avr.customer_id
       LEFT JOIN public.vehicles v ON v.id = avr.vehicle_id
       LEFT JOIN public.solar_installations si ON si.id = avr.solar_installation_id
       LEFT JOIN public.staff st ON st.id = avr.submitted_by_staff_id
       WHERE avr.id = $1::uuid LIMIT 1`,
      [id]
    );
    const row = r.rows[0];
    if (!row) return sendError(res, 'Verification request not found', 404, 'NOT_FOUND');
    avService.assertScopeForRow(scope, row);
    return sendSuccess(res, { request: row });
  }

  // POST /api/v1/asset-verifications/:id/review
  const reviewMatch = subPath.match(/^\/([^/]+)\/review$/);
  if (method === 'POST' && reviewMatch) {
    orgScopeService.assertPermission(scope, 'ops.work.verify');
    const requestId = decodeURIComponent(reviewMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const result = await avService.reviewVerificationRequest(db, {
      requestId,
      decision: body.decision,
      correctedRegistrationNo: body.correctedRegistrationNo ?? null,
      correctedPanelCount: body.correctedPanelCount ?? null,
      reviewReason: body.reviewReason ?? body.reason ?? null,
      expectedRevision: body.expectedRevision ?? null,
      actor: actorName,
      scope,
    });
    return sendSuccess(res, result);
  }

  return false;
}

module.exports = {
  handleAssetVerificationRoute,
};
