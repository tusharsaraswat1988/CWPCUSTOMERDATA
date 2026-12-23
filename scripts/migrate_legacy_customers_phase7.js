#!/usr/bin/env node
'use strict';

/**
 * CWP Legacy -> New Production Customer Master Data Migration (Phase 7)
 *
 * Approved Scope (D-MIG-01 Option A):
 *   - 60 active customers (52 non-leads + 8 active leads retaining is_lead = true)
 *   - 60 active service_locations (legacy_address_text + needs_address_review = true)
 *   - 59 active vehicles (deterministic location remapping for 19 anomalies)
 *   - 5 active solar_installations
 *   - D-MIG-02: Both CUST_DC_R28_7355705802 and CUST_DC_R29_9936355269 imported separately
 *   - D-MIG-03: Mandatory Neon snapshot reference required for --execute-phase7
 *
 * STRICT SAFETY:
 *   - Defaults to --dry-run (BEGIN READ ONLY on both Source and Target).
 *   - Zero UPDATE, DELETE, TRUNCATE, or DDL statements.
 *   - Never prints DB URLs, credentials, or raw customer PII.
 */

const { Client } = require('pg');
const crypto = require('crypto');
const fs = require('fs');

const EXPECTED_SRC_HOST = 'ep-round-glitter-bias6ik4';
const EXPECTED_TGT_HOST = 'ep-still-block-bifdmum1';
const EXPECTED_TGT_BU_ID = '7b3aec58-f907-4086-8a48-9d8f8e8e9ec3';
const EXPECTED_TGT_CITY_ID = '9c147d82-66fd-40b0-bf5a-9a87d7d3a835';
const EXISTING_TGT_CUSTOMER_ID = '57c0ce42-fab9-4edc-b28e-934f8a26f781';
const EXISTING_TGT_LOCATION_ID = '9676e268-538c-4b22-b064-46b5080318b7';
const MANUAL_REVIEW_CODES = new Set(['CUST_DC_R28_7355705802', 'CUST_DC_R29_9936355269']);

