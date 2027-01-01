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
const featureFlags = require('../../lib/featureFlags');
const defaultDb = require('../../db');
const { createCatalogueEntitlementsPgRepo } = require('../../db/repositories/catalogueEntitlementsPgRepo');
const { createFinanceGstPgRepo } = require('../../db/repositories/financeGstPgRepo');
const solarInstallationsRepo = require('../../db/repositories/solarInstallationsRepo');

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

  // GET /api/v1/catalogue/flags (read-only feature-flag status)
  if (method === 'GET' && subPath === '/flags') {
    orgScopeService.assertPermission(scope, 'org.read');
    return sendSuccess(res, {
      priceBookEnforced: featureFlags.isPriceBookEnforced(),
      gstInQuotes: featureFlags.isGstInQuotesEnabled()
    });
  }

  // GET /api/v1/catalogue/packages/:versionId/slabs or /services/:versionId/slabs
  const getSlabsMatch = subPath.match(/^\/(packages|services)\/([^/]+)\/slabs$/);
  if (method === 'GET' && getSlabsMatch) {
    orgScopeService.assertPermission(scope, 'org.read');
    const kind = getSlabsMatch[1];
    const versionId = decodeURIComponent(getSlabsMatch[2]);
    if (usePg) {
      const col = kind === 'packages' ? 'package_version_id' : 'service_version_id';
      const r = await db.query(
        `SELECT * FROM public.solar_plan_slabs WHERE ${col} = $1 ORDER BY min_panels ASC`,
        [versionId]
      );
      return sendSuccess(res, { slabs: r.rows, persistenceMode: 'postgresql' });
    }
    const map = kind === 'packages' ? cat.store.packageVersions : cat.store.serviceVersions;
    const ver = map.get(versionId);
    return sendSuccess(res, { slabs: ver?.solarSlabs || [] });
  }

  // PUT /api/v1/catalogue/packages/:versionId/slabs or /services/:versionId/slabs
  const putSlabsMatch = subPath.match(/^\/(packages|services)\/([^/]+)\/slabs$/);
  if (method === 'PUT' && putSlabsMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const kind = putSlabsMatch[1];
    const versionId = decodeURIComponent(putSlabsMatch[2]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const planConfig = body.planConfig ? catalogueService.validateSolarPackageConfig(body.planConfig) : null;
    const slabs = catalogueService.validateSolarPlanSlabs(body.slabs);
    const taxDisplayMode = body.taxDisplayMode === 'inclusive' ? 'inclusive' : body.taxDisplayMode === 'exclusive' ? 'exclusive' : null;
    const effectiveFrom = body.effectiveFrom || null;
    const effectiveTo = body.effectiveTo || null;

    if (usePg) {
      const tbl = kind === 'packages' ? 'public.package_versions' : 'public.service_versions';
      const col = kind === 'packages' ? 'package_version_id' : 'service_version_id';
      const saved = await db.withTransaction(async (client) => {
        const cur = await client.query(`SELECT * FROM ${tbl} WHERE id = $1 FOR UPDATE`, [versionId]);
        const row = cur.rows[0];
        if (!row) return null;
        if (row.status === 'published') {
          const err = new Error('Published versions are immutable; create a new draft version to edit.');
          err.statusCode = 409;
          err.code = 'VERSION_IMMUTABLE';
          throw err;
        }
        if (kind === 'packages') {
          const nextPricing = { ...(row.pricing_json || {}), assetType: 'solar', ...(planConfig ? { planConfig } : {}) };
          await client.query(
            `UPDATE public.package_versions
             SET pricing_json = $2::jsonb,
                 validity_days = COALESCE($3, validity_days),
                 tax_display_mode = COALESCE($4, tax_display_mode),
                 effective_from = COALESCE($5, effective_from),
                 effective_to = COALESCE($6, effective_to)
             WHERE id = $1`,
            [versionId, JSON.stringify(nextPricing), planConfig ? planConfig.validity_days : null, taxDisplayMode, effectiveFrom, effectiveTo]
          );
        } else {
          await client.query(
            `UPDATE public.service_versions
             SET config_json = COALESCE($2::jsonb, config_json),
                 tax_display_mode = COALESCE($3, tax_display_mode),
                 effective_from = COALESCE($4, effective_from),
                 effective_to = COALESCE($5, effective_to)
             WHERE id = $1`,
            [versionId, planConfig ? JSON.stringify(planConfig) : null, taxDisplayMode, effectiveFrom, effectiveTo]
          );
        }
        await client.query(`DELETE FROM public.solar_plan_slabs WHERE ${col} = $1`, [versionId]);
        const inserted = [];
        for (const s of slabs) {
          const ins = await client.query(
            `INSERT INTO public.solar_plan_slabs (
               ${col}, slab_label, min_panels, max_panels, per_panel_rate, requires_negotiated_quote, is_active
             ) VALUES ($1, $2, $3, $4, $5, $6, TRUE)
             RETURNING *`,
            [
              versionId,
              s.slab_label || (s.max_panels ? `${s.min_panels}-${s.max_panels}` : `${s.min_panels}+`),
              s.min_panels,
              s.max_panels,
              s.requires_negotiated_quote ? null : s.per_panel_rate,
              Boolean(s.requires_negotiated_quote),
            ]
          );
          inserted.push(ins.rows[0]);
        }
        return inserted;
      });
      if (!saved) return sendError(res, 'Catalogue version not found', 404, 'NOT_FOUND');
      return sendSuccess(res, { slabs: saved, planConfig, persistenceMode: 'postgresql' });
    }

    const map = kind === 'packages' ? cat.store.packageVersions : cat.store.serviceVersions;
    const ver = map.get(versionId);
    if (!ver) return sendError(res, 'Catalogue version not found', 404, 'NOT_FOUND');
    if (planConfig) ver.config = planConfig;
    ver.solarSlabs = slabs;
    if (taxDisplayMode) ver.taxDisplayMode = taxDisplayMode;
    return sendSuccess(res, { slabs, planConfig });
  }

  // DELETE /api/v1/catalogue/packages/:versionId/draft or /services/:versionId/draft
  const delDraftMatch = subPath.match(/^\/(packages|services)\/([^/]+)\/draft$/);
  if (method === 'DELETE' && delDraftMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const kind = delDraftMatch[1];
    const versionId = decodeURIComponent(delDraftMatch[2]);
    if (usePg) {
      const tbl = kind === 'packages' ? 'public.package_versions' : 'public.service_versions';
      const col = kind === 'packages' ? 'package_version_id' : 'service_version_id';
      try {
        const deleted = await db.withTransaction(async (client) => {
          const cur = await client.query(`SELECT id, status FROM ${tbl} WHERE id = $1 FOR UPDATE`, [versionId]);
          const row = cur.rows[0];
          if (!row) return null;
          if (row.status !== 'draft') {
            const err = new Error('Only draft versions can be deleted. Published or retired versions are locked for audit.');
            err.statusCode = 409;
            err.code = 'DRAFT_ONLY';
            throw err;
          }
          await client.query(`DELETE FROM public.solar_plan_slabs WHERE ${col} = $1`, [versionId]);
          await client.query(`DELETE FROM ${tbl} WHERE id = $1`, [versionId]);
          return row;
        });
        if (!deleted) return sendError(res, 'Draft version not found', 404, 'NOT_FOUND');
        return sendSuccess(res, { deleted: true, versionId, persistenceMode: 'postgresql' });
      } catch (err) {
        if (err && err.code === '23503') {
          return sendError(res, 'This draft is already referenced and cannot be deleted.', 409, 'DRAFT_REFERENCED');
        }
        throw err;
      }
    }
    const map = kind === 'packages' ? cat.store.packageVersions : cat.store.serviceVersions;
    const ver = map.get(versionId);
    if (!ver) return sendError(res, 'Draft version not found', 404, 'NOT_FOUND');
    if (ver.status !== 'draft') {
      return sendError(res, 'Only draft versions can be deleted.', 409, 'DRAFT_ONLY');
    }
    map.delete(versionId);
    return sendSuccess(res, { deleted: true, versionId });
  }

  // GET /api/v1/catalogue/services
  if (method === 'GET' && subPath === '/services') {
    orgScopeService.assertPermission(scope, 'org.read');
    const cityId = query && query.get('cityId');
    const includeInactive = query && query.get('includeInactive') === 'true';
    if (cityId) orgScopeService.assertCityAccess(scope, cityId, query.get('businessUnitId') || null);
    if (usePg) {
      const catalogRepo = deps.catalogRepo || require('../../db/repositories').catalog;
      const r = await db.query(
        `SELECT s.*, COALESCE(json_agg(sv.*) FILTER (WHERE sv.id IS NOT NULL), '[]') AS versions
         FROM public.services s
         LEFT JOIN public.service_versions sv ON sv.service_id = s.id
         ${includeInactive ? '' : "WHERE s.is_active = TRUE AND s.archived_at IS NULL AND LOWER(COALESCE(s.status, 'active')) IN ('active', 'published')"}
         GROUP BY s.id
         ORDER BY s.sort_order ASC, s.name ASC`
      );
      const servicesRaw = r.rows.map((row) => ({
        ...row,
        category: catalogRepo.ALLOWED_CATEGORIES.includes(catalogRepo.canonicalizeServiceCategory(row.category, row.service_category_id))
          ? catalogRepo.canonicalizeServiceCategory(row.category, row.service_category_id)
          : (row.category || null),
      }));
      const pubSvcVerIds = servicesRaw
        .flatMap((s) => (Array.isArray(s.versions) ? s.versions : []))
        .filter((v) => v && String(v.status || '').toLowerCase() === 'published' && v.id)
        .map((v) => v.id);
      let slabsBySvcVer = new Map();
      if (pubSvcVerIds.length > 0) {
        const sSlabs = await db.query(
          `SELECT * FROM public.solar_plan_slabs WHERE service_version_id = ANY($1::uuid[]) AND is_active = TRUE ORDER BY min_panels ASC`,
          [pubSvcVerIds]
        ).catch(() => ({ rows: [] }));
        for (const sl of sSlabs.rows) {
          const k = String(sl.service_version_id);
          if (!slabsBySvcVer.has(k)) slabsBySvcVer.set(k, []);
          slabsBySvcVer.get(k).push(sl);
        }
      }
      const services = servicesRaw.map((s) => {
        const pubVer = (Array.isArray(s.versions) ? s.versions : []).find((v) => v && String(v.status || '').toLowerCase() === 'published');
        return {
          ...s,
          solar_slabs: pubVer ? (slabsBySvcVer.get(String(pubVer.id)) || []) : [],
        };
      });
      return sendSuccess(res, { services, persistenceMode: 'postgresql' });
    }
    const items = cat.listPublishedServices({ cityId: cityId || null });
    return sendSuccess(res, { services: items });
  }

  // POST /api/v1/catalogue/services/upsert (catalogue entity upsert)
  if (method === 'POST' && subPath === '/services/upsert') {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const catalogRepo = deps.catalogRepo || require('../../db/repositories').catalog;
    const service = await catalogRepo.saveService(body.service || body);
    return sendSuccess(res, { service });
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
      const version = await db.withTransaction(async (client) => {
        const cur = await client.query(`SELECT * FROM public.service_versions WHERE id = $1 FOR UPDATE`, [versionId]);
        const row = cur.rows[0];
        if (!row) return null;
        await client.query(
          `UPDATE public.service_versions SET status = 'retired'
           WHERE service_id = $1 AND status = 'published' AND id <> $2`,
          [row.service_id, versionId]
        );
        const r = await client.query(
          `UPDATE public.service_versions SET status = 'published', published_at = CURRENT_TIMESTAMP, published_by = $1 WHERE id = $2 RETURNING *`,
          [actorName, versionId]
        );
        return r.rows[0];
      });
      if (!version) return sendError(res, 'Service version not found', 404, 'NOT_FOUND');
      return sendSuccess(res, { version });
    }
    const version = cat.publishServiceVersion(versionId, { actor: actorName, supersedeOverlapping: true });
    return sendSuccess(res, { version });
  }

  // GET /api/v1/catalogue/packages
  if (method === 'GET' && subPath === '/packages') {
    orgScopeService.assertPermission(scope, 'org.read');
    const cityId = query && query.get('cityId');
    const includeInactive = query && query.get('includeInactive') === 'true';
    if (cityId) orgScopeService.assertCityAccess(scope, cityId, query.get('businessUnitId') || null);
    if (usePg) {
      const catalogRepo = deps.catalogRepo || require('../../db/repositories').catalog;
      const pkgRows = await db.query(
        `SELECT p.*, COALESCE(json_agg(pv.* ORDER BY pv.version_number DESC) FILTER (WHERE pv.id IS NOT NULL), '[]') AS versions
         FROM public.packages p
         LEFT JOIN public.package_versions pv ON pv.package_id = p.id
         ${includeInactive ? '' : "WHERE p.is_active = TRUE AND p.archived_at IS NULL AND LOWER(COALESCE(p.status, 'active')) IN ('active', 'published')"}
         GROUP BY p.id
         ORDER BY p.name ASC`
      );
      const versionsByPkg = new Map(pkgRows.rows.map((row) => [String(row.id), row.versions || []]));
      const hydrated = await catalogRepo.hydratePackages(pkgRows.rows, db);
      const pubPkgVerIds = pkgRows.rows
        .flatMap((row) => (Array.isArray(row.versions) ? row.versions : []))
        .filter((v) => v && String(v.status || '').toLowerCase() === 'published' && v.id)
        .map((v) => v.id);
      let slabsByPkgVer = new Map();
      if (pubPkgVerIds.length > 0) {
        const pSlabs = await db.query(
          `SELECT * FROM public.solar_plan_slabs WHERE package_version_id = ANY($1::uuid[]) AND is_active = TRUE ORDER BY min_panels ASC`,
          [pubPkgVerIds]
        ).catch(() => ({ rows: [] }));
        for (const sl of pSlabs.rows) {
          const k = String(sl.package_version_id);
          if (!slabsByPkgVer.has(k)) slabsByPkgVer.set(k, []);
          slabsByPkgVer.get(k).push(sl);
        }
      }
      const packages = hydrated.map((pkg) => {
        const versions = versionsByPkg.get(String(pkg.id)) || [];
        const pubVer = versions.find((v) => v && String(v.status || '').toLowerCase() === 'published');
        return {
          ...pkg,
          versions,
          solar_slabs: pubVer ? (slabsByPkgVer.get(String(pubVer.id)) || []) : [],
        };
      });
      return sendSuccess(res, { packages, persistenceMode: 'postgresql' });
    }
    const items = cat.listPublishedPackages({ cityId: cityId || null });
    return sendSuccess(res, { packages: items });
  }

  // POST /api/v1/catalogue/packages/upsert (catalogue entity upsert)
  if (method === 'POST' && subPath === '/packages/upsert') {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const catalogRepo = deps.catalogRepo || require('../../db/repositories').catalog;
    const pkg = await catalogRepo.savePackage(body.packageData || body);
    if (!pkg) return sendError(res, 'Package not found', 404, 'NOT_FOUND');
    return sendSuccess(res, { package: pkg });
  }

  // GET /api/v1/catalogue/solar-pricing-tiers
  if (method === 'GET' && subPath === '/solar-pricing-tiers') {
    orgScopeService.assertPermission(scope, 'org.read');
    const catalogRepo = deps.catalogRepo || require('../../db/repositories').catalog;
    const tiers = await catalogRepo.findAllSolarTiers();
    return sendSuccess(res, { tiers });
  }

  // POST /api/v1/catalogue/solar-pricing-tiers
  if (method === 'POST' && subPath === '/solar-pricing-tiers') {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const catalogRepo = deps.catalogRepo || require('../../db/repositories').catalog;
    const tier = await catalogRepo.saveSolarTier(body.tier || body);
    return sendSuccess(res, { tier });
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
      const curRes = await db.query(
        `SELECT pv.*, p.name AS package_name
         FROM public.package_versions pv
         LEFT JOIN public.packages p ON p.id = pv.package_id
         WHERE pv.id = $1 LIMIT 1`,
        [versionId]
      );
      const curVer = curRes.rows[0];
      if (!curVer) return sendError(res, 'Package version not found', 404, 'NOT_FOUND');

      const pj = curVer.pricing_json || {};
      const cfg = pj.planConfig || pj;
      const isSolarPlan = Boolean(
        cfg.plan_type || cfg.planType ||
        (curVer.package_name && /solar/i.test(curVer.package_name))
      );
      if (isSolarPlan && (cfg.plan_type || cfg.planType || cfg.visits_count !== undefined || cfg.min_visit_charge !== undefined)) {
        catalogueService.validateSolarPackageConfig(cfg);
      }

      const hasSlabsTbl = await db.query(`SELECT to_regclass('public.solar_plan_slabs') AS r`).catch(() => ({ rows: [{ r: null }] }));
      if (hasSlabsTbl.rows[0]?.r) {
        const slabsRes = await db.query(
          `SELECT * FROM public.solar_plan_slabs WHERE package_version_id = $1 AND is_active = TRUE ORDER BY min_panels ASC`,
          [versionId]
        );
        if (slabsRes.rows.length > 0) {
          catalogueService.validateSolarPlanSlabs(slabsRes.rows);
        }
      }

      const r = await db.withTransaction(async (client) => {
        await client.query(
          `UPDATE public.package_versions SET status = 'retired'
           WHERE package_id = $1 AND status = 'published' AND id <> $2`,
          [curVer.package_id, versionId]
        );
        const pubRes = await client.query(
          `UPDATE public.package_versions SET status = 'published', published_at = CURRENT_TIMESTAMP, published_by = $1 WHERE id = $2 RETURNING *`,
          [actorName, versionId]
        );
        await client.query(
          `UPDATE public.packages SET status = 'active', is_active = TRUE, archived_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [curVer.package_id]
        );
        return pubRes;
      });
      return sendSuccess(res, { version: r.rows[0] });
    }
    const memVer = cat.store.packageVersions.get(versionId);
    if (memVer && memVer.assetType === 'solar' && memVer.config) {
      catalogueService.validateSolarPackageConfig(memVer.config);
      if (Array.isArray(memVer.solarSlabs) && memVer.solarSlabs.length > 0) {
        catalogueService.validateSolarPlanSlabs(memVer.solarSlabs);
      }
    }
    const version = cat.publishPackageVersion(versionId, { actor: actorName, supersedeOverlapping: true });
    return sendSuccess(res, { version });
  }

  // GET /api/v1/catalogue/addons
  if (method === 'GET' && subPath === '/addons') {
    orgScopeService.assertPermission(scope, 'org.read');
    const cityId = query && query.get('cityId');
    const includeInactive = query && query.get('includeInactive') === 'true';
    if (cityId) orgScopeService.assertCityAccess(scope, cityId, query.get('businessUnitId') || null);
    if (usePg) {
      const r = await db.query(
        `SELECT a.*, COALESCE(json_agg(av.*) FILTER (WHERE av.id IS NOT NULL), '[]') AS versions
         FROM public.addons a
         LEFT JOIN public.addon_versions av ON av.addon_id = a.id
         ${includeInactive ? '' : "WHERE a.is_active = TRUE AND a.archived_at IS NULL AND LOWER(COALESCE(a.status, 'active')) IN ('active', 'published')"}
         GROUP BY a.id
         ORDER BY a.name ASC`
      );
      return sendSuccess(res, { addons: r.rows, persistenceMode: 'postgresql' });
    }
    const items = cat.listPublishedAddons({ cityId: cityId || null });
    return sendSuccess(res, { addons: items });
  }

  // POST /api/v1/catalogue/addons/upsert (catalogue entity upsert)
  if (method === 'POST' && subPath === '/addons/upsert') {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const catalogRepo = deps.catalogRepo || require('../../db/repositories').catalog;
    const addon = await catalogRepo.saveAddon(body.addon || body);
    return sendSuccess(res, { addon });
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
      const version = await db.withTransaction(async (client) => {
        const cur = await client.query(`SELECT * FROM public.addon_versions WHERE id = $1 FOR UPDATE`, [versionId]);
        const row = cur.rows[0];
        if (!row) return null;
        await client.query(
          `UPDATE public.addon_versions SET status = 'retired'
           WHERE addon_id = $1 AND status = 'published' AND id <> $2`,
          [row.addon_id, versionId]
        );
        const r = await client.query(
          `UPDATE public.addon_versions SET status = 'published', published_at = CURRENT_TIMESTAMP, published_by = $1 WHERE id = $2 RETURNING *`,
          [actorName, versionId]
        );
        return r.rows[0];
      });
      if (!version) return sendError(res, 'Add-on version not found', 404, 'NOT_FOUND');
      return sendSuccess(res, { version });
    }
    const version = cat.publishAddonVersion(versionId, { actor: actorName, supersedeOverlapping: true });
    return sendSuccess(res, { version });
  }

  // POST /api/v1/catalogue/:kind/:id/archive (replaces hard-delete)
  const archiveMatch = subPath.match(/^\/(packages|services|addons)\/([^/]+)\/archive$/);
  if (method === 'POST' && archiveMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const kind = archiveMatch[1];
    const entityId = decodeURIComponent(archiveMatch[2]);
    if (usePg) {
      const tbl = kind === 'packages' ? 'public.packages' : kind === 'services' ? 'public.services' : 'public.addons';
      const verTbl = kind === 'packages' ? 'public.package_versions' : kind === 'services' ? 'public.service_versions' : 'public.addon_versions';
      const fkCol = kind === 'packages' ? 'package_id' : kind === 'services' ? 'service_id' : 'addon_id';
      const archived = await db.withTransaction(async (client) => {
        const upd = await client.query(
          `UPDATE ${tbl} SET is_active = FALSE, status = 'retired', archived_at = COALESCE(archived_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *`,
          [entityId]
        );
        if (!upd.rows[0]) return null;
        await client.query(`UPDATE ${verTbl} SET status = 'retired' WHERE ${fkCol} = $1 AND status = 'published'`, [entityId]);
        return upd.rows[0];
      });
      if (!archived) return sendError(res, 'Catalogue item not found', 404, 'NOT_FOUND');
      return sendSuccess(res, { archived, persistenceMode: 'postgresql' });
    }
    return sendSuccess(res, { archived: { id: entityId, isActive: false } });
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
    let solarSlabs = body.solarSlabs || null;
    let allowedApproverRoles = ['superadmin'];
    const priceBookEnforced = featureFlags.isPriceBookEnforced();
    const gstInQuotes = featureFlags.isGstInQuotesEnabled();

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
      const hasSlabsTbl = await db.query(`SELECT to_regclass('public.solar_plan_slabs') AS r`).catch(() => ({ rows: [{ r: null }] }));
      if (hasSlabsTbl.rows[0]?.r && (body.packageVersionId || body.serviceVersionId)) {
        const sRes = await db.query(
          `SELECT * FROM public.solar_plan_slabs
           WHERE is_active = TRUE
             AND (($1::uuid IS NOT NULL AND package_version_id = $1) OR ($2::uuid IS NOT NULL AND service_version_id = $2))
           ORDER BY min_panels ASC`,
          [body.packageVersionId || null, body.serviceVersionId || null]
        );
        if (sRes.rows.length > 0) solarSlabs = sRes.rows;
      }
      const roleSetting = await db.query(
        `SELECT value FROM public.app_settings WHERE key = 'negotiated_quote_approver_roles' LIMIT 1`
      ).catch(() => ({ rows: [] }));
      if (Array.isArray(roleSetting.rows[0]?.value?.roles) && roleSetting.rows[0].value.roles.length > 0) {
        allowedApproverRoles = roleSetting.rows[0].value.roles;
      }
    } else {
      pkgVer = body.packageVersionId ? cat.store.packageVersions.get(body.packageVersionId) : null;
      svcVer = body.serviceVersionId ? cat.store.serviceVersions.get(body.serviceVersionId) : null;
      addonItems = (body.addons || []).map((a) => ({
        version: cat.store.addonVersions.get(a.addonVersionId),
        quantity: a.quantity
      }));
      if (!solarSlabs && (pkgVer?.solarSlabs || svcVer?.solarSlabs)) {
        solarSlabs = pkgVer?.solarSlabs || svcVer?.solarSlabs;
      }
    }

    const defaultSolarPolicy = pkgVer?.solarPolicyDefaults || {};
    const effectiveSolarPolicy = {
      mode: body.solarPolicy?.mode || 'single_slab',
      isAmc: body.solarPolicy?.isAmc !== undefined ? Boolean(body.solarPolicy.isAmc) : Boolean(defaultSolarPolicy.isAmc),
      visitCount: body.solarPolicy?.visitCount ?? body.visitCount ?? defaultSolarPolicy.visitCount ?? 1
    };

    // Never trust approver/approverRole from request body; pricingService derives them from actorScope
    const negotiatedQuoteInput = body.negotiatedQuote
      ? { amount: body.negotiatedQuote.amount, reason: body.negotiatedQuote.reason }
      : null;
    const amcDiscountInput = body.amcDiscount
      ? { pct: body.amcDiscount.pct, reason: body.amcDiscount.reason }
      : null;

    let resolvedCustomerId = body.customerId || null;
    let resolvedSolarInstallationId = body.solarInstallationId || null;
    let resolvedBusinessUnitId = body.businessUnitId || null;
    let resolvedCityId = body.cityId || null;
    let resolvedZoneId = body.zoneId || null;
    let resolvedPanelCount = body.panelCount ?? null;

    if (usePg && resolvedSolarInstallationId) {
      const site = await solarInstallationsRepo.findById(resolvedSolarInstallationId, db);
      if (!site) {
        return sendError(res, 'Solar site not found', 404, 'SOLAR_SITE_NOT_FOUND');
      }
      if (resolvedCustomerId && String(site.customer_id) !== String(resolvedCustomerId)) {
        return sendError(res, 'Solar site does not belong to customerId', 400, 'SITE_CUSTOMER_MISMATCH');
      }
      resolvedCustomerId = resolvedCustomerId || site.customer_id;
      const custRes = await db.query(
        'SELECT id, business_unit_id, city_id, zone_id FROM public.customers WHERE id = $1 LIMIT 1',
        [resolvedCustomerId]
      );
      const cust = custRes.rows[0];
      if (cust) {
        if (cust.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, cust.business_unit_id);
        if (cust.city_id) orgScopeService.assertCityAccess(scope, cust.city_id, cust.business_unit_id || null);
        resolvedBusinessUnitId = resolvedBusinessUnitId || site.business_unit_id || cust.business_unit_id || null;
        resolvedCityId = resolvedCityId || site.city_id || cust.city_id || null;
        resolvedZoneId = resolvedZoneId || site.zone_id || cust.zone_id || null;
      }
      if (resolvedPanelCount === null || resolvedPanelCount === undefined || body.saveQuote) {
        resolvedPanelCount = site.panel_count;
      }
    }

    let effectiveTaxPolicy = { ratePct: 0, mode: 'exclusive' };
    if (gstInQuotes) {
      if (body.taxPolicy) {
        effectiveTaxPolicy = body.taxPolicy;
      } else if (usePg && resolvedBusinessUnitId) {
        const finRepo = createFinanceGstPgRepo({ db });
        const gstRow = await finRepo.getGstPolicy({
          businessUnitId: resolvedBusinessUnitId,
          serviceCode: 'solar'
        });
        if (!gstRow) {
          return sendError(
            res,
            'No active GST tax policy configured for this business unit',
            409,
            'TAX_POLICY_MISSING'
          );
        }
        if (gstRow.tax_enabled) {
          if (gstRow.rate_pct === null || gstRow.rate_pct === undefined || !gstRow.seller_gstin || !gstRow.seller_state_code) {
            return sendError(
              res,
              'GST tax policy is incomplete for this business unit',
              409,
              'TAX_POLICY_INCOMPLETE'
            );
          }
          effectiveTaxPolicy = {
            ratePct: Number(gstRow.rate_pct),
            mode: gstRow.tax_mode || 'exclusive'
          };
        }
      }
    }

    const quote = pricingService.calculateQuote({
      packageVersion: pkgVer,
      serviceVersion: svcVer,
      addons: addonItems,
      solarTiers,
      solarSlabs,
      planConfig: pkgVer?.config || pkgVer?.config_json || svcVer?.config || svcVer?.config_json || null,
      negotiatedQuote: negotiatedQuoteInput,
      amcDiscount: amcDiscountInput,
      allowedApproverRoles,
      priceBookEnforced,
      customerId: resolvedCustomerId,
      solarInstallationId: resolvedSolarInstallationId,
      businessUnitId: resolvedBusinessUnitId,
      cityId: resolvedCityId,
      zoneId: resolvedZoneId,
      vehicleSegment: body.vehicleSegment || '5_seater',
      panelCount: resolvedPanelCount,
      pricingModel: body.pricingModel || null,
      slabCalculationMethod: body.slabCalculationMethod || null,
      visitCount: body.visitCount ?? null,
      coupon: body.coupon || null,
      manualOverride: body.manualOverride || null,
      manualDiscount: body.manualDiscount || null,
      actorScope: scope,
      taxPolicy: effectiveTaxPolicy,
      solarPolicy: effectiveSolarPolicy,
      clientSuppliedPrice: body.unitPrice ?? body.totalAmount ?? body.packagePrice
    });

    if (usePg && quote.solarMeta && quote.solarMeta.negotiatedQuote) {
      await db.query(
        `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
         VALUES ('pricing_quote', $1, 'v1.pricing.negotiated_quote', $2, NULL, $3::jsonb)`,
        [
          String(body.packageVersionId || body.serviceVersionId || 'quote'),
          String(quote.solarMeta.negotiatedQuote.approver || actorName),
          JSON.stringify({ ...quote.solarMeta.negotiatedQuote, panelCount: resolvedPanelCount, totalAmount: quote.totalAmount })
        ]
      ).catch(() => {});
    }
    if (usePg && quote.solarMeta && quote.solarMeta.discountAudit) {
      await db.query(
        `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
         VALUES ('pricing_quote', $1, 'v1.pricing.amc_discount_override', $2, $3::jsonb, $4::jsonb)`,
        [
          String(body.packageVersionId || body.serviceVersionId || 'quote'),
          String(quote.solarMeta.discountAudit.approver || actorName),
          JSON.stringify({ discountPct: quote.solarMeta.discountAudit.previousDiscountPct }),
          JSON.stringify({ ...quote.solarMeta.discountAudit, panelCount: resolvedPanelCount, totalAmount: quote.totalAmount })
        ]
      ).catch(() => {});
    }

    let savedQuote = null;
    if (usePg && body.saveQuote) {
      if (!resolvedCustomerId || !resolvedSolarInstallationId) {
        return sendError(res, 'customerId and solarInstallationId are required when saveQuote=true', 400, 'QUOTE_SITE_REQUIRED');
      }
      const quoteNumber = `SQ-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const validUntil = body.validUntil || null;
      const ins = await db.query(
        `INSERT INTO public.solar_quotes (
           quote_number, customer_id, solar_installation_id, business_unit_id, city_id, zone_id,
           package_version_id, service_version_id, panel_count_snapshot, pricing_model,
           slab_calculation_method, visit_count, base_amount, addons_subtotal, discount_amount,
           taxable_subtotal, tax_rate_pct, tax_amount, total_amount, pricing_hash,
           quote_snapshot, status, valid_until, created_by
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9, $10,
           $11, $12, $13, $14, $15,
           $16, $17, $18, $19, $20,
           $21::jsonb, 'quoted', $22::date, $23
         ) RETURNING *`,
        [
          quoteNumber,
          resolvedCustomerId,
          resolvedSolarInstallationId,
          resolvedBusinessUnitId,
          resolvedCityId,
          resolvedZoneId,
          pkgVer ? pkgVer.id : null,
          svcVer ? svcVer.id : null,
          Number(resolvedPanelCount),
          quote.pricingModel || 'per_visit_panel',
          quote.slabCalculationMethod || 'single_slab',
          Number(quote.visitCount || 1),
          Number(quote.baseAmount || 0),
          Number(quote.addonsSubtotal || 0),
          Number((quote.discountAmount || 0) + (quote.manualDiscount?.amount || 0)),
          Number(quote.taxableSubtotal || 0),
          Number(quote.taxRatePct || 0),
          Number(quote.taxAmount || 0),
          Number(quote.totalAmount || 0),
          quote.pricingHash,
          JSON.stringify(quote),
          validUntil,
          actorName
        ]
      );
      savedQuote = ins.rows[0];
    }

    return sendSuccess(res, {
      quote,
      ...(savedQuote ? { savedQuote } : {}),
      flags: { priceBookEnforced, gstInQuotes },
      persistenceMode: usePg ? 'postgresql' : 'memory'
    });
  }

  // GET /api/v1/catalogue/quotes
  if (method === 'GET' && subPath === '/quotes') {
    orgScopeService.assertPermission(scope, 'org.read');
    if (!usePg) return sendSuccess(res, { quotes: [] });
    const customerId = query && query.get('customerId');
    const solarInstallationId = query && query.get('solarInstallationId');
    const status = query && query.get('status');
    const params = [];
    const where = [];
    if (customerId) { params.push(customerId); where.push(`sq.customer_id = $${params.length}`); }
    if (solarInstallationId) { params.push(solarInstallationId); where.push(`sq.solar_installation_id = $${params.length}`); }
    if (status) { params.push(status); where.push(`sq.status = $${params.length}`); }
    if (!scope.isSuperadmin && scope.businessUnitIds && scope.businessUnitIds.size > 0) {
      params.push(Array.from(scope.businessUnitIds));
      where.push(`sq.business_unit_id = ANY($${params.length}::uuid[])`);
    }
    const sql = `
      SELECT sq.*, c.name AS customer_name, si.site_label, si.panel_count AS current_panel_count
      FROM public.solar_quotes sq
      JOIN public.customers c ON c.id = sq.customer_id
      JOIN public.solar_installations si ON si.id = sq.solar_installation_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY sq.created_at DESC
      LIMIT 100
    `;
    const r = await db.query(sql, params);
    return sendSuccess(res, { quotes: r.rows });
  }

  // GET /api/v1/catalogue/quotes/:id
  const getQuoteMatch = subPath.match(/^\/quotes\/([^/]+)$/);
  if (method === 'GET' && getQuoteMatch) {
    orgScopeService.assertPermission(scope, 'org.read');
    if (!usePg) return sendError(res, 'Quote not found', 404, 'NOT_FOUND');
    const quoteId = decodeURIComponent(getQuoteMatch[1]);
    const r = await db.query(
      `SELECT sq.*, c.name AS customer_name, si.site_label, si.panel_count AS current_panel_count
       FROM public.solar_quotes sq
       JOIN public.customers c ON c.id = sq.customer_id
       JOIN public.solar_installations si ON si.id = sq.solar_installation_id
       WHERE sq.id = $1 LIMIT 1`,
      [quoteId]
    );
    const qRow = r.rows[0];
    if (!qRow) return sendError(res, 'Quote not found', 404, 'NOT_FOUND');
    if (qRow.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, qRow.business_unit_id);
    if (qRow.city_id) orgScopeService.assertCityAccess(scope, qRow.city_id, qRow.business_unit_id || null);
    return sendSuccess(res, { quote: qRow });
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
                  ps.package_name AS snapshot_package_name,
                  ps.package_id,
                  ps.package_version_id,
                  ps.vehicle_id AS snapshot_vehicle_id,
                  ps.location_id AS snapshot_location_id,
                  ps.purchased_at AS snapshot_purchased_at,
                  ps.created_at AS purchased_at,
                  p.name AS package_name,
                  pv.version_number,
                  s.name AS service_name,
                  s.service_code,
                  s.category AS service_category,
                  v.registration_no AS vehicle_registration_no
           FROM public.entitlement_accounts ea
           LEFT JOIN public.purchase_snapshots ps ON ps.id = ea.purchase_snapshot_id
           LEFT JOIN public.packages p ON p.id = ps.package_id
           LEFT JOIN public.package_versions pv ON pv.id = ps.package_version_id
           LEFT JOIN public.services s ON s.id = ea.service_id
           LEFT JOIN public.vehicles v ON v.id = COALESCE(ea.vehicle_id, ea.asset_id)
           WHERE ea.customer_id = $1
           ORDER BY COALESCE(ps.purchased_at, ps.created_at, ea.created_at) DESC,
                    CASE ea.entitlement_kind
                      WHEN 'dcc_daily' THEN 1
                      WHEN 'solar_visit' THEN 2
                      WHEN 'wash_credit' THEN 3
                      WHEN 'detailing_visit' THEN 4
                      WHEN 'addon_credit' THEN 5
                      ELSE 6
                    END ASC,
                    ea.created_at ASC`,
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

  // GET /api/v1/catalogue/entitlements/customer/:customerId/exceptions
  const custExcMatch = subPath.match(/^\/entitlements\/customer\/([^/]+)\/exceptions$/);
  if (method === 'GET' && custExcMatch) {
    orgScopeService.assertPermission(scope, 'crm.customers.read');
    const customerId = decodeURIComponent(custExcMatch[1]);
    if (!usePg) return sendSuccess(res, { exceptions: [] });
    const custRes = await db.query(
      'SELECT id, business_unit_id, city_id FROM public.customers WHERE id = $1 LIMIT 1',
      [customerId]
    );
    const customer = custRes.rows[0];
    if (!customer) return sendError(res, 'Customer not found', 404, 'NOT_FOUND');
    if (customer.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, customer.business_unit_id);
    if (customer.city_id) orgScopeService.assertCityAccess(scope, customer.city_id, customer.business_unit_id || null);
    const { createEntitlementExceptionService } = require('../../services/entitlementExceptionService');
    const excSvc = createEntitlementExceptionService({ db });
    const exceptions = await excSvc.listExpiredPeriodExceptions({ customerId });
    return sendSuccess(res, { exceptions });
  }

  // POST /api/v1/catalogue/entitlements/:accountId/exception
  const entExcMatch = subPath.match(/^\/entitlements\/([^/]+)\/exception$/);
  if (method === 'POST' && entExcMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    orgScopeService.assertPermission(scope, 'ops.work.verify');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const accountId = decodeURIComponent(entExcMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const adminStepUpService = require('../../services/adminStepUpService');
    const stepUp = await adminStepUpService.checkStepUpForRequest({
      req,
      authContext,
      actionKey: 'entitlement.exception.use',
      targetResourceId: accountId,
      payload: {
        entitlementAccountId: accountId,
        operation: body.operation,
        assetId: body.assetId,
        actualServiceDate: body.actualServiceDate,
        staffId: body.staffId,
        reason: body.reason,
      },
    });
    if (!stepUp.ok) {
      return sendError(res, stepUp.error, stepUp.statusCode || 403, stepUp.code || 'STEP_UP_REQUIRED', stepUp.policy);
    }
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey;
    const { createEntitlementExceptionService } = require('../../services/entitlementExceptionService');
    const excSvc = createEntitlementExceptionService({ db });
    const result = await excSvc.executeEntitlementException({
      entitlementAccountId: accountId,
      operation: body.operation,
      assetType: body.assetType || null,
      assetId: body.assetId || null,
      locationId: body.locationId || null,
      actualServiceDate: body.actualServiceDate,
      scheduledTime: body.scheduledTime || null,
      staffId: body.staffId || null,
      reason: body.reason,
      remarks: body.remarks || null,
      idempotencyKey,
      actor: actorName,
      approvalRef: stepUp.id || body.approvalRef || null,
      assertScope: (rec) => {
        if (rec.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, rec.business_unit_id);
        if (rec.city_id) orgScopeService.assertCityAccess(scope, rec.city_id, rec.business_unit_id || null);
      },
    });
    return sendSuccess(res, result, result.idempotentReplay ? 200 : 201);
  }

  // POST /api/v1/catalogue/entitlements/exceptions/:serviceJobId/reverse
  const revExcMatch = subPath.match(/^\/entitlements\/exceptions\/([^/]+)\/reverse$/);
  if (method === 'POST' && revExcMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    orgScopeService.assertPermission(scope, 'ops.work.verify');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const serviceJobId = decodeURIComponent(revExcMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey;
    const { createEntitlementExceptionService } = require('../../services/entitlementExceptionService');
    const excSvc = createEntitlementExceptionService({ db });
    const result = await excSvc.reverseEntitlementException({
      serviceJobId,
      reason: body.reason,
      idempotencyKey,
      actor: actorName,
      assertScope: (rec) => {
        if (rec.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, rec.business_unit_id);
        if (rec.city_id) orgScopeService.assertCityAccess(scope, rec.city_id, rec.business_unit_id || null);
      },
    });
    return sendSuccess(res, result);
  }

  return false;
}

module.exports = {
  handleCatalogueRoute
};
