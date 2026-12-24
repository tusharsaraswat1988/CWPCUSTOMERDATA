#!/usr/bin/env node
'use strict';

/**
 * Issue Canonical Unpaid Invoices (billing_documents + invoice_lines)
 * for the 43 Migrated December 2026 DCC Contracts on Target Production.
 *
 * - Strictly preserves unpaid state (settlement_status = 'unpaid', allocated_amount = 0)
 * - Uses purchase_snapshots.final_price for exact package price
 * - Idempotent via billing_documents.idempotency_key
 */

const { Client } = require('pg');
const crypto = require('crypto');

const EXPECTED_TGT_HOST = 'ep-still-block-bifdmum1';
const TGT_BU_ID = '7b3aec58-f907-4086-8a48-9d8f8e8e9ec3';

function extractHost(url) {
  const m = String(url || '').match(/@([^/:?]+)/);
  return m ? m[1] : '';
}

async function main() {
  const tgtUrl = process.env.TGT_DB_URL;
  if (!tgtUrl) throw new Error('TGT_DB_URL is required.');
  const host = extractHost(tgtUrl);
  if (!host.includes(EXPECTED_TGT_HOST)) throw new Error(`Target host mismatch: ${host}`);
  if (process.env.CONFIRM_INVOICE_ISSUANCE !== 'YES') {
    throw new Error('CONFIRM_INVOICE_ISSUANCE=YES is required.');
  }

  const c = new Client({ connectionString: tgtUrl });
  await c.connect();

  try {
    await c.query('BEGIN');

    const bu = (await c.query(`SELECT * FROM public.business_units WHERE id = $1 LIMIT 1`, [TGT_BU_ID])).rows[0];
    if (!bu) throw new Error('Target BU not found.');

    // 1. Ensure active billing_number_series for standard_service_bill
    let series = (await c.query(`
      SELECT * FROM public.billing_number_series
      WHERE doc_type = 'standard_service_bill' AND scope_type = 'business_unit'
        AND scope_id = $1 AND financial_year = '2026-27' AND status = 'active'
      LIMIT 1
    `, [TGT_BU_ID])).rows[0];

    if (!series) {
      series = (await c.query(`
        INSERT INTO public.billing_number_series (
          doc_type, scope_type, scope_id, financial_year, prefix,
          starting_serial, last_issued_seq, padding_width, status,
          activated_by, activated_at, created_by
        ) VALUES (
          'standard_service_bill', 'business_unit', $1, '2026-27', 'CWP/VNS/BILL/',
          1, NULL, 4, 'active',
          'admin', CURRENT_TIMESTAMP, 'admin'
        )
        RETURNING *
      `, [TGT_BU_ID])).rows[0];
    }

    // 2. Fetch the 43 DCC contracts + purchase_snapshots + customer + vehicle
    const rows = (await c.query(`
      SELECT cnt.id AS contract_id, cnt.contract_number, cnt.customer_id, cnt.city_id,
             cnt.start_date::text, cnt.end_date::text, cnt.cycle_number, cnt.asset_id,
             ps.package_name, ps.vehicle_segment, ps.final_price,
             cu.name AS customer_name, cu.customer_code, cu.phone AS customer_phone,
             v.registration_no
      FROM public.contracts cnt
      JOIN public.purchase_snapshots ps ON ps.id = cnt.purchase_snapshot_id
      JOIN public.customers cu ON cu.id = cnt.customer_id
      LEFT JOIN public.vehicles v ON v.id = cnt.asset_id
      WHERE cnt.contract_type = 'dcc'
        AND cnt.status = 'active'
        AND NOT EXISTS (
          SELECT 1 FROM public.billing_documents bd
          WHERE bd.contract_id = cnt.id AND bd.document_status = 'issued'
        )
      ORDER BY cnt.contract_number ASC
    `)).rows;

    if (rows.length !== 43) {
      throw new Error(`Expected 43 uninvoiced DCC contracts, found ${rows.length}`);
    }

    const sellerSnapshot = {
      legal_business_name: bu.legal_entity_name || bu.name,
      trade_name: bu.name,
      registered_address: `${bu.city}, ${bu.state_name}`,
      gstin: null,
      state_name: bu.state_name,
      state_code: bu.state_code,
    };

    let seq = Number(series.last_issued_seq || 0);
    let totalAmountSum = 0;

    for (const r of rows) {
      seq += 1;
      const docNumber = `${series.prefix}26-27/${String(seq).padStart(Number(series.padding_width || 4), '0')}`;
      const amount = Number(r.final_price || 0);
      totalAmountSum += amount;
      const invId = crypto.randomUUID();
      const lineDesc = `${r.package_name} (${r.contract_number}${r.registration_no ? ` · ${r.registration_no}` : ''}) — Dec 2026 Cycle`;

      const snapshot = {
        docType: 'standard_service_bill',
        documentNumber: docNumber,
        issueDate: r.start_date,
        dueDate: r.start_date,
        sellerSnapshot,
        buyerSnapshot: {
          customerId: r.customer_id,
          customerCode: r.customer_code,
          name: r.customer_name,
          phone: r.customer_phone,
        },
        totals: { subtotal: amount, discountAmount: 0, taxableValue: amount, totalAmount: amount },
        taxTreatment: 'non_gst',
      };

      await c.query(`
        INSERT INTO public.billing_documents (
          id, document_number, financial_year, doc_type, billing_trigger,
          document_status, settlement_status, numbering_scope_id, series_id,
          business_unit_id, city_id, customer_id, buyer_legal_name,
          seller_state_code, place_of_supply_state_code, contract_id,
          cycle_number, billing_cycle_start, billing_cycle_end,
          subtotal, discount_amount, taxable_value, cgst_amount, sgst_amount, igst_amount,
          round_off_amount, total_amount, allocated_amount, credited_amount, written_off_amount,
          outstanding_balance, issue_date, due_date, immutable_snapshot, idempotency_key,
          seller_snapshot, tax_treatment, tax_policy_snapshot, template_key, paper_size_default,
          version, created_by, issued_by, issued_at
        ) VALUES (
          $1, $2, '2026-27', 'standard_service_bill', 'periodic_contract',
          'issued', 'unpaid', $3, $4,
          $3, $5, $6, $7,
          $8, $8, $9,
          $10, $11::date, $12::date,
          $13, 0.00, $13, 0.00, 0.00, 0.00,
          0.00, $13, 0.00, 0.00, 0.00,
          $13, $11::date, $11::date, $14::jsonb, $15,
          $16::jsonb, 'non_gst', '{}'::jsonb, 'standard_a4', 'A4',
          1, 'stage2_billing_init', 'admin', CURRENT_TIMESTAMP
        )
      `, [
        invId, docNumber, TGT_BU_ID, series.id,
        r.city_id, r.customer_id, r.customer_name,
        bu.state_code, r.contract_id,
        r.cycle_number || 1, r.start_date, r.end_date,
        amount, JSON.stringify(snapshot), `mig-dcc-inv:${r.contract_id}`,
        JSON.stringify(sellerSnapshot)
      ]);

      await c.query(`
        INSERT INTO public.invoice_lines (
          id, invoice_id, description, quantity, unit_price, discount_amount,
          taxable_value, tax_rate_pct, cgst_amount, sgst_amount, igst_amount,
          line_total, line_order, item_code, item_name, uom,
          discount_type, discount_value, overall_discount_share, tax_treatment
        ) VALUES (
          $1, $2, $3, 1, $4, 0.00,
          $4, 0.00, 0.00, 0.00, 0.00,
          $4, 1, 'DCC-PKG', $5, 'cycle',
          'none', 0.00, 0.00, 'non_gst'
        )
      `, [crypto.randomUUID(), invId, lineDesc, amount, r.package_name]);
    }

    await c.query(`
      UPDATE public.billing_number_series
      SET last_issued_seq = $2, first_issued_at = COALESCE(first_issued_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP
      WHERE id = $1
    `, [series.id, seq]);

    const verify = (await c.query(`
      SELECT COUNT(*)::int AS cnt, COALESCE(SUM(outstanding_balance), 0)::numeric AS total_outstanding
      FROM public.billing_documents
      WHERE document_status = 'issued' AND settlement_status = 'unpaid'
    `)).rows[0];

    if (verify.cnt !== 43) {
      throw new Error(`Expected 43 issued invoices, got ${verify.cnt}`);
    }

    await c.query('COMMIT');
    console.log(JSON.stringify({
      status: 'INVOICES_ISSUED_COMMITTED',
      count: verify.cnt,
      totalOutstandingInr: Number(verify.total_outstanding),
      lastSeq: seq
    }, null, 2));
  } catch (err) {
    try { await c.query('ROLLBACK'); } catch (_) {}
    throw err;
  } finally {
    await c.end();
  }
}

main().catch((err) => {
  console.error('INVOICE_INIT_ERROR:', err.message);
  process.exit(1);
});
