#!/usr/bin/env node
'use strict';

/**
 * Stage 1 Execution Script: Global Customer ID Standardization
 * Target: ep-still-block-bifdmum1 (neondb)
 *
 * - Applies DDL: original_lead_code, converted_from_lead_at, customer_code_seq, lead_code_seq
 * - Standardizes 53 non-lead customers -> CUST-001..CUST-053
 * - Standardizes 8 active leads -> LEAD-001..LEAD-008
 * - Preserves original_lead_code on 4 previously converted leads
 * - Sets sequence heads so next allocations are CUST-054 and LEAD-009
 * - Logs changes in public.audit_logs
 * - Atomic single transaction with pre-commit acceptance assertions
 */

const { Client } = require('pg');

const EXPECTED_TGT_HOST = 'ep-still-block-bifdmum1';

function extractHost(url) {
  const m = String(url || '').match(/@([^/:?]+)/);
  return m ? m[1] : '';
}

function formatCustomerCode(n) {
  return `CUST-${String(n).padStart(3, '0')}`;
}

function formatLeadCode(n) {
  return `LEAD-${String(n).padStart(3, '0')}`;
}

async function main() {
  const tgtUrl = process.env.TGT_DB_URL;
  if (!tgtUrl) throw new Error('TGT_DB_URL is required.');
  const host = extractHost(tgtUrl);
  if (!host.includes(EXPECTED_TGT_HOST)) {
    throw new Error(`Target host mismatch: expected ${EXPECTED_TGT_HOST}, got ${host}`);
  }
  if (process.env.CONFIRM_STAGE1_EXECUTION !== 'YES') {
    throw new Error('CONFIRM_STAGE1_EXECUTION=YES is required.');
  }

  const c = new Client({ connectionString: tgtUrl });
  await c.connect();

  try {
    await c.query('BEGIN');

    // 1. Apply approved schema changes (Migration 087)
    await c.query(`
      ALTER TABLE public.customers
        ADD COLUMN IF NOT EXISTS original_lead_code VARCHAR(32) NULL,
        ADD COLUMN IF NOT EXISTS converted_from_lead_at TIMESTAMPTZ NULL
    `);
    await c.query(`
      CREATE SEQUENCE IF NOT EXISTS public.customer_code_seq
        AS BIGINT INCREMENT BY 1 MINVALUE 1 START WITH 1 NO CYCLE
    `);
    await c.query(`
      CREATE SEQUENCE IF NOT EXISTS public.lead_code_seq
        AS BIGINT INCREMENT BY 1 MINVALUE 1 START WITH 1 NO CYCLE
    `);

    // 2. Fetch deterministic order matching CWP_CUSTOMER_ID_STANDARDIZATION_FORENSIC_AUDIT.md
    const nonLeads = (await c.query(`
      SELECT id, customer_code, is_lead, created_at
      FROM public.customers
      WHERE is_lead = FALSE AND deleted_at IS NULL
      ORDER BY created_at ASC, source_row_index ASC, id ASC
    `)).rows;

    const leads = (await c.query(`
      SELECT id, customer_code, is_lead, created_at
      FROM public.customers
      WHERE is_lead = TRUE AND deleted_at IS NULL
      ORDER BY created_at ASC, source_row_index ASC, id ASC
    `)).rows;

    if (nonLeads.length !== 53 || leads.length !== 8) {
      throw new Error(`Unexpected baseline counts: nonLeads=${nonLeads.length}, leads=${leads.length}`);
    }

    // 3. Apply deterministic updates
    const mappingResults = [];
    for (let i = 0; i < nonLeads.length; i++) {
      const row = nonLeads[i];
      const newCode = formatCustomerCode(i + 1);
      const wasLeadCode = /^LEAD[-_]/i.test(String(row.customer_code || '')) ? row.customer_code : null;

      await c.query(`
        UPDATE public.customers
        SET customer_code = $2,
            original_lead_code = COALESCE(original_lead_code, $3),
            converted_from_lead_at = CASE WHEN $3 IS NOT NULL THEN COALESCE(converted_from_lead_at, created_at) ELSE converted_from_lead_at END,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
      `, [row.id, newCode, wasLeadCode]);

      await c.query(`
        INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
        VALUES ('customer', $1, 'standardize_customer_code', 'stage1_migration', $2::jsonb, $3::jsonb)
      `, [
        row.id,
        JSON.stringify({ customer_code: row.customer_code, is_lead: false }),
        JSON.stringify({ customer_code: newCode, original_lead_code: wasLeadCode, is_lead: false })
      ]);

      mappingResults.push({ id: row.id, is_lead: false, old_code: row.customer_code, new_code: newCode, original_lead_code: wasLeadCode });
    }

    for (let i = 0; i < leads.length; i++) {
      const row = leads[i];
      const newCode = formatLeadCode(i + 1);

      await c.query(`
        UPDATE public.customers
        SET customer_code = $2,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
      `, [row.id, newCode]);

      await c.query(`
        INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, before_state, after_state)
        VALUES ('lead', $1, 'standardize_customer_code', 'stage1_migration', $2::jsonb, $3::jsonb)
      `, [
        row.id,
        JSON.stringify({ customer_code: row.customer_code, is_lead: true }),
        JSON.stringify({ customer_code: newCode, is_lead: true })
      ]);

      mappingResults.push({ id: row.id, is_lead: true, old_code: row.customer_code, new_code: newCode, original_lead_code: null });
    }

    // 4. Advance sequences so next allocations are CUST-054 and LEAD-009
    await c.query(`SELECT setval('public.customer_code_seq', 53, true)`);
    await c.query(`SELECT setval('public.lead_code_seq', 8, true)`);

    // 5. In-transaction acceptance assertions before COMMIT
    const check = (await c.query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(DISTINCT customer_code)::int AS distinct_codes,
        COUNT(*) FILTER (WHERE is_lead = FALSE AND customer_code ~ '^CUST-[0-9]{3}$')::int AS valid_cust_codes,
        COUNT(*) FILTER (WHERE is_lead = TRUE AND customer_code ~ '^LEAD-[0-9]{3}$')::int AS valid_lead_codes,
        COUNT(*) FILTER (WHERE is_lead = FALSE AND customer_code LIKE 'LEAD%')::int AS bad_cust_lead_prefix,
        COUNT(*) FILTER (WHERE is_lead = TRUE AND customer_code LIKE 'CUST%')::int AS bad_lead_cust_prefix,
        COUNT(*) FILTER (WHERE original_lead_code IS NOT NULL)::int AS preserved_orig_lead_codes
      FROM public.customers
      WHERE deleted_at IS NULL
    `)).rows[0];

    if (
      check.total !== 61 ||
      check.distinct_codes !== 61 ||
      check.valid_cust_codes !== 53 ||
      check.valid_lead_codes !== 8 ||
      check.bad_cust_lead_prefix !== 0 ||
      check.bad_lead_cust_prefix !== 0 ||
      check.preserved_orig_lead_codes !== 4
    ) {
      throw new Error(`Acceptance assertion failed: ${JSON.stringify(check)}`);
    }

    await c.query('COMMIT');

    console.log(JSON.stringify({
      status: 'STAGE1_COMMITTED',
      targetHost: host,
      checks: check,
      nextAllocations: { customer: 'CUST-054', lead: 'LEAD-009' },
      mappedCount: mappingResults.length
    }, null, 2));
  } catch (err) {
    try { await c.query('ROLLBACK'); } catch (_) {}
    throw err;
  } finally {
    await c.end();
  }
}

main().catch((err) => {
  console.error('STAGE1_ERROR:', err.message);
  process.exit(1);
});
