#!/usr/bin/env node
'use strict';

/**
 * Legacy DCC Route & Stop Sequence Migration
 * Source: ep-round-glitter-bias6ik4 (READ ONLY)
 * Target: ep-still-block-bifdmum1
 *
 * - Migrates 2 routes (ROUTE 1 -> STF01, ROUTE 2 -> STF02)
 * - Migrates 44 route_stops (21 on ROUTE 1, 23 on ROUTE 2) preserving exact sequence_order 1..N
 * - Enriches customer_id and location_id from Target vehicles (0 changes to customer/contract/job tables)
 */

const { Client } = require('pg');
const fs = require('fs');

const EXPECTED_SRC_HOST = 'ep-round-glitter-bias6ik4';
const EXPECTED_TGT_HOST = 'ep-still-block-bifdmum1';
const TGT_BU_ID = '7b3aec58-f907-4086-8a48-9d8f8e8e9ec3';
const TGT_CITY_ID = '9c147d82-66fd-40b0-bf5a-9a87d7d3a835';

const STAFF_MAP = {
  'd8a68612-f23c-4395-9b5a-ae9c421b1295': '66eb4955-510e-4997-8248-ea303877f543', // STF01 -> STF01
  'e1763c45-5e02-49a2-bd26-01c4c77b90d7': '79fc0032-4a55-4823-a7e7-35c93894154e'  // STF04 -> STF02
};

