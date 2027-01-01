/**
 * Track B1 — Workstream D: DCC & Solar Contract Management PostgreSQL Adapter
 * Target Migration: 054_phase5_contract_management.sql (NOT YET EXECUTED)
 *
 * Enforces:
 *   - Canonical contracts & entitlement_accounts lifecycle (replaces retired legacy subscriptions)
 *   - Append-only contract_events & immutable contract_amendments
 *   - Asset-specific solar_inspection_records with panel count snapshots
 *   - Parameterized SQL, explicit transactions, idempotency, zero silent fallback
 */
'use strict';

const defaultDb = require('../index');
const { withTransaction, createPersistenceUnavailableError } = require('./catalogueEntitlementsPgRepo');
const cycleCalendar = require('../../services/cycleCalendarService');
const dccLifecycleDomain = require('../../services/dccLifecycleDomainService');
const { DCC_BOOKING } = require('../../services/dccCancellationImpactService');

const ALLOWED_CONTRACT_TRANSITIONS = Object.freeze({
  draft: ['quoted', 'pending_confirmation', 'active', 'cancelled'],
  quoted: ['pending_confirmation', 'active', 'cancelled', 'expired'],
  pending_confirmation: ['active', 'cancelled', 'on_hold'],
  active: ['suspended', 'on_hold', 'renewal_pending', 'expired', 'cancelled', 'terminated'],
  suspended: ['active', 'on_hold', 'cancelled', 'terminated', 'expired'],
  on_hold: ['active', 'suspended', 'cancelled', 'terminated', 'expired'],
  renewal_pending: ['renewed', 'active', 'expired', 'cancelled'],
  expired: ['renewal_pending', 'renewed'],
  renewed: [],
  cancelled: [],
  terminated: [],
});

