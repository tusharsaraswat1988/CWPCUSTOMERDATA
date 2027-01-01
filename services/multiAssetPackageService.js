/**
 * Shared Multi-Asset Package Service
 *
 * Extends the canonical contracts + contract_assets + entitlement_accounts model
 * without creating any duplicate package subsystem.
 *
 * Core invariants:
 *   - Single-asset mode remains the default for all existing packages/contracts.
 *   - Multi-asset sharing is opt-in per package (packages.multi_asset_enabled = TRUE).
 *   - Asset eligibility and service quantity are strictly separate:
 *     linking 2 vehicles does NOT double daily slots or wash credits.
 *   - Alternate-day rotation deterministically selects exactly `daily_slot_count`
 *     asset(s) per eligible service day (never 2 jobs for a 1-slot 2-vehicle plan).
 *   - Effective-dated asset membership preserves historical execution records.
 */
'use strict';

const defaultDb = require('../db');

function createMultiAssetError(message, statusCode = 409, code = 'MULTI_ASSET_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function toYmd(val) {
  if (!val) return null;
  if (val instanceof Date) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(val);
  }
  return String(val).slice(0, 10);
}

function diffDaysYmd(startYmd, endYmd) {
  const [sy, sm, sd] = String(startYmd).slice(0, 10).split('-').map(Number);
  const [ey, em, ed] = String(endYmd).slice(0, 10).split('-').map(Number);
  return Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd)) / 86400000);
}

/**
 * Pure deterministic rotation selector.
 * Returns up to `slotCount` eligible assets for `targetDate`.
 * For 2 vehicles + 1 daily slot + alternate_days:
 *   day 0 -> [A], day 1 -> [B], day 2 -> [A], day 3 -> [B], ...
 * Always respects eligible-day-only counting when `eligibleDayIndex` is provided.
 */
function selectAssetsForServiceDay({
  members = [],
  startDate,
  targetDate,
  rotationPolicy = 'alternate_days',
  dailySlotCount = 1,
  eligibleDayIndex = null,
}) {
  const safeDate = toYmd(targetDate);
  const effective = members
    .filter((m) => {
      if (m.is_active === false) return false;
      const from = toYmd(m.effective_from);
      const to = toYmd(m.effective_to);
      if (from && safeDate < from) return false;
      if (to && safeDate > to) return false;
      return true;
    })
    .sort((a, b) => Number(a.rotation_order || 1) - Number(b.rotation_order || 1) || String(a.asset_id).localeCompare(String(b.asset_id)));

  if (effective.length === 0) return [];
  const slots = Math.max(1, Math.min(Number(dailySlotCount || 1), effective.length));
  if (effective.length <= slots || rotationPolicy === 'none') {
    return effective.slice(0, slots).map((m, idx) => ({ ...m, slotNumber: idx + 1 }));
  }

  const dayIdx = eligibleDayIndex !== null && eligibleDayIndex !== undefined
    ? Number(eligibleDayIndex)
    : Math.max(0, diffDaysYmd(toYmd(startDate) || safeDate, safeDate));

  if (rotationPolicy === 'alternate_days' || rotationPolicy === 'round_robin') {
    const startOffset = ((dayIdx * slots) % effective.length + effective.length) % effective.length;
    const picked = [];
    for (let s = 0; s < slots; s++) {
      picked.push({
        ...effective[(startOffset + s) % effective.length],
        slotNumber: s + 1,
      });
    }
    return picked;
  }

  // 'manual' fallback: return first `slots` ordered assets deterministically
  return effective.slice(0, slots).map((m, idx) => ({ ...m, slotNumber: idx + 1 }));
}

