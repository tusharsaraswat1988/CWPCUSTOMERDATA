#!/usr/bin/env node
'use strict';

/**
 * CWP Post-Migration Reconciliation & Verification Script (Strictly READ-ONLY)
 * Performs record-level comparison between Source (ep-round-glitter-bias6ik4)
 * and Target (ep-still-block-bifdmum1) without printing credentials or raw PII.
 */

const { Client } = require('pg');
const crypto = require('crypto');

const EXPECTED_SRC_HOST = 'ep-round-glitter-bias6ik4';
const EXPECTED_TGT_HOST = 'ep-still-block-bifdmum1';
const EXISTING_TGT_CUSTOMER_ID = '57c0ce42-fab9-4edc-b28e-934f8a26f781';

function extractHost(url) {
  const m = String(url || '').match(/@([^/:?]+)/);
  return m ? m[1] : '';
}

function sha12(val) {
  return val ? crypto.createHash('sha256').update(String(val)).digest('hex').slice(0, 12) : null;
}

async function main() {
  const srcUrl = process.env.SRC_DB_URL;
  const tgtUrl = process.env.TGT_DB_URL;
  if (!srcUrl || !tgtUrl) throw new Error('SRC_DB_URL and TGT_DB_URL are required.');

  const srcHost = extractHost(srcUrl);
  const tgtHost = extractHost(tgtUrl);
  if (!srcHost.includes(EXPECTED_SRC_HOST) || !tgtHost.includes(EXPECTED_TGT_HOST)) {
    throw new Error('Database host verification failed.');
  }

  const src = new Client({ connectionString: srcUrl });
  const tgt = new Client({ connectionString: tgtUrl });
  await src.connect();
  await tgt.connect();

  try {
    await src.query('BEGIN READ ONLY');
    await tgt.query('BEGIN READ ONLY');

    const srcCusts = (await src.query(`SELECT id, customer_code, name, phone, is_lead FROM public.customers WHERE deleted_at IS NULL`)).rows;
    const tgtCusts = (await tgt.query(`SELECT id, customer_code, name, phone, is_lead FROM public.customers`)).rows;

    const tgtCustMap = new Map(tgtCusts.map((r) => [r.id, r]));
    let missingCusts = 0;
    let fieldMismatches = 0;

    for (const sc of srcCusts) {
      const tc = tgtCustMap.get(sc.id);
      if (!tc) {
        missingCusts += 1;
        continue;
      }
      if (
        sc.customer_code.trim() !== tc.customer_code.trim() ||
        sha12(sc.phone.trim()) !== sha12(tc.phone.trim()) ||
        sha12(sc.name.trim()) !== sha12(tc.name.trim()) ||
        sc.is_lead !== tc.is_lead
      ) {
        fieldMismatches += 1;
      }
    }

    const srcLocs = (await src.query(`SELECT sl.id, sl.customer_id, sl.address_text FROM public.service_locations sl JOIN public.customers c ON c.id = sl.customer_id WHERE sl.deleted_at IS NULL AND c.deleted_at IS NULL`)).rows;
    const tgtLocs = (await tgt.query(`SELECT id, customer_id, address_text, legacy_address_text, needs_address_review FROM public.service_locations`)).rows;
    const tgtLocMap = new Map(tgtLocs.map((r) => [r.id, r]));
    let missingLocs = 0;
    let addrMismatches = 0;
    for (const sl of srcLocs) {
      const tl = tgtLocMap.get(sl.id);
      if (!tl) {
        missingLocs += 1;
      } else if (sha12(sl.address_text.trim()) !== sha12(tl.address_text.trim()) || !tl.needs_address_review) {
        addrMismatches += 1;
      }
    }

    const srcVehs = (await src.query(`SELECT v.id, v.customer_id, v.registration_no FROM public.vehicles v JOIN public.customers c ON c.id = v.customer_id WHERE v.deleted_at IS NULL AND c.deleted_at IS NULL`)).rows;
    const tgtVehs = (await tgt.query(`SELECT id, customer_id, default_location_id, registration_no FROM public.vehicles`)).rows;
    const tgtVehMap = new Map(tgtVehs.map((r) => [r.id, r]));
    let missingVehs = 0;
    let regMismatches = 0;
    for (const sv of srcVehs) {
      const tv = tgtVehMap.get(sv.id);
      if (!tv) {
        missingVehs += 1;
      } else if (sha12(sv.registration_no.trim().toUpperCase()) !== sha12(tv.registration_no.trim().toUpperCase()) || sv.customer_id !== tv.customer_id) {
        regMismatches += 1;
      }
    }

    const srcSolar = (await src.query(`SELECT s.id, s.customer_id, s.panel_count FROM public.solar_installations s JOIN public.customers c ON c.id = s.customer_id WHERE s.deleted_at IS NULL AND c.deleted_at IS NULL`)).rows;
    const tgtSolar = (await tgt.query(`SELECT id, customer_id, panel_count FROM public.solar_installations`)).rows;
    const tgtSolarMap = new Map(tgtSolar.map((r) => [r.id, r]));
    let missingSolar = 0;
    for (const ss of srcSolar) {
      const ts = tgtSolarMap.get(ss.id);
      if (!ts || ts.panel_count !== ss.panel_count || ts.customer_id !== ss.customer_id) missingSolar += 1;
    }

    const report = {
      status: missingCusts + fieldMismatches + missingLocs + addrMismatches + missingVehs + regMismatches + missingSolar === 0 ? 'RECONCILED_PASS' : 'MISMATCH_DETECTED',
      existingTargetCustomerPreserved: tgtCustMap.has(EXISTING_TGT_CUSTOMER_ID),
      counts: {
        sourceActiveCustomers: srcCusts.length,
        targetTotalCustomers: tgtCusts.length,
        sourceActiveLocations: srcLocs.length,
        targetTotalLocations: tgtLocs.length,
        sourceActiveVehicles: srcVehs.length,
        targetTotalVehicles: tgtVehs.length,
        sourceActiveSolar: srcSolar.length,
        targetTotalSolar: tgtSolar.length
      },
      recordLevelChecks: {
        missingCusts,
        fieldMismatches,
        missingLocs,
        addrMismatches,
        missingVehs,
        regMismatches,
        missingSolar
      }
    };

    console.log(JSON.stringify(report, null, 2));
    await src.query('COMMIT');
    await tgt.query('COMMIT');
  } finally {
    await src.end();
    await tgt.end();
  }
}

main().catch((err) => {
  console.error('VERIFY_ERROR:', err.message);
  process.exit(1);
});
