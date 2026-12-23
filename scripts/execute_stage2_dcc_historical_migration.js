#!/usr/bin/env node
'use strict';

/**
 * Stage 2 Execution Script: DCC Historical Data & Photo Migration (Dec 01-20, 2026)
 * Source: ep-round-glitter-bias6ik4 (READ ONLY)
 * Target: ep-still-block-bifdmum1
 *
 * Scope:
 *   - 43 eligible active packaged bookings (excludes 3 bookings: 2 NULL-package + 1 cancelled)
 *   - 856 eligible dcc_daily_jobs (680 completed, 85 auto_generated, 54 missed, 37 car_not_available)
 *   - 430 original Cloudinary photo_urls preserved verbatim
 *   - Staff mapping: STF01 -> 66eb4955..., STF04 -> STF02 (79fc0032...), STF03 -> e1e84bdc... (inactive stub)
 *   - Unpaid financial status preserved (0 payments fabricated)
 */

const { Client } = require('pg');
const crypto = require('crypto');
const fs = require('fs');
const cycleCalendar = require('../services/cycleCalendarService');
const dccRecurrence = require('../services/dccRecurrenceService');

const EXPECTED_SRC_HOST = 'ep-round-glitter-bias6ik4';
const EXPECTED_TGT_HOST = 'ep-still-block-bifdmum1';
const TGT_BU_ID = '7b3aec58-f907-4086-8a48-9d8f8e8e9ec3';
const TGT_CITY_ID = '9c147d82-66fd-40b0-bf5a-9a87d7d3a835';

const STAFF_MAP = {
  'd8a68612-f23c-4395-9b5a-ae9c421b1295': '66eb4955-510e-4997-8248-ea303877f543', // STF01 -> STF01 (Gaurav)
  'e1763c45-5e02-49a2-bd26-01c4c77b90d7': '79fc0032-4a55-4823-a7e7-35c93894154e', // STF04 -> STF02 (Danish Arshi)
  'e1e84bdc-71b3-4926-bfaf-8fbd1e3c7fa2': 'e1e84bdc-71b3-4926-bfaf-8fbd1e3c7fa2'  // STF03 -> STF03 (Rahul, inactive)
};

const PKG_MAP = {
  'c48ca0dd-8dfa-4b49-ac38-5d419e68476c': {
    name: 'DCC Gold',
    packageId: 'c1c80a7c-668a-4570-be69-3ee726dbfed5',
    versionId: '1cbd6d13-8d2b-4fa7-9683-bca75e3ca677',
    versionNumber: 4,
    washQty: 2,
    p5: 1600,
    p5p: 1900
  },
  '296e928c-fc77-4f83-a3be-7796974d0b12': {
    name: 'DCC Silver',
    packageId: '17a4cb07-44e5-48f5-bb42-853c3bce09be',
    versionId: 'e2780f79-2cab-4eb4-87d5-41eed76101f2',
    versionNumber: 2,
    washQty: 1,
    p5: 1300,
    p5p: 1600
  },
  '74bcf363-a275-4301-92c9-23fb8af35cd7': {
    name: 'DCC Only',
    packageId: '4f498793-1ec6-407f-9ead-88ddc36b8732',
    versionId: '7f7b9282-6311-478b-a803-0366aa3b05a9',
    versionNumber: 2,
    washQty: 0,
    p5: 1200,
    p5p: 1200
  }
};

const SVC_DCC_ID = 'c706e85f-e3f2-4de2-a76a-9afc0d89e45a';
const SVC_WASH_ID = '4d75553a-cad8-49e7-8020-2108d1e7fba3';

