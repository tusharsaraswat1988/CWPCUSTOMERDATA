/**
 * Repository for Phase 3 Purchase Snapshots, Entitlement Accounts & Append-Only Ledger
 * Reuses dormant production SEE tables (purchase_snapshots, entitlement_accounts, entitlement_ledger).
 */
const db = require('../index');

async function isEntitlementTablesReady(client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT (
       to_regclass('public.purchase_snapshots') IS NOT NULL AND
       to_regclass('public.entitlement_accounts') IS NOT NULL AND
       to_regclass('public.entitlement_ledger') IS NOT NULL
     ) AS ready`
  );
  return !!(res.rows[0] && res.rows[0].ready);
}

async function findSnapshotBySaleReference(saleReference, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT * FROM public.purchase_snapshots WHERE sale_reference = $1 LIMIT 1`,
    [saleReference]
  );
  return res.rows[0] || null;
}

async function listCustomerEntitlements(customerId, client = null, options = {}) {
  const runner = client || db;
  const params = [customerId];
  const filters = ['ea.customer_id = $1'];
  const bind = value => { params.push(value); return "$" + params.length; };
  if (options.businessUnitId) filters.push("ps.business_unit_id = " + bind(options.businessUnitId));
  if (options.accountId) filters.push("ea.id = " + bind(options.accountId));
  if (options.snapshotId) filters.push("ea.purchase_snapshot_id = " + bind(options.snapshotId));
  if (options.assetId) filters.push("ea.asset_id = " + bind(options.assetId));
  if (options.status) filters.push("ea.status = " + bind(options.status));
  if (options.validAt) {
    const at = bind(options.validAt);
    filters.push("ea.valid_from <= " + at + "::timestamptz AND ea.valid_to >= " + at + "::timestamptz");
  }
  let paging = "";
  if (options.limit != null) paging = " LIMIT " + bind(options.limit) + " OFFSET " + bind(options.offset || 0);
  const res = await runner.query(`SELECT ea.*, ps.business_unit_id, ps.city_id, ps.sale_reference,
      ps.package_id, ps.package_version_id, p.name AS package_name, s.name AS service_name
    FROM public.entitlement_accounts ea
    JOIN public.purchase_snapshots ps ON ps.id = ea.purchase_snapshot_id
    LEFT JOIN public.packages p ON p.id = ps.package_id
    LEFT JOIN public.services s ON s.id = ea.service_id
    WHERE ${filters.join(" AND ")} ORDER BY ea.created_at DESC, ea.id DESC${paging}`, params);
  return res.rows;
}

async function listCustomerPackageSnapshots(customerId, { businessUnitId, assetId = null, snapshotId = null,
  validAt, limit = 20, offset = 0 }, client = null) {
  const runner = client || db;
  const res = await runner.query(`SELECT ps.id,ps.package_id,ps.package_version_id,ps.created_at,p.name AS package_name,
      min(a.valid_from) AS valid_from,max(a.valid_to) AS valid_to
    FROM public.purchase_snapshots ps JOIN public.packages p ON p.id=ps.package_id
    JOIN public.entitlement_accounts a ON a.purchase_snapshot_id=ps.id AND a.customer_id=ps.customer_id
    WHERE ps.customer_id=$1 AND ps.business_unit_id=$2 AND a.status='active'
      AND a.valid_from <= $3::timestamptz AND a.valid_to >= $3::timestamptz
      AND ($4::uuid IS NULL OR a.asset_id=$4) AND ($5::uuid IS NULL OR ps.id=$5)
    GROUP BY ps.id,p.name ORDER BY ps.created_at DESC,ps.id DESC LIMIT $6 OFFSET $7`,
    [customerId, businessUnitId, validAt, assetId, snapshotId, limit, offset]);
  return res.rows;
}

async function listLedgerForAccount(accountId, client = null, options = {}) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT * FROM public.entitlement_ledger
     WHERE entitlement_account_id = $1
     ORDER BY created_at ASC, id ASC` + (options.limit != null ? " LIMIT $2 OFFSET $3" : ""),
    options.limit != null ? [accountId, options.limit, options.offset || 0] : [accountId]
  );
  return res.rows;
}

module.exports = {
  isEntitlementTablesReady,
  findSnapshotBySaleReference,
  listCustomerEntitlements,
  listCustomerPackageSnapshots,
  listLedgerForAccount
};