function parseArgs(argv) {
  const args = { dryRun: true, execute: false, auditOut: null };
  for (const arg of argv.slice(2)) {
    if (arg === '--execute-routes') {
      args.execute = true;
      args.dryRun = false;
    } else if (arg === '--dry-run') {
      args.dryRun = true;
      args.execute = false;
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

async function main() {
  const args = parseArgs(process.argv);
  const srcUrl = process.env.SRC_DB_URL;
  const tgtUrl = process.env.TGT_DB_URL;
  if (!srcUrl || !tgtUrl) throw new Error('SRC_DB_URL and TGT_DB_URL are required.');

  const srcHost = extractHost(srcUrl);
  const tgtHost = extractHost(tgtUrl);
  if (!srcHost.includes(EXPECTED_SRC_HOST) || !tgtHost.includes(EXPECTED_TGT_HOST)) {
    throw new Error(`Host verification failed: src=${srcHost}, tgt=${tgtHost}`);
  }
  if (args.execute && process.env.CONFIRM_ROUTE_MIGRATION !== 'YES') {
    throw new Error('CONFIRM_ROUTE_MIGRATION=YES is required.');
  }

  const src = new Client({ connectionString: srcUrl });
  const tgt = new Client({ connectionString: tgtUrl });
  await src.connect();
  await tgt.connect();

  try {
    await src.query('BEGIN READ ONLY');
    await tgt.query(args.dryRun ? 'BEGIN READ ONLY' : 'BEGIN');

    // 1. Pre-execution check on Target
    const preRoutes = (await tgt.query(`SELECT COUNT(*)::int AS cnt FROM public.routes`)).rows[0].cnt;
    const preStops = (await tgt.query(`SELECT COUNT(*)::int AS cnt FROM public.route_stops`)).rows[0].cnt;
    if (preRoutes !== 0 || preStops !== 0) {
      throw new Error(`Target already has routes=${preRoutes}, route_stops=${preStops}`);
    }

    // 2. Fetch Source routes & stops
    const srcRoutes = (await src.query(`SELECT * FROM public.routes ORDER BY route_code`)).rows;
    const srcStops = (await src.query(`
      SELECT rs.*, r.route_code
      FROM public.route_stops rs
      JOIN public.routes r ON r.id = rs.route_id
      ORDER BY r.route_code, rs.sequence_order
    `)).rows;

    if (srcRoutes.length !== 2 || srcStops.length !== 44) {
      throw new Error(`Unexpected Source counts: routes=${srcRoutes.length}, stops=${srcStops.length}`);
    }

    // 3. Build Target vehicle & customer lookup
    const tgtVehs = new Map((await tgt.query(`
      SELECT v.id, v.customer_id, v.default_location_id, c.customer_code
      FROM public.vehicles v
      JOIN public.customers c ON c.id = v.customer_id
      WHERE v.deleted_at IS NULL AND c.deleted_at IS NULL
    `)).rows.map((r) => [r.id, r]));

    // 4. Validate and prepare routes & stops
    const preparedRoutes = srcRoutes.map((r) => {
      const targetStaffId = STAFF_MAP[r.staff_id];
      if (!targetStaffId) {
        throw new Error(`Unmapped staff_id ${r.staff_id} on route ${r.route_code}`);
      }
      return {
        ...r,
        target_staff_id: targetStaffId,
        target_area: r.area || r.route_name || r.name
      };
    });

    const seqCheck = new Map();
    const preparedStops = srcStops.map((s) => {
      const tv = tgtVehs.get(s.vehicle_id);
      if (!tv) throw new Error(`Missing Target vehicle ${s.vehicle_id} for stop ${s.id}`);
      if (!tv.default_location_id) throw new Error(`Missing default_location_id for vehicle ${s.vehicle_id}`);

      const seqKey = `${s.route_id}:${s.sequence_order}`;
      if (seqCheck.has(seqKey)) throw new Error(`Duplicate sequence ${seqKey}`);
      seqCheck.set(seqKey, s.id);

      return {
        ...s,
        target_customer_id: tv.customer_id,
        target_customer_code: tv.customer_code,
        target_location_id: tv.default_location_id
      };
    });

    if (args.execute) {
      for (const r of preparedRoutes) {
        await tgt.query(`
          INSERT INTO public.routes (
            id, route_code, route_name, description, operational_area, status,
            assigned_staff_id, created_by, created_at, updated_at,
            name, area, staff_id, is_active, business_unit_id, city_id, zone_id
          ) VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10,
            $11, $12, $7, $13, $14, $15, NULL
          )
          ON CONFLICT (id) DO NOTHING
        `, [
          r.id, r.route_code, r.route_name, r.description || '', r.operational_area || '', r.status || 'active',
          r.target_staff_id, r.created_by || 'admin', r.created_at, r.updated_at,
          r.name || r.route_name, r.target_area, r.is_active, TGT_BU_ID, TGT_CITY_ID
        ]);
      }

      for (const s of preparedStops) {
        await tgt.query(`
          INSERT INTO public.route_stops (
            id, route_id, vehicle_id, customer_id, location_id,
            sequence_order, notes, created_at, updated_at, booking_id, is_active
          ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9, NULL, $10
          )
          ON CONFLICT (id) DO NOTHING
        `, [
          s.id, s.route_id, s.vehicle_id, s.target_customer_id, s.target_location_id,
          s.sequence_order, s.notes, s.created_at, s.updated_at, s.is_active
        ]);
      }

      const postRoutes = (await tgt.query(`SELECT COUNT(*)::int AS cnt FROM public.routes WHERE is_active = TRUE`)).rows[0].cnt;
      const postStops = (await tgt.query(`SELECT COUNT(*)::int AS cnt FROM public.route_stops WHERE is_active = TRUE`)).rows[0].cnt;
      if (postRoutes !== 2 || postStops !== 44) {
        throw new Error(`Post-insert assertion failed: routes=${postRoutes}, stops=${postStops}`);
      }

      await tgt.query('COMMIT');
    } else {
      await tgt.query('COMMIT');
    }

    await src.query('COMMIT');

    const summary = {
      mode: args.execute ? 'ROUTE_MIGRATION_COMMITTED' : 'ROUTE_DRY_RUN_READ_ONLY',
      timestamp: new Date().toISOString(),
      routes: preparedRoutes.map((r) => ({
        id: r.id,
        route_code: r.route_code,
        name: r.name,
        target_staff_id: r.target_staff_id,
        stops: preparedStops.filter((s) => s.route_id === r.id).length
      })),
      totalStops: preparedStops.length,
      crosswalk: preparedStops.map((s) => ({
        route_code: s.route_code,
        stop_id: s.id,
        sequence_order: s.sequence_order,
        vehicle_id: s.vehicle_id,
        target_customer_id: s.target_customer_id,
        target_customer_code: s.target_customer_code,
        target_location_id: s.target_location_id
      }))
    };

    if (args.auditOut) {
      fs.writeFileSync(args.auditOut, JSON.stringify(summary, null, 2), 'utf8');
    }

    console.log(JSON.stringify({ ...summary, crosswalk: `${summary.crosswalk.length} stops` }, null, 2));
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
  console.error('ROUTE_MIG_ERROR:', err.message);
  process.exit(1);
});
