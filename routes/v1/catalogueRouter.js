/**
 * /api/v1/catalogue Domain Router (Phase 3 — Objective G)
 * Handles Services, Packages, Add-ons, Pricing Quotes, Version Publishing,
 * and Entitlement Lookup / Issuance / Consumption / Reversal.
 */
const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const catalogueService = require('../../services/catalogueService');
const pricingService = require('../../services/pricingService');
const entitlementService = require('../../services/entitlementService');
const defaultDb = require('../../db');
const { createCatalogueEntitlementsPgRepo } = require('../../db/repositories/catalogueEntitlementsPgRepo');

const defaultCatalogueEngine = catalogueService.createCatalogueEngine();
const defaultEntitlementEngine = entitlementService.createEntitlementEngine();

async function handleCatalogueRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }
  if (authContext.actorType !== 'admin') {
    return sendError(res, 'Admin session required', 403, 'FORBIDDEN');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const actorName = scope.username || 'admin';
  const db = deps.db || defaultDb;
  const usePg = !deps.catalogueEngine && !deps.entitlementEngine && db && typeof db.isConfigured === 'function' && db.isConfigured();
  const catPg = usePg ? createCatalogueEntitlementsPgRepo({ db }) : null;
  const cat = deps.catalogueEngine || defaultCatalogueEngine;
  const ent = deps.entitlementEngine || defaultEntitlementEngine;

  // GET /api/v1/catalogue/services
  if (method === 'GET' && subPath === '/services') {
    orgScopeService.assertPermission(scope, 'org.read');
    const cityId = query && query.get('cityId');
    if (cityId) orgScopeService.assertCityAccess(scope, cityId, query.get('businessUnitId') || null);
    if (usePg) {
      const r = await db.query(
        `SELECT s.*, COALESCE(json_agg(sv.*) FILTER (WHERE sv.id IS NOT NULL), '[]') AS versions
         FROM public.services s
         LEFT JOIN public.service_versions sv ON sv.service_id = s.id
         WHERE s.is_active = TRUE
         GROUP BY s.id
         ORDER BY s.sort_order ASC, s.name ASC`
      );
      return sendSuccess(res, { services: r.rows, persistenceMode: 'postgresql' });
    }
    const items = cat.listPublishedServices({ cityId: cityId || null });
    return sendSuccess(res, { services: items });
  }

  // POST /api/v1/catalogue/services (create draft)
  if (method === 'POST' && subPath === '/services') {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (usePg) {
      const version = await catPg.createServiceVersion(body);
      return sendSuccess(res, { version }, 201);
    }
    const version = cat.createServiceDraft({ ...body, actor: actorName });
    return sendSuccess(res, { version }, 201);
  }

  // POST /api/v1/catalogue/services/:versionId/publish
  const pubSvcMatch = subPath.match(/^\/services\/([^/]+)\/publish$/);
  if (method === 'POST' && pubSvcMatch) {
    if (!scope.isSuperadmin && scope.role !== 'business_unit_admin') {
      return sendError(res, 'Catalogue publishing requires superadmin or business_unit_admin', 403, 'PUBLISH_FORBIDDEN');
    }
    const versionId = decodeURIComponent(pubSvcMatch[1]);
    const body = await readJsonBody(req);
    if (usePg) {
      const r = await db.query(
        `UPDATE public.service_versions SET status = 'published', published_at = CURRENT_TIMESTAMP, published_by = $1 WHERE id = $2 RETURNING *`,
        [actorName, versionId]
      );
      if (!r.rows[0]) return sendError(res, 'Service version not found', 404, 'NOT_FOUND');
      return sendSuccess(res, { version: r.rows[0] });
    }
    const version = cat.publishServiceVersion(versionId, { actor: actorName, supersedeOverlapping: !!body.supersedeOverlapping });
    return sendSuccess(res, { version });
  }

  // GET /api/v1/catalogue/packages
  if (method === 'GET' && subPath === '/packages') {
    orgScopeService.assertPermission(scope, 'org.read');
    const cityId = query && query.get('cityId');
    if (cityId) orgScopeService.assertCityAccess(scope, cityId, query.get('businessUnitId') || null);
    if (usePg) {
      const r = await db.query(
        `SELECT p.*, COALESCE(json_agg(pv.*) FILTER (WHERE pv.id IS NOT NULL), '[]') AS versions
         FROM public.packages p
         LEFT JOIN public.package_versions pv ON pv.package_id = p.id
         WHERE p.is_active = TRUE
         GROUP BY p.id
         ORDER BY p.name ASC`
      );
      return sendSuccess(res, { packages: r.rows, persistenceMode: 'postgresql' });
    }
    const items = cat.listPublishedPackages({ cityId: cityId || null });
    return sendSuccess(res, { packages: items });
  }

  // POST /api/v1/catalogue/packages (create draft)
  if (method === 'POST' && subPath === '/packages') {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (usePg) {
      const version = await catPg.createPackageVersion(body);
      return sendSuccess(res, { version }, 201);
    }
    const version = cat.createPackageDraft({ ...body, actor: actorName });
    return sendSuccess(res, { version }, 201);
  }

  // POST /api/v1/catalogue/packages/:versionId/publish
  const pubPkgMatch = subPath.match(/^\/packages\/([^/]+)\/publish$/);
  if (method === 'POST' && pubPkgMatch) {
    if (!scope.isSuperadmin && scope.role !== 'business_unit_admin') {
      return sendError(res, 'Catalogue publishing requires superadmin or business_unit_admin', 403, 'PUBLISH_FORBIDDEN');
    }
    const versionId = decodeURIComponent(pubPkgMatch[1]);
    const body = await readJsonBody(req);
    if (usePg) {
      const r = await db.query(
        `UPDATE public.package_versions SET status = 'published', published_at = CURRENT_TIMESTAMP, published_by = $1 WHERE id = $2 RETURNING *`,
        [actorName, versionId]
      );
      if (!r.rows[0]) return sendError(res, 'Package version not found', 404, 'NOT_FOUND');
      return sendSuccess(res, { version: r.rows[0] });
    }
    const version = cat.publishPackageVersion(versionId, { actor: actorName, supersedeOverlapping: !!body.supersedeOverlapping });
    return sendSuccess(res, { version });
  }

  // GET /api/v1/catalogue/addons
  if (method === 'GET' && subPath === '/addons') {
    orgScopeService.assertPermission(scope, 'org.read');
    const cityId = query && query.get('cityId');
    if (cityId) orgScopeService.assertCityAccess(scope, cityId, query.get('businessUnitId') || null);
    if (usePg) {
      const r = await db.query(
        `SELECT a.*, COALESCE(json_agg(av.*) FILTER (WHERE av.id IS NOT NULL), '[]') AS versions
         FROM public.addons a
         LEFT JOIN public.addon_versions av ON av.addon_id = a.id
         GROUP BY a.id
         ORDER BY a.name ASC`
      );
      return sendSuccess(res, { addons: r.rows, persistenceMode: 'postgresql' });
    }
    const items = cat.listPublishedAddons({ cityId: cityId || null });
    return sendSuccess(res, { addons: items });
  }

  // POST /api/v1/catalogue/addons (create draft)
  if (method === 'POST' && subPath === '/addons') {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (usePg) {
      const version = await catPg.createAddonVersion(body);
      return sendSuccess(res, { version }, 201);
    }
    const version = cat.createAddonDraft({ ...body, actor: actorName });
    return sendSuccess(res, { version }, 201);
  }

  // POST /api/v1/catalogue/addons/:versionId/publish
  const pubAddonMatch = subPath.match(/^\/addons\/([^/]+)\/publish$/);
  if (method === 'POST' && pubAddonMatch) {
    if (!scope.isSuperadmin && scope.role !== 'business_unit_admin') {
      return sendError(res, 'Catalogue publishing requires superadmin or business_unit_admin', 403, 'PUBLISH_FORBIDDEN');
    }
    const versionId = decodeURIComponent(pubAddonMatch[1]);
    const body = await readJsonBody(req);
    const version = cat.publishAddonVersion(versionId, { actor: actorName, supersedeOverlapping: !!body.supersedeOverlapping });
    return sendSuccess(res, { version });
  }

  // POST /api/v1/catalogue/pricing/quote
  if (method === 'POST' && subPath === '/pricing/quote') {
    orgScopeService.assertPermission(scope, 'org.read');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (body.cityId) {
      orgScopeService.assertCityAccess(scope, body.cityId, body.businessUnitId || null);
    }
    const pkgVer = body.packageVersionId ? cat.store.packageVersions.get(body.packageVersionId) : null;
    const svcVer = body.serviceVersionId ? cat.store.serviceVersions.get(body.serviceVersionId) : null;
    const addonItems = (body.addons || []).map((a) => ({
      version: cat.store.addonVersions.get(a.addonVersionId),
      quantity: a.quantity
    }));

    const quote = pricingService.calculateQuote({
      packageVersion: pkgVer,
      serviceVersion: svcVer,
      addons: addonItems,
      solarTiers: body.solarTiers || [],
      cityId: body.cityId || null,
      zoneId: body.zoneId || null,
      vehicleSegment: body.vehicleSegment || '5_seater',
      panelCount: body.panelCount || null,
      coupon: body.coupon || null,
      manualOverride: body.manualOverride || null,
      actorScope: scope,
      taxPolicy: body.taxPolicy || { ratePct: 0, mode: 'exclusive' },
      solarPolicy: body.solarPolicy || { mode: 'single_slab', isAmc: false },
      clientSuppliedPrice: body.unitPrice ?? body.totalAmount ?? body.packagePrice
    });
    return sendSuccess(res, { quote });
  }

  // GET /api/v1/catalogue/entitlements/customer/:customerId
  const custEntMatch = subPath.match(/^\/entitlements\/customer\/([^/]+)$/);
  if (method === 'GET' && custEntMatch) {
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    const customerId = decodeURIComponent(custEntMatch[1]);
    const accounts = ent.getCustomerEntitlements(customerId, { scope });
    return sendSuccess(res, { entitlements: accounts });
  }

  // GET /api/v1/catalogue/entitlements/:accountId/ledger
  const ledgerMatch = subPath.match(/^\/entitlements\/([^/]+)\/ledger$/);
  if (method === 'GET' && ledgerMatch) {
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    const accountId = decodeURIComponent(ledgerMatch[1]);
    const ledger = ent.getEntitlementLedger(accountId, { scope });
    return sendSuccess(res, { ledger });
  }

  // POST /api/v1/catalogue/entitlements/issue
  if (method === 'POST' && subPath === '/entitlements/issue') {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const pkgVer = body.packageVersionId ? cat.store.packageVersions.get(body.packageVersionId) : null;
    const result = ent.issueEntitlements({
      saleReference: body.saleReference,
      customerId: body.customerId,
      businessUnitId: body.businessUnitId,
      cityId: body.cityId,
      assetId: body.assetId,
      assetType: body.assetType || 'vehicle',
      packageVersion: pkgVer || body.packageVersion,
      pricingQuote: body.pricingQuote,
      actor: actorName,
      scope
    });
    return sendSuccess(res, result, 201);
  }

  // POST /api/v1/catalogue/entitlements/:accountId/consume
  const consumeMatch = subPath.match(/^\/entitlements\/([^/]+)\/consume$/);
  if (method === 'POST' && consumeMatch) {
    orgScopeService.assertPermission(scope, 'ops.work.verify');
    const accountId = decodeURIComponent(consumeMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey;
    const result = ent.consumeCredit({
      accountId,
      qty: body.qty || 1,
      idempotencyKey,
      customerId: body.customerId || null,
      businessUnitId: body.businessUnitId || null,
      cityId: body.cityId || null,
      workOccurrenceId: body.workOccurrenceId || null,
      actor: actorName,
      scope
    });
    return sendSuccess(res, result);
  }

  // POST /api/v1/catalogue/entitlements/:accountId/reverse
  const reverseMatch = subPath.match(/^\/entitlements\/([^/]+)\/reverse$/);
  if (method === 'POST' && reverseMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const accountId = decodeURIComponent(reverseMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey;
    const result = ent.reverseConsumption({
      accountId,
      qty: body.qty || 1,
      idempotencyKey,
      customerId: body.customerId || null,
      businessUnitId: body.businessUnitId || null,
      cityId: body.cityId || null,
      reason: body.reason || 'Admin reversal',
      actor: actorName,
      scope
    });
    return sendSuccess(res, result);
  }

  return false;
}

module.exports = {
  handleCatalogueRoute
};
