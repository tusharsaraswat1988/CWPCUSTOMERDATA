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
    if (usePg) {
      const r = await db.query(
        `UPDATE public.addon_versions SET status = 'published', published_at = CURRENT_TIMESTAMP, published_by = $1 WHERE id = $2 RETURNING *`,
        [actorName, versionId]
      );
      if (!r.rows[0]) return sendError(res, 'Add-on version not found', 404, 'NOT_FOUND');
      return sendSuccess(res, { version: r.rows[0] });
    }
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
    let pkgVer = null;
    let svcVer = null;
    let addonItems = [];
    let solarTiers = body.solarTiers || [];
    if (usePg) {
      const loaded = await catPg.loadQuoteCatalogueEntities({
        packageVersionId: body.packageVersionId || null,
        serviceVersionId: body.serviceVersionId || null,
        addons: body.addons || []
      });
      pkgVer = loaded.packageVersion;
      svcVer = loaded.serviceVersion;
      addonItems = loaded.addons;
      if (!solarTiers.length && loaded.solarTiers.length) {
        solarTiers = loaded.solarTiers;
      }
    } else {
      pkgVer = body.packageVersionId ? cat.store.packageVersions.get(body.packageVersionId) : null;
      svcVer = body.serviceVersionId ? cat.store.serviceVersions.get(body.serviceVersionId) : null;
      addonItems = (body.addons || []).map((a) => ({
        version: cat.store.addonVersions.get(a.addonVersionId),
        quantity: a.quantity
      }));
    }

    const defaultSolarPolicy = pkgVer?.solarPolicyDefaults || {};
    const effectiveSolarPolicy = {
      mode: body.solarPolicy?.mode || 'single_slab',
      isAmc: body.solarPolicy?.isAmc !== undefined ? Boolean(body.solarPolicy.isAmc) : Boolean(defaultSolarPolicy.isAmc),
      visitCount: body.solarPolicy?.visitCount ?? body.visitCount ?? defaultSolarPolicy.visitCount ?? 1
    };

    const quote = pricingService.calculateQuote({
      packageVersion: pkgVer,
      serviceVersion: svcVer,
      addons: addonItems,
      solarTiers,
      cityId: body.cityId || null,
      zoneId: body.zoneId || null,
      vehicleSegment: body.vehicleSegment || '5_seater',
      panelCount: body.panelCount || null,
      coupon: body.coupon || null,
      manualOverride: body.manualOverride || null,
      actorScope: scope,
      taxPolicy: body.taxPolicy || { ratePct: 0, mode: 'exclusive' },
      solarPolicy: effectiveSolarPolicy,
      clientSuppliedPrice: body.unitPrice ?? body.totalAmount ?? body.packagePrice
    });
    return sendSuccess(res, { quote, persistenceMode: usePg ? 'postgresql' : 'memory' });
  }

  // GET /api/v1/catalogue/entitlements/customer/:customerId
  const custEntMatch = subPath.match(/^\/entitlements\/customer\/([^/]+)$/);
  if (method === 'GET' && custEntMatch) {
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    const customerId = decodeURIComponent(custEntMatch[1]);
    if (usePg) {
      const custRes = await db.query(
        'SELECT id, business_unit_id, city_id FROM public.customers WHERE id = $1 LIMIT 1',
        [customerId]
      );
      const customer = custRes.rows[0];
      if (!customer) return sendError(res, 'Customer not found', 404, 'NOT_FOUND');
      if (customer.business_unit_id) {
        orgScopeService.assertBusinessUnitAccess(scope, customer.business_unit_id);
      } else if (!scope.isSuperadmin && scope.businessUnitIds && scope.businessUnitIds.size > 0) {
        return sendError(res, 'Forbidden: Customer is outside assigned business unit scope', 403, 'SCOPE_FORBIDDEN');
      }
      if (customer.city_id) {
        orgScopeService.assertCityAccess(scope, customer.city_id, customer.business_unit_id || null);
      }

      const tblRes = await db.query(
        `SELECT (to_regclass('public.entitlement_accounts') IS NOT NULL) AS ent_ready,
                (to_regclass('public.booking_consumables') IS NOT NULL) AS cons_ready`
      );
      const { ent_ready: entReady, cons_ready: consReady } = tblRes.rows[0] || {};
      let entitlements = [];
      let consumables = [];

      if (entReady) {
        const entRes = await db.query(
          `SELECT ea.*,
                  ps.sale_reference,
                  ps.pricing_snapshot,
                  ps.created_at AS purchased_at,
                  p.name AS package_name,
                  pv.version_number,
                  s.name AS service_name,
                  s.service_code,
                  v.registration_no AS vehicle_registration_no
           FROM public.entitlement_accounts ea
           LEFT JOIN public.purchase_snapshots ps ON ps.id = ea.purchase_snapshot_id
           LEFT JOIN public.packages p ON p.id = ps.package_id
           LEFT JOIN public.package_versions pv ON pv.id = ps.package_version_id
           LEFT JOIN public.services s ON s.id = ea.service_id
           LEFT JOIN public.vehicles v ON v.id = ea.asset_id
           WHERE ea.customer_id = $1
           ORDER BY ea.created_at DESC`,
          [customerId]
        );
        entitlements = entRes.rows;
      }

      if (consReady) {
        const consRes = await db.query(
          `SELECT bc.*,
                  b.start_date AS booking_date,
                  b.status AS booking_status,
                  s.name AS service_name,
                  s.category AS service_category
           FROM public.booking_consumables bc
           JOIN public.bookings b ON b.id = bc.booking_id
           LEFT JOIN public.services s ON s.id = bc.service_id
           WHERE b.customer_id = $1
           ORDER BY bc.created_at DESC`,
          [customerId]
        );
        consumables = consRes.rows;
      }

      return sendSuccess(res, { entitlements, consumables });
    }
    const accounts = ent.getCustomerEntitlements(customerId, { scope });
    return sendSuccess(res, { entitlements: accounts, consumables: [] });
  }

  // GET /api/v1/catalogue/entitlements/:accountId/ledger
  const ledgerMatch = subPath.match(/^\/entitlements\/([^/]+)\/ledger$/);
  if (method === 'GET' && ledgerMatch) {
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    const accountId = decodeURIComponent(ledgerMatch[1]);
    if (usePg) {
      const tblRes = await db.query(
        `SELECT (to_regclass('public.entitlement_accounts') IS NOT NULL AND to_regclass('public.entitlement_ledger') IS NOT NULL) AS ready`
      );
      if (!tblRes.rows[0]?.ready) {
        return sendSuccess(res, { ledger: [] });
      }
      const accRes = await db.query(
        `SELECT ea.id,
                COALESCE(ps.business_unit_id, c.business_unit_id) AS business_unit_id,
                COALESCE(ps.city_id, c.city_id) AS city_id
         FROM public.entitlement_accounts ea
         LEFT JOIN public.purchase_snapshots ps ON ps.id = ea.purchase_snapshot_id
         JOIN public.customers c ON c.id = ea.customer_id
         WHERE ea.id = $1
         LIMIT 1`,
        [accountId]
      );
      const acc = accRes.rows[0];
      if (!acc) return sendError(res, 'Entitlement account not found', 404, 'NOT_FOUND');
      if (acc.business_unit_id) {
        orgScopeService.assertBusinessUnitAccess(scope, acc.business_unit_id);
      } else if (!scope.isSuperadmin && scope.businessUnitIds && scope.businessUnitIds.size > 0) {
        return sendError(res, 'Forbidden: Entitlement is outside assigned business unit scope', 403, 'SCOPE_FORBIDDEN');
      }
      if (acc.city_id) {
        orgScopeService.assertCityAccess(scope, acc.city_id, acc.business_unit_id || null);
      }
      const lRes = await db.query(
        `SELECT * FROM public.entitlement_ledger
         WHERE entitlement_account_id = $1
         ORDER BY created_at DESC
         LIMIT 200`,
        [accountId]
      );
      return sendSuccess(res, { ledger: lRes.rows });
    }
    const ledger = ent.getEntitlementLedger(accountId, { scope });
    return sendSuccess(res, { ledger });
  }

  // POST /api/v1/catalogue/entitlements/issue
  if (method === 'POST' && subPath === '/entitlements/issue') {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      const custRes = await db.query(`SELECT id, business_unit_id, city_id FROM public.customers WHERE id = $1 LIMIT 1`, [body.customerId]);
      const cust = custRes.rows[0];
      if (!cust) return sendError(res, 'Customer not found', 404, 'NOT_FOUND');
      const buId = body.businessUnitId || cust.business_unit_id || null;
      const cityId = body.cityId || cust.city_id || null;
      if (buId) orgScopeService.assertBusinessUnitAccess(scope, buId);
      if (cityId) orgScopeService.assertCityAccess(scope, cityId, buId);
      const validDays = Number(body.validityDays || 30);
      const validTo = body.validTo || new Date(Date.now() + validDays * 86400 * 1000).toISOString();
      const result = await catPg.issueEntitlementAccount({
        saleReference: body.saleReference,
        customerId: body.customerId,
        businessUnitId: buId,
        cityId,
        serviceId: body.serviceId || null,
        assetId: body.assetId || null,
        packageId: body.packageId || null,
        packageVersionId: body.packageVersionId || null,
        purchasedQty: body.purchasedQty || body.quantity || 1,
        validFrom: body.validFrom || null,
        validTo,
        pricingSnapshot: body.pricingQuote || body.pricingSnapshot || {},
        actor: actorName,
        reason: body.reason || 'Package entitlement issued',
        idempotencyKey
      });
      return sendSuccess(res, result, 201);
    }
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
    if (usePg) {
      const result = await catPg.applyEntitlementEvent({
        entitlementAccountId: accountId,
        eventType: 'consume',
        quantity: body.qty || 1,
        workOccurrenceId: body.workOccurrenceId || null,
        idempotencyKey: idempotencyKey || null,
        actor: actorName,
        reason: body.reason || 'Entitlement consumed'
      });
      return sendSuccess(res, result);
    }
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
    if (usePg) {
      const result = await catPg.applyEntitlementEvent({
        entitlementAccountId: accountId,
        eventType: 'reverse',
        quantity: body.qty || 1,
        workOccurrenceId: body.workOccurrenceId || null,
        idempotencyKey: idempotencyKey || null,
        actor: actorName,
        reason: body.reason || 'Admin reversal'
      });
      return sendSuccess(res, result);
    }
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
