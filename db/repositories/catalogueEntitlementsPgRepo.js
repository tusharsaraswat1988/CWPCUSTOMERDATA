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
    const maxRetries = 3;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      let versionNumber = input.versionNumber;
      if (!versionNumber) {
        const maxRes = await runner.query(
          `SELECT COALESCE(MAX(version_number), 0)::int + 1 AS next_ver FROM public.service_versions WHERE service_id = $1`,
          [input.serviceId]
        );
        versionNumber = maxRes.rows[0]?.next_ver || 1;
      }
      try {
        const res = await runner.query(
          `INSERT INTO public.service_versions (
             service_id, version_number, status, all_cities, city_ids, zone_ids,
             effective_from, effective_to, pricing_json, config_json, tax_display_mode
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11)
           RETURNING *`,
          [
            input.serviceId,
            versionNumber,
            input.status || 'draft',
            Boolean(input.allCities),
            input.cityIds || [],
            input.zoneIds || [],
            input.effectiveFrom || null,
            input.effectiveTo || null,
            JSON.stringify(input.pricingJson || {}),
            JSON.stringify(input.configJson || {}),
            input.taxDisplayMode === 'inclusive' ? 'inclusive' : 'exclusive',
          ]
        );
        return res.rows[0];
      } catch (err) {
        if (err && err.code === '23505' && !input.versionNumber && attempt < maxRetries - 1) {
          continue;
        }
        throw err;
      }
    }
  }

  async function createPackageVersion(input, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const maxRetries = 3;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      let versionNumber = input.versionNumber;
      if (!versionNumber) {
        const maxRes = await runner.query(
          `SELECT COALESCE(MAX(version_number), 0)::int + 1 AS next_ver FROM public.package_versions WHERE package_id = $1`,
          [input.packageId]
        );
        versionNumber = maxRes.rows[0]?.next_ver || 1;
      }
      try {
        const res = await runner.query(
          `INSERT INTO public.package_versions (
             package_id, version_number, status, all_cities, city_ids, zone_ids,
             effective_from, effective_to, validity_days, pricing_json, included_services_json, tax_display_mode
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12)
           RETURNING *`,
          [
            input.packageId,
            versionNumber,
            input.status || 'draft',
            Boolean(input.allCities),
            input.cityIds || [],
            input.zoneIds || [],
            input.effectiveFrom || null,
            input.effectiveTo || null,
            Number(input.validityDays || 30),
            JSON.stringify(input.pricingJson || {}),
            JSON.stringify(input.includedServicesJson || []),
            input.taxDisplayMode === 'exclusive' ? 'exclusive' : 'inclusive',
          ]
        );
        return res.rows[0];
      } catch (err) {
        if (err && err.code === '23505' && !input.versionNumber && attempt < maxRetries - 1) {
          continue;
        }
        throw err;
      }
    }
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
  async function createPurchaseSnapshot(input, externalClient = null) {
    const runInTx = externalClient ? (fn) => fn(externalClient) : (fn) => withTransaction(db, fn);
    return runInTx(async (client) => {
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
   * Accepts an optional external transaction `client` so booking/job operations stay atomic.
   */
  async function applyEntitlementEvent({
    entitlementAccountId,
    eventType,
    quantity,
    workOccurrenceId = null,
    entryType = null,
    referenceType = null,
    referenceId = null,
    executionReference = null,
    saleReference = null,
    idempotencyKey = null,
    actor = null,
    reason = null,
    consumeFromReserved = true,
    reverseToReserved = false,
    adjustDelta = null,
    nonMonetaryCancel = false,
    reconcileReservationMismatch = false,
    client: externalClient = null,
  }) {
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty <= 0) {
      throw createConflictError('Entitlement event quantity must be a positive integer', 'INVALID_QTY');
    }

    const ALLOWED_EVENTS = new Set(['issue', 'reserve', 'consume', 'release', 'reverse', 'adjust', 'expire', 'cancel', 'entitlement_cancelled']);
    if (!ALLOWED_EVENTS.has(eventType)) {
      throw createConflictError(`Unsupported entitlement event_type: ${eventType}`, 'INVALID_EVENT_TYPE');
    }
    const resolvedEntryType = entryType || (
      eventType === 'issue'
        ? 'purchase'
        : (eventType === 'entitlement_cancelled'
          ? 'adjust'
          : (eventType === 'cancel' ? (nonMonetaryCancel ? 'adjust' : 'refund') : eventType))
    );

    const runInTx = externalClient ? (fn) => fn(externalClient) : (fn) => withTransaction(db, fn);
    return runInTx(async (client) => {
      await assertReady(client);

      if (idempotencyKey) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['cwp:entitlement-event:' + String(idempotencyKey)]);
        const dup = await client.query(
          `SELECT * FROM public.entitlement_ledger WHERE idempotency_key = $1 LIMIT 1`,
          [idempotencyKey]
        );
        if (dup.rows[0]) {
          const previous = dup.rows[0];
          if (String(previous.entitlement_account_id) !== String(entitlementAccountId) || previous.event_type !== eventType || Number(previous.quantity) !== qty) {
            throw createConflictError('Entitlement request key belongs to a different event', 'IDEMPOTENCY_CONFLICT');
          }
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

      if (eventType === 'reserve') {
        reserved += qty;
      } else if (eventType === 'consume') {
        const fromRes = consumeFromReserved ? Math.min(reserved, qty) : 0;
        reserved -= fromRes;
        consumed += qty;
      } else if (eventType === 'release') {
        if (reserved < qty) {
          throw createConflictError('Cannot release more entitlement credits than reserved', 'INVALID_RELEASE_QUANTITY');
        }
        reserved -= qty;
      } else if (eventType === 'reverse') {
        if (consumed < qty) {
          throw createConflictError('Cannot reverse more entitlement credits than consumed', 'INVALID_REVERSAL_QUANTITY');
        }
        consumed -= qty;
        if (reverseToReserved) {
          reserved += qty;
        }
      } else if (eventType === 'adjust') {
        adjusted += (adjustDelta !== null && adjustDelta !== undefined) ? Number(adjustDelta) : qty;
      } else if (eventType === 'expire') {
        if (reserved > 0 && !reconcileReservationMismatch) {
          throw createConflictError('Active reserved credits must be released before expiring entitlement account', 'ENTITLEMENT_RESERVATION_ACTIVE');
        }
        expired += qty;
      } else if (eventType === 'entitlement_cancelled' || (eventType === 'cancel' && nonMonetaryCancel)) {
        if (reserved > 0 && !reconcileReservationMismatch) {
          throw createConflictError('Active reserved credits must be released before cancelling entitlement account', 'ENTITLEMENT_RESERVATION_ACTIVE');
        }
        adjusted -= qty;
      } else if (eventType === 'cancel') {
        const releasedRes = Math.min(reserved, qty);
        reserved -= releasedRes;
        refunded += qty;
      }

      const balanceAfter = purchased + adjusted - reserved - consumed - expired - refunded;
      if (balanceAfter < 0) {
        throw createConflictError('Insufficient entitlement balance for operation', 'ENTITLEMENT_OVERDRAWN');
      }

      const nextStatus = (eventType === 'cancel' || eventType === 'entitlement_cancelled')
        ? 'cancelled'
        : (eventType === 'expire'
          ? 'expired'
          : (balanceAfter === 0 && reserved === 0 ? 'exhausted' : 'active'));
      const updated = await client.query(
        `UPDATE public.entitlement_accounts
         SET reserved_qty = $2, consumed_qty = $3, adjusted_qty = $4,
             expired_qty = $5, refunded_qty = $6, remaining_qty = $7, status = $8,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [entitlementAccountId, reserved, consumed, adjusted, expired, refunded, balanceAfter, nextStatus]
      );

      // Append-only ledger insert — never updates or deletes existing rows
      const ledgerRes = await client.query(
        `INSERT INTO public.entitlement_ledger (
           entitlement_account_id, entry_type, event_type, quantity, balance_after,
           reference_type, reference_id, sale_reference, execution_reference,
           work_occurrence_id, idempotency_key, actor, reason
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         RETURNING *`,
        [
          entitlementAccountId,
          resolvedEntryType,
          eventType,
          qty,
          balanceAfter,
          referenceType || null,
          referenceId ? String(referenceId) : null,
          saleReference || null,
          executionReference ? String(executionReference) : null,
          workOccurrenceId || null,
          idempotencyKey || null,
          actor || 'system',
          reason || null
        ]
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
          taxDisplayMode: row.tax_display_mode || 'exclusive',
          assetType: pj.assetType || 'vehicle',
          items: Array.isArray(row.included_services_json) ? row.included_services_json : [],
          config: pj.planConfig || pj,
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
                  EXISTS(SELECT 1 FROM public.package_items pi JOIN public.services s ON s.id = pi.service_id WHERE pi.package_id = p.id AND s.category IN ('dcc','car_wash','detailing')) AS has_car,
                  COALESCE(
                    (SELECT json_agg(json_build_object('quantity', pi.quantity, 'frequency', pi.frequency, 'category', s.category))
                     FROM public.package_items pi JOIN public.services s ON s.id = pi.service_id
                     WHERE pi.package_id = p.id),
                    '[]'::json
                  ) AS items_json
           FROM public.packages p
           WHERE p.id = $1::uuid
           LIMIT 1`,
          [packageVersionId]
        );
        const p = pRes.rows[0];
        if (p) {
          const itemsArr = Array.isArray(p.items_json) ? p.items_json : [];
          const solarItem = itemsArr.find((it) => it && it.category === 'solar');
          const { resolveSolarVisitCount } = require('./catalogRepo');
          const solarVisitCount = solarItem
            ? resolveSolarVisitCount({
                frequency: solarItem.frequency,
                quantity: solarItem.quantity,
                validityDays: p.validity_days || 365
              })
            : 1;
          const isSolarAmc = Boolean(solarItem && solarItem.frequency && solarItem.frequency !== 'one_time');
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
            solarPolicyDefaults: p.has_solar && !p.has_car ? { isAmc: isSolarAmc, visitCount: solarVisitCount } : null,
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
          taxDisplayMode: row.tax_display_mode || 'exclusive',
          assetType: row.svc_asset_type || pj.assetType || 'vehicle',
          category: (row.config_json && row.config_json.category) || null,
          config: row.config_json || pj.planConfig || {},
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
    idempotencyKey = null,
    client: externalClient = null,
  }) {
    const qty = Number(purchasedQty);
    if (!Number.isInteger(qty) || qty <= 0) {
      throw createConflictError('purchasedQty must be a positive integer', 'INVALID_QTY');
    }
    if (!saleReference || !customerId || !validTo) {
      throw createConflictError('saleReference, customerId, and validTo are required', 'INVALID_INPUT');
    }

    const runInTx = externalClient ? (fn) => fn(externalClient) : (fn) => withTransaction(db, fn);
    return runInTx(async (client) => {
      await assertReady(client);

      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['cwp:entitlement-sale:' + String(saleReference)]);
      const dupSnap = await client.query(
        `SELECT * FROM public.purchase_snapshots WHERE sale_reference = $1 LIMIT 1`,
        [saleReference]
      );
      if (dupSnap.rows[0]) {
        const previous = dupSnap.rows[0];
        const same = (a,b) => String(a || '') === String(b || '');
        if (!same(previous.customer_id, customerId) || !same(previous.business_unit_id, businessUnitId) || !same(previous.city_id, cityId) || !same(previous.package_id, packageId) || !same(previous.package_version_id, packageVersionId)) {
          throw createConflictError('Sale reference belongs to a different purchase', 'IDEMPOTENCY_CONFLICT');
        }
        const existingAcc = await client.query(
          `SELECT * FROM public.entitlement_accounts WHERE purchase_snapshot_id = $1 ORDER BY created_at ASC`,
          [dupSnap.rows[0].id]
        );
        const account = existingAcc.rows[0];
        if (!account || !same(account.asset_id, assetId) || !same(account.service_id, serviceId) || Number(account.purchased_qty) !== qty) {
          throw createConflictError('Sale reference belongs to a different entitlement', 'IDEMPOTENCY_CONFLICT');
        }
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

      const kind = (pricingSnapshot && pricingSnapshot.entitlementKind) || (serviceId ? 'wash_credit' : 'custom');
      const accRes = await client.query(
        `INSERT INTO public.entitlement_accounts (
           purchase_snapshot_id, customer_id, service_id, asset_id, entitlement_kind,
           purchased_qty, adjusted_qty, reserved_qty, consumed_qty, expired_qty, refunded_qty, remaining_qty,
           valid_from, valid_to, status
         ) VALUES ($1, $2, $3, $4, $5, $6, 0, 0, 0, 0, 0, $6, COALESCE($7::timestamptz, CURRENT_TIMESTAMP), $8::timestamptz, 'active')
         RETURNING *`,
        [snapshot.id, customerId, serviceId || null, assetId || null, kind, qty, validFrom || null, validTo]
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

  /**
   * P1-07 Booking-to-Entitlement Bridge:
   * Issues an immutable purchase_snapshot + canonical entitlement_accounts + 'issue' ledger rows
   * inside the caller's booking-creation transaction for all non-DCC provisioned items.
   */
  async function issueBookingEntitlements({
    booking,
    provisionedItems = [],
    addons = [],
    pricingSnapshot = null,
    forceSnapshot = false,
    actor = 'system',
    client,
  }) {
    if (!booking || !booking.id || !client) return { skipped: true, reason: 'missing_booking_or_client' };
    const ready = await checkReadiness(client);
    if (!ready.ready) throw createConflictError('Booking entitlement schema is not ready', 'ENTITLEMENT_SCHEMA_NOT_READY');

    const items = (provisionedItems || []).filter((it) => it && it.service_category !== 'dcc' && Number(it.total_qty) > 0);
    const addonItems = (addons || []).filter((ad) => ad && (ad.addonId || ad.addon_id) && Number(ad.quantity || 1) > 0);
    // Retain purchase identity for DCC-only bookings with idempotency key or add-ons as well, so retries can replay.
    if (items.length === 0 && addonItems.length === 0 && !pricingSnapshot?.clientIdempotencyKey && !forceSnapshot) return { skipped: true, reason: 'no_credit_items' };

    const saleReference = `BOOKING:${booking.id}`;
    const existingSnap = await client.query(
      `SELECT * FROM public.purchase_snapshots WHERE sale_reference = $1 LIMIT 1`,
      [saleReference]
    );
    if (existingSnap.rows[0]) {
      const existingAccs = await client.query(
        `SELECT * FROM public.entitlement_accounts WHERE purchase_snapshot_id = $1 ORDER BY created_at ASC`,
        [existingSnap.rows[0].id]
      );
      return { snapshot: existingSnap.rows[0], accounts: existingAccs.rows, idempotentReplay: true };
    }

    // Resolve published package_version if available without failing if version catalog hasn't been published yet
    let packageVersionId = null;
    if (booking.package_id) {
      const pvRes = await client.query(
        `SELECT id FROM public.package_versions
         WHERE package_id = $1 AND status = 'published'
         ORDER BY version_number DESC LIMIT 1`,
        [booking.package_id]
      );
      packageVersionId = pvRes.rows[0]?.id || null;
    }

    const toIsoDateOnly = (val) => {
      if (!val) return null;
      if (val instanceof Date) {
        return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(val);
      }
      return String(val).slice(0, 10);
    };

    const startIso = toIsoDateOnly(booking.start_date) || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const defaultValidTo = new Date(Date.parse(`${startIso}T23:59:59+05:30`) + 180 * 86400000).toISOString();

    const snapPayload = pricingSnapshot || {
      source: 'booking_creation',
      bookingId: booking.id,
      packageId: booking.package_id || null,
      serviceId: booking.service_id || null,
      totalAmount: Number(booking.total_amount || 0),
      addons: (addons || []).map((a) => ({ addonId: a.addonId || a.addon_id, quantity: Number(a.quantity || 1), unitPrice: Number(a.unitPrice || 0) })),
    };

    const snapRes = await client.query(
      `INSERT INTO public.purchase_snapshots (
         sale_reference, customer_id, business_unit_id, city_id,
         package_id, package_version_id, pricing_snapshot, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
       RETURNING *`,
      [
        saleReference,
        booking.customer_id,
        booking.business_unit_id || null,
        null,
        booking.package_id || null,
        packageVersionId,
        JSON.stringify(snapPayload),
        actor,
      ]
    );
    const snapshot = snapRes.rows[0];

    const assetId = booking.vehicle_id || booking.solar_id || null;
    const accounts = [];
    for (const item of items) {
      const qty = Math.max(1, Number(item.total_qty));
      const fromIso = toIsoDateOnly(item.valid_from) || startIso;
      const vFrom = `${fromIso}T00:00:00+05:30`;
      const endIso = toIsoDateOnly(item.valid_until || booking.end_date);
      const vTo = endIso
        ? `${endIso}T23:59:59+05:30`
        : defaultValidTo;

      const kindMap = {
        dcc: 'dcc_daily',
        car_wash: 'wash_credit',
        solar: 'solar_visit',
        detailing: 'detailing_visit',
      };
      const entitlementKind = kindMap[String(item.service_category || '').toLowerCase()] || (item.addon_id ? 'addon_credit' : 'wash_credit');

      const accRes = await client.query(
        `INSERT INTO public.entitlement_accounts (
           purchase_snapshot_id, customer_id, service_id, asset_id, entitlement_kind,
           purchased_qty, adjusted_qty, reserved_qty, consumed_qty, expired_qty, refunded_qty, remaining_qty,
           valid_from, valid_to, status
         ) VALUES ($1, $2, $3, $4, $5, $6, 0, 0, 0, 0, 0, $6, $7::timestamptz, $8::timestamptz, 'active')
         RETURNING *`,
        [snapshot.id, booking.customer_id, item.service_id || null, assetId, entitlementKind, qty, vFrom, vTo]
      );
      const account = accRes.rows[0];
      accounts.push(account);

      await client.query(
        `INSERT INTO public.entitlement_ledger (
           entitlement_account_id, event_type, quantity, balance_after,
           idempotency_key, actor, reason
         ) VALUES ($1, 'issue', $2, $2, $3, $4, $5)`,
        [account.id, qty, `issue:booking:${booking.id}:${item.service_id || account.id}`, actor, 'Issued with central booking']
      );
    }

    for (const ad of addonItems) {
      const addonId = ad.addonId || ad.addon_id;
      const qty = Math.max(1, Number(ad.quantity || 1));
      const vFrom = `${startIso}T00:00:00+05:30`;
      const endIso = toIsoDateOnly(booking.end_date);
      const vTo = endIso ? `${endIso}T23:59:59+05:30` : defaultValidTo;
      const accRes = await client.query(
        `INSERT INTO public.entitlement_accounts (
           purchase_snapshot_id, customer_id, service_id, addon_id, asset_id, entitlement_kind,
           purchased_qty, adjusted_qty, reserved_qty, consumed_qty, expired_qty, refunded_qty, remaining_qty,
           valid_from, valid_to, status
         ) VALUES ($1, $2, NULL, $3, $4, 'addon_credit', $5, 0, 0, 0, 0, 0, $5, $6::timestamptz, $7::timestamptz, 'active')
         RETURNING *`,
        [snapshot.id, booking.customer_id, addonId, assetId, qty, vFrom, vTo]
      );
      const addonAccount = accRes.rows[0];
      accounts.push(addonAccount);

      await client.query(
        `INSERT INTO public.entitlement_ledger (
           entitlement_account_id, event_type, quantity, balance_after,
           idempotency_key, actor, reason
         ) VALUES ($1, 'issue', $2, $2, $3, $4, $5)`,
        [addonAccount.id, qty, `issue:booking:${booking.id}:addon:${addonId}`, actor, 'Add-on entitlement issued with central booking']
      );
    }

    return { snapshot, accounts, idempotentReplay: false };
  }

  /**
   * Synchronizes reserve/consume/release/reverse/cancel transitions from bookings/service_jobs
   * into canonical 052 entitlement_accounts + append-only entitlement_ledger inside the same TX.
   */
  async function syncBookingEntitlementEvent({
    bookingId,
    serviceId = null,
    addonId = null,
    eventType,
    quantity = 1,
    workOccurrenceId = null,
    idempotencyKey = null,
    actor = 'system',
    reason = null,
    reverseToReserved = false,
    client,
  }) {
    if (!bookingId || !client) return { synced: false, reason: 'missing_booking_or_client' };
    const ready = await checkReadiness(client);
    if (!ready.ready) throw createConflictError('Booking entitlement schema is not ready', 'ENTITLEMENT_SCHEMA_NOT_READY');

    const saleRef = `BOOKING:${bookingId}`;
    const snapRes = await client.query(
      `SELECT id FROM public.purchase_snapshots WHERE sale_reference = $1 LIMIT 1`,
      [saleRef]
    );
    if (!snapRes.rows[0]) {
      return { synced: false, reason: 'no_booking_snapshot', legacyOnly: true };
    }
    const snapshotId = snapRes.rows[0].id;

    if (eventType === 'cancel') {
      const accsRes = await client.query(
        `SELECT * FROM public.entitlement_accounts
         WHERE purchase_snapshot_id = $1 AND status <> 'cancelled'
         ORDER BY created_at ASC
         FOR UPDATE`,
        [snapshotId]
      );
      const results = [];
      for (const acc of accsRes.rows) {
        const cancelQty = Number(acc.remaining_qty || 0) + Number(acc.reserved_qty || 0);
        if (cancelQty <= 0) {
          await client.query(
            `UPDATE public.entitlement_accounts SET status = 'cancelled' WHERE id = $1`,
            [acc.id]
          );
          continue;
        }
        const ev = await applyEntitlementEvent({
          entitlementAccountId: acc.id,
          eventType: 'cancel',
          quantity: cancelQty,
          workOccurrenceId,
          idempotencyKey: idempotencyKey ? `${idempotencyKey}:${acc.id}` : `cancel:booking:${bookingId}:${acc.id}`,
          actor,
          reason: reason || 'Booking cancelled',
          client,
        });
        results.push(ev);
      }
      return { synced: true, events: results };
    }

    const accRes = addonId
      ? await client.query(
          `SELECT * FROM public.entitlement_accounts
           WHERE purchase_snapshot_id = $1
             AND addon_id = $2::uuid
             AND entitlement_kind = 'addon_credit'
           ORDER BY (status = 'active') DESC, created_at ASC
           LIMIT 2`,
          [snapshotId, addonId]
        )
      : await client.query(
          `SELECT * FROM public.entitlement_accounts
           WHERE purchase_snapshot_id = $1
             AND entitlement_kind <> 'addon_credit'
             AND ($2::uuid IS NULL OR service_id = $2::uuid)
           ORDER BY (status = 'active') DESC,
                    created_at ASC
           LIMIT 2`,
          [snapshotId, serviceId || null]
        );
    if (accRes.rows.length > 1) throw createConflictError('Ambiguous entitlement account for booking service', 'ENTITLEMENT_ACCOUNT_AMBIGUOUS');
    const targetAccount = accRes.rows[0];
    if (!targetAccount) {
      throw createConflictError('No matching entitlement account for booking service', 'ENTITLEMENT_ACCOUNT_NOT_FOUND');
    }

    const ev = await applyEntitlementEvent({
      entitlementAccountId: targetAccount.id,
      eventType,
      quantity,
      workOccurrenceId,
      idempotencyKey,
      actor,
      reason,
      consumeFromReserved: !addonId,
      reverseToReserved,
      client,
    });
    return { synced: true, event: ev };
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
    issueBookingEntitlements,
    syncBookingEntitlementEvent,
  };
}

module.exports = {
  createCatalogueEntitlementsPgRepo,
  withTransaction,
  createPersistenceUnavailableError,
};