function createMultiAssetPackageService({ db = defaultDb } = {}) {
  async function getContractAssets(contractId, { activeOnly = true, onDate = null, client = null } = {}) {
    const runner = client || db;
    const params = [contractId];
    const where = ['ca.contract_id = $1'];
    if (activeOnly) where.push('ca.is_active = TRUE');
    if (onDate) {
      params.push(toYmd(onDate));
      where.push(`ca.effective_from <= $${params.length}::date AND (ca.effective_to IS NULL OR ca.effective_to >= $${params.length}::date)`);
    }
    const res = await runner.query(
      `SELECT ca.*,
              v.registration_no, v.car_model, v.car_color, v.seater_type, v.location_id AS vehicle_location_id,
              si.site_label, si.panel_count
       FROM public.contract_assets ca
       LEFT JOIN public.vehicles v ON ca.asset_type = 'vehicle' AND v.id = ca.asset_id
       LEFT JOIN public.solar_installations si ON ca.asset_type = 'solar' AND si.id = ca.asset_id
       WHERE ${where.join(' AND ')}
       ORDER BY ca.rotation_order ASC, ca.created_at ASC`,
      params
    );
    return res.rows;
  }

  async function getEligibleAssetIdsForEntitlement(entitlementAccount, { onDate = null, client = null } = {}) {
    const runner = client || db;
    const ids = new Set();
    if (entitlementAccount.vehicle_id) ids.add(String(entitlementAccount.vehicle_id));
    if (entitlementAccount.asset_id) ids.add(String(entitlementAccount.asset_id));

    if (entitlementAccount.contract_id) {
      const members = await getContractAssets(entitlementAccount.contract_id, {
        activeOnly: true,
        onDate,
        client: runner,
      });
      for (const m of members) ids.add(String(m.asset_id));
      if (ids.size === 0) {
        const cRes = await runner.query(
          `SELECT asset_id FROM public.contracts WHERE id = $1 LIMIT 1`,
          [entitlementAccount.contract_id]
        );
        if (cRes.rows[0]?.asset_id) ids.add(String(cRes.rows[0].asset_id));
      }
    }
    return Array.from(ids);
  }

  async function validateAssetOwnershipAndEligibility(client, {
    customerId,
    contractId = null,
    entitlementAccount = null,
    assetType = 'vehicle',
    assetId,
    onDate = null,
  }) {
    if (!assetId) {
      throw createMultiAssetError('Asset ID is required', 400, 'ASSET_REQUIRED');
    }
    if (assetType === 'vehicle') {
      const vRes = await client.query(
        `SELECT id, customer_id, registration_no, is_active, deleted_at
         FROM public.vehicles WHERE id = $1 LIMIT 1`,
        [assetId]
      );
      const v = vRes.rows[0];
      if (!v || v.deleted_at || String(v.customer_id) !== String(customerId)) {
        throw createMultiAssetError('Selected vehicle does not belong to this customer', 403, 'ASSET_OWNERSHIP_DENIED');
      }
      if (!v.is_active) {
        throw createMultiAssetError('Selected vehicle is inactive', 409, 'ASSET_INACTIVE');
      }
    } else if (assetType === 'solar') {
      const sRes = await client.query(
        `SELECT id, customer_id, is_active, deleted_at
         FROM public.solar_installations WHERE id = $1 LIMIT 1`,
        [assetId]
      );
      const s = sRes.rows[0];
      if (!s || s.deleted_at || String(s.customer_id) !== String(customerId)) {
        throw createMultiAssetError('Selected solar installation does not belong to this customer', 403, 'ASSET_OWNERSHIP_DENIED');
      }
      if (!s.is_active) {
        throw createMultiAssetError('Selected solar installation is inactive', 409, 'ASSET_INACTIVE');
      }
    } else {
      throw createMultiAssetError(`Unsupported asset type: ${assetType}`, 400, 'INVALID_ASSET_TYPE');
    }

    const effectiveContractId = contractId || entitlementAccount?.contract_id || null;
    if (effectiveContractId) {
      const members = await getContractAssets(effectiveContractId, { activeOnly: true, onDate, client });
      if (members.length > 0) {
        const matched = members.some((m) => String(m.asset_id) === String(assetId) && m.asset_type === assetType);
        if (!matched) {
          throw createMultiAssetError(
            'Selected asset is not an eligible member of this shared package contract',
            403,
            'ASSET_NOT_ELIGIBLE_FOR_PACKAGE'
          );
        }
        return true;
      }
    }

    if (entitlementAccount) {
      const boundAsset = entitlementAccount.vehicle_id || entitlementAccount.asset_id;
      if (boundAsset && String(boundAsset) !== String(assetId)) {
        throw createMultiAssetError(
          'This entitlement is bound to a different asset and cannot be used on the selected asset',
          403,
          'ASSET_NOT_ELIGIBLE_FOR_PACKAGE'
        );
      }
    }
    return true;
  }

  /**
   * Adds an eligible asset to a shared multi-asset contract with effective date.
   * Enforces packages.multi_asset_enabled / contracts.asset_sharing_mode and max_eligible_assets.
   */
  async function addContractAsset({
    contractId,
    assetType = 'vehicle',
    assetId,
    effectiveFrom,
    rotationOrder = null,
    actor = 'admin',
    assertScope = null,
  }, externalClient = null) {
    const exec = async (client) => {
      const cRes = await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [contractId]);
      const contract = cRes.rows[0];
      if (!contract) throw createMultiAssetError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(contract);

      if (contract.asset_sharing_mode !== 'shared_multi_asset') {
        throw createMultiAssetError(
          'This contract is single-asset only. Enable shared multi-asset policy on the package to link multiple assets.',
          409,
          'MULTI_ASSET_NOT_ENABLED'
        );
      }

      // Check ownership (without requiring membership yet)
      await validateAssetOwnershipAndEligibility(client, {
        customerId: contract.customer_id,
        assetType,
        assetId,
      });

      const activeMembers = await getContractAssets(contract.id, { activeOnly: true, client });
      const already = activeMembers.find((m) => String(m.asset_id) === String(assetId) && m.asset_type === assetType);
      if (already) return { contractAsset: already, idempotentReplay: true };

      const maxAllowed = Number(contract.max_eligible_assets || 1);
      if (activeMembers.length >= maxAllowed) {
        throw createMultiAssetError(
          `Contract already has the maximum ${maxAllowed} eligible asset(s)`,
          409,
          'MAX_ELIGIBLE_ASSETS_REACHED'
        );
      }

      const nextOrder = rotationOrder || (Math.max(0, ...activeMembers.map((m) => Number(m.rotation_order || 1))) + 1);
      const effFrom = toYmd(effectiveFrom) || toYmd(contract.start_date);

      const ins = await client.query(
        `INSERT INTO public.contract_assets (
           contract_id, customer_id, asset_type, asset_id, rotation_order, effective_from, is_active, added_by
         ) VALUES ($1, $2, $3, $4, $5, $6::date, TRUE, $7)
         RETURNING *`,
        [contract.id, contract.customer_id, assetType, assetId, nextOrder, effFrom, actor]
      );

      await client.query(
        `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, after_state)
         VALUES ('contract', $1, 'CONTRACT_ASSET_ADDED', $2, $3::jsonb)`,
        [String(contract.id), actor, JSON.stringify({ assetType, assetId, effectiveFrom: effFrom, rotationOrder: nextOrder })]
      );

      return { contractAsset: ins.rows[0], idempotentReplay: false };
    };
    return externalClient ? exec(externalClient) : db.withTransaction(exec);
  }

  /**
   * Effective-dated removal of an asset from a shared contract (never deletes history).
   */
  async function removeContractAsset({
    contractId,
    assetId,
    effectiveTo,
    reason,
    actor = 'admin',
    assertScope = null,
  }, externalClient = null) {
    if (!reason || !String(reason).trim()) {
      throw createMultiAssetError('Removal reason is required', 400, 'REASON_REQUIRED');
    }
    const exec = async (client) => {
      const cRes = await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [contractId]);
      const contract = cRes.rows[0];
      if (!contract) throw createMultiAssetError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(contract);

      const mRes = await client.query(
        `SELECT * FROM public.contract_assets
         WHERE contract_id = $1 AND asset_id = $2 AND is_active = TRUE
         FOR UPDATE`,
        [contract.id, assetId]
      );
      const member = mRes.rows[0];
      if (!member) throw createMultiAssetError('Active asset membership not found on contract', 404, 'CONTRACT_ASSET_NOT_FOUND');

      const activeCountRes = await client.query(
        `SELECT COUNT(*)::int AS cnt FROM public.contract_assets WHERE contract_id = $1 AND is_active = TRUE`,
        [contract.id]
      );
      if (Number(activeCountRes.rows[0]?.cnt || 0) <= 1) {
        throw createMultiAssetError('Cannot remove the last remaining asset from an active contract. Use Replace Asset instead.', 409, 'LAST_ASSET_PROTECTED');
      }

      const effTo = toYmd(effectiveTo) || toYmd(new Date());
      const upd = await client.query(
        `UPDATE public.contract_assets
         SET is_active = FALSE, effective_to = $2::date, removed_by = $3, removal_reason = $4, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [member.id, effTo, actor, String(reason).trim()]
      );

      await client.query(
        `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
         VALUES ('contract', $1, 'CONTRACT_ASSET_REMOVED', $2, $3::jsonb, $4::jsonb)`,
        [String(contract.id), actor, JSON.stringify(member), JSON.stringify(upd.rows[0])]
      );
      return { contractAsset: upd.rows[0] };
    };
    return externalClient ? exec(externalClient) : db.withTransaction(exec);
  }

  /**
   * Effective-dated asset replacement on a shared contract (preserves slot & history).
   */
  async function replaceContractAsset({
    contractId,
    oldAssetId,
    newAssetId,
    assetType = 'vehicle',
    effectiveDate,
    reason,
    actor = 'admin',
    assertScope = null,
  }) {
    if (!reason || !String(reason).trim()) {
      throw createMultiAssetError('Replacement reason is required', 400, 'REASON_REQUIRED');
    }
    return db.withTransaction(async (client) => {
      const cRes = await client.query(`SELECT * FROM public.contracts WHERE id = $1 FOR UPDATE`, [contractId]);
      const contract = cRes.rows[0];
      if (!contract) throw createMultiAssetError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
      if (typeof assertScope === 'function') assertScope(contract);

      await validateAssetOwnershipAndEligibility(client, {
        customerId: contract.customer_id,
        assetType,
        assetId: newAssetId,
      });

      const oldRes = await client.query(
        `SELECT * FROM public.contract_assets
         WHERE contract_id = $1 AND asset_id = $2 AND is_active = TRUE
         FOR UPDATE`,
        [contract.id, oldAssetId]
      );
      const oldMember = oldRes.rows[0];
      if (!oldMember) throw createMultiAssetError('Existing active asset membership not found', 404, 'CONTRACT_ASSET_NOT_FOUND');

      const effDate = toYmd(effectiveDate) || toYmd(new Date());
      await client.query(
        `UPDATE public.contract_assets
         SET is_active = FALSE, effective_to = $2::date, removed_by = $3, removal_reason = $4, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [oldMember.id, effDate, actor, `Replaced by ${newAssetId}: ${String(reason).trim()}`]
      );

      const ins = await client.query(
        `INSERT INTO public.contract_assets (
           contract_id, customer_id, asset_type, asset_id, rotation_order, effective_from, is_active, added_by
         ) VALUES ($1, $2, $3, $4, $5, $6::date, TRUE, $7)
         RETURNING *`,
        [contract.id, contract.customer_id, assetType, newAssetId, oldMember.rotation_order, effDate, actor]
      );

      await client.query(
        `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
         VALUES ('contract', $1, 'CONTRACT_ASSET_REPLACED', $2, $3::jsonb, $4::jsonb)`,
        [String(contract.id), actor, JSON.stringify({ oldAssetId, effectiveDate: effDate }), JSON.stringify({ newAssetId, reason: String(reason).trim() })]
      );

      return { removed: oldMember, added: ins.rows[0] };
    });
  }

  /**
   * Authorized single-day vehicle substitution on a scheduled DCC daily job
   * WITHOUT creating a duplicate job or double-consuming entitlements.
   */
  async function substituteDailyJobVehicle({
    jobId,
    newVehicleId,
    reason,
    actor = 'admin',
    assertScope = null,
  }) {
    if (!reason || !String(reason).trim()) {
      throw createMultiAssetError('Substitution reason is required', 400, 'REASON_REQUIRED');
    }
    return db.withTransaction(async (client) => {
      const jRes = await client.query(`SELECT * FROM public.dcc_daily_jobs WHERE id = $1 FOR UPDATE`, [jobId]);
      const job = jRes.rows[0];
      if (!job) throw createMultiAssetError('Daily DCC job not found', 404, 'JOB_NOT_FOUND');
      if (job.status !== 'auto_generated') {
        throw createMultiAssetError(`Only pending (auto_generated) daily jobs can be substituted (current status: ${job.status})`, 409, 'JOB_NOT_SUBSTITUTABLE');
      }
      if (String(job.vehicle_id) === String(newVehicleId)) {
        return { job, idempotentReplay: true };
      }

      if (job.contract_id) {
        const cRes = await client.query(`SELECT * FROM public.contracts WHERE id = $1 LIMIT 1`, [job.contract_id]);
        const contract = cRes.rows[0];
        if (!contract) throw createMultiAssetError('Linked contract not found', 404, 'CONTRACT_NOT_FOUND');
        if (typeof assertScope === 'function') assertScope(contract);
        if (contract.asset_sharing_mode !== 'shared_multi_asset') {
          throw createMultiAssetError('Asset substitution is only allowed on shared multi-asset contracts', 409, 'MULTI_ASSET_NOT_ENABLED');
        }
        await validateAssetOwnershipAndEligibility(client, {
          customerId: job.customer_id,
          contractId: contract.id,
          assetType: 'vehicle',
          assetId: newVehicleId,
          onDate: job.job_date,
        });
      } else {
        throw createMultiAssetError('Only contract-backed shared multi-asset DCC jobs support substitution', 409, 'MULTI_ASSET_NOT_ENABLED');
      }

      // Ensure no duplicate job exists for the target vehicle on the same date
      const dup = await client.query(
        `SELECT id FROM public.dcc_daily_jobs WHERE job_date = $1::date AND vehicle_id = $2 AND id <> $3 AND status <> 'cancelled' LIMIT 1`,
        [toYmd(job.job_date), newVehicleId, job.id]
      );
      if (dup.rows[0]) {
        throw createMultiAssetError('Target vehicle already has a DCC job scheduled for this date', 409, 'DUPLICATE_DAILY_JOB');
      }

      const upd = await client.query(
        `UPDATE public.dcc_daily_jobs
         SET substituted_from_vehicle_id = COALESCE(substituted_from_vehicle_id, vehicle_id),
             vehicle_id = $2,
             substitution_reason = $3,
             version = version + 1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [job.id, newVehicleId, String(reason).trim()]
      );

      await client.query(
        `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
         VALUES ('dcc_daily_job', $1, 'DCC_JOB_ASSET_SUBSTITUTED', $2, $3::jsonb, $4::jsonb)`,
        [
          String(job.id),
          actor,
          JSON.stringify({ vehicleId: job.vehicle_id, jobDate: toYmd(job.job_date), contractId: job.contract_id }),
          JSON.stringify({ vehicleId: newVehicleId, substitutedFromVehicleId: job.vehicle_id, reason: String(reason).trim() }),
        ]
      );

      return { job: upd.rows[0], idempotentReplay: false };
    });
  }

  return {
    getContractAssets,
    getEligibleAssetIdsForEntitlement,
    validateAssetOwnershipAndEligibility,
    addContractAsset,
    removeContractAsset,
    replaceContractAsset,
    substituteDailyJobVehicle,
  };
}

module.exports = {
  createMultiAssetPackageService,
  selectAssetsForServiceDay,
  diffDaysYmd,
  toYmd,
};