function parseArgs(argv) {
  const args = { dryRun: true, execute: false, snapshotRef: null, auditOut: null };
  for (const arg of argv.slice(2)) {
    if (arg === '--execute-phase7') {
      args.execute = true;
      args.dryRun = false;
    } else if (arg === '--dry-run') {
      args.dryRun = true;
      args.execute = false;
    } else if (arg.startsWith('--snapshot-ref=')) {
      args.snapshotRef = arg.slice('--snapshot-ref='.length).trim();
    } else if (arg.startsWith('--audit-out=')) {
      args.auditOut = arg.slice('--audit-out='.length).trim();
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}

function extractHost(url) {
  const m = String(url || '').match(/@([^/:?]+)/);
  return m ? m[1] : '';
}

function sha12(val) {
  return val ? crypto.createHash('sha256').update(String(val)).digest('hex').slice(0, 12) : null;
}

function trimOrNull(val) {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s === '' ? null : s;
}

async function main() {
  const args = parseArgs(process.argv);
  const srcUrl = process.env.SRC_DB_URL;
  const tgtUrl = process.env.TGT_DB_URL;

  if (!srcUrl || !tgtUrl) {
    throw new Error('SRC_DB_URL and TGT_DB_URL environment variables are required.');
  }

  const srcHost = extractHost(srcUrl);
  const tgtHost = extractHost(tgtUrl);
  if (!srcHost.includes(EXPECTED_SRC_HOST)) {
    throw new Error(`Source host mismatch: expected ${EXPECTED_SRC_HOST}, got ${srcHost || 'unknown'}`);
  }
  if (!tgtHost.includes(EXPECTED_TGT_HOST)) {
    throw new Error(`Target host mismatch: expected ${EXPECTED_TGT_HOST}, got ${tgtHost || 'unknown'}`);
  }
  if (srcHost === tgtHost) {
    throw new Error('Source and Target hosts must not be identical.');
  }

  if (args.execute) {
    if (process.env.CONFIRM_PHASE7_EXECUTION !== 'YES') {
      throw new Error('CONFIRM_PHASE7_EXECUTION=YES environment variable is required for --execute-phase7.');
    }
    if (!args.snapshotRef) {
      throw new Error('--snapshot-ref=<neon-snapshot-id> is mandatory (D-MIG-03) for --execute-phase7.');
    }
  }

  const src = new Client({ connectionString: srcUrl });
  const tgt = new Client({ connectionString: tgtUrl });

  await src.connect();
  await tgt.connect();

  try {
    // Source is ALWAYS strictly READ ONLY
    await src.query('BEGIN READ ONLY');

    // Target is READ ONLY in dry-run, or serializable/read-committed transaction in execute
    await tgt.query(args.dryRun ? 'BEGIN READ ONLY' : 'BEGIN');

    // 1. Verify Target BU & City
    const buRes = await tgt.query(`SELECT id, code FROM public.business_units WHERE code = 'VNS' AND is_active = true`);
    const cityRes = await tgt.query(`SELECT id, code FROM public.cities WHERE code = 'VNS' AND is_active = true`);
    if (buRes.rows.length !== 1 || buRes.rows[0].id !== EXPECTED_TGT_BU_ID) {
      throw new Error('Target VNS business_unit verification failed.');
    }
    if (cityRes.rows.length !== 1 || cityRes.rows[0].id !== EXPECTED_TGT_CITY_ID) {
      throw new Error('Target VNS city verification failed.');
    }

    // 2. Verify existing Target customer & location
    const existingCusts = await tgt.query(`SELECT id, customer_code, phone FROM public.customers`);
    const existingLocs = await tgt.query(`SELECT id, customer_id FROM public.service_locations`);
    const existingVehs = await tgt.query(`SELECT COUNT(*)::int AS cnt FROM public.vehicles`);
    const existingSolar = await tgt.query(`SELECT COUNT(*)::int AS cnt FROM public.solar_installations`);

    if (!existingCusts.rows.some((r) => r.id === EXISTING_TGT_CUSTOMER_ID)) {
      throw new Error('Expected existing Target customer not found.');
    }
    if (!existingLocs.rows.some((r) => r.id === EXISTING_TGT_LOCATION_ID)) {
      throw new Error('Expected existing Target service_location not found.');
    }

    // 3. Extract approved Option A active records from Source
    const srcCustRes = await src.query(`
      SELECT id, customer_code, name, phone, alt_phone, email, notes,
             source_sheet_name, source_row_index, is_active, created_at, updated_at,
             name_hi, address_hi, secondary_address_hi, is_lead, lead_status, lead_notes,
             interested_service, car_make, car_color, preferred_seater_type, panel_count,
             lead_stage, lead_source
      FROM public.customers
      WHERE deleted_at IS NULL
      ORDER BY created_at, id
    `);

    const srcLocRes = await src.query(`
      SELECT sl.id, sl.customer_id, sl.address_type, sl.address_text, sl.google_maps_url,
             sl.latitude, sl.longitude, sl.parking_details, sl.photo_url, sl.photo_storage_key,
             sl.is_primary, sl.is_active, sl.created_at, sl.updated_at,
             sl.address_text_hi, sl.location_name, sl.label
      FROM public.service_locations sl
      JOIN public.customers c ON c.id = sl.customer_id
      WHERE sl.deleted_at IS NULL AND c.deleted_at IS NULL
      ORDER BY sl.created_at, sl.id
    `);

    const srcVehRes = await src.query(`
      SELECT v.id, v.customer_id, v.default_location_id, v.location_id,
             v.registration_no, v.brand_or_model, v.vehicle_type,
             v.photo_url, v.photo_storage_key, v.is_active, v.created_at, v.updated_at,
             v.car_make, v.car_color, v.seater_type, v.car_model
      FROM public.vehicles v
      JOIN public.customers c ON c.id = v.customer_id
      WHERE v.deleted_at IS NULL AND c.deleted_at IS NULL
      ORDER BY v.created_at, v.id
    `);

    const srcSolarRes = await src.query(`
      SELECT s.id, s.customer_id, s.location_id, s.panel_count, s.kw_load,
             s.notes, s.is_active, s.created_at, s.updated_at, s.site_label
      FROM public.solar_installations s
      JOIN public.customers c ON c.id = s.customer_id
      JOIN public.service_locations sl ON sl.id = s.location_id
      WHERE s.deleted_at IS NULL AND c.deleted_at IS NULL AND sl.deleted_at IS NULL
      ORDER BY s.created_at, s.id
    `);

    const customers = srcCustRes.rows;
    const locations = srcLocRes.rows;
    const vehicles = srcVehRes.rows;
    const solar = srcSolarRes.rows;

    // 4. Assert exact Option A counts
    const nonLeadCount = customers.filter((c) => !c.is_lead).length;
    const leadCount = customers.filter((c) => c.is_lead).length;
    if (customers.length !== 60 || nonLeadCount !== 52 || leadCount !== 8) {
      throw new Error(`Unexpected customer counts: total=${customers.length}, nonLead=${nonLeadCount}, lead=${leadCount}`);
    }
    if (locations.length !== 60 || vehicles.length !== 59 || solar.length !== 5) {
      throw new Error(`Unexpected asset counts: locs=${locations.length}, vehs=${vehicles.length}, solar=${solar.length}`);
    }

    // 5. Collision & identity checks against Target
    const tgtIdSet = new Set(existingCusts.rows.map((r) => r.id));
    const tgtCodeSet = new Set(existingCusts.rows.map((r) => r.customer_code));
    const tgtPhoneSet = new Set(existingCusts.rows.map((r) => trimOrNull(r.phone)).filter(Boolean));
    const activeLocMap = new Map(locations.map((l) => [l.id, l]));
    const primaryLocByCustomer = new Map();
    for (const l of locations) {
      if (l.is_primary) primaryLocByCustomer.set(l.customer_id, l.id);
    }

    for (const c of customers) {
      const phone = trimOrNull(c.phone);
      const code = trimOrNull(c.customer_code);
      if (!phone || !/^[6-9][0-9]{9}$/.test(phone)) {
        throw new Error(`Invalid phone format for customer ${c.id}`);
      }
      if (tgtIdSet.has(c.id)) {
        throw new Error(`Customer UUID collision with Target: ${c.id}`);
      }
      if (tgtCodeSet.has(code)) {
        throw new Error(`Customer code collision with Target: ${code}`);
      }
      if (tgtPhoneSet.has(phone)) {
        throw new Error(`Customer phone collision with Target for ${code}`);
      }
    }

    // 6. Transform & validate vehicles (resolve 19 location anomalies deterministically)
    let remappedVehicleLocations = 0;
    const preparedVehicles = vehicles.map((v) => {
      const validLoc = v.location_id && activeLocMap.has(v.location_id) && activeLocMap.get(v.location_id).customer_id === v.customer_id
        ? v.location_id
        : null;
      const validDefLoc = v.default_location_id && activeLocMap.has(v.default_location_id) && activeLocMap.get(v.default_location_id).customer_id === v.customer_id
        ? v.default_location_id
        : null;
      const primaryLoc = primaryLocByCustomer.get(v.customer_id) || null;
      const resolvedLoc = validLoc || validDefLoc || primaryLoc;

      if (!resolvedLoc) {
        throw new Error(`Unable to resolve active location for vehicle ${v.id}`);
      }
      if (resolvedLoc !== v.default_location_id || resolvedLoc !== v.location_id) {
        remappedVehicleLocations += 1;
      }

      const regNo = String(v.registration_no || '').trim().toUpperCase();
      if (!regNo) {
        throw new Error(`Empty registration_no for vehicle ${v.id}`);
      }

      return {
        ...v,
        resolved_location_id: resolvedLoc,
        normalized_reg_no: regNo
      };
    });

    // 7. Execute inserts ONLY if --execute-phase7
    if (args.execute) {
      for (const c of customers) {
        await tgt.query(`
          INSERT INTO public.customers (
            id, customer_code, name, phone, alt_phone, email, notes,
            source_sheet_name, source_row_index, is_active, created_at, updated_at,
            deleted_at, deleted_by, deletion_reason,
            name_hi, address_hi, secondary_address_hi, is_lead, lead_status, lead_notes,
            interested_service, car_make, car_color, preferred_seater_type, panel_count,
            lead_stage, lead_source, business_unit_id, city_id, zone_id, merged_at, merged_by
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7,
            $8, $9, $10, $11, $12,
            NULL, NULL, NULL,
            $13, $14, $15, $16, $17, $18,
            $19, $20, $21, $22, $23,
            $24, $25, $26, $27, NULL, NULL, NULL
          )
          ON CONFLICT (id) DO NOTHING
        `, [
          c.id, trimOrNull(c.customer_code), trimOrNull(c.name), trimOrNull(c.phone),
          trimOrNull(c.alt_phone), trimOrNull(c.email)?.toLowerCase() ?? null, trimOrNull(c.notes),
          c.source_sheet_name, c.source_row_index, c.is_active, c.created_at, c.updated_at,
          trimOrNull(c.name_hi), trimOrNull(c.address_hi), trimOrNull(c.secondary_address_hi),
          c.is_lead, c.lead_status, trimOrNull(c.lead_notes),
          trimOrNull(c.interested_service), trimOrNull(c.car_make), trimOrNull(c.car_color),
          trimOrNull(c.preferred_seater_type), c.panel_count,
          trimOrNull(c.lead_stage), trimOrNull(c.lead_source),
          EXPECTED_TGT_BU_ID, EXPECTED_TGT_CITY_ID
        ]);
      }

      for (const l of locations) {
        const hasCoords = l.latitude !== null && l.longitude !== null;
        const addrText = trimOrNull(l.address_text);
        await tgt.query(`
          INSERT INTO public.service_locations (
            id, customer_id, address_type, address_text, google_maps_url,
            latitude, longitude, parking_details, photo_url, photo_storage_key,
            is_primary, is_active, created_at, updated_at, deleted_at,
            address_text_hi, location_name, label, city_id, zone_id,
            legacy_address_text, needs_address_review, location_source
          ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9, $10,
            $11, $12, $13, $14, NULL,
            $15, $16, $17, $18, NULL,
            $19, TRUE, $20
          )
          ON CONFLICT (id) DO NOTHING
        `, [
          l.id, l.customer_id, l.address_type, addrText, trimOrNull(l.google_maps_url),
          hasCoords ? l.latitude : null, hasCoords ? l.longitude : null,
          trimOrNull(l.parking_details), trimOrNull(l.photo_url), trimOrNull(l.photo_storage_key),
          l.is_primary, l.is_active, l.created_at, l.updated_at,
          trimOrNull(l.address_text_hi), trimOrNull(l.location_name), l.label,
          EXPECTED_TGT_CITY_ID, addrText, hasCoords ? 'imported' : null
        ]);
      }

      for (const v of preparedVehicles) {
        await tgt.query(`
          INSERT INTO public.vehicles (
            id, customer_id, default_location_id, registration_no, brand_or_model,
            vehicle_type, photo_url, photo_storage_key, is_active, created_at, updated_at,
            deleted_at, car_make, car_color, seater_type, location_id, car_model
          ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9, $10, $11,
            NULL, $12, $13, $14, $15, $16
          )
          ON CONFLICT (id) DO NOTHING
        `, [
          v.id, v.customer_id, v.resolved_location_id, v.normalized_reg_no,
          trimOrNull(v.brand_or_model), v.vehicle_type, trimOrNull(v.photo_url),
          trimOrNull(v.photo_storage_key), v.is_active, v.created_at, v.updated_at,
          trimOrNull(v.car_make), trimOrNull(v.car_color), trimOrNull(v.seater_type),
          v.resolved_location_id, trimOrNull(v.car_model)
        ]);
      }

      for (const s of solar) {
        await tgt.query(`
          INSERT INTO public.solar_installations (
            id, customer_id, location_id, panel_count, kw_load, notes,
            is_active, created_at, updated_at, deleted_at, site_label,
            business_unit_id, city_id, zone_id
          ) VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, NULL, $10,
            $11, $12, NULL
          )
          ON CONFLICT (id) DO NOTHING
        `, [
          s.id, s.customer_id, s.location_id, s.panel_count, s.kw_load,
          trimOrNull(s.notes), s.is_active, s.created_at, s.updated_at,
          trimOrNull(s.site_label), EXPECTED_TGT_BU_ID, EXPECTED_TGT_CITY_ID
        ]);
      }

      // 8. In-transaction post-insert verification before COMMIT
      const cCnt = (await tgt.query(`SELECT COUNT(*)::int AS cnt FROM public.customers`)).rows[0].cnt;
      const lCnt = (await tgt.query(`SELECT COUNT(*)::int AS cnt FROM public.service_locations`)).rows[0].cnt;
      const vCnt = (await tgt.query(`SELECT COUNT(*)::int AS cnt FROM public.vehicles`)).rows[0].cnt;
      const sCnt = (await tgt.query(`SELECT COUNT(*)::int AS cnt FROM public.solar_installations`)).rows[0].cnt;
      const leadCntAfter = (await tgt.query(`SELECT COUNT(*)::int AS cnt FROM public.customers WHERE is_lead = true AND deleted_at IS NULL`)).rows[0].cnt;

      if (cCnt !== 61 || lCnt !== 61 || vCnt !== 59 || sCnt !== 5 || leadCntAfter !== 8) {
        throw new Error(`In-transaction count verification failed: c=${cCnt}, l=${lCnt}, v=${vCnt}, s=${sCnt}, leads=${leadCntAfter}`);
      }

      await tgt.query('COMMIT');
    } else {
      await tgt.query('COMMIT');
    }

    await src.query('COMMIT');

    // 9. Emit masked execution & cross-reference summary
    const summary = {
      mode: args.execute ? 'EXECUTED_COMMITTED' : 'DRY_RUN_READ_ONLY',
      snapshotRef: args.snapshotRef || null,
      timestamp: new Date().toISOString(),
      sourceHost: srcHost,
      targetHost: tgtHost,
      preExistingTarget: {
        customers: existingCusts.rows.length,
        service_locations: existingLocs.rows.length,
        vehicles: existingVehs.rows[0].cnt,
        solar_installations: existingSolar.rows[0].cnt
      },
      migratedCounts: {
        customers: customers.length,
        non_lead_customers: nonLeadCount,
        active_leads_preserved: leadCount,
        service_locations: locations.length,
        vehicles: preparedVehicles.length,
        vehicle_locations_remapped: remappedVehicleLocations,
        solar_installations: solar.length
      },
      expectedTargetTotals: {
        customers: existingCusts.rows.length + customers.length,
        service_locations: existingLocs.rows.length + locations.length,
        vehicles: existingVehs.rows[0].cnt + preparedVehicles.length,
        solar_installations: existingSolar.rows[0].cnt + solar.length
      },
      crossReferenceManifest: customers.map((c) => ({
        legacy_customer_id: c.id,
        target_customer_id: c.id,
        customer_code: c.customer_code,
        is_lead: c.is_lead,
        phone_sha12: sha12(c.phone),
        manual_review_flag: MANUAL_REVIEW_CODES.has(c.customer_code)
      }))
    };

    if (args.auditOut) {
      fs.writeFileSync(args.auditOut, JSON.stringify(summary, null, 2), 'utf8');
    }
    console.log(JSON.stringify({ ...summary, crossReferenceManifest: `${summary.crossReferenceManifest.length} records` }, null, 2));
  } catch (err) {
    try { await tgt.query('ROLLBACK'); } catch (_) {}
    try { await src.query('COMMIT'); } catch (_) {}
    throw err;
  } finally {
    await src.end();
    await tgt.end();
  }
}

main().catch((err) => {
  console.error('MIGRATION_ERROR:', err.message);
  process.exit(1);
});
