/**
 * Track B2B-1A — Module 7: Track B1 Adapter Schema Compatibility Inspector
 */
'use strict';

const ADAPTER_TABLE_MAP = [
  {
    adapter: 'catalogueEntitlementsPgRepo.js',
    migration: '052',
    tables: ['service_versions', 'package_versions', 'addon_versions', 'purchase_snapshots', 'entitlement_accounts', 'entitlement_ledger'],
  },
  {
    adapter: 'bookingCalendarPgRepo.js',
    migration: '053',
    tables: ['operating_hours', 'operational_closures', 'slot_reservations', 'work_occurrences', 'work_assignments', 'carry_forward_obligations'],
  },
  {
    adapter: 'contractsPgRepo.js',
    migration: '054',
    tables: ['contracts', 'contract_staff_assignments', 'contract_amendments', 'contract_events', 'solar_inspection_records'],
  },
  {
    adapter: 'financeGstPgRepo.js',
    migration: '055',
    tables: ['financial_ledger_entries', 'gst_tax_policies', 'invoices', 'invoice_lines', 'refund_requests', 'write_off_records'],
  },
  {
    adapter: 'workforcePayrollPgRepo.js',
    migration: '056',
    tables: ['designations', 'staff_employment_periods', 'leave_requests', 'staff_compensation_configs', 'payroll_runs', 'payroll_items', 'salary_settlements', 'payroll_audit_events'],
  },
];

async function inspectAdapterCompatibility(guard) {
  const report = [];
  for (const entry of ADAPTER_TABLE_MAP) {
    const tableStatus = {};
    let allPresent = true;
    for (const tbl of entry.tables) {
      const res = await guard.query(`SELECT to_regclass($1) IS NOT NULL AS exists`, [`public.${tbl}`]);
      const exists = Boolean(res.rows[0]?.exists);
      tableStatus[tbl] = exists;
      if (!exists) allPresent = false;
    }
    report.push({
      adapter: entry.adapter,
      migration: entry.migration,
      classification: allPresent ? 'Compatible with current staging schema' : 'Compatible only after migration',
      tables: tableStatus,
    });
  }
  return report;
}

module.exports = {
  ADAPTER_TABLE_MAP,
  inspectAdapterCompatibility,
};
