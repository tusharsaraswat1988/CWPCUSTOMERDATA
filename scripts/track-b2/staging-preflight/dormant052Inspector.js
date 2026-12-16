/**
 * Track B2B-1A — Module 6: Migration 052 Dormant SEE Table Inspector
 */
'use strict';

const DORMANT_052_TABLES = ['purchase_snapshots', 'entitlement_accounts', 'entitlement_ledger'];

const EXPECTED_052_COLUMNS = {
  purchase_snapshots: ['id', 'sale_reference', 'customer_id', 'business_unit_id', 'city_id', 'package_id', 'package_version_id', 'pricing_snapshot', 'created_by', 'created_at'],
  entitlement_accounts: ['id', 'purchase_snapshot_id', 'customer_id', 'service_id', 'asset_id', 'purchased_qty', 'adjusted_qty', 'reserved_qty', 'consumed_qty', 'expired_qty', 'refunded_qty', 'remaining_qty', 'valid_from', 'valid_to', 'status', 'created_at'],
  entitlement_ledger: ['id', 'entitlement_account_id', 'event_type', 'quantity', 'balance_after', 'work_occurrence_id', 'idempotency_key', 'actor', 'reason', 'created_at'],
};

async function inspectDormant052Tables(guard) {
  const results = {};

  for (const tableName of DORMANT_052_TABLES) {
    const existsRes = await guard.query(
      `SELECT to_regclass($1) IS NOT NULL AS exists`,
      [`public.${tableName}`]
    );
    const exists = Boolean(existsRes.rows[0]?.exists);
    if (!exists) {
      results[tableName] = { exists: false, missingColumns: EXPECTED_052_COLUMNS[tableName] };
      continue;
    }

    const colsRes = await guard.query(
      `SELECT column_name, data_type, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1
       ORDER BY ordinal_position ASC`,
      [tableName]
    );
    const actualCols = new Set(colsRes.rows.map((c) => c.column_name));
    const missingColumns = EXPECTED_052_COLUMNS[tableName].filter((col) => !actualCols.has(col));

    const consRes = await guard.query(
      `SELECT conname, contype
       FROM pg_constraint
       WHERE conrelid = to_regclass($1)`,
      [`public.${tableName}`]
    );

    const idxRes = await guard.query(
      `SELECT indexname, indexdef
       FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = $1`,
      [tableName]
    );

    const trigRes = await guard.query(
      `SELECT t.tgname, p.proname AS function_name
       FROM pg_trigger t
       JOIN pg_proc p ON p.oid = t.tgfoid
       WHERE t.tgrelid = to_regclass($1) AND NOT t.tgisinternal`,
      [`public.${tableName}`]
    );

    const countRes = await guard.query(
      `SELECT COUNT(*)::int AS row_count FROM public.${tableName}`
    );

    results[tableName] = {
      exists: true,
      rowCount: countRes.rows[0]?.row_count ?? 0,
      columns: colsRes.rows,
      missingColumns,
      constraints: consRes.rows,
      indexes: idxRes.rows,
      triggers: trigRes.rows,
    };
  }

  return results;
}

module.exports = {
  DORMANT_052_TABLES,
  EXPECTED_052_COLUMNS,
  inspectDormant052Tables,
};
