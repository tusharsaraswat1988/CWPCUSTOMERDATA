/**
 * Track B1 — Workstream D: DCC & Solar Contract Management PostgreSQL Adapter
 * Target Migration: 054_phase5_contract_management.sql (NOT YET EXECUTED)
 *
 * Enforces:
 *   - Preserves legacy public.subscriptions & public.subscription_vehicles intact
 *   - Append-only contract_events & immutable contract_amendments
 *   - Asset-specific solar_inspection_records with panel count snapshots
 *   - Parameterized SQL, explicit transactions, idempotency, zero silent fallback
 */
'use strict';

const defaultDb = require('../index');
const { withTransaction, createPersistenceUnavailableError } = require('./catalogueEntitlementsPgRepo');

function createContractsPgRepo({ db = defaultDb } = {}) {
  async function checkReadiness(client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT (
         to_regclass('public.contracts') IS NOT NULL AND
         to_regclass('public.contract_staff_assignments') IS NOT NULL AND
         to_regclass('public.contract_amendments') IS NOT NULL AND
         to_regclass('public.contract_events') IS NOT NULL AND
         to_regclass('public.solar_inspection_records') IS NOT NULL
       ) AS ready`
    );
    return {
      ready: Boolean(res.rows[0] && res.rows[0].ready),
      persistenceMode: res.rows[0] && res.rows[0].ready ? 'postgresql' : 'unavailable',
      requiredMigration: '054_phase5_contract_management.sql',
    };
  }

  async function assertReady(client = null) {
    const status = await checkReadiness(client);
    if (!status.ready) {
      throw createPersistenceUnavailableError('Phase 5 PostgreSQL schema (migration 054) is not ready');
    }
    return status;
  }

  async function createContract(input) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      if (input.idempotencyKey) {
        const dup = await client.query(
          `SELECT * FROM public.contracts WHERE idempotency_key = $1 LIMIT 1`,
          [input.idempotencyKey]
        );
        if (dup.rows[0]) return { contract: dup.rows[0], idempotentReplay: true };
      }

      const res = await client.query(
        `INSERT INTO public.contracts (
           contract_number, contract_type, status, customer_id, asset_id, asset_type,
           business_unit_id, city_id, zone_id, service_id, package_id,
           catalogue_version_id, catalogue_version_number, commercial_snapshot,
           start_date, end_date, first_booking_date, billing_frequency, service_frequency,
           validity_rules, renewal_policy, cancellation_policy, purchase_snapshot_id,
           parent_contract_id, assigned_staff_id, idempotency_key, created_by
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9, $10, $11,
           $12, $13, $14::jsonb,
           $15::date, $16::date, $17::date, $18, $19,
           $20::jsonb, $21::jsonb, $22::jsonb, $23,
           $24, $25, $26, $27
         ) RETURNING *`,
        [
          input.contractNumber,
          input.contractType,
          input.status || 'draft',
          input.customerId,
          input.assetId || null,
          input.assetType || 'vehicle',
          input.businessUnitId || null,
          input.cityId || null,
          input.zoneId || null,
          input.serviceId || null,
          input.packageId || null,
          input.catalogueVersionId || null,
          input.catalogueVersionNumber || null,
          JSON.stringify(input.commercialSnapshot || {}),
          input.startDate,
          input.endDate,
          input.firstBookingDate || null,
          input.billingFrequency || 'monthly',
          input.serviceFrequency || 'daily',
          JSON.stringify(input.validityRules || {}),
          JSON.stringify(input.renewalPolicy || {}),
          JSON.stringify(input.cancellationPolicy || {}),
          input.purchaseSnapshotId || null,
          input.parentContractId || null,
          input.assignedStaffId || null,
          input.idempotencyKey || null,
          input.actor || null,
        ]
      );
      const contract = res.rows[0];

      await client.query(
        `INSERT INTO public.contract_events (contract_id, event_type, from_status, to_status, actor, reason)
         VALUES ($1, 'created', NULL, $2, $3, $4)`,
        [contract.id, contract.status, input.actor || null, input.reason || 'Contract created']
      );

      return { contract, idempotentReplay: false };
    });
  }

  async function appendAmendment(input) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      if (input.idempotencyKey) {
        const dup = await client.query(
          `SELECT * FROM public.contract_amendments WHERE idempotency_key = $1 LIMIT 1`,
          [input.idempotencyKey]
        );
        if (dup.rows[0]) return { amendment: dup.rows[0], idempotentReplay: true };
      }

      const res = await client.query(
        `INSERT INTO public.contract_amendments (
           contract_id, amendment_type, before_snapshot, after_snapshot,
           price_delta, reason, idempotency_key, amended_by
         ) VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6, $7, $8)
         RETURNING *`,
        [
          input.contractId,
          input.amendmentType,
          JSON.stringify(input.beforeSnapshot || {}),
          JSON.stringify(input.afterSnapshot || {}),
          Number(input.priceDelta || 0),
          input.reason || null,
          input.idempotencyKey || null,
          input.actor || null,
        ]
      );
      return { amendment: res.rows[0], idempotentReplay: false };
    });
  }

  async function recordSolarInspection(input, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const res = await runner.query(
      `INSERT INTO public.solar_inspection_records (
         contract_id, customer_id, asset_id, work_occurrence_id, booking_id,
         panel_count_checked, pre_clean_output_kw, post_clean_output_kw,
         inverter_status, hotspot_detected, water_used_liters, technician_id, notes
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING *`,
      [
        input.contractId,
        input.customerId,
        input.assetId,
        input.workOccurrenceId || null,
        input.bookingId || null,
        Number(input.panelCountChecked),
        input.preCleanOutputKw ?? null,
        input.postCleanOutputKw ?? null,
        input.inverterStatus || 'normal',
        Boolean(input.hotspotDetected),
        input.waterUsedLiters ?? null,
        input.technicianId || null,
        input.notes || null,
      ]
    );
    return res.rows[0];
  }

  async function listContracts({ businessUnitId = null, cityId = null, customerId = null, status = null, contractType = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const params = [];
    const where = [];
    if (businessUnitId) { params.push(businessUnitId); where.push(`business_unit_id = $${params.length}`); }
    if (cityId) { params.push(cityId); where.push(`city_id = $${params.length}`); }
    if (customerId) { params.push(customerId); where.push(`customer_id = $${params.length}`); }
    if (status) { params.push(status); where.push(`status = $${params.length}`); }
    if (contractType) { params.push(contractType); where.push(`contract_type = $${params.length}`); }
    const sql = `SELECT * FROM public.contracts${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC`;
    const res = await runner.query(sql, params);
    return res.rows;
  }

  return {
    checkReadiness,
    assertReady,
    createContract,
    appendAmendment,
    recordSolarInspection,
    listContracts,
  };
}

module.exports = {
  createContractsPgRepo,
};
