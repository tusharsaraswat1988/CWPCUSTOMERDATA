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

async function listCustomerEntitlements(customerId, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT ea.*, ps.business_unit_id, ps.city_id, ps.sale_reference
     FROM public.entitlement_accounts ea
     JOIN public.purchase_snapshots ps ON ps.id = ea.purchase_snapshot_id
     WHERE ea.customer_id = $1
     ORDER BY ea.created_at DESC`,
    [customerId]
  );
  return res.rows;
}

async function listLedgerForAccount(accountId, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `SELECT * FROM public.entitlement_ledger
     WHERE entitlement_account_id = $1
     ORDER BY created_at ASC`,
    [accountId]
  );
  return res.rows;
}

module.exports = {
  isEntitlementTablesReady,
  findSnapshotBySaleReference,
  listCustomerEntitlements,
  listLedgerForAccount
};
