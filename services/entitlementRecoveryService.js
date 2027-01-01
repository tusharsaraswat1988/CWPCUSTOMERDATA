/**
 * Canonical Missing-Entitlement Recovery & Reconciliation Service
 *
 * Detects and (when explicitly executed with dryRun: false) recovers missing
 * bundled package_items entitlements (e.g., Foam Wash / wash_credit, detailing,
 * add-ons) on active/expired/renewed DCC contracts created or renewed before
 * the renewal issuance fix.
 *
 * Safety & Accounting Invariants:
 *   - Default mode is STRICTLY dryRun = true (read-only).
 *   - Never modifies historical pricing, invoices, payments, or existing usage.
 *   - Never duplicates an entitlement account that already exists for
 *     (contract_id, cycle_number, entitlement_kind, service_id).
 *   - Expired cycles recover missing credits strictly into expired_qty
 *     (remaining_qty = 0, status = 'expired') — NEVER restored into active available balance.
 *   - Active cycles within their valid window recover missing credits into remaining_qty
 *     (status = 'active').
 *   - Transactional FOR UPDATE locking + idempotency key + immutable audit_logs & entitlement_ledger.
 */
'use strict';

const defaultDb = require('../db');

function toIstYmd(val) {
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

function resolveKindFromCategory(category) {
  const cat = String(category || '').toLowerCase();
  if (cat === 'car_wash' || cat === 'car_washing') return 'wash_credit';
  if (cat === 'detailing' || cat === 'interior_detailing' || cat === 'exterior_detailing') return 'detailing_visit';
  if (cat === 'solar' || cat === 'solar_cleaning') return 'solar_visit';
  return 'addon_credit';
}

function createEntitlementRecoveryService({ db = defaultDb } = {}) {
  /**
   * Scans ALL non-cancelled DCC contracts (status in active/expired/renewed)
   * comparing expected bundled non-DCC entitlements from package_items against
   * actual entitlement_accounts rows.
   */
  async function scanMissingEntitlements({ asOfIst = toIstYmd(new Date()), contractIds = null, customerIds = null } = {}, client = null) {
    const runner = client || db;
    const params = [];
    const where = [
      `c.contract_type = 'dcc'`,
      `c.status IN ('active', 'expired', 'renewed')`,
      `c.package_id IS NOT NULL`,
      `COALESCE(LOWER(s.category), '') NOT IN ('dcc', 'daily_car_cleaning')`,
      `pi.quantity > 0`,
    ];
    if (Array.isArray(contractIds) && contractIds.length > 0) {
      params.push(contractIds);
      where.push(`c.id = ANY($${params.length}::uuid[])`);
    }
    if (Array.isArray(customerIds) && customerIds.length > 0) {
      params.push(customerIds);
      where.push(`c.customer_id = ANY($${params.length}::uuid[])`);
    }

    const res = await runner.query(
      `SELECT c.id AS contract_id,
              c.contract_number,
              c.status AS contract_status,
              c.cycle_number,
              c.customer_id,
              c.business_unit_id,
              c.city_id,
              c.asset_id,
              c.asset_type,
              c.asset_sharing_mode,
              c.package_id,
              c.purchase_snapshot_id,
              c.start_date::text AS start_date,
              c.end_date::text AS end_date,
              cust.customer_code,
              cust.name AS customer_name,
              p.name AS package_name,
              p.share_wash_credits,
              pi.service_id,
              pi.quantity AS expected_qty,
              s.name AS service_name,
              s.category AS service_category,
              (
                SELECT COALESCE(SUM(ea.purchased_qty), 0)::int
                FROM public.entitlement_accounts ea
                WHERE ea.contract_id = c.id
                  AND ea.cycle_number = c.cycle_number
                  AND ea.service_id = pi.service_id
                  AND ea.entitlement_kind <> 'dcc_daily'
                  AND ea.status <> 'cancelled'
              ) AS actual_purchased_qty,
              (
                SELECT COUNT(*)::int
                FROM public.entitlement_accounts ea
                WHERE ea.contract_id = c.id
                  AND ea.cycle_number = c.cycle_number
                  AND ea.service_id = pi.service_id
                  AND ea.entitlement_kind <> 'dcc_daily'
                  AND ea.status <> 'cancelled'
              ) AS actual_account_count
       FROM public.contracts c
       JOIN public.customers cust ON cust.id = c.customer_id
       JOIN public.packages p ON p.id = c.package_id
       JOIN public.package_items pi ON pi.package_id = c.package_id
       JOIN public.services s ON s.id = pi.service_id
       WHERE ${where.join(' AND ')}
       ORDER BY c.start_date ASC, cust.customer_code ASC, c.contract_number ASC`,
      params
    );

    const discrepancies = [];
    const byCustomer = new Map();
    const byService = new Map();

    for (const row of res.rows) {
      const expectedQty = Number(row.expected_qty || 0);
      const actualQty = Number(row.actual_purchased_qty || 0);
      const missingQty = expectedQty - actualQty;
      if (missingQty <= 0) continue;

      const isExpiredCycle =
        row.contract_status !== 'active' ||
        Boolean(row.end_date && row.end_date < asOfIst);
      const recoveryBucket = isExpiredCycle ? 'expired_qty' : 'remaining_qty';
      const kind = resolveKindFromCategory(row.service_category);

      const item = {
        contractId: row.contract_id,
        contractNumber: row.contract_number,
        contractStatus: row.contract_status,
        cycleNumber: Number(row.cycle_number || 1),
        customerId: row.customer_id,
        customerCode: row.customer_code,
        customerName: row.customer_name,
        packageId: row.package_id,
        packageName: row.package_name,
        serviceId: row.service_id,
        serviceName: row.service_name,
        serviceCategory: row.service_category,
        entitlementKind: kind,
        startDate: row.start_date,
        endDate: row.end_date,
        expectedQty,
        actualPurchasedQty: actualQty,
        missingQty,
        actualAccountCount: Number(row.actual_account_count || 0),
        isExpiredCycle,
        recoveryBucket,
        hasPurchaseSnapshot: Boolean(row.purchase_snapshot_id),
        assetSharingMode: row.asset_sharing_mode || 'single',
        shareWashCredits: Boolean(row.share_wash_credits),
        assetId: row.asset_id,
        assetType: row.asset_type,
        businessUnitId: row.business_unit_id,
        cityId: row.city_id,
        purchaseSnapshotId: row.purchase_snapshot_id,
      };
      discrepancies.push(item);

      const ck = `${row.customer_code || row.customer_id}:${row.customer_name}`;
      if (!byCustomer.has(ck)) byCustomer.set(ck, { customerId: row.customer_id, customerCode: row.customer_code, customerName: row.customer_name, missingCredits: 0, affectedCycles: 0 });
      const cAgg = byCustomer.get(ck);
      cAgg.missingCredits += missingQty;
      cAgg.affectedCycles += 1;

      const sk = row.service_name;
      if (!byService.has(sk)) byService.set(sk, { serviceId: row.service_id, serviceName: row.service_name, entitlementKind: kind, missingCredits: 0, affectedCycles: 0 });
      const sAgg = byService.get(sk);
      sAgg.missingCredits += missingQty;
      sAgg.affectedCycles += 1;
    }

    return {
      asOfIst,
      totalScannedRows: res.rows.length,
      discrepancyCount: discrepancies.length,
      affectedCustomerCount: byCustomer.size,
      totalMissingCredits: discrepancies.reduce((sum, d) => sum + d.missingQty, 0),
      activeMissingCredits: discrepancies.filter((d) => !d.isExpiredCycle).reduce((sum, d) => sum + d.missingQty, 0),
      expiredMissingCredits: discrepancies.filter((d) => d.isExpiredCycle).reduce((sum, d) => sum + d.missingQty, 0),
      byCustomer: Array.from(byCustomer.values()),
      byService: Array.from(byService.values()),
      discrepancies,
    };
  }

  /**
   * Executes recovery for missing bundled entitlements.
   * Defaults to dryRun = true. Never touches expired balances as active/available!
   */
  async function recoverMissingEntitlements({
    dryRun = true,
    asOfIst = toIstYmd(new Date()),
    contractIds = null,
    customerIds = null,
    actor = 'admin_recovery',
    reason = 'Recover missing bundled package_items entitlements omitted by pre-fix renewal',
  } = {}) {
    if (dryRun !== false) {
      const scan = await scanMissingEntitlements({ asOfIst, contractIds, customerIds });
      return { dryRun: true, executed: false, recoveredCount: 0, skippedCount: 0, ...scan };
    }

    const scan = await scanMissingEntitlements({ asOfIst, contractIds, customerIds });
    const recovered = [];
    const skipped = [];

    for (const d of scan.discrepancies) {
      if (d.actualAccountCount > 0) {
        skipped.push({ contractNumber: d.contractNumber, serviceName: d.serviceName, reason: 'PARTIAL_ACCOUNT_EXISTS_MANUAL_REVIEW' });
        continue;
      }
      if (!d.hasPurchaseSnapshot) {
        skipped.push({ contractNumber: d.contractNumber, serviceName: d.serviceName, reason: 'MISSING_PURCHASE_SNAPSHOT' });
        continue;
      }

      const res = await db.withTransaction(async (client) => {
        const idemKey = `ent-recovery:${d.contractId}:c${d.cycleNumber}:${d.entitlementKind}:${d.serviceId}`;
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [idemKey]);

        const dupCheck = await client.query(
          `SELECT id FROM public.entitlement_ledger WHERE idempotency_key = $1 LIMIT 1`,
          [idemKey]
        );
        if (dupCheck.rows[0]) {
          return { skipped: true, reason: 'IDEMPOTENT_REPLAY' };
        }

        // Re-check inside lock
        const existingRes = await client.query(
          `SELECT id FROM public.entitlement_accounts
           WHERE contract_id = $1 AND cycle_number = $2 AND service_id = $3
             AND entitlement_kind <> 'dcc_daily' AND status <> 'cancelled'
           LIMIT 1`,
          [d.contractId, d.cycleNumber, d.serviceId]
        );
        if (existingRes.rows[0]) {
          return { skipped: true, reason: 'ALREADY_EXISTS' };
        }

        const isShared = d.assetSharingMode === 'shared_multi_asset' && d.shareWashCredits;
        const boundVehicleId = isShared ? null : (d.assetType === 'vehicle' ? d.assetId : null);
        const boundAssetId = isShared ? null : d.assetId;
        const expiredQty = d.isExpiredCycle ? d.missingQty : 0;
        const remainingQty = d.isExpiredCycle ? 0 : d.missingQty;
        const nextStatus = d.isExpiredCycle ? 'expired' : 'active';

        const accRes = await client.query(
          `INSERT INTO public.entitlement_accounts (
             purchase_snapshot_id, contract_id, cycle_number, customer_id,
             business_unit_id, city_id, vehicle_id, service_id, asset_id,
             entitlement_kind, purchased_qty, expired_qty, remaining_qty,
             valid_from, valid_to, status
           ) VALUES (
             $1, $2, $3, $4,
             $5, $6, $7, $8, $9,
             $10, $11, $12, $13,
             $14::timestamptz, $15::timestamptz, $16
           ) RETURNING *`,
          [
            d.purchaseSnapshotId,
            d.contractId,
            d.cycleNumber,
            d.customerId,
            d.businessUnitId || null,
            d.cityId || null,
            boundVehicleId,
            d.serviceId,
            boundAssetId,
            d.entitlementKind,
            d.missingQty,
            expiredQty,
            remainingQty,
            `${d.startDate}T00:00:00+05:30`,
            `${d.endDate}T23:59:59+05:30`,
            nextStatus,
          ]
        );
        const acc = accRes.rows[0];

        await client.query(
          `INSERT INTO public.entitlement_ledger (
             entitlement_account_id, entry_type, event_type, quantity, balance_after,
             reference_type, reference_id, sale_reference, idempotency_key,
             actor, reason, entry_source, metadata
           ) VALUES (
             $1, 'purchase', 'issue', $2, $3,
             'contract', $4, $5, $6,
             $7, $8, 'admin_scheduled', $9::jsonb
           )`,
          [
            acc.id,
            d.missingQty,
            remainingQty,
            String(d.contractId),
            `contract:${d.contractId}:c${d.cycleNumber}`,
            idemKey,
            actor,
            reason,
            JSON.stringify({
              recovery: true,
              isExpiredCycle: d.isExpiredCycle,
              expiredQty,
              remainingQty,
              contractNumber: d.contractNumber,
              serviceName: d.serviceName,
            }),
          ]
        );

        await client.query(
          `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, after_state)
           VALUES ('entitlement_account', $1, 'MISSING_ENTITLEMENT_RECOVERED', $2, $3::jsonb)`,
          [
            String(acc.id),
            actor,
            JSON.stringify({
              contractId: d.contractId,
              contractNumber: d.contractNumber,
              cycleNumber: d.cycleNumber,
              serviceName: d.serviceName,
              purchasedQty: d.missingQty,
              expiredQty,
              remainingQty,
              status: nextStatus,
              reason,
            }),
          ]
        );

        return { skipped: false, account: acc };
      });

      if (res.skipped) skipped.push({ contractNumber: d.contractNumber, serviceName: d.serviceName, reason: res.reason });
      else recovered.push({ contractNumber: d.contractNumber, serviceName: d.serviceName, accountId: res.account.id, status: res.account.status, purchasedQty: d.missingQty });
    }

    return {
      dryRun: false,
      executed: true,
      recoveredCount: recovered.length,
      skippedCount: skipped.length,
      recovered,
      skipped,
      ...scan,
    };
  }

  return {
    scanMissingEntitlements,
    recoverMissingEntitlements,
  };
}

module.exports = {
  createEntitlementRecoveryService,
};