function parseArgs(argv) {
  const args = { dryRun: true, execute: false, snapshotRef: null, auditOut: null };
  for (const arg of argv.slice(2)) {
    if (arg === '--execute-stage2') {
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

async function main() {
  const args = parseArgs(process.argv);
  const srcUrl = process.env.SRC_DB_URL;
  const tgtUrl = process.env.TGT_DB_URL;
  if (!srcUrl || !tgtUrl) throw new Error('SRC_DB_URL and TGT_DB_URL are required.');

  const srcHost = extractHost(srcUrl);
  const tgtHost = extractHost(tgtUrl);
  if (!srcHost.includes(EXPECTED_SRC_HOST)) throw new Error(`Source host mismatch: ${srcHost}`);
  if (!tgtHost.includes(EXPECTED_TGT_HOST)) throw new Error(`Target host mismatch: ${tgtHost}`);

  if (args.execute) {
    if (process.env.CONFIRM_STAGE2_EXECUTION !== 'YES') {
      throw new Error('CONFIRM_STAGE2_EXECUTION=YES is required.');
    }
    if (!args.snapshotRef) {
      throw new Error('--snapshot-ref=<id> is mandatory.');
    }
  }

  const src = new Client({ connectionString: srcUrl });
  const tgt = new Client({ connectionString: tgtUrl });
  await src.connect();
  await tgt.connect();

  try {
    await src.query('BEGIN READ ONLY');
    await tgt.query(args.dryRun ? 'BEGIN READ ONLY' : 'BEGIN');

    // 1. Stage 1 Safeguard Check
    const custCnt = (await tgt.query(`SELECT COUNT(*)::int AS cnt FROM public.customers WHERE deleted_at IS NULL`)).rows[0].cnt;
    const custSeq = (await tgt.query(`SELECT last_value, is_called FROM public.customer_code_seq`)).rows[0];
    const leadSeq = (await tgt.query(`SELECT last_value, is_called FROM public.lead_code_seq`)).rows[0];
    const preJobs = (await tgt.query(`SELECT COUNT(*)::int AS cnt FROM public.dcc_daily_jobs`)).rows[0].cnt;
    const preContracts = (await tgt.query(`SELECT COUNT(*)::int AS cnt FROM public.contracts`)).rows[0].cnt;

    if (custCnt !== 61 || Number(custSeq.last_value) !== 53 || Number(leadSeq.last_value) !== 8) {
      throw new Error(`Stage 1 safeguard failed: customers=${custCnt}, custSeq=${custSeq.last_value}, leadSeq=${leadSeq.last_value}`);
    }
    if (preJobs !== 0 || preContracts !== 0) {
      throw new Error(`Target already has contracts=${preContracts} or dcc_daily_jobs=${preJobs}`);
    }

    // 2. Reverify live Target catalogue
    for (const [srcPkgId, meta] of Object.entries(PKG_MAP)) {
      const pv = await tgt.query(
        `SELECT pv.id FROM public.package_versions pv
         JOIN public.packages p ON p.id = pv.package_id
         WHERE p.id = $1 AND pv.id = $2 AND pv.status = 'published' AND p.is_active = TRUE`,
        [meta.packageId, meta.versionId]
      );
      if (pv.rows.length !== 1) {
        throw new Error(`Target package verification failed for ${meta.name} (${meta.packageId})`);
      }
    }

    // 3. Verify STF01 & STF02 in Target, fetch STF03 from Source
    const tgtStaffRes = await tgt.query(`SELECT id, staff_code, name FROM public.staff`);
    const tgtStaffCodes = new Map(tgtStaffRes.rows.map((r) => [r.staff_code, r.id]));
    if (tgtStaffCodes.get('STF01') !== STAFF_MAP['d8a68612-f23c-4395-9b5a-ae9c421b1295']) {
      throw new Error('Target STF01 UUID mismatch.');
    }
    if (tgtStaffCodes.get('STF02') !== STAFF_MAP['e1763c45-5e02-49a2-bd26-01c4c77b90d7']) {
      throw new Error('Target STF02 UUID mismatch.');
    }
    const srcStf03 = (await src.query(`SELECT * FROM public.staff WHERE staff_code = 'STF03' LIMIT 1`)).rows[0];
    if (!srcStf03 || srcStf03.id !== 'e1e84bdc-71b3-4926-bfaf-8fbd1e3c7fa2') {
      throw new Error('Source STF03 verification failed.');
    }

    // 4. Fetch Source eligible bookings (43) and excluded bookings (3)
    const allBookings = (await src.query(`
      SELECT b.*, c.customer_code, v.seater_type
      FROM public.bookings b
      JOIN public.customers c ON c.id = b.customer_id
      LEFT JOIN public.vehicles v ON v.id = b.vehicle_id
      WHERE b.id IN (
        SELECT DISTINCT booking_id FROM public.dcc_daily_jobs WHERE job_date >= '2026-12-01' AND job_date <= '2026-12-20'
      )
      ORDER BY b.start_date, c.customer_code, b.id
    `)).rows;

    const eligibleBookings = allBookings.filter((b) => b.package_id !== null && b.status === 'active');
    const excludedBookings = allBookings.filter((b) => b.package_id === null || b.status !== 'active');

    if (eligibleBookings.length !== 43 || excludedBookings.length !== 3) {
      throw new Error(`Unexpected booking split: eligible=${eligibleBookings.length}, excluded=${excludedBookings.length}`);
    }

    const eligibleBookingIds = new Set(eligibleBookings.map((b) => b.id));

    // 5. Fetch all Dec 1-20 jobs from Source
    const allJobs = (await src.query(`
      SELECT * FROM public.dcc_daily_jobs
      WHERE job_date >= '2026-12-01' AND job_date <= '2026-12-20'
      ORDER BY job_date ASC, id ASC
    `)).rows;

    const eligibleJobs = allJobs.filter((j) => eligibleBookingIds.has(j.booking_id));
    const excludedJobs = allJobs.filter((j) => !eligibleBookingIds.has(j.booking_id));

    if (eligibleJobs.length !== 856 || excludedJobs.length !== 34) {
      throw new Error(`Unexpected job split: eligible=${eligibleJobs.length}, excluded=${excludedJobs.length}`);
    }

    // 6. Build Target active primary location map for the 32 soft-deleted location references
    const tgtLocs = (await tgt.query(`
      SELECT id, customer_id, is_primary FROM public.service_locations WHERE deleted_at IS NULL
    `)).rows;
    const tgtLocSet = new Set(tgtLocs.map((l) => l.id));
    const tgtPrimaryLocByCust = new Map();
    for (const l of tgtLocs) {
      if (l.is_primary) tgtPrimaryLocByCust.set(l.customer_id, l.id);
    }

    const locationRemaps = [];
    for (const j of eligibleJobs) {
      if (!tgtLocSet.has(j.location_id)) {
        const mapped = tgtPrimaryLocByCust.get(j.customer_id);
        if (!mapped) throw new Error(`Cannot remap location for job ${j.id}, customer ${j.customer_id}`);
        locationRemaps.push({ job_id: j.id, legacy_location_id: j.location_id, target_location_id: mapped });
        j._resolved_location_id = mapped;
      } else {
        j._resolved_location_id = j.location_id;
      }
      j._mapped_assigned_staff_id = STAFF_MAP[j.assigned_staff_id];
      j._mapped_actual_staff_id = j.actual_staff_id ? STAFF_MAP[j.actual_staff_id] : null;
      if (!j._mapped_assigned_staff_id) {
        throw new Error(`Unmapped assigned_staff_id ${j.assigned_staff_id} on job ${j.id}`);
      }
      if (j.actual_staff_id && !j._mapped_actual_staff_id) {
        throw new Error(`Unmapped actual_staff_id ${j.actual_staff_id} on job ${j.id}`);
      }
    }

    // 7. Prepare contract & entitlement plan per booking
    const jobsByBooking = new Map();
    for (const j of eligibleJobs) {
      if (!jobsByBooking.has(j.booking_id)) jobsByBooking.set(j.booking_id, []);
      jobsByBooking.get(j.booking_id).push(j);
    }

    let totalDccPurchased = 0;
    let totalDccConsumed = 0;
    let totalWashPurchased = 0;
    let totalWashConsumed = 0;
    const contractManifest = [];

    for (let idx = 0; idx < eligibleBookings.length; idx++) {
      const b = eligibleBookings[idx];
      const pkg = PKG_MAP[b.package_id];
      if (!pkg) throw new Error(`Unmapped package_id ${b.package_id} on booking ${b.id}`);

      const startYmd = cycleCalendar.toIstDateStr(b.start_date);
      const cycle = dccRecurrence.computeAnniversaryCycleRange(startYmd, startYmd);
      const endYmd = cycle.cycleEnd;
      const annivDay = cycleCalendar.parseYmd(startYmd).day;

      // Days in cycle inclusive (Dec 1..31 = 31, Dec 5..Jan 4 = 31)
      const purchasedDccQty = 31;
      const bJobs = jobsByBooking.get(b.id) || [];
      const completedJobs = bJobs.filter((j) => j.status === 'completed');
      const washConsumed = pkg.washQty > 0 ? Math.max(0, Math.min(pkg.washQty, Number(b.total_count || 0) - Number(b.remaining_count ?? b.total_count ?? 0))) : 0;

      const price = b.seater_type === '5_plus_seater' ? pkg.p5p : pkg.p5;
      const contractId = crypto.randomUUID();
      const snapshotId = crypto.randomUUID();
      const dccAccountId = crypto.randomUUID();
      const washAccountId = pkg.washQty > 0 ? crypto.randomUUID() : null;

      totalDccPurchased += purchasedDccQty;
      totalDccConsumed += completedJobs.length;
      totalWashPurchased += pkg.washQty;
      totalWashConsumed += washConsumed;

      contractManifest.push({
        legacy_booking_id: b.id,
        customer_id: b.customer_id,
        vehicle_id: b.vehicle_id,
        location_id: tgtLocSet.has(b.location_id) ? b.location_id : tgtPrimaryLocByCust.get(b.customer_id),
        package_name: pkg.name,
        package_id: pkg.packageId,
        version_id: pkg.versionId,
        version_number: pkg.versionNumber,
        seater_type: b.seater_type || '5_seater',
        price,
        start_date: startYmd,
        end_date: endYmd,
        anniv_day: annivDay,
        assigned_staff_id: STAFF_MAP[b.assigned_dcc_staff_id] || bJobs[0]?._mapped_assigned_staff_id,
        contract_id: contractId,
        contract_number: `CNT-DCC-MIG-${String(idx + 1).padStart(3, '0')}`,
        snapshot_id: snapshotId,
        sale_reference: `SALE-MIG-DEC-${String(idx + 1).padStart(3, '0')}`,
        dcc_account_id: dccAccountId,
        purchased_dcc_qty: purchasedDccQty,
        completed_dcc_qty: completedJobs.length,
        wash_account_id: washAccountId,
        wash_qty: pkg.washQty,
        wash_consumed: washConsumed,
        jobs: bJobs
      });
    }

    // 8. Execute writes if --execute-stage2
    if (args.execute) {
      // 8a. Insert inactive historical STF03 (Rahul)
      await tgt.query(`
        INSERT INTO public.staff (
          id, staff_code, name, phone, is_active, work_type, designation_id,
          can_dcc, can_car_wash, can_solar, can_detailing, status,
          business_unit_id, city_id, employment_type, employment_status,
          created_at, updated_at
        ) VALUES (
          $1, 'STF03', $2, $3, FALSE, 'dcc_only', 'cleaner',
          TRUE, FALSE, FALSE, FALSE, 'Inactive',
          $4, $5, 'full_time', 'inactive',
          $6, CURRENT_TIMESTAMP
        )
        ON CONFLICT (id) DO NOTHING
      `, [srcStf03.id, srcStf03.name, srcStf03.phone, TGT_BU_ID, TGT_CITY_ID, srcStf03.created_at]);

      // 8b. Create purchase_snapshots, contracts, entitlement_accounts, grants, dcc_daily_jobs, consumptions
      for (const cm of contractManifest) {
        await tgt.query(`
          INSERT INTO public.purchase_snapshots (
            id, sale_reference, customer_id, vehicle_id, location_id,
            package_id, package_version, package_name, vehicle_segment,
            base_price, discount_amount, final_price, status, purchased_at,
            created_by, business_unit_id, city_id, package_version_id
          ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9,
            $10, 0.00, $10, 'active', $11::timestamptz,
            'stage2_migration', $12, $13, $14
          )
          ON CONFLICT (sale_reference) DO NOTHING
        `, [
          cm.snapshot_id, cm.sale_reference, cm.customer_id, cm.vehicle_id, cm.location_id,
          cm.package_id, cm.versionNumber || cm.version_number, cm.package_name, cm.seater_type,
          cm.price, `${cm.start_date}T00:00:00+05:30`,
          TGT_BU_ID, TGT_CITY_ID, cm.version_id
        ]);

        await tgt.query(`
          INSERT INTO public.contracts (
            id, contract_number, contract_type, status, customer_id, asset_id, asset_type,
            business_unit_id, city_id, package_id, catalogue_version_id, catalogue_version_number,
            start_date, end_date, first_booking_date, billing_frequency, service_frequency,
            purchase_snapshot_id, assigned_staff_id, idempotency_key,
            created_by, anniversary_day, cycle_number
          ) VALUES (
            $1, $2, 'dcc', 'active', $3, $4, 'vehicle',
            $5, $6, $7, $8, $9,
            $10::date, $11::date, $10::date, 'monthly', 'daily',
            $12, $13, $14,
            'stage2_migration', $15, 1
          )
          ON CONFLICT (idempotency_key) DO NOTHING
        `, [
          cm.contract_id, cm.contract_number, cm.customer_id, cm.vehicle_id,
          TGT_BU_ID, TGT_CITY_ID, cm.package_id, cm.version_id, cm.version_number,
          cm.start_date, cm.end_date,
          cm.snapshot_id, cm.assigned_staff_id, `mig-dcc-contract:${cm.legacy_booking_id}`,
          cm.anniv_day
        ]);

        const dccRemaining = cm.purchased_dcc_qty - cm.completed_dcc_qty;
        await tgt.query(`
          INSERT INTO public.entitlement_accounts (
            id, purchase_snapshot_id, customer_id, vehicle_id, location_id, service_id,
            entitlement_kind, purchased_qty, reserved_qty, consumed_qty, expired_qty,
            adjusted_qty, refunded_qty, remaining_qty, valid_from, valid_to,
            status, asset_id, contract_id, cycle_number, business_unit_id, city_id
          ) VALUES (
            $1, $2, $3, $4, $5, $6,
            'dcc_daily', $7, 0, $8, 0,
            0, 0, $9, $10::timestamptz, $11::timestamptz,
            'active', $4, $12, 1, $13, $14
          )
        `, [
          cm.dcc_account_id, cm.snapshot_id, cm.customer_id, cm.vehicle_id, cm.location_id, SVC_DCC_ID,
          cm.purchased_dcc_qty, cm.completed_dcc_qty, dccRemaining,
          `${cm.start_date}T00:00:00+05:30`, `${cm.end_date}T23:59:59+05:30`,
          cm.contract_id, TGT_BU_ID, TGT_CITY_ID
        ]);

        // Grant ledger entry for DCC
        await tgt.query(`
          INSERT INTO public.entitlement_ledger (
            id, entitlement_account_id, entry_type, event_type, quantity, balance_after,
            reference_type, reference_id, sale_reference, idempotency_key,
            reason, actor
          ) VALUES (
            $1, $2, 'purchase', 'grant', $3, $3,
            'contract', $4, $5, $6,
            'Stage 2 historical DCC cycle grant', 'stage2_migration'
          )
          ON CONFLICT (idempotency_key) DO NOTHING
        `, [
          crypto.randomUUID(), cm.dcc_account_id, cm.purchased_dcc_qty,
          cm.contract_id, cm.sale_reference, `mig-dcc-grant-dcc:${cm.legacy_booking_id}`
        ]);

        // Foam Wash account & ledger (if Silver/Gold)
        if (cm.wash_account_id && cm.wash_qty > 0) {
          const washRem = cm.wash_qty - cm.wash_consumed;
          await tgt.query(`
            INSERT INTO public.entitlement_accounts (
              id, purchase_snapshot_id, customer_id, vehicle_id, location_id, service_id,
              entitlement_kind, purchased_qty, reserved_qty, consumed_qty, expired_qty,
              adjusted_qty, refunded_qty, remaining_qty, valid_from, valid_to,
              status, asset_id, contract_id, cycle_number, business_unit_id, city_id
            ) VALUES (
              $1, $2, $3, $4, $5, $6,
              'wash_credit', $7, 0, $8, 0,
              0, 0, $9, $10::timestamptz, $11::timestamptz,
              'active', $4, $12, 1, $13, $14
            )
          `, [
            cm.wash_account_id, cm.snapshot_id, cm.customer_id, cm.vehicle_id, cm.location_id, SVC_WASH_ID,
            cm.wash_qty, cm.wash_consumed, washRem,
            `${cm.start_date}T00:00:00+05:30`, `${cm.end_date}T23:59:59+05:30`,
            cm.contract_id, TGT_BU_ID, TGT_CITY_ID
          ]);

          await tgt.query(`
            INSERT INTO public.entitlement_ledger (
              id, entitlement_account_id, entry_type, event_type, quantity, balance_after,
              reference_type, reference_id, sale_reference, idempotency_key,
              reason, actor
            ) VALUES (
              $1, $2, 'purchase', 'grant', $3, $3,
              'contract', $4, $5, $6,
              'Stage 2 historical Foam Wash grant', 'stage2_migration'
            )
            ON CONFLICT (idempotency_key) DO NOTHING
          `, [
            crypto.randomUUID(), cm.wash_account_id, cm.wash_qty,
            cm.contract_id, cm.sale_reference, `mig-dcc-grant-wash:${cm.legacy_booking_id}`
          ]);

          if (cm.wash_consumed > 0) {
            await tgt.query(`
              INSERT INTO public.entitlement_ledger (
                id, entitlement_account_id, entry_type, event_type, quantity, balance_after,
                reference_type, reference_id, sale_reference, execution_reference, idempotency_key,
                reason, actor
              ) VALUES (
                $1, $2, 'consume', 'consume', $3, $4,
                'legacy_booking', $5, $6, $7, $8,
                'Stage 2 historical Foam Wash consumption reconciliation', 'stage2_migration'
              )
              ON CONFLICT (idempotency_key) DO NOTHING
            `, [
              crypto.randomUUID(), cm.wash_account_id, -cm.wash_consumed, washRem,
              cm.legacy_booking_id, cm.sale_reference, `legacy-wash:${cm.legacy_booking_id}`,
              `mig-dcc-consume-wash:${cm.legacy_booking_id}`
            ]);
          }
        }

        // Insert jobs & consume ledger entries
        let runningBalance = cm.purchased_dcc_qty;
        for (const j of cm.jobs) {
          let ledgerId = null;
          if (j.status === 'completed') {
            runningBalance -= 1;
            ledgerId = crypto.randomUUID();
            await tgt.query(`
              INSERT INTO public.entitlement_ledger (
                id, entitlement_account_id, entry_type, event_type, quantity, balance_after,
                reference_type, reference_id, sale_reference, execution_reference, idempotency_key,
                reason, actor, created_at
              ) VALUES (
                $1, $2, 'consume', 'consume', -1, $3,
                'dcc_daily_job', $4, $5, $6, $7,
                'Stage 2 historical DCC completed clean', 'stage2_migration', $8
              )
              ON CONFLICT (idempotency_key) DO NOTHING
            `, [
              ledgerId, cm.dcc_account_id, runningBalance,
              j.id, cm.sale_reference, `dcc-job:${j.id}`, `mig-dcc-consume:${j.id}`,
              j.completed_at || j.updated_at
            ]);
          }

          await tgt.query(`
            INSERT INTO public.dcc_daily_jobs (
              id, job_date, booking_id, route_id, route_stop_id,
              vehicle_id, customer_id, location_id,
              assigned_staff_id, actual_staff_id, frequency, status,
              photo_url, gps_lat, gps_lng, gps_accuracy, gps_distance_meters, gps_verified,
              client_mutation_id, notes, admin_notes, completed_at, created_at, updated_at,
              contract_id, entitlement_account_id, entitlement_ledger_id
            ) VALUES (
              $1, $2::date, NULL, NULL, NULL,
              $3, $4, $5,
              $6, $7, $8, $9,
              $10, $11, $12, $13, $14, $15,
              $16, $17, $18, $19, $20, $21,
              $22, $23, $24
            )
            ON CONFLICT (id) DO NOTHING
          `, [
            j.id, j.job_date,
            j.vehicle_id, j.customer_id, j._resolved_location_id,
            j._mapped_assigned_staff_id, j._mapped_actual_staff_id, j.frequency, j.status,
            j.photo_url, j.gps_lat, j.gps_lng, j.gps_accuracy, j.gps_distance_meters, j.gps_verified,
            j.client_mutation_id, j.notes, j.admin_notes, j.completed_at, j.created_at, j.updated_at,
            cm.contract_id, cm.dcc_account_id, ledgerId
          ]);
        }
      }

      // 8c. Pre-commit verification assertions
      const post = (await tgt.query(`
        SELECT
          (SELECT COUNT(*)::int FROM public.contracts) AS contracts,
          (SELECT COUNT(*)::int FROM public.dcc_daily_jobs) AS jobs,
          (SELECT COUNT(*)::int FROM public.dcc_daily_jobs WHERE status = 'completed') AS completed,
          (SELECT COUNT(*)::int FROM public.dcc_daily_jobs WHERE status = 'auto_generated') AS auto_gen,
          (SELECT COUNT(*)::int FROM public.dcc_daily_jobs WHERE status = 'missed') AS missed,
          (SELECT COUNT(*)::int FROM public.dcc_daily_jobs WHERE status = 'car_not_available') AS cna,
          (SELECT COUNT(*)::int FROM public.dcc_daily_jobs WHERE photo_url IS NOT NULL) AS photos,
          (SELECT COALESCE(SUM(consumed_qty), 0)::int FROM public.entitlement_accounts WHERE service_id = $1) AS dcc_consumed,
          (SELECT COALESCE(SUM(consumed_qty), 0)::int FROM public.entitlement_accounts WHERE service_id = $2) AS wash_consumed,
          (SELECT COUNT(*)::int FROM public.payments) AS payments
      `, [SVC_DCC_ID, SVC_WASH_ID])).rows[0];

      if (
        post.contracts !== 43 || post.jobs !== 856 || post.completed !== 680 ||
        post.auto_gen !== 85 || post.missed !== 54 || post.cna !== 37 ||
        post.photos !== 430 || post.dcc_consumed !== 680 || post.wash_consumed !== 2 ||
        post.payments !== 0
      ) {
        throw new Error(`Post-insert assertion failed: ${JSON.stringify(post)}`);
      }

      await tgt.query('COMMIT');
    } else {
      await tgt.query('COMMIT');
    }

    await src.query('COMMIT');

    const summary = {
      mode: args.execute ? 'STAGE2_EXECUTED_COMMITTED' : 'STAGE2_DRY_RUN_READ_ONLY',
      snapshotRef: args.snapshotRef || null,
      timestamp: new Date().toISOString(),
      sourceHost: srcHost,
      targetHost: tgtHost,
      eligibleBookings: eligibleBookings.length,
      excludedBookings: excludedBookings.map((b) => ({ id: b.id, customer_code: b.customer_code, status: b.status, package_id: b.package_id })),
      eligibleJobs: eligibleJobs.length,
      excludedJobs: excludedJobs.length,
      eligiblePhotos: eligibleJobs.filter((j) => j.photo_url).length,
      locationRemapsCount: locationRemaps.length,
      entitlementTotals: {
        dccPurchased: totalDccPurchased,
        dccConsumed: totalDccConsumed,
        dccRemaining: totalDccPurchased - totalDccConsumed,
        washPurchased: totalWashPurchased,
        washConsumed: totalWashConsumed,
        washRemaining: totalWashPurchased - totalWashConsumed
      },
      locationRemaps,
      bookingToContractMap: contractManifest.map((cm) => ({
        legacy_booking_id: cm.legacy_booking_id,
        target_contract_id: cm.contract_id,
        contract_number: cm.contract_number,
        package_name: cm.package_name,
        jobs: cm.jobs.length,
        completed: cm.completed_dcc_qty
      }))
    };

    if (args.auditOut) {
      fs.writeFileSync(args.auditOut, JSON.stringify(summary, null, 2), 'utf8');
    }

    console.log(JSON.stringify({
      ...summary,
      locationRemaps: `${summary.locationRemaps.length} remaps`,
      bookingToContractMap: `${summary.bookingToContractMap.length} contracts`
    }, null, 2));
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
  console.error('STAGE2_ERROR:', err.message);
  process.exit(1);
});
