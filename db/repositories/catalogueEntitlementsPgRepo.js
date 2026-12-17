/**
 * Track B1 — Workstream B: Catalogue, Pricing & Entitlements PostgreSQL Adapter
 * Target Migration: 052_phase3_catalogue_pricing_entitlements.sql (NOT YET EXECUTED)
 *
 * Enforces:
 *   - Parameterized SQL only ($1, $2, ...)
 *   - Explicit transaction boundaries (BEGIN / COMMIT / ROLLBACK)
 *   - Append-only entitlement_ledger (no UPDATE / DELETE on ledger rows)
 *   - Immutable purchase_snapshots (idempotent on sale_reference)
 *   - Row-level FOR UPDATE lock on entitlement_accounts mutations
 *   - Zero silent fallback to in-memory stores
 */
'use strict';

const defaultDb = require('../index');

function createPersistenceUnavailableError(message = 'Phase 3 PostgreSQL schema (migration 052) is not ready') {
  const err = new Error(message);
  err.code = 'PERSISTENCE_UNAVAILABLE';
  err.statusCode = 503;
  return err;
}

function createConflictError(message, code = 'CONFLICT') {
  const err = new Error(message);
  err.code = code;
  err.statusCode = 409;
  return err;
}

async function withTransaction(db, fn) {
  if (typeof db.withTransaction === 'function') {
    return db.withTransaction(fn);
  }
  const client = typeof db.getClient === 'function' ? await db.getClient() : db;
  const managed = client !== db;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    if (managed && typeof client.release === 'function') client.release();
  }
}

