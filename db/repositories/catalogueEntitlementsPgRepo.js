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
  };
}

module.exports = {
  createCatalogueEntitlementsPgRepo,
  withTransaction,
  createPersistenceUnavailableError,
};