function createRepoError(message, statusCode = 400, code = 'CONTRACT_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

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

  // Use the same transaction-scoped vehicle lock as booking creation and cancellation.
  // Linked booking + contract are one purchase, not two competing DCC services.
  async function assertNoOtherDccCoverage(client, assetId, contractId = null) {
    if (!assetId) throw createRepoError('A DCC contract requires a vehicle', 400, 'DCC_VEHICLE_REQUIRED');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['cwp:dcc-vehicle:' + String(assetId).toLowerCase()]);
    const competing = await client.query(`SELECT id FROM public.contracts WHERE asset_id=$1 AND contract_type='dcc' AND status IN ('active','renewal_pending') AND ($2::uuid IS NULL OR id<>$2) LIMIT 1`, [assetId, contractId]);
    if (competing.rows.length) throw createRepoError('Vehicle already has an active DCC contract or pending renewal', 409, 'DUPLICATE_ACTIVE_DCC_CONTRACT');
    const legacy = await client.query(`SELECT b.id FROM public.bookings b WHERE b.vehicle_id=$1 AND b.status='active' AND b.contract_id IS NULL AND ${DCC_BOOKING} LIMIT 1`, [assetId]);
    if (legacy.rows.length) throw createRepoError('Vehicle already has an active DCC booking; reconcile it before activating another contract', 409, 'DUPLICATE_ACTIVE_DCC_BOOKING');
  }

  async function createContract(input, externalClient = null) {
    const exec = async (client) => {
      await assertReady(client);
      if (input.idempotencyKey) {
        const dup = await client.query(
          `SELECT * FROM public.contracts WHERE idempotency_key = $1 LIMIT 1`,
          [input.idempotencyKey]
        );
        if (dup.rows[0]) return { contract: dup.rows[0], idempotentReplay: true };
      }

      const isDcc = String(input.contractType || '').toLowerCase() === 'dcc';
      if (isDcc && ['active','renewal_pending'].includes(input.status)) await assertNoOtherDccCoverage(client,input.assetId);
      const anchorRef = input.firstBookingDate || input.startDate;
      const derivedAnchorDay = isDcc && anchorRef ? cycleCalendar.parseYmd(anchorRef).day : null;
      const anniversaryDay = input.anniversaryDay != null ? Number(input.anniversaryDay) : derivedAnchorDay;
      const cycleNumber = input.cycleNumber != null ? Number(input.cycleNumber) : 1;
      const autoRenew = input.autoRenew !== undefined ? Boolean(input.autoRenew) : true;
      const renewalAdvanceDays = input.renewalAdvanceDays != null ? Number(input.renewalAdvanceDays) : 5;
      const effectiveEndDate = input.endDate || (isDcc && input.startDate
        ? cycleCalendar.computeCycleBounds(input.startDate, cycleNumber, anniversaryDay).endDate
        : input.startDate);

      const res = await client.query(
        `INSERT INTO public.contracts (
           contract_number, contract_type, status, customer_id, asset_id, asset_type,
           business_unit_id, city_id, zone_id, service_id, package_id,
           catalogue_version_id, catalogue_version_number, commercial_snapshot,
           start_date, end_date, first_booking_date, billing_frequency, service_frequency,
           validity_rules, renewal_policy, cancellation_policy, purchase_snapshot_id,
           parent_contract_id, assigned_staff_id, anniversary_day, cycle_number,
           auto_renew, renewal_advance_days,
           asset_sharing_mode, max_eligible_assets, daily_slot_count, rotation_policy,
           idempotency_key, created_by
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9, $10, $11,
           $12, $13, $14::jsonb,
           $15::date, $16::date, $17::date, $18, $19,
           $20::jsonb, $21::jsonb, $22::jsonb, $23,
           $24, $25, $26, $27,
           $28, $29,
           $30, $31, $32, $33,
           $34, $35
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
          effectiveEndDate,
          input.firstBookingDate || null,
          input.billingFrequency || 'monthly',
          input.serviceFrequency || 'daily',
          JSON.stringify(input.validityRules || {}),
          JSON.stringify(input.renewalPolicy || {}),
          JSON.stringify(input.cancellationPolicy || {}),
          input.purchaseSnapshotId || null,
          input.parentContractId || null,
          input.assignedStaffId || null,
          anniversaryDay,
          cycleNumber,
          autoRenew,
          renewalAdvanceDays,
          input.assetSharingMode === 'shared_multi_asset' ? 'shared_multi_asset' : 'single',
          Number(input.maxEligibleAssets || 1),
          Number(input.dailySlotCount || 1),
          input.rotationPolicy || 'none',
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
    };
    return externalClient ? exec(externalClient) : withTransaction(db, exec);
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

      const cur = await client.query(
        `SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`,
        [input.contractId]
      );
      const contract = cur.rows[0];
      if (!contract) throw createRepoError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
      if (typeof input.assertScope === 'function') input.assertScope(contract);
      if (['cancelled', 'terminated', 'renewed'].includes(contract.status)) {
        throw createRepoError(`Cannot amend contract in '${contract.status}' status`, 409, 'INVALID_CONTRACT_TRANSITION');
      }

      const res = await client.query(
        `INSERT INTO public.contract_amendments (
           contract_id, amendment_type, before_snapshot, after_snapshot,
           price_delta, reason, idempotency_key, amended_by
         ) VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6, $7, $8)
         RETURNING *`,
        [
          input.contractId,
          input.amendmentType || 'schedule_change',
          JSON.stringify(input.beforeSnapshot || contract.commercial_snapshot || {}),
          JSON.stringify(input.afterSnapshot || {}),
          Number(input.priceDelta || 0),
          input.reason || null,
          input.idempotencyKey || null,
          input.actor || null,
        ]
      );

      await client.query(
        `INSERT INTO public.contract_events (contract_id, event_type, from_status, to_status, actor, reason, metadata)
         VALUES ($1, 'amended', $2, $2, $3, $4, $5::jsonb)`,
        [
          input.contractId,
          contract.status,
          input.actor || null,
          input.reason || 'Contract amended',
          JSON.stringify({ amendmentId: res.rows[0].id, amendmentType: input.amendmentType || 'schedule_change' }),
        ]
      );

      return { amendment: res.rows[0], idempotentReplay: false };
    });
  }

  async function getContractById(contractId, { assertScope = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const cRes = await runner.query('SELECT * FROM public.contracts WHERE id = $1 LIMIT 1', [contractId]);
    const contract = cRes.rows[0];
    if (!contract) throw createRepoError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    if (typeof assertScope === 'function') assertScope(contract);
    const [evRes, insRes, amendRes, staffRes] = await Promise.all([
      runner.query('SELECT * FROM public.contract_events WHERE contract_id = $1 ORDER BY created_at DESC LIMIT 50', [contractId]),
      runner.query('SELECT * FROM public.solar_inspection_records WHERE contract_id = $1 ORDER BY inspected_at DESC LIMIT 50', [contractId]),
      runner.query('SELECT * FROM public.contract_amendments WHERE contract_id = $1 ORDER BY amended_at DESC LIMIT 50', [contractId]),
      runner.query('SELECT * FROM public.contract_staff_assignments WHERE contract_id = $1 ORDER BY assigned_at DESC LIMIT 50', [contractId]),
    ]);
    return {
      contract,
      events: evRes.rows,
      solarInspections: insRes.rows,
      amendments: amendRes.rows,
      staffAssignments: staffRes.rows,
    };
  }

  async function listContractEvents(contractId, { limit = 100, assertScope = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const cRes = await runner.query('SELECT * FROM public.contracts WHERE id = $1 LIMIT 1', [contractId]);
    const contract = cRes.rows[0];
    if (!contract) throw createRepoError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    if (typeof assertScope === 'function') assertScope(contract);
    const evRes = await runner.query(
      'SELECT * FROM public.contract_events WHERE contract_id = $1 ORDER BY created_at DESC LIMIT $2',
      [contractId, Number(limit || 100)]
    );
    return { contractId: contract.id, events: evRes.rows };
  }

  async function activateContract({
    contractId,
    entitlementQuantity = null,
    cycleNumber = null,
    serviceId = null,
    packageVersionId = null,
    validTo = null,
    idempotencyKey = null,
    actor = 'admin',
    assertScope = null,
  }, externalClient = null) {
    const exec = async (client) => {
      await assertReady(client);

      if (idempotencyKey) {
        const dupLedger = await client.query(
          `SELECT * FROM public.entitlement_ledger WHERE idempotency_key = $1 LIMIT 1`,
          [idempotencyKey]
        );
        if (dupLedger.rows[0]) {
          const cDup = await client.query(`SELECT * FROM public.contracts WHERE id = $1 LIMIT 1`, [contractId]);
          return { contract: cDup.rows[0] || null, idempotentReplay: true };
        }
      }

      const pre = (await client.query('SELECT asset_id,contract_type FROM public.contracts WHERE id=$1',[contractId])).rows[0];
      if (pre?.contract_type === 'dcc' && pre.asset_id) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['cwp:dcc-vehicle:' + String(pre.asset_id).toLowerCase()]);
      const cur = await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [contractId]);
      const contract = cur.rows[0];
      if (!contract) throw createRepoError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(contract);

      if (contract.status === 'active' && contract.purchase_snapshot_id) {
        throw createRepoError('Contract is already active with issued entitlements', 409, 'CONTRACT_ALREADY_ACTIVE');
      }
      if (!['draft', 'quoted', 'pending_confirmation'].includes(contract.status)) {
        throw createRepoError(`Cannot activate contract from status '${contract.status}'`, 409, 'INVALID_CONTRACT_TRANSITION');
      }

      if (contract.contract_type === 'dcc') await assertNoOtherDccCoverage(client,contract.asset_id,contract.id);

      const saleReference = `contract:${contract.id}:v${contract.version_number || 1}`;
      let snapshotRow = contract.purchase_snapshot_id
        ? (await client.query(`SELECT * FROM public.purchase_snapshots WHERE id=$1 AND customer_id=$2 AND business_unit_id IS NOT DISTINCT FROM $3::uuid AND package_id IS NOT DISTINCT FROM $4::uuid LIMIT 1`,[contract.purchase_snapshot_id,contract.customer_id,contract.business_unit_id||null,contract.package_id||null])).rows[0]
        : (await client.query(`SELECT * FROM public.purchase_snapshots WHERE sale_reference = $1 LIMIT 1`,[saleReference])).rows[0];
      if (contract.purchase_snapshot_id && !snapshotRow) throw createRepoError('Contract purchase snapshot does not match customer/business/package',409,'CONTRACT_PURCHASE_SCOPE_MISMATCH');

      if (!snapshotRow) {
        const insSnap = await client.query(
          `INSERT INTO public.purchase_snapshots (
             sale_reference, customer_id, business_unit_id, city_id,
             package_id, package_version_id, pricing_snapshot, created_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
           RETURNING *`,
          [
            saleReference,
            contract.customer_id,
            contract.business_unit_id || null,
            contract.city_id || null,
            contract.package_id || null,
            packageVersionId || contract.catalogue_version_id || null,
            JSON.stringify(contract.commercial_snapshot || {}),
            actor,
          ]
        );
        snapshotRow = insSnap.rows[0];
      }

      const resolvedCycleNumber = (cycleNumber !== null && cycleNumber !== undefined)
        ? Number(cycleNumber)
        : 1;
      if (!Number.isInteger(resolvedCycleNumber) || resolvedCycleNumber < 1) {
        throw createRepoError('cycleNumber must be a positive integer', 400, 'INVALID_CYCLE_NUMBER');
      }

      const isDccContract = String(contract.contract_type || '').toLowerCase() === 'dcc';
      const qty = Number(
        entitlementQuantity != null
          ? entitlementQuantity
          : (contract.commercial_snapshot?.entitlementQuantity != null
              ? contract.commercial_snapshot.entitlementQuantity
              : (isDccContract ? 26 : 1))
      );

      let effectiveServiceId = serviceId || contract.service_id || null;
      if (!effectiveServiceId && contract.package_id) {
        const piRes = await client.query(
          `SELECT pi.service_id
           FROM public.package_items pi
           JOIN public.services s ON s.id = pi.service_id
           WHERE pi.package_id = $1
           ORDER BY CASE WHEN s.category = 'dcc' THEN 0 ELSE 1 END, pi.id ASC
           LIMIT 1`,
          [contract.package_id]
        );
        effectiveServiceId = piRes.rows[0]?.service_id || null;
      }
      if (!effectiveServiceId && isDccContract) {
        const dccSvcRes = await client.query(
          `SELECT id FROM public.services WHERE category = 'dcc' AND is_active = TRUE LIMIT 1`
        );
        effectiveServiceId = dccSvcRes.rows[0]?.id || null;
      }

      const toIstYmd = (val) => {
        if (!val) return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
        if (val instanceof Date) return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(val);
        return String(val).slice(0, 10);
      };
      const startYmd = toIstYmd(contract.start_date);
      const endYmd = toIstYmd(contract.end_date || contract.start_date);
      const entitlementAccounts = [];
      if (qty > 0) {
        const effectiveValidFrom = `${startYmd}T00:00:00+05:30`;
        const effectiveValidTo = validTo || `${endYmd}T23:59:59+05:30`;
        const entitlementKind = isDccContract ? 'dcc_daily' : 'wash_credit';
        const accRes = await client.query(
          `INSERT INTO public.entitlement_accounts (
             purchase_snapshot_id, contract_id, cycle_number, customer_id,
             business_unit_id, city_id, vehicle_id, service_id, asset_id,
             entitlement_kind, purchased_qty, remaining_qty, valid_from, valid_to, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, $12::timestamptz, $13::timestamptz, 'active')
           RETURNING *`,
          [
            snapshotRow.id,
            contract.id,
            resolvedCycleNumber,
            contract.customer_id,
            contract.business_unit_id || null,
            contract.city_id || null,
            contract.asset_type === 'vehicle' ? (contract.asset_id || null) : null,
            effectiveServiceId,
            contract.asset_id || null,
            entitlementKind,
            qty,
            effectiveValidFrom,
            effectiveValidTo,
          ]
        );
        const acc = accRes.rows[0];
        entitlementAccounts.push(acc);

        await client.query(
          `INSERT INTO public.entitlement_ledger (
             entitlement_account_id, entry_type, event_type, quantity, balance_after,
             reference_type, reference_id, sale_reference, idempotency_key, actor, reason
           ) VALUES ($1, 'purchase', 'issue', $2, $2, 'contract', $3, $4, $5, $6, $7)`,
          [
            acc.id,
            qty,
            String(contract.id),
            saleReference,
            idempotencyKey || `issue:${saleReference}:c${resolvedCycleNumber}`,
            actor,
            isDccContract ? `DCC Cycle ${resolvedCycleNumber} (${qty} cleans) entitlement issuance` : 'Contract activation entitlement issuance',
          ]
        );
      }

      // Issue bundled non-DCC package_items entitlements (e.g., Foam Wash / wash_credit, detailing, add-ons)
      if (isDccContract && contract.package_id) {
        const isSharedMultiAsset = contract.asset_sharing_mode === 'shared_multi_asset';
        const pkgPolicyRes = await client.query(
          `SELECT share_wash_credits FROM public.packages WHERE id = $1 LIMIT 1`,
          [contract.package_id]
        );
        const shareWashCredits = isSharedMultiAsset && Boolean(pkgPolicyRes.rows[0]?.share_wash_credits !== false);
        const bundledRes = await client.query(
          `SELECT pi.service_id, pi.quantity, s.name AS service_name, s.category AS service_category
           FROM public.package_items pi
           JOIN public.services s ON s.id = pi.service_id
           WHERE pi.package_id = $1
             AND COALESCE(LOWER(s.category), '') NOT IN ('dcc', 'daily_car_cleaning')
             AND pi.quantity > 0
           ORDER BY pi.id ASC`,
          [contract.package_id]
        );
        const effectiveValidFrom = `${startYmd}T00:00:00+05:30`;
        const effectiveValidTo = validTo || `${endYmd}T23:59:59+05:30`;
        for (const item of bundledRes.rows) {
          const cat = String(item.service_category || '').toLowerCase();
          const kind = (cat === 'car_wash' || cat === 'car_washing')
            ? 'wash_credit'
            : (cat === 'detailing' || cat === 'interior_detailing' || cat === 'exterior_detailing')
              ? 'detailing_visit'
              : (cat === 'solar' || cat === 'solar_cleaning')
                ? 'solar_visit'
                : 'addon_credit';
          const itemQty = Number(item.quantity || 0);
          if (itemQty <= 0) continue;
          const boundVehicleId = shareWashCredits ? null : (contract.asset_type === 'vehicle' ? (contract.asset_id || null) : null);
          const boundAssetId = shareWashCredits ? null : (contract.asset_id || null);
          const bAccRes = await client.query(
            `INSERT INTO public.entitlement_accounts (
               purchase_snapshot_id, contract_id, cycle_number, customer_id,
               business_unit_id, city_id, vehicle_id, service_id, asset_id,
               entitlement_kind, purchased_qty, remaining_qty, valid_from, valid_to, status
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, $12::timestamptz, $13::timestamptz, 'active')
             RETURNING *`,
            [
              snapshotRow.id,
              contract.id,
              resolvedCycleNumber,
              contract.customer_id,
              contract.business_unit_id || null,
              contract.city_id || null,
              boundVehicleId,
              item.service_id,
              boundAssetId,
              kind,
              itemQty,
              effectiveValidFrom,
              effectiveValidTo,
            ]
          );
          const bAcc = bAccRes.rows[0];
          entitlementAccounts.push(bAcc);
          await client.query(
            `INSERT INTO public.entitlement_ledger (
               entitlement_account_id, entry_type, event_type, quantity, balance_after,
               reference_type, reference_id, sale_reference, idempotency_key, actor, reason
             ) VALUES ($1, 'purchase', 'issue', $2, $2, 'contract', $3, $4, $5, $6, $7)
             ON CONFLICT (idempotency_key) DO NOTHING`,
            [
              bAcc.id,
              itemQty,
              String(contract.id),
              saleReference,
              `${idempotencyKey || `issue:${saleReference}:c${resolvedCycleNumber}`}:${kind}:${item.service_id}`,
              actor,
              `DCC Cycle ${resolvedCycleNumber} bundled ${item.service_name} (${itemQty} credit${itemQty === 1 ? '' : 's'}${shareWashCredits ? ', shared across eligible vehicles' : ''}) issuance`,
            ]
          );
        }
      }

      const upd = await client.query(
        `UPDATE public.contracts
         SET status = 'active',
             purchase_snapshot_id = COALESCE(purchase_snapshot_id, $2),
             updated_by = $3,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [contractId, snapshotRow.id, actor]
      );

      await client.query(
        `INSERT INTO public.contract_events (
           contract_id, event_type, from_status, to_status, actor, reason, metadata
         ) VALUES ($1, 'activated', $2, 'active', $3, $4, $5::jsonb)`,
        [
          contractId,
          contract.status,
          actor,
          'Contract activated and entitlements issued',
          JSON.stringify({ purchaseSnapshotId: snapshotRow.id, entitlementAccountIds: entitlementAccounts.map((a) => a.id) }),
        ]
      );

      return {
        contract: upd.rows[0],
        purchaseSnapshot: snapshotRow,
        entitlementAccounts,
        idempotentReplay: false,
      };
    };
    return externalClient ? exec(externalClient) : withTransaction(db, exec);
  }

  async function transitionContractStatus({
    contractId,
    targetStatus,
    eventType = null,
    reason = null,
    actor = 'admin',
    metadata = {},
    assertScope = null,
  }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      if(targetStatus==='active') {
        const pre=(await client.query('SELECT asset_id,contract_type FROM public.contracts WHERE id=$1',[contractId])).rows[0];
        if(pre?.contract_type==='dcc' && pre.asset_id) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',['cwp:dcc-vehicle:'+String(pre.asset_id).toLowerCase()]);
      }
      const cur = await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [contractId]);
      const contract = cur.rows[0];
      if (!contract) throw createRepoError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(contract);

      const allowed = ALLOWED_CONTRACT_TRANSITIONS[contract.status] || [];
      if (!allowed.includes(targetStatus)) {
        throw createRepoError(
          `Invalid contract transition from '${contract.status}' to '${targetStatus}'`,
          409,
          'INVALID_CONTRACT_TRANSITION'
        );
      }

      if(contract.contract_type==='dcc' && targetStatus==='active') await assertNoOtherDccCoverage(client,contract.asset_id,contract.id);
      const upd = await client.query(
        `UPDATE public.contracts
         SET status = $2, updated_by = $3, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [contractId, targetStatus, actor]
      );

      await client.query(
        `INSERT INTO public.contract_events (
           contract_id, event_type, from_status, to_status, actor, reason, metadata
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          contractId,
          eventType || targetStatus,
          contract.status,
          targetStatus,
          actor,
          reason,
          JSON.stringify(metadata || {}),
        ]
      );

      return { contract: upd.rows[0] };
    });
  }

  async function generateRenewalQuote({ contractId, startDate = null, endDate = null, actor = 'admin', assertScope = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const cur = await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [contractId]);
      const contract = cur.rows[0];
      if (!contract) throw createRepoError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(contract);
      if (['cancelled', 'terminated', 'renewed'].includes(contract.status)) {
        throw createRepoError(`Cannot quote renewal for contract in '${contract.status}' status`, 409, 'INVALID_CONTRACT_TRANSITION');
      }

      const baseSnapshot = contract.commercial_snapshot || {};
      const renewalQuote = {
        contractId: contract.id,
        parentVersionNumber: contract.version_number,
        proposedVersionNumber: Number(contract.version_number || 1) + 1,
        startDate: startDate || contract.end_date,
        endDate: endDate || contract.end_date,
        pricingSnapshot: baseSnapshot,
        generatedAt: new Date().toISOString(),
        generatedBy: actor,
      };

      await client.query(
        `INSERT INTO public.contract_events (
           contract_id, event_type, from_status, to_status, actor, reason, metadata
         ) VALUES ($1, 'renewal_quoted', $2, $2, $3, 'Renewal quote generated', $4::jsonb)`,
        [contractId, contract.status, actor, JSON.stringify(renewalQuote)]
      );

      return { contract, renewalQuote };
    });
  }

  async function renewContract({
    contractId,
    contractNumber = null,
    startDate = null,
    endDate = null,
    idempotencyKey = null,
    actor = 'admin',
    assertScope = null,
  }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      if (idempotencyKey) {
        const dup = await client.query(`SELECT * FROM public.contracts WHERE idempotency_key = $1 LIMIT 1`, [idempotencyKey]);
        if (dup.rows[0]) return { contract: dup.rows[0], idempotentReplay: true };
      }

      const cur = await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [contractId]);
      const parent = cur.rows[0];
      if (!parent) throw createRepoError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(parent);

      if (parent.renewed_to_contract_id || parent.status === 'renewed') {
        throw createRepoError('Contract has already been renewed', 409, 'ALREADY_RENEWED');
      }
      if (!['active', 'expired', 'renewal_pending'].includes(parent.status)) {
        throw createRepoError(`Cannot renew contract from status '${parent.status}'`, 409, 'INVALID_CONTRACT_TRANSITION');
      }

      if (parent.auto_renew === false) {
        throw createRepoError('Auto-renewal is stopped for this contract', 409, 'AUTO_RENEW_DISABLED');
      }

      const nextVersion = Number(parent.version_number || 1) + 1;
      const nextCycle = Number(parent.cycle_number || 1) + 1;
      const isDcc = String(parent.contract_type || '').toLowerCase() === 'dcc';
      const nextBounds = isDcc ? cycleCalendar.computeNextCycleBounds(parent) : null;
      const newNumber = contractNumber || `${parent.contract_number}-R${nextVersion}`;
      const newStart = startDate || (nextBounds ? nextBounds.startDate : cycleCalendar.addDaysIst(parent.end_date, 1));
      const newEnd = endDate || (nextBounds ? nextBounds.endDate : newStart);

      const ins = await client.query(
        `INSERT INTO public.contracts (
           contract_number, contract_type, status, customer_id, asset_id, asset_type,
           business_unit_id, city_id, zone_id, service_id, package_id,
           catalogue_version_id, catalogue_version_number, commercial_snapshot,
           start_date, end_date, billing_frequency, service_frequency,
           validity_rules, renewal_policy, cancellation_policy,
           parent_contract_id, version_number, assigned_staff_id, idempotency_key, created_by
         ) VALUES (
           $1, $2, 'active', $3, $4, $5,
           $6, $7, $8, $9, $10,
           $11, $12, $13::jsonb,
           $14::date, $15::date, $16, $17,
           $18::jsonb, $19::jsonb, $20::jsonb,
           $21, $22, $23, $24, $25
         ) RETURNING *`,
        [
          newNumber,
          parent.contract_type,
          parent.customer_id,
          parent.asset_id,
          parent.asset_type,
          parent.business_unit_id,
          parent.city_id,
          parent.zone_id,
          parent.service_id,
          parent.package_id,
          parent.catalogue_version_id,
          parent.catalogue_version_number,
          JSON.stringify(parent.commercial_snapshot || {}),
          newStart,
          newEnd,
          parent.billing_frequency,
          parent.service_frequency,
          JSON.stringify(parent.validity_rules || {}),
          JSON.stringify(parent.renewal_policy || {}),
          JSON.stringify(parent.cancellation_policy || {}),
          parent.id,
          nextVersion,
          parent.assigned_staff_id,
          idempotencyKey || null,
          actor,
        ]
      );
      const renewedContract = ins.rows[0];

      const updParent = await client.query(
        `UPDATE public.contracts
         SET status = 'renewed', renewed_to_contract_id = $2, updated_by = $3, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [parent.id, renewedContract.id, actor]
      );

      await client.query(
        `INSERT INTO public.contract_events (contract_id, event_type, from_status, to_status, actor, reason, metadata)
         VALUES ($1, 'renewed', $2, 'renewed', $3, 'Contract renewed', $4::jsonb)`,
        [parent.id, parent.status, actor, JSON.stringify({ renewedToContractId: renewedContract.id })]
      );
      await client.query(
        `INSERT INTO public.contract_events (contract_id, event_type, from_status, to_status, actor, reason, metadata)
         VALUES ($1, 'created', NULL, 'active', $2, 'Created via contract renewal', $3::jsonb)`,
        [renewedContract.id, actor, JSON.stringify({ parentContractId: parent.id })]
      );

      return { parentContract: updParent.rows[0], contract: renewedContract, idempotentReplay: false };
    });
  }

  async function assignOrSubstituteStaff({
    contractId,
    staffId,
    assignmentType = 'primary',
    effectiveFrom = null,
    effectiveTo = null,
    reason = null,
    actor = 'admin',
    assertScope = null,
  }) {
    if (!staffId) throw createRepoError('staffId is required', 400, 'VALIDATION_ERROR');
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const cur = await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [contractId]);
      const contract = cur.rows[0];
      if (!contract) throw createRepoError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(contract);

      const effFrom = effectiveFrom || new Date().toISOString().slice(0, 10);
      const ins = await client.query(
        `INSERT INTO public.contract_staff_assignments (
           contract_id, staff_id, previous_staff_id, assignment_type,
           effective_from, effective_to, reason, assigned_by
         ) VALUES ($1, $2, $3, $4, $5::date, $6::date, $7, $8)
         RETURNING *`,
        [
          contractId,
          staffId,
          contract.assigned_staff_id || null,
          assignmentType || 'primary',
          effFrom,
          effectiveTo || null,
          reason || null,
          actor,
        ]
      );

      const upd = await client.query(
        `UPDATE public.contracts
         SET assigned_staff_id = $2, updated_by = $3, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [contractId, staffId, actor]
      );

      await client.query(
        `INSERT INTO public.contract_events (
           contract_id, event_type, from_status, to_status, actor, reason, metadata
         ) VALUES ($1, 'staff_assigned', $2, $2, $3, $4, $5::jsonb)`,
        [
          contractId,
          contract.status,
          actor,
          reason || 'Staff assigned to contract',
          JSON.stringify({ staffId, previousStaffId: contract.assigned_staff_id || null, assignmentType }),
        ]
      );

      return { contract: upd.rows[0], assignment: ins.rows[0] };
    });
  }

  async function recordSolarInspectionWithAudit(input) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const cur = await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [input.contractId]);
      const contract = cur.rows[0];
      if (!contract) throw createRepoError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
      if (typeof input.assertScope === 'function') input.assertScope(contract);

      const inspection = await recordSolarInspection({
        ...input,
        customerId: input.customerId || contract.customer_id,
        assetId: input.assetId || contract.asset_id,
      }, client);

      await client.query(
        `INSERT INTO public.contract_events (
           contract_id, event_type, from_status, to_status, actor, reason, metadata
         ) VALUES ($1, 'solar_inspection_recorded', $2, $2, $3, 'Solar AMC inspection recorded', $4::jsonb)`,
        [
          contract.id,
          contract.status,
          input.actor || 'admin',
          JSON.stringify({ inspectionId: inspection.id, panelCountChecked: inspection.panel_count_checked }),
        ]
      );

      return { contract, inspection };
    });
  }

  async function reconcileContractEntitlements(contractId, { assertScope = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const cRes = await runner.query(`SELECT * FROM public.contracts WHERE id = $1 LIMIT 1`, [contractId]);
    const contract = cRes.rows[0];
    if (!contract) throw createRepoError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    if (typeof assertScope === 'function') assertScope(contract);

    if (!contract.purchase_snapshot_id) {
      return {
        contractId: contract.id,
        purchaseSnapshotId: null,
        accounts: [],
        ledgerCount: 0,
        summary: {
          totalPurchased: 0,
          totalAdjusted: 0,
          totalReserved: 0,
          totalConsumed: 0,
          totalExpired: 0,
          totalRefunded: 0,
          totalRemaining: 0,
        },
        discrepancies: contract.status === 'active' ? ['ACTIVE_CONTRACT_MISSING_PURCHASE_SNAPSHOT'] : [],
        healthy: contract.status !== 'active',
      };
    }

    const accRes = await runner.query(
      `SELECT * FROM public.entitlement_accounts WHERE purchase_snapshot_id = $1 ORDER BY created_at ASC`,
      [contract.purchase_snapshot_id]
    );
    const accounts = accRes.rows;
    const accountIds = accounts.map((a) => a.id);
    let ledgerRows = [];
    if (accountIds.length > 0) {
      const ledRes = await runner.query(
        `SELECT * FROM public.entitlement_ledger WHERE entitlement_account_id = ANY($1::uuid[]) ORDER BY created_at ASC`,
        [accountIds]
      );
      ledgerRows = ledRes.rows;
    }

    const discrepancies = [];
    const summary = accounts.reduce((acc, row) => {
      const purchased = Number(row.purchased_qty || 0);
      const adjusted = Number(row.adjusted_qty || 0);
      const reserved = Number(row.reserved_qty || 0);
      const consumed = Number(row.consumed_qty || 0);
      const expired = Number(row.expired_qty || 0);
      const refunded = Number(row.refunded_qty || 0);
      const remaining = Number(row.remaining_qty || 0);
      const expected = purchased + adjusted - reserved - consumed - expired - refunded;
      if (remaining < 0) discrepancies.push(`NEGATIVE_BALANCE:${row.id}`);
      if (remaining !== expected) discrepancies.push(`EQUATION_MISMATCH:${row.id}`);
      acc.totalPurchased += purchased;
      acc.totalAdjusted += adjusted;
      acc.totalReserved += reserved;
      acc.totalConsumed += consumed;
      acc.totalExpired += expired;
      acc.totalRefunded += refunded;
      acc.totalRemaining += remaining;
      return acc;
    }, {
      totalPurchased: 0,
      totalAdjusted: 0,
      totalReserved: 0,
      totalConsumed: 0,
      totalExpired: 0,
      totalRefunded: 0,
      totalRemaining: 0,
    });

    return {
      contractId: contract.id,
      purchaseSnapshotId: contract.purchase_snapshot_id,
      accounts,
      ledgerCount: ledgerRows.length,
      summary,
      discrepancies,
      healthy: discrepancies.length === 0,
    };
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

  function appendContractSearchClause(where, params, search) {
    const raw = String(search || '').trim();
    if (!raw) return;
    params.push(`%${raw}%`);
    const rawIdx = params.length;
    const clauses = [
      `c.contract_number ILIKE $${rawIdx}`,
      `cust.name ILIKE $${rawIdx}`,
      `cust.phone ILIKE $${rawIdx}`,
      `cust.alt_phone ILIKE $${rawIdx}`,
      `cust.customer_code ILIKE $${rawIdx}`,
      `v.registration_no ILIKE $${rawIdx}`,
      `pkg.name ILIKE $${rawIdx}`,
    ];
    const compactPlate = raw.replace(/[\s-]+/g, '');
    if (compactPlate.length >= 2) {
      if (compactPlate.toLowerCase() !== raw.toLowerCase()) {
        params.push(`%${compactPlate}%`);
        clauses.push(`REGEXP_REPLACE(COALESCE(v.registration_no, ''), '[[:space:]-]+', '', 'g') ILIKE $${params.length}`);
      } else {
        clauses.push(`REGEXP_REPLACE(COALESCE(v.registration_no, ''), '[[:space:]-]+', '', 'g') ILIKE $${rawIdx}`);
      }
    }
    const rawDigits = raw.replace(/\D/g, '');
    const normalizedDigits =
      rawDigits.length === 12 && rawDigits.startsWith('91')
        ? rawDigits.slice(2)
        : rawDigits.length === 11 && rawDigits.startsWith('0')
          ? rawDigits.slice(1)
          : rawDigits;
    if (normalizedDigits.length >= 3 && !/[a-z]/i.test(raw)) {
      params.push(`%${normalizedDigits}%`);
      const phoneIdx = params.length;
      clauses.push(`REGEXP_REPLACE(COALESCE(cust.phone, ''), '[^0-9]', '', 'g') LIKE $${phoneIdx}`);
      clauses.push(`REGEXP_REPLACE(COALESCE(cust.alt_phone, ''), '[^0-9]', '', 'g') LIKE $${phoneIdx}`);
    }
    where.push(`(${clauses.join(' OR ')})`);
  }

  function buildContractListWhere({ businessUnitId = null, businessUnitIds = null, cityId = null, cityIds = null, customerId = null, status = null, contractType = null, search = null, endFrom = null, endTo = null } = {}) {
    const params = [];
    const where = [];
    if (businessUnitId) {
      params.push(businessUnitId);
      where.push(`c.business_unit_id = $${params.length}`);
    } else if (Array.isArray(businessUnitIds) && businessUnitIds.length > 0) {
      params.push(businessUnitIds);
      where.push(`c.business_unit_id = ANY($${params.length}::uuid[])`);
    }
    if (cityId) {
      params.push(cityId);
      where.push(`c.city_id = $${params.length}`);
    } else if (Array.isArray(cityIds) && cityIds.length > 0) {
      params.push(cityIds);
      where.push(`c.city_id = ANY($${params.length}::uuid[])`);
    }
    if (endFrom) { params.push(endFrom); where.push("c.end_date >= $" + params.length + "::date"); }
    if (endTo) { params.push(endTo); where.push("c.end_date <= $" + params.length + "::date"); }
    if (customerId) { params.push(customerId); where.push(`c.customer_id = $${params.length}`); }
    if (status) { params.push(status); where.push(`c.status = $${params.length}`); }
    if (contractType) { params.push(contractType); where.push(`c.contract_type = $${params.length}`); }
    appendContractSearchClause(where, params, search);
    return { params, whereClause: where.length ? `WHERE ${where.join(' AND ')}` : '' };
  }

  async function listContracts({ businessUnitId = null, businessUnitIds = null, cityId = null, cityIds = null, customerId = null, status = null, contractType = null, search = null, endFrom = null, endTo = null, limit = 500, offset = 0 } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const boundedLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
    const boundedOffset = Math.max(Number(offset) || 0, 0);
    const { params, whereClause } = buildContractListWhere({ businessUnitId, businessUnitIds, cityId, cityIds, customerId, status, contractType, search, endFrom, endTo });
    params.push(boundedLimit);
    const limitIdx = params.length;
    params.push(boundedOffset);
    const offsetIdx = params.length;
    const sql = `
      SELECT c.*,
             cust.name AS customer_name,
             cust.phone AS customer_phone,
             cust.alt_phone AS customer_alt_phone,
             cust.customer_code AS customer_code,
             v.registration_no AS vehicle_registration_no,
             v.seater_type AS vehicle_seater_type,
             v.car_make AS vehicle_make,
             v.car_model AS vehicle_model,
             pkg.name AS package_name,
             st.name AS assigned_staff_name,
             ea.id AS entitlement_account_id,
             ea.purchased_qty AS entitlement_purchased_qty,
             ea.consumed_qty AS entitlement_consumed_qty,
             ea.remaining_qty AS entitlement_remaining_qty,
             ea.expired_qty AS entitlement_expired_qty,
             ea.status AS entitlement_status,
             wea.purchased_qty AS wash_entitlement_purchased_qty,
             wea.consumed_qty AS wash_entitlement_consumed_qty,
             wea.remaining_qty AS wash_entitlement_remaining_qty,
             wea.status AS wash_entitlement_status,
             inv.id AS latest_invoice_id,
             inv.invoice_number AS latest_invoice_number,
             inv.doc_type AS latest_invoice_doc_type,
             inv.settlement_status AS latest_invoice_settlement_status,
             inv.total_amount AS latest_invoice_total,
             inv.outstanding_balance AS latest_invoice_outstanding,
             inv.allocated_amount AS latest_invoice_allocated,
             inv.due_date AS latest_invoice_due_date,
             inv.issue_date AS latest_invoice_issue_date,
             inv.status AS latest_invoice_status,
             rr.id AS latest_renewal_run_id,
             rr.status AS latest_renewal_run_status,
             rr.failure_code AS latest_renewal_failure_code,
             rr.failure_message AS latest_renewal_failure_message
      FROM public.contracts c
      LEFT JOIN public.customers cust ON cust.id = c.customer_id
      LEFT JOIN public.vehicles v ON v.id = c.asset_id
      LEFT JOIN public.packages pkg ON pkg.id = c.package_id
      LEFT JOIN public.staff st ON st.id = c.assigned_staff_id
      LEFT JOIN LATERAL (
        SELECT id, purchased_qty, consumed_qty, remaining_qty, expired_qty, status
        FROM public.entitlement_accounts
        WHERE contract_id = c.id
        ORDER BY CASE WHEN entitlement_kind = 'dcc_daily' THEN 0 ELSE 1 END, cycle_number DESC, created_at DESC
        LIMIT 1
      ) ea ON TRUE
      LEFT JOIN LATERAL (
        SELECT purchased_qty, consumed_qty, remaining_qty, status
        FROM public.entitlement_accounts
        WHERE contract_id = c.id AND entitlement_kind = 'wash_credit'
        ORDER BY cycle_number DESC, created_at DESC
        LIMIT 1
      ) wea ON TRUE
      LEFT JOIN LATERAL (
        SELECT id, document_number AS invoice_number, doc_type, settlement_status, total_amount, outstanding_balance, allocated_amount, due_date, issue_date, document_status AS status
        FROM public.billing_documents
        WHERE contract_id = c.id AND document_status <> 'cancelled'
        ORDER BY created_at DESC
        LIMIT 1
      ) inv ON TRUE
      LEFT JOIN LATERAL (
        SELECT id, status, failure_code, failure_message
        FROM public.contract_renewal_runs
        WHERE parent_contract_id = c.id
        ORDER BY cycle_number DESC, created_at DESC
        LIMIT 1
      ) rr ON TRUE
      ${whereClause}
      ORDER BY c.created_at DESC, c.id DESC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
    `;
    const res = await runner.query(sql, params);
    return res.rows;
  }

  async function listContractsPaginated({ page = 1, limit = 100, ...filters } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const boundedLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
    const boundedPage = Math.max(Number(page) || 1, 1);
    const offset = (boundedPage - 1) * boundedLimit;
    const { params, whereClause } = buildContractListWhere(filters);
    const countSql = `
      SELECT COUNT(*)::int AS total
      FROM public.contracts c
      LEFT JOIN public.customers cust ON cust.id = c.customer_id
      LEFT JOIN public.vehicles v ON v.id = c.asset_id
      LEFT JOIN public.packages pkg ON pkg.id = c.package_id
      ${whereClause}
    `;
    const [countRes, rows] = await Promise.all([
      runner.query(countSql, params),
      listContracts({ ...filters, limit: boundedLimit, offset }, runner),
    ]);
    const total = Number(countRes.rows[0]?.total || 0);
    const totalPages = Math.max(1, Math.ceil(total / boundedLimit));
    return {
      rows,
      total,
      page: boundedPage,
      limit: boundedLimit,
      totalPages,
      hasMore: boundedPage < totalPages,
    };
  }

  async function listDccLifecycleSeries({
    businessUnitId = null,
    businessUnitIds = null,
    cityId = null,
    cityIds = null,
    search = null,
    status = null,
    autoRenew = null,
    staffId = null,
    renewalDateFrom = null,
    renewalDateTo = null,
    includeHistorical = true,
    todayIst = cycleCalendar.toIstDateStr(),
  } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);

    const params = [];
    const where = [`c.contract_type = 'dcc'`];
    if (businessUnitId) {
      params.push(businessUnitId);
      where.push(`c.business_unit_id = $${params.length}`);
    } else if (Array.isArray(businessUnitIds) && businessUnitIds.length > 0) {
      params.push(businessUnitIds);
      where.push(`c.business_unit_id = ANY($${params.length}::uuid[])`);
    }
    if (cityId) {
      params.push(cityId);
      where.push(`c.city_id = $${params.length}`);
    } else if (Array.isArray(cityIds) && cityIds.length > 0) {
      params.push(cityIds);
      where.push(`(c.city_id IS NULL OR c.city_id = ANY($${params.length}::uuid[]))`);
    }

    const contractsRes = await runner.query(
      `SELECT c.*,
              cust.name AS customer_name,
              cust.phone AS customer_phone,
              cust.alt_phone AS customer_alt_phone,
              cust.customer_code AS customer_code,
              v.registration_no AS vehicle_registration_no,
              v.car_make AS vehicle_make,
              v.car_model AS vehicle_model,
              v.seater_type AS vehicle_seater_type,
              pkg.name AS package_name,
              st.name AS assigned_staff_name
       FROM public.contracts c
       LEFT JOIN public.customers cust ON cust.id = c.customer_id
       LEFT JOIN public.vehicles v ON v.id = c.asset_id
       LEFT JOIN public.packages pkg ON pkg.id = c.package_id
       LEFT JOIN public.staff st ON st.id = c.assigned_staff_id
       WHERE ${where.join(' AND ')}
       ORDER BY c.cycle_number ASC, c.start_date ASC, c.created_at ASC
       LIMIT 2000`,
      params
    );

    const contractRows = contractsRes.rows;
    if (contractRows.length === 0) {
      return { series: [], summary: dccLifecycleDomain.buildSeriesGroups({ todayIst }).summary };
    }
    const ids = contractRows.map((c) => c.id);

    const [entRes, docRes, runRes] = await Promise.all([
      runner.query(
        `SELECT * FROM public.entitlement_accounts
         WHERE contract_id = ANY($1::uuid[])
         ORDER BY CASE WHEN entitlement_kind = 'dcc_daily' THEN 0 WHEN entitlement_kind = 'wash_credit' THEN 1 ELSE 2 END,
                  cycle_number ASC, created_at ASC`,
        [ids]
      ),
      runner.query(
        `SELECT id, contract_id, document_number, document_number AS invoice_number, doc_type,
                document_status, document_status AS status, settlement_status,
                total_amount, allocated_amount, credited_amount, written_off_amount,
                outstanding_balance, issue_date, due_date, cycle_number,
                billing_cycle_start, billing_cycle_end, created_at
         FROM public.billing_documents
         WHERE contract_id = ANY($1::uuid[])
         ORDER BY cycle_number ASC NULLS LAST, created_at DESC`,
        [ids]
      ),
      runner.query(
        `SELECT r.*,
                inv.document_number AS invoice_number,
                inv.doc_type AS invoice_doc_type,
                inv.settlement_status AS invoice_settlement_status,
                inv.total_amount AS invoice_total_amount,
                inv.outstanding_balance AS invoice_outstanding_balance,
                inv.due_date AS invoice_due_date,
                inv.document_status AS invoice_status,
                ch.status AS child_contract_status
         FROM public.contract_renewal_runs r
         LEFT JOIN public.billing_documents inv ON inv.id = r.invoice_id
         LEFT JOIN public.contracts ch ON ch.id = r.child_contract_id
         WHERE r.parent_contract_id = ANY($1::uuid[]) OR r.child_contract_id = ANY($1::uuid[])
         ORDER BY r.cycle_number DESC, r.created_at DESC`,
        [ids]
      ),
    ]);

    const built = dccLifecycleDomain.buildSeriesGroups({
      contracts: contractRows,
      entitlementAccounts: entRes.rows,
      billingDocuments: docRes.rows,
      renewalRuns: runRes.rows,
      todayIst,
    });

    // Apply presentation filters AFTER grouping so summary counts remain series-accurate
    const rawSearch = String(search || '').trim().toLowerCase();
    const compactSearch = rawSearch.replace(/[\s-]+/g, '');
    const digitsOnly = rawSearch.replace(/\D/g, '');
    const normPhone = digitsOnly.length === 12 && digitsOnly.startsWith('91')
      ? digitsOnly.slice(2)
      : digitsOnly.length === 11 && digitsOnly.startsWith('0')
        ? digitsOnly.slice(1)
        : digitsOnly;
    const isPhoneQuery = normPhone.length >= 3 && !/[a-z]/i.test(rawSearch);

    const filtered = built.series.filter((s) => {
      if (!includeHistorical && !status && ['expired', 'cancelled', 'terminated'].includes(s.displayStatus)) {
        return false;
      }
      if (status && status !== 'all') {
        if (status === 'upcoming' && !s.upcomingCycle) return false;
        else if (status === 'due_today' && !s.flags.isActivationDueToday) return false;
        else if (status === 'entitlement_error' && !s.flags.isEntitlementError) return false;
        else if (status === 'renewal_failed' && !s.flags.isRenewalFailed) return false;
        else if (status === 'ending' && !s.flags.isEnding) return false;
        else if (!['upcoming', 'due_today', 'entitlement_error', 'renewal_failed', 'ending'].includes(status) && s.displayStatus !== status) return false;
      }
      if (autoRenew === 'enabled' && !s.autoRenew) return false;
      if (autoRenew === 'disabled' && s.autoRenew) return false;
      if (staffId && String(s.assignedStaffId || '') !== String(staffId)) return false;
      if (renewalDateFrom && (!s.upcomingCycle || cycleCalendar.toIstDateStr(s.upcomingCycle.start_date) < renewalDateFrom)) return false;
      if (renewalDateTo && (!s.upcomingCycle || cycleCalendar.toIstDateStr(s.upcomingCycle.start_date) > renewalDateTo)) return false;
      if (rawSearch) {
        const hay = [
          s.customerName,
          s.customerPhone,
          s.customerAltPhone,
          s.customerCode,
          s.vehicleRegistrationNo,
          s.vehicleMake,
          s.vehicleModel,
          s.packageName,
          s.assignedStaffName,
          ...s.cycles.map((cy) => cy.contract_number),
          ...(s.currentCycle?.billingDocument ? [s.currentCycle.billingDocument.document_number] : []),
          ...(s.upcomingCycle?.billingDocument ? [s.upcomingCycle.billingDocument.document_number] : []),
        ].filter(Boolean).join(' ').toLowerCase();
        const matchText = hay.includes(rawSearch)
          || (compactSearch.length >= 2 && hay.replace(/[\s-]+/g, '').includes(compactSearch))
          || (isPhoneQuery && [s.customerPhone, s.customerAltPhone].some((p) => String(p || '').replace(/\D/g, '').includes(normPhone)));
        if (!matchText) return false;
      }
      return true;
    });

    return { series: filtered, summary: built.summary };
  }

  return {
    checkReadiness,
    assertReady,
    createContract,
    getContractById,
    listContractEvents,
    activateContract,
    transitionContractStatus,
    generateRenewalQuote,
    renewContract,
    appendAmendment,
    assignOrSubstituteStaff,
    recordSolarInspection,
    recordSolarInspectionWithAudit,
    reconcileContractEntitlements,
    listContracts,
    listContractsPaginated,
    listDccLifecycleSeries,
  };
}

module.exports = {
  createContractsPgRepo,
};