function createCatalogueEntitlementsPgRepo({ db = defaultDb } = {}) {
  const REQUIRED_TABLES = [
    'public.service_versions',
    'public.package_versions',
    'public.addon_versions',
    'public.purchase_snapshots',
    'public.entitlement_accounts',
    'public.entitlement_ledger',
  ];

  async function checkReadiness(client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT (
         to_regclass('public.service_versions') IS NOT NULL AND
         to_regclass('public.package_versions') IS NOT NULL AND
         to_regclass('public.addon_versions') IS NOT NULL AND
         to_regclass('public.purchase_snapshots') IS NOT NULL AND
         to_regclass('public.entitlement_accounts') IS NOT NULL AND
         to_regclass('public.entitlement_ledger') IS NOT NULL
       ) AS ready`
    );
    return {
      ready: Boolean(res.rows[0] && res.rows[0].ready),
      persistenceMode: res.rows[0] && res.rows[0].ready ? 'postgresql' : 'unavailable',
      requiredMigration: '052_phase3_catalogue_pricing_entitlements.sql',
      requiredTables: REQUIRED_TABLES,
    };
  }

  async function assertReady(client = null) {
    const status = await checkReadiness(client);
    if (!status.ready) {
      throw createPersistenceUnavailableError();
    }
    return status;
  }

  async function createServiceVersion(input, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const res = await runner.query(
      `INSERT INTO public.service_versions (
         service_id, version_number, status, all_cities, city_ids, zone_ids,
         effective_from, effective_to, pricing_json, config_json
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb)
       RETURNING *`,
      [
        input.serviceId,
        input.versionNumber,
        input.status || 'draft',
        Boolean(input.allCities),
        input.cityIds || [],
        input.zoneIds || [],
        input.effectiveFrom || null,
        input.effectiveTo || null,
        JSON.stringify(input.pricingJson || {}),
        JSON.stringify(input.configJson || {}),
      ]
    );
    return res.rows[0];
  }

  async function createPackageVersion(input, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const res = await runner.query(
      `INSERT INTO public.package_versions (
         package_id, version_number, status, all_cities, city_ids, zone_ids,
         effective_from, effective_to, validity_days, pricing_json, included_services_json
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb)
       RETURNING *`,
      [
        input.packageId,
        input.versionNumber,
        input.status || 'draft',
        Boolean(input.allCities),
        input.cityIds || [],
        input.zoneIds || [],
        input.effectiveFrom || null,
        input.effectiveTo || null,
        Number(input.validityDays || 30),
        JSON.stringify(input.pricingJson || {}),
        JSON.stringify(input.includedServicesJson || []),
      ]
    );
    return res.rows[0];
  }

  async function createAddonVersion(input, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const res = await runner.query(
      `INSERT INTO public.addon_versions (
         addon_id, version_number, status, all_cities, city_ids,
         applicable_service_codes, applicable_package_codes, min_qty, max_qty, pricing_json
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
       RETURNING *`,
      [
        input.addonId,
        input.versionNumber,
        input.status || 'draft',
        Boolean(input.allCities),
        input.cityIds || [],
        input.applicableServiceCodes || [],
        input.applicablePackageCodes || [],
        Number(input.minQty || 1),
        Number(input.maxQty || 10),
        JSON.stringify(input.pricingJson || {}),
      ]
    );
    return res.rows[0];
  }

  async function listCities({ businessUnitId = null } = {}, client = null) {
    const runner = client || db;
    const params = [];
    const where = ['is_active = TRUE'];
    if (businessUnitId) {
      params.push(businessUnitId);
      where.push(`business_unit_id = $${params.length}`);
    }
    const res = await runner.query(
      `SELECT * FROM public.cities WHERE ${where.join(' AND ')} ORDER BY name ASC`,
      params
    );
    return res.rows;
  }

  async function listZones({ cityId = null } = {}, client = null) {
    const runner = client || db;
    const params = [];
    const where = ['is_active = TRUE'];
    if (cityId) {
      params.push(cityId);
      where.push(`city_id = $${params.length}`);
    }
    const res = await runner.query(
      `SELECT * FROM public.zones WHERE ${where.join(' AND ')} ORDER BY name ASC`,
      params
    );
    return res.rows;
  }

  /**
   * Creates an immutable purchase_snapshot idempotently by sale_reference.
   * Existing snapshots are never mutated.
   */
  async function createPurchaseSnapshot(input) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const existing = await client.query(
        `SELECT * FROM public.purchase_snapshots WHERE sale_reference = $1 LIMIT 1`,
        [input.saleReference]
      );
      if (existing.rows[0]) {
        return { snapshot: existing.rows[0], idempotentReplay: true };
      }
      const inserted = await client.query(
        `INSERT INTO public.purchase_snapshots (
           sale_reference, customer_id, business_unit_id, city_id,
           package_id, package_version_id, pricing_snapshot, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
         RETURNING *`,
        [
          input.saleReference,
          input.customerId,
          input.businessUnitId || null,
          input.cityId || null,
          input.packageId || null,
          input.packageVersionId || null,
          JSON.stringify(input.pricingSnapshot || {}),
          input.createdBy || null,
        ]
      );
      return { snapshot: inserted.rows[0], idempotentReplay: false };
    });
  }

  /**
   * Atomically applies an append-only entitlement_ledger event (`consume`, `reserve`,
   * `release`, `reverse`, `adjust`, `expire`, `cancel`) with row-level lock and idempotency.
   */
  async function applyEntitlementEvent({
    entitlementAccountId,
    eventType,
    quantity,
    workOccurrenceId = null,
    idempotencyKey = null,
    actor = null,
    reason = null,
  }) {
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty <= 0) {
      throw createConflictError('Entitlement event quantity must be a positive integer', 'INVALID_QTY');
    }

    const ALLOWED_EVENTS = new Set(['issue', 'reserve', 'consume', 'release', 'reverse', 'adjust', 'expire', 'cancel']);
    if (!ALLOWED_EVENTS.has(eventType)) {
      throw createConflictError(`Unsupported entitlement event_type: ${eventType}`, 'INVALID_EVENT_TYPE');
    }

    return withTransaction(db, async (client) => {
      await assertReady(client);

      if (idempotencyKey) {
        const dup = await client.query(
          `SELECT * FROM public.entitlement_ledger WHERE idempotency_key = $1 LIMIT 1`,
          [idempotencyKey]
        );
        if (dup.rows[0]) {
          const accRes = await client.query(
            `SELECT * FROM public.entitlement_accounts WHERE id = $1 LIMIT 1`,
            [dup.rows[0].entitlement_account_id]
          );
          return { ledgerEntry: dup.rows[0], account: accRes.rows[0] || null, idempotentReplay: true };
        }
      }

      const accRes = await client.query(
        `SELECT * FROM public.entitlement_accounts WHERE id = $1 FOR UPDATE`,
        [entitlementAccountId]
      );
      const account = accRes.rows[0];
      if (!account) {
        throw createConflictError('Entitlement account not found', 'ENTITLEMENT_NOT_FOUND');
      }

      let reserved = Number(account.reserved_qty || 0);
      let consumed = Number(account.consumed_qty || 0);
      let adjusted = Number(account.adjusted_qty || 0);
      let expired = Number(account.expired_qty || 0);
      let refunded = Number(account.refunded_qty || 0);
      const purchased = Number(account.purchased_qty || 0);

      if (eventType === 'reserve') reserved += qty;
      else if (eventType === 'consume') consumed += qty;
      else if (eventType === 'release') reserved = Math.max(0, reserved - qty);
      else if (eventType === 'reverse') consumed = Math.max(0, consumed - qty);
      else if (eventType === 'adjust') adjusted += qty;
      else if (eventType === 'expire') expired += qty;
      else if (eventType === 'cancel') refunded += qty;

      const balanceAfter = purchased + adjusted - reserved - consumed - expired - refunded;
      if (balanceAfter < 0) {
        throw createConflictError('Insufficient entitlement balance for operation', 'ENTITLEMENT_OVERDRAWN');
      }

      const nextStatus = balanceAfter === 0 ? 'exhausted' : account.status;
      const updated = await client.query(
        `UPDATE public.entitlement_accounts
         SET reserved_qty = $2, consumed_qty = $3, adjusted_qty = $4,
             expired_qty = $5, refunded_qty = $6, remaining_qty = $7, status = $8
         WHERE id = $1
         RETURNING *`,
        [entitlementAccountId, reserved, consumed, adjusted, expired, refunded, balanceAfter, nextStatus]
      );

      // Append-only ledger insert — never updates or deletes existing rows
      const ledgerRes = await client.query(
        `INSERT INTO public.entitlement_ledger (
           entitlement_account_id, event_type, quantity, balance_after,
           work_occurrence_id, idempotency_key, actor, reason
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [entitlementAccountId, eventType, qty, balanceAfter, workOccurrenceId, idempotencyKey, actor, reason]
      );

      return { ledgerEntry: ledgerRes.rows[0], account: updated.rows[0], idempotentReplay: false };
    });
  }

  /**
   * Loads published service/package/addon versions (with DB-only bridge to active base
   * packages/services where migration 052 version rows have not yet been published) plus
   * active solar_pricing_tiers for authoritative server-side pricing quotes.
   */
  async function loadQuoteCatalogueEntities({ packageVersionId = null, serviceVersionId = null, addons = [] } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);

    let packageVersion = null;
    if (packageVersionId) {
      const pvRes = await runner.query(
        `SELECT pv.*, p.name AS pkg_name, p.package_code AS pkg_code, p.price_5_seater AS pkg_p5, p.price_5_plus_seater AS pkg_p5p, p.is_active AS pkg_active
         FROM public.package_versions pv
         JOIN public.packages p ON p.id = pv.package_id
         WHERE pv.id = $1::uuid OR pv.package_id = $1::uuid
         ORDER BY CASE WHEN pv.id = $1::uuid THEN 0 WHEN pv.status = 'published' THEN 1 ELSE 2 END, pv.version_number DESC
         LIMIT 1`,
        [packageVersionId]
      );
      if (pvRes.rows[0]) {
        const row = pvRes.rows[0];
        const pj = row.pricing_json || {};
        packageVersion = {
          id: row.id,
          packageId: row.package_id,
          entityCode: row.pkg_code || row.pkg_name,
          versionNumber: Number(row.version_number || 1),
          status: row.status,
          allCities: Boolean(row.all_cities),
          cityIds: row.city_ids || [],
          zoneIds: row.zone_ids || [],
          effectiveFrom: row.effective_from,
          effectiveTo: row.effective_to,
          assetType: pj.assetType || 'vehicle',
          pricing: {
            ...pj,
            price5Seater: pj.price5Seater ?? pj.price_5_seater ?? (row.pkg_p5 != null ? Number(row.pkg_p5) : undefined),
            price5PlusSeater: pj.price5PlusSeater ?? pj.price_5_plus_seater ?? (row.pkg_p5p != null ? Number(row.pkg_p5p) : undefined)
          }
        };
      } else {
        const pRes = await runner.query(
          `SELECT p.*,
                  EXISTS(SELECT 1 FROM public.package_items pi JOIN public.services s ON s.id = pi.service_id WHERE pi.package_id = p.id AND s.category = 'solar') AS has_solar,
                  EXISTS(SELECT 1 FROM public.package_items pi JOIN public.services s ON s.id = pi.service_id WHERE pi.package_id = p.id AND s.category IN ('dcc','car_wash','detailing')) AS has_car
           FROM public.packages p
           WHERE p.id = $1::uuid
           LIMIT 1`,
          [packageVersionId]
        );
        const p = pRes.rows[0];
        if (p) {
          packageVersion = {
            id: p.id,
            packageId: p.id,
            entityCode: p.package_code || p.name,
            versionNumber: 1,
            status: p.is_active === false ? 'retired' : 'published',
            allCities: true,
            cityIds: [],
            zoneIds: [],
            effectiveFrom: null,
            effectiveTo: null,
            assetType: p.has_solar && !p.has_car ? 'solar' : 'vehicle',
            pricing: {
              price5Seater: p.price_5_seater != null ? Number(p.price_5_seater) : undefined,
              price5PlusSeater: p.price_5_plus_seater != null ? Number(p.price_5_plus_seater) : undefined
            }
          };
        }
      }
    }

    let serviceVersion = null;
    if (serviceVersionId) {
      const svRes = await runner.query(
        `SELECT sv.*, s.name AS svc_name, s.service_code AS svc_code, s.asset_type AS svc_asset_type, s.price_5_seater AS svc_p5, s.price_5_plus_seater AS svc_p5p, s.is_active AS svc_active
         FROM public.service_versions sv
         JOIN public.services s ON s.id = sv.service_id
         WHERE sv.id = $1::uuid OR sv.service_id = $1::uuid
         ORDER BY CASE WHEN sv.id = $1::uuid THEN 0 WHEN sv.status = 'published' THEN 1 ELSE 2 END, sv.version_number DESC
         LIMIT 1`,
        [serviceVersionId]
      );
      if (svRes.rows[0]) {
        const row = svRes.rows[0];
        const pj = row.pricing_json || {};
        serviceVersion = {
          id: row.id,
          serviceId: row.service_id,
          entityCode: row.svc_code || row.svc_name,
          versionNumber: Number(row.version_number || 1),
          status: row.status,
          allCities: Boolean(row.all_cities),
          cityIds: row.city_ids || [],
          zoneIds: row.zone_ids || [],
          effectiveFrom: row.effective_from,
          effectiveTo: row.effective_to,
          assetType: row.svc_asset_type || pj.assetType || 'vehicle',
          pricing: {
            ...pj,
            price5Seater: pj.price5Seater ?? pj.price_5_seater ?? (row.svc_p5 != null ? Number(row.svc_p5) : undefined),
            price5PlusSeater: pj.price5PlusSeater ?? pj.price_5_plus_seater ?? (row.svc_p5p != null ? Number(row.svc_p5p) : undefined)
          }
        };
      } else {
        const sRes = await runner.query(`SELECT * FROM public.services WHERE id = $1::uuid LIMIT 1`, [serviceVersionId]);
        const s = sRes.rows[0];
        if (s) {
          serviceVersion = {
            id: s.id,
            serviceId: s.id,
            entityCode: s.service_code || s.name,
            versionNumber: 1,
            status: s.is_active === false ? 'retired' : 'published',
            allCities: true,
            cityIds: [],
            zoneIds: [],
            effectiveFrom: null,
            effectiveTo: null,
            assetType: s.asset_type || (s.category === 'solar' ? 'solar' : 'vehicle'),
            pricing: {
              price5Seater: s.price_5_seater != null ? Number(s.price_5_seater) : undefined,
              price5PlusSeater: s.price_5_plus_seater != null ? Number(s.price_5_plus_seater) : undefined
            }
          };
        }
      }
    }

    const resolvedAddons = [];
    for (const item of addons || []) {
      const avId = item && (item.addonVersionId || item.addonId);
      if (!avId) continue;
      const avRes = await runner.query(
        `SELECT av.*, a.name AS addon_name, a.price AS addon_price, a.is_active AS addon_active
         FROM public.addon_versions av
         JOIN public.addons a ON a.id = av.addon_id
         WHERE av.id = $1::uuid OR av.addon_id = $1::uuid
         ORDER BY CASE WHEN av.id = $1::uuid THEN 0 WHEN av.status = 'published' THEN 1 ELSE 2 END, av.version_number DESC
         LIMIT 1`,
        [avId]
      );
      if (avRes.rows[0]) {
        const row = avRes.rows[0];
        const pj = row.pricing_json || {};
        resolvedAddons.push({
          quantity: item.quantity ?? 1,
          version: {
            id: row.id,
            entityCode: row.addon_name,
            versionNumber: Number(row.version_number || 1),
            status: row.status,
            allCities: Boolean(row.all_cities),
            cityIds: row.city_ids || [],
            applicableServiceCodes: row.applicable_service_codes || [],
            applicablePackageCodes: row.applicable_package_codes || [],
            minQty: Number(row.min_qty || 1),
            maxQty: Number(row.max_qty || 10),
            pricing: { ...pj, basePrice: pj.basePrice ?? Number(row.addon_price || 0) }
          }
        });
      } else {
        const aRes = await runner.query(`SELECT * FROM public.addons WHERE id = $1::uuid LIMIT 1`, [avId]);
        const a = aRes.rows[0];
        resolvedAddons.push({
          quantity: item.quantity ?? 1,
          version: a ? {
            id: a.id,
            entityCode: a.name,
            versionNumber: 1,
            status: a.is_active === false ? 'retired' : 'published',
            allCities: true,
            cityIds: [],
            applicableServiceCodes: [],
            applicablePackageCodes: [],
            minQty: 1,
            maxQty: 10,
            pricing: { basePrice: Number(a.price || 0) }
          } : null
        });
      }
    }

    let solarTiers = [];
    if ((packageVersion && packageVersion.assetType === 'solar') || (serviceVersion && serviceVersion.assetType === 'solar')) {
      const tRes = await runner.query(`SELECT * FROM public.solar_pricing_tiers WHERE is_active = TRUE ORDER BY min_panels ASC`);
      solarTiers = tRes.rows;
    }

    return { packageVersion, serviceVersion, addons: resolvedAddons, solarTiers };
  }

  /**
   * Atomically creates an immutable purchase_snapshot + entitlement_account + initial
   * append-only entitlement_ledger ('issue') entry, idempotent by saleReference / idempotencyKey.
   */
  async function issueEntitlementAccount({
    saleReference,
    customerId,
    businessUnitId = null,
    cityId = null,
    serviceId = null,
    assetId = null,
    packageId = null,
    packageVersionId = null,
    purchasedQty,
    validFrom = null,
    validTo,
    pricingSnapshot = {},
    actor = 'system',
    reason = 'Package entitlement issued',
    idempotencyKey = null
  }) {
    const qty = Number(purchasedQty);
    if (!Number.isInteger(qty) || qty <= 0) {
      throw createConflictError('purchasedQty must be a positive integer', 'INVALID_QTY');
    }
    if (!saleReference || !customerId || !validTo) {
      throw createConflictError('saleReference, customerId, and validTo are required', 'INVALID_INPUT');
    }

    return withTransaction(db, async (client) => {
      await assertReady(client);

      const dupSnap = await client.query(
        `SELECT * FROM public.purchase_snapshots WHERE sale_reference = $1 LIMIT 1`,
        [saleReference]
      );
      if (dupSnap.rows[0]) {
        const existingAcc = await client.query(
          `SELECT * FROM public.entitlement_accounts WHERE purchase_snapshot_id = $1 ORDER BY created_at ASC`,
          [dupSnap.rows[0].id]
        );
        return {
          snapshot: dupSnap.rows[0],
          account: existingAcc.rows[0] || null,
          accounts: existingAcc.rows,
          idempotentReplay: true
        };
      }

      const snapRes = await client.query(
        `INSERT INTO public.purchase_snapshots (
           sale_reference, customer_id, business_unit_id, city_id,
           package_id, package_version_id, pricing_snapshot, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
         RETURNING *`,
        [
          saleReference,
          customerId,
          businessUnitId || null,
          cityId || null,
          packageId || null,
          packageVersionId || null,
          JSON.stringify(pricingSnapshot || {}),
          actor
        ]
      );
      const snapshot = snapRes.rows[0];

      const accRes = await client.query(
        `INSERT INTO public.entitlement_accounts (
           purchase_snapshot_id, customer_id, service_id, asset_id,
           purchased_qty, adjusted_qty, reserved_qty, consumed_qty, expired_qty, refunded_qty, remaining_qty,
           valid_from, valid_to, status
         ) VALUES ($1, $2, $3, $4, $5, 0, 0, 0, 0, 0, $5, COALESCE($6::timestamptz, CURRENT_TIMESTAMP), $7::timestamptz, 'active')
         RETURNING *`,
        [snapshot.id, customerId, serviceId || null, assetId || null, qty, validFrom || null, validTo]
      );
      const account = accRes.rows[0];

      const ledgerKey = idempotencyKey || `issue:${saleReference}:${account.id}`;
      const ledgerRes = await client.query(
        `INSERT INTO public.entitlement_ledger (
           entitlement_account_id, event_type, quantity, balance_after,
           idempotency_key, actor, reason
         ) VALUES ($1, 'issue', $2, $2, $3, $4, $5)
         RETURNING *`,
        [account.id, qty, ledgerKey, actor, reason]
      );

      return {
        snapshot,
        account,
        accounts: [account],
        ledgerEntry: ledgerRes.rows[0],
        idempotentReplay: false
      };
    });
  }

  return {
    checkReadiness,
    assertReady,
    createServiceVersion,
    createPackageVersion,
    createAddonVersion,
    listCities,
    listZones,
    createPurchaseSnapshot,
    applyEntitlementEvent,
    loadQuoteCatalogueEntities,
    issueEntitlementAccount,
  };
}

module.exports = {
  createCatalogueEntitlementsPgRepo,
  withTransaction,
  createPersistenceUnavailableError,
};
