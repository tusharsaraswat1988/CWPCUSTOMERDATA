/**
 * =========================================================================
 * CWP B5-C — Canonical DCC Entitlement Lifecycle, Nullable Allocations,
 * Lock-Order & Two-Client PostgreSQL Concurrency QA Suite (DB-DEV ONLY)
 *
 * Strictly guarded by lib/testDbGuard.js:
 *   - Verifies ep-weathered-frost-bi6gwflo / neondb (migration >= 071)
 *   - Isolates all writes to uniquely generated B5C_<tag> fixture UUIDs
 *   - Asserts pre/post checksums on all historical Dec 2026 & active rows
 *   - Executes 5 real two-client PostgreSQL concurrency tests (txA/txB)
 *   - Cleans up ONLY the created fixture UUIDs in finally()
 * =========================================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const crypto = require('crypto');

// Load .env only if TEST_DATABASE_URL is not already provided (never print values)
const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

const { Pool } = require('pg');
const { resolveVerifiedTestDatabaseUrl, verifyDbDevBaseline } = require('../lib/testDbGuard');

const { host: verifiedHost, databaseName: verifiedDb, url: dbUrl } = resolveVerifiedTestDatabaseUrl();

const db = require('../db');
const { createContractsPgRepo } = require('../db/repositories/contractsPgRepo');
const { createCatalogueEntitlementsPgRepo } = require('../db/repositories/catalogueEntitlementsPgRepo');
const dccDailyJobsRepo = require('../db/repositories/dccDailyJobsRepo');
const paymentsRepo = require('../db/repositories/paymentsRepo');
const { createFinanceGstPgRepo } = require('../db/repositories/financeGstPgRepo');
const { createDccEntitlementService } = require('../services/dccEntitlementService');
const entitlementEligibilityService = require('../services/entitlementEligibilityService');
const { Readable } = require('stream');
const paymentService = require('../services/paymentService');
const { handleFinanceRoute } = require('../routes/v1/financeRouter');
const { handleContractsRoute } = require('../routes/v1/contractsRouter');

function makeJsonReq(bodyObj = {}, headers = {}) {
  const raw = Buffer.from(JSON.stringify(bodyObj), 'utf8');
  const stream = Readable.from([raw]);
  stream.headers = { 'content-type': 'application/json', ...headers };
  return stream;
}

function makeMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    jsonBody: null,
    writeHead(code, hdrs) {
      this.statusCode = code;
      this.headers = hdrs || {};
    },
    end(txt) {
      this.body = txt;
      try { this.jsonBody = JSON.parse(txt); } catch { this.jsonBody = null; }
    },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function captureHistoricalSnapshot(pool) {
  const q = await pool.query(`
    SELECT
      (SELECT MAX(version) FROM meta.schema_migrations) AS max_ver,
      (SELECT COUNT(*)::int FROM public.dcc_daily_jobs WHERE customer_id NOT IN (SELECT id FROM public.customers WHERE customer_code LIKE 'B5C-%')) AS dj_hist_cnt,
      (SELECT COUNT(*)::int FROM public.dcc_daily_jobs WHERE job_date >= '2026-12-01' AND job_date <= '2026-12-31' AND customer_id NOT IN (SELECT id FROM public.customers WHERE customer_code LIKE 'B5C-%')) AS dj_dec_cnt,
      (SELECT md5(COALESCE(string_agg(id::text || ':' || status || ':' || COALESCE(completed_at::text,'') || ':' || COALESCE(entitlement_ledger_id::text,''), '|' ORDER BY id), ''))
         FROM public.dcc_daily_jobs WHERE customer_id NOT IN (SELECT id FROM public.customers WHERE customer_code LIKE 'B5C-%')) AS dj_hist_checksum,
      (SELECT COUNT(*)::int FROM public.bookings WHERE status = 'active' AND vehicle_id IS NOT NULL AND customer_id NOT IN (SELECT id FROM public.customers WHERE customer_code LIKE 'B5C-%')) AS active_dcc_bookings,
      (SELECT md5(COALESCE(string_agg(id::text || ':' || status, '|' ORDER BY id), ''))
         FROM public.bookings WHERE status = 'active' AND vehicle_id IS NOT NULL AND customer_id NOT IN (SELECT id FROM public.customers WHERE customer_code LIKE 'B5C-%')) AS bookings_checksum,
      (SELECT COUNT(*)::int FROM public.entitlement_accounts WHERE customer_id NOT IN (SELECT id FROM public.customers WHERE customer_code LIKE 'B5C-%')) AS ea_cnt,
      (SELECT md5(COALESCE(string_agg(id::text || ':' || purchased_qty::text || ':' || consumed_qty::text || ':' || remaining_qty::text || ':' || status, '|' ORDER BY id), ''))
         FROM public.entitlement_accounts WHERE customer_id NOT IN (SELECT id FROM public.customers WHERE customer_code LIKE 'B5C-%')) AS ea_checksum,
      (SELECT COUNT(*)::int FROM public.entitlement_ledger WHERE entitlement_account_id IN (SELECT id FROM public.entitlement_accounts WHERE customer_id NOT IN (SELECT id FROM public.customers WHERE customer_code LIKE 'B5C-%'))) AS el_cnt,
      (SELECT md5(COALESCE(string_agg(id::text || ':' || quantity::text || ':' || balance_after::text, '|' ORDER BY id), ''))
         FROM public.entitlement_ledger WHERE entitlement_account_id IN (SELECT id FROM public.entitlement_accounts WHERE customer_id NOT IN (SELECT id FROM public.customers WHERE customer_code LIKE 'B5C-%'))) AS el_checksum,
      (SELECT COUNT(*)::int FROM public.payment_allocations WHERE id = '15be11f6-7494-49d0-94aa-5152b98a885c' OR payment_id NOT IN (SELECT id FROM public.payments WHERE receipt_number LIKE 'B5C-%')) AS pa_cnt,
      (SELECT md5(COALESCE(string_agg(id::text || ':' || status || ':' || allocated_amount::text, '|' ORDER BY id), ''))
         FROM public.payment_allocations WHERE payment_id NOT IN (SELECT id FROM public.payments WHERE receipt_number LIKE 'B5C-%')) AS pa_checksum
  `);
  return q.rows[0];
}

async function main() {
  const pool = new Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false }, max: 6 });
  const runTag = `B5C_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const createdIds = {
    bu: [], city: [], cust: [], loc: [], veh: [], staff: [], svc: [],
    booking: [], contract: [], acc: [], payAcc: [], payment: [], invoice: [],
    wo: [], sj: [], sr: [], dj: [],
  };

  let passed = 0;
  let failed = 0;
  const concurrencyReport = [];

  async function test(name, fn) {
    try {
      await fn();
      passed += 1;
      console.log(`  PASS: ${name}`);
    } catch (err) {
      failed += 1;
      console.error(`  FAIL: ${name}\n   -> ${err.stack || err.message}`);
    }
  }

  let preSnapshot = null;

  try {
    const baseline = await verifyDbDevBaseline(pool, '072');
    console.log(`\n=== CWP B5-C DCC ENTITLEMENT & CONCURRENCY QA SUITE ===`);
    console.log(`[DB-DEV Verified] ${verifiedHost}/${verifiedDb} (schema ${baseline.maxVersion}, ${baseline.migrationCount} migrations)\n`);

    preSnapshot = await captureHistoricalSnapshot(pool);
    console.log('[Pre-Test Historical Snapshot]', JSON.stringify(preSnapshot));

    const suffix = crypto.randomBytes(3).toString('hex');
    const superScope = { username: `b5c_super_${suffix}`, role: 'superadmin', isSuperadmin: true, permissions: new Set(['*']) };

    async function seedTestContext(runner, tagSuffix, trackForCleanup = false) {
      const bId = crypto.randomUUID();
      const cId = crypto.randomUUID();
      const sId = crypto.randomUUID();
      const svId = crypto.randomUUID();
      const pId = crypto.randomUUID();
      if (trackForCleanup) {
        createdIds.bu.push(bId);
        createdIds.city.push(cId);
        createdIds.staff.push(sId);
        createdIds.svc.push(svId);
        createdIds.payAcc.push(pId);
      }
      await runner.query(
        `INSERT INTO public.business_units (id, code, name, city, state_name, state_code, legal_entity_name)
         VALUES ($1, $2, $3, 'Noida', 'Uttar Pradesh', '09', 'B5C Test Entity')`,
        [bId, `B5CBU_${tagSuffix}`, `B5C BU ${runTag}`]
      );
      await runner.query(
        `INSERT INTO public.cities (id, code, name) VALUES ($1, $2, $3)`,
        [cId, `B5CC_${tagSuffix}`, `B5C City ${tagSuffix}`]
      );
      await runner.query(
        `INSERT INTO public.staff (id, staff_code, name, phone, business_unit_id, city_id, is_active, status, can_dcc)
         VALUES ($1, $2, $3, $4, $5, $6, TRUE, 'active', TRUE)`,
        [sId, `B5C_STF_${tagSuffix}`, `B5C Cleaner`, `99${String(Date.now()).slice(-8)}`, bId, cId]
      );
      const scRow = (await runner.query(`SELECT id FROM public.service_categories WHERE id ILIKE '%daily%' OR id ILIKE '%dcc%' LIMIT 1`)).rows[0]
        || (await runner.query(`SELECT id FROM public.service_categories LIMIT 1`)).rows[0];
      await runner.query(
        `INSERT INTO public.services (id, name, service_category_id, service_code, is_active)
         VALUES ($1, $2, $3, $4, TRUE)`,
        [svId, `B5C DCC Service ${tagSuffix}`, scRow ? scRow.id : 'daily_car_cleaning', `B5C_DCC_${tagSuffix}`]
      );
      await runner.query(
        `INSERT INTO public.receiving_accounts (id, business_unit_id, name, account_type, account_identifier, is_active)
         VALUES ($1, $2, $3, 'bank', 'B5C-TEST-ACCT', TRUE)`,
        [pId, bId, `B5C Bank ${tagSuffix}`]
      );
      return {
        buId: bId,
        cityId: cId,
        staffId: sId,
        svcId: svId,
        payAccId: pId,
        buAdminScope: {
          username: `b5c_admin_${tagSuffix}`,
          role: 'city_manager',
          isSuperadmin: false,
          businessUnitIds: new Set([bId]),
          cityIds: new Set([cId]),
          permissions: new Set(['*']),
        },
        financeScope: {
          username: `b5c_fin_${tagSuffix}`,
          role: 'finance_admin',
          isSuperadmin: false,
          businessUnitIds: new Set([bId]),
          cityIds: new Set([cId]),
          permissions: new Set(['*']),
        },
        async createCustomerWithVehicle(tag) {
          const custId = crypto.randomUUID();
          const locId = crypto.randomUUID();
          const vehId = crypto.randomUUID();
          if (trackForCleanup) {
            createdIds.cust.push(custId);
            createdIds.loc.push(locId);
            createdIds.veh.push(vehId);
          }
          await runner.query(
            `INSERT INTO public.customers (id, customer_code, name, phone, business_unit_id, city_id, is_active)
             VALUES ($1, $2, $3, $4, $5, $6, TRUE)`,
            [custId, `B5C-${tag}-${tagSuffix}`, `B5C Cust ${tag}`, `98${String(Math.floor(10000000 + Math.random() * 89999999))}`, bId, cId]
          );
          await runner.query(
            `INSERT INTO public.service_locations (id, customer_id, address_text, city_id)
             VALUES ($1, $2, 'B5C Test Address', $3)`,
            [locId, custId, cId]
          );
          await runner.query(
            `INSERT INTO public.vehicles (id, customer_id, location_id, registration_no, is_active)
             VALUES ($1, $2, $3, $4, TRUE)`,
            [vehId, custId, locId, `UP16B5C${tag.slice(0, 4).toUpperCase()}${Math.floor(10 + Math.random() * 89)}`]
          );
          return { customerId: custId, locationId: locId, vehicleId: vehId };
        },
      };
    }

    // 1. Historical & Migration >= 072 Verification (read-only)
    await test('1. Pre-test DB-DEV baseline & Migration 071/072+ schema constraints/triggers active', async () => {
      assert.ok(Number(preSnapshot.max_ver) >= 72, `Expected schema version >= 072, got ${preSnapshot.max_ver}`);
      assert.ok(Number.isInteger(preSnapshot.dj_hist_cnt) && preSnapshot.dj_hist_cnt >= 0);
      assert.ok(Number.isInteger(preSnapshot.dj_dec_cnt) && preSnapshot.dj_dec_cnt >= 0);
      const nullable = await pool.query(
        `SELECT is_nullable FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'payment_allocations' AND column_name = 'booking_id'`
      );
      assert.strictEqual(nullable.rows[0]?.is_nullable, 'YES');
      const fnDef = await pool.query(`SELECT pg_get_functiondef(p.oid) AS def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'fn_validate_payment_allocation'`);
      assert.ok(fnDef.rows[0].def.includes('NEW.booking_id IS NOT NULL'));
    });

    // Execute Tests 2..11 inside an outer rolled-back transaction so append-only tables receive ZERO permanent test fixtures!
    const origDbQuery = db.query;
    const origDbWithTx = db.withTransaction;
    const origDbGetPool = db.getPool;
    const rbClient = await pool.connect();
    let rbCtx = null;
    let spCounter = 0;
    try {
      await rbClient.query('BEGIN');
      const savepointWithTx = async (fn) => {
        const sp = `sp_b5c_tx_${++spCounter}`;
        await rbClient.query(`SAVEPOINT ${sp}`);
        try {
          const out = await fn(rbClient);
          await rbClient.query(`RELEASE SAVEPOINT ${sp}`);
          return out;
        } catch (err) {
          await rbClient.query(`ROLLBACK TO SAVEPOINT ${sp}`);
          throw err;
        }
      };
      db.query = (sql, params) => rbClient.query(sql, params);
      db.withTransaction = savepointWithTx;
      db.getPool = () => ({
        connect: async () => ({
          query: (sql, params) => {
            if (/^\s*BEGIN\s*$/i.test(sql)) return rbClient.query('SAVEPOINT sp_b5c_pool');
            if (/^\s*COMMIT\s*$/i.test(sql)) return rbClient.query('RELEASE SAVEPOINT sp_b5c_pool');
            if (/^\s*ROLLBACK\s*$/i.test(sql)) return rbClient.query('ROLLBACK TO SAVEPOINT sp_b5c_pool');
            return rbClient.query(sql, params);
          },
          release: () => {},
        }),
      });
      // Redirect direct pool.query calls in Tests 2..11 through rbClient inside this block via activePool
      rbCtx = await seedTestContext(rbClient, `rb_${suffix}`, false);
    } catch (initRbErr) {
      db.query = origDbQuery;
      db.withTransaction = origDbWithTx;
      db.getPool = origDbGetPool;
      try { await rbClient.query('ROLLBACK'); } catch {}
      rbClient.release();
      throw initRbErr;
    }

    const realPool = pool;
    // Shadow variables inside Tests 2..11 block using block scope
    {
      const pool = rbClient;
      const contractsPg = createContractsPgRepo({ db });
      const entRepo = createCatalogueEntitlementsPgRepo({ db });
      const financePg = createFinanceGstPgRepo({ db });
      const dccEnt = createDccEntitlementService({ db });
      const { buId, cityId, staffId, svcId, payAccId, buAdminScope, financeScope, createCustomerWithVehicle } = rbCtx;

    // 2. Contract activation (26 monthly cleans, explicit cycle_number=1 independent of version_number=3) & uniqueness
    await test('2. Contract activation issues 26 monthly DCC credits with explicit cycle_number=1 even when version_number=3 & enforces cycle uniqueness', async () => {
      const f = await createCustomerWithVehicle('c2');
      const { contract } = await contractsPg.createContract({
        contractNumber: `B5C-CNT2-${suffix}`,
        contractType: 'dcc',
        customerId: f.customerId,
        assetId: f.vehicleId,
        businessUnitId: buId,
        cityId,
        serviceId: svcId,
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        versionNumber: 3,
        actor: 'b5c_test',
      });
      createdIds.contract.push(contract.id);
      await pool.query(`UPDATE public.contracts SET version_number = 3 WHERE id = $1`, [contract.id]);
      const vCheck = (await pool.query(`SELECT version_number FROM public.contracts WHERE id = $1`, [contract.id])).rows[0];
      assert.strictEqual(Number(vCheck.version_number), 3);

      const act = await contractsPg.activateContract({
        contractId: contract.id,
        idempotencyKey: `b5c-act2-${suffix}`,
        actor: 'b5c_test',
      });
      createdIds.acc.push(...act.entitlementAccounts.map((a) => a.id));
      assert.strictEqual(act.entitlementAccounts.length, 1);
      const acc = act.entitlementAccounts[0];
      assert.strictEqual(Number(acc.purchased_qty), 26);
      assert.strictEqual(Number(acc.remaining_qty), 26);
      assert.strictEqual(Number(acc.cycle_number), 1, 'Initial B5-C cycle_number must be 1 even if version_number=3');
      assert.strictEqual(acc.entitlement_kind, 'dcc_daily');
      assert.strictEqual(String(acc.contract_id), String(contract.id));

      const replay = await contractsPg.activateContract({
        contractId: contract.id,
        idempotencyKey: `b5c-act2-${suffix}`,
        actor: 'b5c_test',
      });
      assert.strictEqual(replay.idempotentReplay, true);

      // Verify unique index uq_entitlement_contract_cycle_kind_vehicle rejects manual duplicate active cycle=1
      await pool.query('SAVEPOINT sp_t2_uniq');
      try {
        await assert.rejects(
          () => pool.query(
            `INSERT INTO public.entitlement_accounts (
               purchase_snapshot_id, customer_id, contract_id, cycle_number, entitlement_kind, vehicle_id, service_id,
               purchased_qty, remaining_qty, status
             ) VALUES ($1, $2, $3, 1, 'dcc_daily', $4, $5, 26, 26, 'active')`,
            [acc.purchase_snapshot_id, f.customerId, contract.id, f.vehicleId, svcId]
          ),
          (err) => err.code === '23505'
        );
      } finally {
        await pool.query('ROLLBACK TO SAVEPOINT sp_t2_uniq');
      }
    });

    // 3. Completion consumption + photo retake timestamp preservation + clientMutationId idempotency
    await test('3. Completion consumes 1 credit, persists completed_at + entitlement_ledger_id, photo retake preserves completed_at & consumes 0 extra', async () => {
      const f = await createCustomerWithVehicle('c3');
      const { contract } = await contractsPg.createContract({
        contractNumber: `B5C-CNT3-${suffix}`,
        contractType: 'dcc',
        customerId: f.customerId,
        assetId: f.vehicleId,
        businessUnitId: buId,
        cityId,
        serviceId: svcId,
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        actor: 'b5c_test',
      });
      createdIds.contract.push(contract.id);
      const act = await contractsPg.activateContract({ contractId: contract.id, actor: 'b5c_test' });
      const acc = act.entitlementAccounts[0];
      createdIds.acc.push(acc.id);

      const firstCompletedAt = '2026-11-05T03:30:00.000Z'; // 09:00 IST
      const mut1 = crypto.randomUUID();
      const r1 = await db.withTransaction((client) => dccEnt.punchDccJobWithEntitlement(client, {
        jobDateIst: '2026-11-05',
        completedAt: firstCompletedAt,
        mutationId: mut1,
        contractId: contract.id,
        vehicleId: f.vehicleId,
        customerId: f.customerId,
        locationId: f.locationId,
        assignedStaffId: staffId,
        actualStaffId: staffId,
        status: 'completed',
        photoUrl: 'https://example.test/photo1.jpg',
        actor: 'b5c_staff',
      }));
      createdIds.dj.push(r1.job.id);
      assert.strictEqual(r1.entitlementConsumed, true);
      assert.ok(r1.job.entitlement_ledger_id);
      assert.strictEqual(new Date(r1.job.completed_at).toISOString(), firstCompletedAt);

      // Idempotent clientMutationId replay
      const r1Replay = await db.withTransaction((client) => dccEnt.punchDccJobWithEntitlement(client, {
        jobDateIst: '2026-11-05',
        completedAt: '2026-11-05T04:00:00.000Z',
        mutationId: mut1,
        vehicleId: f.vehicleId,
        customerId: f.customerId,
        locationId: f.locationId,
        assignedStaffId: staffId,
        status: 'completed',
        photoUrl: 'https://example.test/photo1.jpg',
        actor: 'b5c_staff',
      }));
      assert.strictEqual(r1Replay.idempotent, true);
      assert.strictEqual(r1Replay.entitlementConsumed, false);

      // Photo retake on same day with new clientMutationId preserves firstCompletedAt and consumes ZERO extra
      const r2 = await db.withTransaction((client) => dccEnt.punchDccJobWithEntitlement(client, {
        jobDateIst: '2026-11-05',
        completedAt: '2026-11-05T05:15:00.000Z',
        mutationId: crypto.randomUUID(),
        contractId: contract.id,
        vehicleId: f.vehicleId,
        customerId: f.customerId,
        locationId: f.locationId,
        assignedStaffId: staffId,
        actualStaffId: staffId,
        status: 'completed',
        photoUrl: 'https://example.test/photo2.jpg',
        actor: 'b5c_staff',
      }));
      assert.strictEqual(r2.isPhotoRetake, true);
      assert.strictEqual(r2.entitlementConsumed, false);
      assert.strictEqual(r2.job.photo_url, 'https://example.test/photo2.jpg');
      assert.strictEqual(new Date(r2.job.completed_at).toISOString(), firstCompletedAt);

      const accAfter = (await pool.query('SELECT * FROM public.entitlement_accounts WHERE id = $1', [acc.id])).rows[0];
      assert.strictEqual(Number(accAfter.consumed_qty), 1);
      assert.strictEqual(Number(accAfter.remaining_qty), 25);
    });

    // 4. Post-cutover fail-closed & ambiguous overlapping accounts
    await test('4. Missing post-cutover entitlement account & ambiguous overlapping accounts both fail closed', async () => {
      const f = await createCustomerWithVehicle('c4');
      // Draft/active contract inserted manually WITHOUT entitlement_account
      const { contract } = await contractsPg.createContract({
        contractNumber: `B5C-CNT4-${suffix}`,
        contractType: 'dcc',
        customerId: f.customerId,
        assetId: f.vehicleId,
        businessUnitId: buId,
        cityId,
        serviceId: svcId,
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        actor: 'b5c_test',
      });
      createdIds.contract.push(contract.id);
      await pool.query(`UPDATE public.contracts SET status = 'active' WHERE id = $1`, [contract.id]);

      await assert.rejects(
        () => db.withTransaction((client) => dccEnt.punchDccJobWithEntitlement(client, {
          jobDateIst: '2026-11-06',
          completedAt: '2026-11-06T04:00:00.000Z',
          mutationId: crypto.randomUUID(),
          contractId: contract.id,
          vehicleId: f.vehicleId,
          customerId: f.customerId,
          locationId: f.locationId,
          assignedStaffId: staffId,
          status: 'completed',
          photoUrl: 'https://example.test/p.jpg',
        })),
        (err) => err.statusCode === 409 && err.code === 'DCC_CANONICAL_ENTITLEMENT_MISSING'
      );

      // Ambiguous: two overlapping active entitlement accounts on same vehicle/date (respecting uq_contracts_active_dcc_asset)
      const fAmb = await createCustomerWithVehicle('c4b');
      const cAmb = await contractsPg.createContract({
        contractNumber: `B5C-AMB-a-${suffix}`,
        contractType: 'dcc',
        customerId: fAmb.customerId,
        assetId: fAmb.vehicleId,
        businessUnitId: buId,
        cityId,
        serviceId: svcId,
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        actor: 'b5c_test',
      });
      createdIds.contract.push(cAmb.contract.id);
      const aAmb = await contractsPg.activateContract({ contractId: cAmb.contract.id, actor: 'b5c_test' });
      createdIds.acc.push(...aAmb.entitlementAccounts.map((x) => x.id));
      const dupAccId = crypto.randomUUID();
      createdIds.acc.push(dupAccId);
      await pool.query(
        `INSERT INTO public.entitlement_accounts (
           id, purchase_snapshot_id, contract_id, customer_id, vehicle_id, asset_id, service_id,
           entitlement_kind, cycle_number, valid_from, valid_to,
           purchased_qty, consumed_qty, reserved_qty, remaining_qty, status,
           business_unit_id, city_id
         ) VALUES ($1, $2, $3, $4, $5, $5, $6, 'dcc_daily', 2, '2026-11-01', '2026-11-30', 26, 0, 0, 26, 'active', $7, $8)`,
        [dupAccId, aAmb.entitlementAccounts[0].purchase_snapshot_id, cAmb.contract.id, fAmb.customerId, fAmb.vehicleId, svcId, buId, cityId]
      );
      await assert.rejects(
        () => db.withTransaction((client) => dccEnt.punchDccJobWithEntitlement(client, {
          jobDateIst: '2026-11-07',
          completedAt: '2026-11-07T04:00:00.000Z',
          mutationId: crypto.randomUUID(),
          vehicleId: fAmb.vehicleId,
          customerId: fAmb.customerId,
          locationId: fAmb.locationId,
          assignedStaffId: staffId,
          status: 'completed',
          photoUrl: 'https://example.test/p.jpg',
        })),
        (err) => err.statusCode === 409 && err.code === 'DCC_ENTITLEMENT_AMBIGUOUS'
      );
    });

    // 5. Pre-cutover legacy eligibility & outside-coverage rejection
    await test('5. Pre-cutover legacy DCC booking inside coverage succeeds without entitlement_account; outside coverage fails closed', async () => {
      const f = await createCustomerWithVehicle('c5');
      const bId = crypto.randomUUID();
      createdIds.booking.push(bId);
      await pool.query(
        `INSERT INTO public.bookings (
           id, customer_id, service_id, asset_type, vehicle_id, location_id, frequency,
           status, start_date, end_date, business_unit_id
         ) VALUES ($1, $2, $3, 'vehicle', $4, $5, 'daily', 'active', '2026-11-01', '2026-11-10', $6)`,
        [bId, f.customerId, svcId, f.vehicleId, f.locationId, buId]
      );

      // Inside coverage 2026-11-08 -> legacy mode succeeds
      const ok = await db.withTransaction((client) => dccEnt.punchDccJobWithEntitlement(client, {
        jobDateIst: '2026-11-08',
        completedAt: '2026-11-08T04:00:00.000Z',
        mutationId: crypto.randomUUID(),
        bookingId: bId,
        vehicleId: f.vehicleId,
        customerId: f.customerId,
        locationId: f.locationId,
        assignedStaffId: staffId,
        status: 'completed',
        photoUrl: 'https://example.test/leg.jpg',
      }));
      createdIds.dj.push(ok.job.id);
      assert.strictEqual(ok.entitlementMode, 'legacy');
      assert.strictEqual(ok.entitlementConsumed, false);

      // Outside actual coverage period (2026-11-15 > end_date 2026-11-10) -> fail closed
      await assert.rejects(
        () => db.withTransaction((client) => dccEnt.punchDccJobWithEntitlement(client, {
          jobDateIst: '2026-11-15',
          completedAt: '2026-11-15T04:00:00.000Z',
          mutationId: crypto.randomUUID(),
          bookingId: bId,
          vehicleId: f.vehicleId,
          customerId: f.customerId,
          locationId: f.locationId,
          assignedStaffId: staffId,
          status: 'completed',
          photoUrl: 'https://example.test/leg2.jpg',
        })),
        (err) => err.statusCode === 409 && err.code === 'DCC_LEGACY_BOOKING_OUT_OF_COVERAGE'
      );
    });

    // 6. Dual-date IST window: Final valid day passes vs final-day job completed after expiry rejected
    await test('6. IST dual-date window: 23:55 IST on valid_to succeeds; final-day job completed at 00:05 IST post-expiry fails closed', async () => {
      const f = await createCustomerWithVehicle('c6');
      const { contract } = await contractsPg.createContract({
        contractNumber: `B5C-CNT6-${suffix}`,
        contractType: 'dcc',
        customerId: f.customerId,
        assetId: f.vehicleId,
        businessUnitId: buId,
        cityId,
        serviceId: svcId,
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        actor: 'b5c_test',
      });
      createdIds.contract.push(contract.id);
      const act = await contractsPg.activateContract({ contractId: contract.id, actor: 'b5c_test' });
      createdIds.acc.push(act.entitlementAccounts[0].id);

      // 2026-11-30 23:55 IST = 2026-11-30T18:25:00.000Z
      const onTime = await db.withTransaction((client) => dccEnt.punchDccJobWithEntitlement(client, {
        jobDateIst: '2026-11-30',
        completedAt: '2026-11-30T18:25:00.000Z',
        mutationId: crypto.randomUUID(),
        contractId: contract.id,
        vehicleId: f.vehicleId,
        customerId: f.customerId,
        locationId: f.locationId,
        assignedStaffId: staffId,
        status: 'completed',
        photoUrl: 'https://example.test/ist1.jpg',
      }));
      createdIds.dj.push(onTime.job.id);
      assert.strictEqual(onTime.entitlementConsumed, true);

      // Now test late completion: job_date = 2026-11-29 (auto_generated), completed_at = 2026-11-30T18:35:00Z (= 2026-12-01 00:05 IST, after valid_to!)
      const lateJobRes = await pool.query(
        `INSERT INTO public.dcc_daily_jobs (
           job_date, contract_id, entitlement_account_id, vehicle_id, customer_id, location_id, assigned_staff_id, status
         ) VALUES ('2026-11-29', $1, $2, $3, $4, $5, $6, 'auto_generated') RETURNING id`,
        [contract.id, act.entitlementAccounts[0].id, f.vehicleId, f.customerId, f.locationId, staffId]
      );
      createdIds.dj.push(lateJobRes.rows[0].id);

      await assert.rejects(
        () => db.withTransaction((client) => dccEnt.overrideDccJobStatusWithEntitlement(client, {
          jobId: lateJobRes.rows[0].id,
          targetStatus: 'completed',
          reason: 'Late post-expiry completion test',
          actor: 'b5c_admin',
          completedAt: '2026-11-30T18:35:00.000Z', // 2026-12-01 00:05 IST!
        })),
        (err) => err.statusCode === 409 && err.code === 'DCC_ENTITLEMENT_EXPIRED'
      );
    });

    // 7. Reversal accounting invariants, idempotency, re-completion & consumed>=qty guard
    await test('7. Admin override reversal restores consumed/remaining deterministically, blocks duplicate reversal, preserves original ledger & allows re-completion', async () => {
      const f = await createCustomerWithVehicle('c7');
      const todayIst = dccEnt.toIstDateStr();
      const [ty, tm] = todayIst.split('-').map(Number);
      const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
      const cycleStart = `${ty}-${String(tm).padStart(2, '0')}-01`;
      const cycleEnd = `${ty}-${String(tm).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
      const { contract } = await contractsPg.createContract({
        contractNumber: `B5C-CNT7-${suffix}`,
        contractType: 'dcc',
        customerId: f.customerId,
        assetId: f.vehicleId,
        businessUnitId: buId,
        cityId,
        serviceId: svcId,
        startDate: cycleStart,
        endDate: cycleEnd,
        actor: 'b5c_test',
      });
      createdIds.contract.push(contract.id);
      const act = await contractsPg.activateContract({ contractId: contract.id, actor: 'b5c_test' });
      const accId = act.entitlementAccounts[0].id;
      createdIds.acc.push(accId);

      // Guard check: reverse before any consume fails (consumed < qty)
      await assert.rejects(
        () => entRepo.applyEntitlementEvent({
          entitlementAccountId: accId,
          eventType: 'reverse',
          entryType: 'reverse',
          quantity: 1,
          idempotencyKey: `b5c-bad-rev-${suffix}`,
          actor: 'b5c_admin',
        }),
        (err) => err.statusCode === 409
      );

      // Complete on active test-clock date (todayIst at 08:30 IST = 03:00 UTC)
      const p1 = await db.withTransaction((client) => dccEnt.punchDccJobWithEntitlement(client, {
        jobDateIst: todayIst,
        completedAt: `${todayIst}T03:00:00.000Z`,
        mutationId: crypto.randomUUID(),
        contractId: contract.id,
        vehicleId: f.vehicleId,
        customerId: f.customerId,
        locationId: f.locationId,
        assignedStaffId: staffId,
        status: 'completed',
        photoUrl: 'https://example.test/rev1.jpg',
      }));
      createdIds.dj.push(p1.job.id);
      const origLedgerId = p1.job.entitlement_ledger_id;
      assert.ok(origLedgerId);

      // Override completed -> missed (reversal)
      const ov1 = await db.withTransaction((client) => dccEnt.overrideDccJobStatusWithEntitlement(client, {
        jobId: p1.job.id,
        targetStatus: 'missed',
        reason: 'Wrong vehicle photo uploaded',
        actor: 'b5c_admin',
      }));
      assert.strictEqual(ov1.job.status, 'missed');
      assert.strictEqual(ov1.job.completed_at, null);
      assert.strictEqual(ov1.job.entitlement_ledger_id, null);

      const accMid = (await pool.query('SELECT * FROM public.entitlement_accounts WHERE id = $1', [accId])).rows[0];
      assert.strictEqual(Number(accMid.consumed_qty), 0);
      assert.strictEqual(Number(accMid.remaining_qty), 26);

      // Duplicate reversal attempt with exact key dcc-reverse:<origLedgerId>
      const dupRev = await entRepo.applyEntitlementEvent({
        entitlementAccountId: accId,
        eventType: 'reverse',
        entryType: 'reverse',
        quantity: 1,
        referenceType: 'entitlement_ledger',
        referenceId: String(origLedgerId),
        idempotencyKey: `dcc-reverse:${origLedgerId}`,
        actor: 'b5c_admin',
        reason: 'Retry reversal',
      });
      assert.strictEqual(dupRev.idempotentReplay, true);
      assert.strictEqual(Number(dupRev.account.remaining_qty), 26);

      // Original consume ledger row remains intact & immutable
      const ledgerRows = (await pool.query(
        `SELECT * FROM public.entitlement_ledger WHERE entitlement_account_id = $1`,
        [accId]
      )).rows;
      assert.strictEqual(ledgerRows.length, 3); // purchase, consume, reverse
      const purchaseRow = ledgerRows.find((r) => r.entry_type === 'purchase');
      const consumeRow = ledgerRows.find((r) => r.id === origLedgerId);
      const reverseRow = ledgerRows.find((r) => r.entry_type === 'reverse' && r.reference_id === String(origLedgerId));
      assert.ok(purchaseRow && consumeRow && reverseRow);
      assert.strictEqual(consumeRow.entry_type, 'consume');
      assert.strictEqual(consumeRow.quantity, 1);
      assert.strictEqual(Number(consumeRow.balance_after), 25);
      assert.strictEqual(reverseRow.entry_type, 'reverse');
      assert.strictEqual(reverseRow.quantity, 1);
      assert.strictEqual(Number(reverseRow.balance_after), 26);

      // Re-complete via admin override -> creates NEW consume ledger entry + NEW completed_at
      const newTs = `${todayIst}T06:30:00.000Z`;
      const ov2 = await db.withTransaction((client) => dccEnt.overrideDccJobStatusWithEntitlement(client, {
        jobId: p1.job.id,
        targetStatus: 'completed',
        reason: 'Verified clean on re-check',
        actor: 'b5c_admin',
        completedAt: newTs,
      }));
      assert.strictEqual(ov2.job.status, 'completed');
      assert.strictEqual(new Date(ov2.job.completed_at).toISOString(), newTs);
      assert.notStrictEqual(ov2.job.entitlement_ledger_id, origLedgerId);
      assert.strictEqual(Number(ov2.ledgerEntry.balance_after), 25);
    });

    // 8. Expiry Numerics across all 3 canonical cases + catch-up idempotency
    await test('8. Cycle expiry numerics: reserved=2+rem=0 releases+expires; rem=6 expires unused; consumed=26 exhausts without fake expired_qty', async () => {
      const f = await createCustomerWithVehicle('c8');
      // Create 3 contracts/accounts past valid_to (2026-10-01 .. 2026-10-31) on 3 vehicles
      const fA = f;
      const fB = await createCustomerWithVehicle('c8b');
      const fC = await createCustomerWithVehicle('c8c');

      async function makePastAccount(fix, cTag) {
        const c = await contractsPg.createContract({
          contractNumber: `B5C-EXP-${cTag}-${suffix}`,
          contractType: 'dcc',
          customerId: fix.customerId,
          assetId: fix.vehicleId,
          businessUnitId: buId,
          cityId,
          serviceId: svcId,
          startDate: '2026-10-01',
          endDate: '2026-10-31',
          actor: 'b5c_test',
        });
        createdIds.contract.push(c.contract.id);
        const act = await contractsPg.activateContract({ contractId: c.contract.id, actor: 'b5c_test' });
        const acc = act.entitlementAccounts[0];
        createdIds.acc.push(acc.id);
        return { contract: c.contract, acc };
      }

      // Case 1: consumed=24, reserved=2, remaining=0 (with 2 tracked ledger reserve + work_occurrences)
      const c1 = await makePastAccount(fA, '1');
      await entRepo.applyEntitlementEvent({
        entitlementAccountId: c1.acc.id, eventType: 'consume', entryType: 'consume',
        quantity: 24, idempotencyKey: `b5c-exp1-cons-${suffix}`, actor: 'b5c_test',
      });
      const b1 = crypto.randomUUID();
      createdIds.booking.push(b1);
      await pool.query(
        `INSERT INTO public.bookings (id, customer_id, service_id, asset_type, vehicle_id, location_id, frequency, status, business_unit_id, contract_id)
         VALUES ($1, $2, $3, 'vehicle', $4, $5, 'daily', 'active', $6, $7)`,
        [b1, fA.customerId, svcId, fA.vehicleId, fA.locationId, buId, c1.contract.id]
      );
      for (let k = 1; k <= 2; k++) {
        const woId = crypto.randomUUID();
        createdIds.wo.push(woId);
        await pool.query(
          `INSERT INTO public.work_occurrences (id, booking_id, customer_id, contract_id, business_unit_id, city_id, scheduled_date, work_status)
           VALUES ($1, $2, $3, $4, $5, $6, $7::date, 'assigned')`,
          [woId, b1, fA.customerId, c1.contract.id, buId, cityId, k === 1 ? '2026-10-29' : '2026-10-30']
        );
        await entRepo.applyEntitlementEvent({
          entitlementAccountId: c1.acc.id, eventType: 'reserve', entryType: 'reserve',
          quantity: 1, workOccurrenceId: woId, referenceType: 'work_occurrence', referenceId: woId,
          idempotencyKey: `b5c-exp1-res-${k}-${suffix}`, actor: 'b5c_test',
        });
      }

      // Case 2: remaining=6, reserved=0, consumed=20
      const c2 = await makePastAccount(fB, '2');
      await entRepo.applyEntitlementEvent({
        entitlementAccountId: c2.acc.id, eventType: 'consume', entryType: 'consume',
        quantity: 20, idempotencyKey: `b5c-exp2-cons-${suffix}`, actor: 'b5c_test',
      });

      // Case 3: remaining=0, reserved=0, consumed=26
      const c3 = await makePastAccount(fC, '3');
      await entRepo.applyEntitlementEvent({
        entitlementAccountId: c3.acc.id, eventType: 'consume', entryType: 'consume',
        quantity: 26, idempotencyKey: `b5c-exp3-cons-${suffix}`, actor: 'b5c_test',
      });

      // Run expiry sweep asOfIst='2026-11-01'
      const sweep1 = await dccEnt.expireElapsedDccEntitlements({ asOfIst: '2026-11-01', actor: 'b5c_sched' });
      assert.ok(sweep1.expiredAccounts.some((a) => a.id === c1.acc.id));
      assert.ok(sweep1.expiredAccounts.some((a) => a.id === c2.acc.id));
      assert.ok(!sweep1.expiredAccounts.some((a) => a.id === c3.acc.id), 'Consumed-out account must never be converted to expired');

      // Catch-up re-run is idempotent (0 additional changes on these 3 accounts)
      const sweep2 = await dccEnt.expireElapsedDccEntitlements({ asOfIst: '2026-11-02', actor: 'b5c_sched' });
      assert.ok(!sweep2.expiredAccounts.some((a) => a.id === c1.acc.id));
      assert.ok(!sweep2.expiredAccounts.some((a) => a.id === c2.acc.id));

      const rows = (await pool.query(
        `SELECT * FROM public.entitlement_accounts WHERE id = ANY($1::uuid[])`,
        [[c1.acc.id, c2.acc.id, c3.acc.id]]
      )).rows;
      const byId = new Map(rows.map((r) => [r.id, r]));
      const a1 = byId.get(c1.acc.id);
      const a2 = byId.get(c2.acc.id);
      const a3 = byId.get(c3.acc.id);

      assert.strictEqual(a1.status, 'expired');
      assert.strictEqual(Number(a1.consumed_qty), 24);
      assert.strictEqual(Number(a1.reserved_qty), 0);
      assert.strictEqual(Number(a1.remaining_qty), 0);
      assert.strictEqual(Number(a1.expired_qty), 2);

      assert.strictEqual(a2.status, 'expired');
      assert.strictEqual(Number(a2.consumed_qty), 20);
      assert.strictEqual(Number(a2.expired_qty), 6);

      assert.strictEqual(a3.status, 'exhausted');
      assert.strictEqual(Number(a3.consumed_qty), 26);
      assert.strictEqual(Number(a3.expired_qty), 0);

      // Verify work_occurrences for Case 1 were cancelled cleanly
      const woCheck = await pool.query(`SELECT work_status FROM public.work_occurrences WHERE contract_id = $1`, [c1.contract.id]);
      assert.strictEqual(woCheck.rows.length, 2);
      assert.ok(woCheck.rows.every((w) => w.work_status === 'cancelled'));
    });

    // 9. Reservation mismatch superadmin-only gate & non-DCC cancelServiceVisit Hierarchy 1
    await test('9. Reservation quantity mismatch fails closed for normal Admin & requires Superadmin+audit log; cancelServiceVisit respects Hierarchy 1', async () => {
      const f = await createCustomerWithVehicle('c9');
      const { contract } = await contractsPg.createContract({
        contractNumber: `B5C-CNT9-${suffix}`,
        contractType: 'dcc',
        customerId: f.customerId,
        assetId: f.vehicleId,
        businessUnitId: buId,
        cityId,
        serviceId: svcId,
        startDate: '2026-10-01',
        endDate: '2026-10-31',
        actor: 'b5c_test',
      });
      createdIds.contract.push(contract.id);
      const act = await contractsPg.activateContract({ contractId: contract.id, actor: 'b5c_test' });
      const accId = act.entitlementAccounts[0].id;
      createdIds.acc.push(accId);

      // Inject orphan reserved_qty = 2 without ledger/work_occurrence reservation record (preserving balance = 26)
      await pool.query(
        `UPDATE public.entitlement_accounts SET reserved_qty = 2, remaining_qty = 24 WHERE id = $1`,
        [accId]
      );

      // Non-superadmin cancellation fails closed with 403/409
      await assert.rejects(
        () => dccEnt.cancelDccContractAndEntitlements({
          contractId: contract.id,
          actor: 'b5c_admin',
          reason: 'Normal admin attempt',
          reconcileReservationMismatch: true,
          isSuperadmin: false,
        }),
        (err) => err.statusCode === 403 && err.code === 'ROLE_PERMISSION_DENIED'
      );

      // Superadmin reconcile succeeds & writes audit log
      const ok = await dccEnt.cancelDccContractAndEntitlements({
        contractId: contract.id,
        actor: 'b5c_super',
        reason: 'Superadmin cleanup',
        reconcileReservationMismatch: true,
        isSuperadmin: true,
      });
      assert.strictEqual(ok.contract.status, 'cancelled');
      const auditChk = await pool.query(
        `SELECT * FROM public.audit_logs WHERE entity_type = 'entitlement_account' AND entity_id = $1 AND action = 'RESERVATION_MISMATCH_RECONCILED'`,
        [accId]
      );
      assert.strictEqual(auditChk.rows.length, 1);

      // Test cancelServiceVisit with entitlement_account_id
      const sjId = crypto.randomUUID();
      createdIds.sj.push(sjId);
      await pool.query(
        `INSERT INTO public.service_jobs (id, customer_id, location_id, service_id, status, scheduled_date, entitlement_account_id)
         VALUES ($1, $2, $3, $4, 'assigned', '2026-10-20', $5)`,
        [sjId, f.customerId, f.locationId, svcId, accId]
      );
      const cancelVisitRes = await entitlementEligibilityService.cancelServiceVisit(db, {
        serviceJobId: sjId,
        reason: 'B5C visit cancel',
        actor: 'b5c_admin',
      });
      assert.strictEqual(cancelVisitRes.status, 'cancelled');
    });

    // 10. Contract & entitlement cancellation: non-monetary void, cancelled job status, staff/admin/missed filtering, contractsRouter PG wiring
    await test('10. Contract cancel via /contracts/:id/cancel transitions future jobs to cancelled, voids unused credits non-monetarily, preserves completed jobs & filters staff roster', async () => {
      const f = await createCustomerWithVehicle('c10');
      const { contract } = await contractsPg.createContract({
        contractNumber: `B5C-CNT10-${suffix}`,
        contractType: 'dcc',
        customerId: f.customerId,
        assetId: f.vehicleId,
        businessUnitId: buId,
        cityId,
        serviceId: svcId,
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        actor: 'b5c_test',
      });
      createdIds.contract.push(contract.id);
      const act = await contractsPg.activateContract({ contractId: contract.id, actor: 'b5c_test' });
      const accId = act.entitlementAccounts[0].id;
      createdIds.acc.push(accId);

      // Past completed job
      const pPast = await db.withTransaction((client) => dccEnt.punchDccJobWithEntitlement(client, {
        jobDateIst: '2026-11-05',
        completedAt: '2026-11-05T03:00:00.000Z',
        mutationId: crypto.randomUUID(),
        contractId: contract.id,
        vehicleId: f.vehicleId,
        customerId: f.customerId,
        locationId: f.locationId,
        assignedStaffId: staffId,
        status: 'completed',
        photoUrl: 'https://example.test/c10.jpg',
      }));
      createdIds.dj.push(pPast.job.id);

      // Future auto_generated job (on 2026-12-30 or today+1 relative to default todayIst)
      const futDate = '2099-01-15';
      const jFut = await pool.query(
        `INSERT INTO public.dcc_daily_jobs (job_date, contract_id, entitlement_account_id, vehicle_id, customer_id, location_id, assigned_staff_id, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'auto_generated') RETURNING id`,
        [futDate, contract.id, accId, f.vehicleId, f.customerId, f.locationId, staffId]
      );
      createdIds.dj.push(jFut.rows[0].id);

      // Cancel via HTTP router POST /api/v1/contracts/:id/cancel
      const res = makeMockRes();
      await handleContractsRoute({
        method: 'POST',
        subPath: `/${contract.id}/cancel`,
        query: new URLSearchParams(),
        req: makeJsonReq({ reason: 'Customer relocated B5C' }),
        res,
        authContext: { actor: { username: buAdminScope.username }, scope: buAdminScope },
      });
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.jsonBody.data.contract.status, 'cancelled');
      assert.strictEqual(res.jsonBody.data.cancelledDailyJobsCount, 1);

      const accAfter = (await pool.query('SELECT * FROM public.entitlement_accounts WHERE id = $1', [accId])).rows[0];
      assert.strictEqual(accAfter.status, 'cancelled');
      assert.strictEqual(Number(accAfter.remaining_qty), 0);
      assert.strictEqual(Number(accAfter.refunded_qty), 0, 'Entitlement cancel must NEVER record a customer monetary refund');
      assert.strictEqual(Number(accAfter.adjusted_qty), -25);
      assert.strictEqual(Number(accAfter.consumed_qty), 1);

      const refundRows = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.refund_requests WHERE customer_id = $1`, [f.customerId]);
      assert.strictEqual(refundRows.rows[0].cnt, 0);

      const futJobAfter = (await pool.query(`SELECT * FROM public.dcc_daily_jobs WHERE id = $1`, [jFut.rows[0].id])).rows[0];
      assert.strictEqual(futJobAfter.status, 'cancelled');
      assert.ok(futJobAfter.cancelled_at);
      assert.strictEqual(futJobAfter.cancelled_by, buAdminScope.username);
      assert.strictEqual(futJobAfter.cancellation_reason, 'Customer relocated B5C');

      const pastJobAfter = (await pool.query(`SELECT * FROM public.dcc_daily_jobs WHERE id = $1`, [pPast.job.id])).rows[0];
      assert.strictEqual(pastJobAfter.status, 'completed');

      // Staff query excludes cancelled & missed sweep ignores cancelled
      const staffJobs = await dccDailyJobsRepo.findByStaffAndDate(staffId, futDate);
      assert.strictEqual(staffJobs.length, 0);
      const qRes = await dccDailyJobsRepo.queryDailyJobs({ startDate: futDate, endDate: futDate, staffId });
      assert.strictEqual(Number(qRes.summary.cancelledCount), 1);
      await dccDailyJobsRepo.sweepMissedForDate(futDate);
      const futJobStillCancelled = (await pool.query(`SELECT status FROM public.dcc_daily_jobs WHERE id = $1`, [jFut.rows[0].id])).rows[0];
      assert.strictEqual(futJobStillCancelled.status, 'cancelled');

      // Completing a job on a cancelled contract fails closed
      await assert.rejects(
        () => db.withTransaction((client) => dccEnt.punchDccJobWithEntitlement(client, {
          jobDateIst: '2026-11-12',
          completedAt: '2026-11-12T04:00:00.000Z',
          mutationId: crypto.randomUUID(),
          contractId: contract.id,
          vehicleId: f.vehicleId,
          customerId: f.customerId,
          locationId: f.locationId,
          assignedStaffId: staffId,
          status: 'completed',
          photoUrl: 'https://example.test/fail.jpg',
        })),
        (err) => err.statusCode === 409
      );
    });

    // 11. Finance Nullable booking_id, multi-target conflict rejection, reversal, & LEFT JOIN listing
    await test('11. Finance nullable booking_id allocation (invoice-only + contract-linked), unrelated multi-target 409, reversal & LEFT JOIN listing', async () => {
      const f = await createCustomerWithVehicle('c11');
      const { contract: c1 } = await contractsPg.createContract({
        contractNumber: `B5C-FIN-C1-${suffix}`,
        contractType: 'dcc',
        customerId: f.customerId,
        assetId: f.vehicleId,
        businessUnitId: buId,
        cityId,
        serviceId: svcId,
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        actor: 'b5c_test',
      });
      const { contract: c2 } = await contractsPg.createContract({
        contractNumber: `B5C-FIN-C2-${suffix}`,
        contractType: 'dcc',
        customerId: f.customerId,
        assetId: f.vehicleId,
        businessUnitId: buId,
        cityId,
        serviceId: svcId,
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        actor: 'b5c_test',
      });
      createdIds.contract.push(c1.id, c2.id);

      const b1Id = crypto.randomUUID();
      createdIds.booking.push(b1Id);
      await pool.query(
        `INSERT INTO public.bookings (id, customer_id, service_id, asset_type, vehicle_id, location_id, frequency, status, business_unit_id, contract_id, total_amount, due_amount)
         VALUES ($1, $2, $3, 'vehicle', $4, $5, 'daily', 'active', $6, $7, 500, 500)`,
        [b1Id, f.customerId, svcId, f.vehicleId, f.locationId, buId, c1.id]
      );

      const invId = crypto.randomUUID();
      createdIds.invoice.push(invId);
      await pool.query(
        `INSERT INTO public.billing_documents (
           id, document_number, financial_year, doc_type, document_status, business_unit_id, numbering_scope_id, city_id, customer_id, contract_id,
           total_amount, outstanding_balance, issue_date, due_date
         ) VALUES ($1, $2, '2026-27', 'tax_invoice', 'issued', $3, $3, $4, $5, $6, 1000, 1000, '2026-11-01', '2026-11-15')`,
        [invId, `B5C-INV-${suffix}`, buId, cityId, f.customerId, c1.id]
      );

      const payId = crypto.randomUUID();
      createdIds.payment.push(payId);
      await pool.query(
        `INSERT INTO public.payments (
           id, business_unit_id, receipt_number, customer_id, booking_id, amount, payment_mode, receiving_account_id, payment_date, verification_status, recorded_by
         ) VALUES ($1, $2, $3, $4, NULL, 1200, 'upi', $5, '2026-11-02', 'confirmed', 'b5c_test')`,
        [payId, buId, `B5C-RCPT-${suffix}`, f.customerId, payAccId]
      );

      // Unrelated multi-target conflict (same customer + BU, but invoice c1 combined with contract c2 -> 409)
      await assert.rejects(
        () => handleFinanceRoute({
          method: 'POST',
          subPath: `/payments/${payId}/allocate`,
          query: new URLSearchParams(),
          req: makeJsonReq({ idempotencyKey: `b5c-alloc-conflict-${suffix}`, allocations: [{ contractId: c2.id, invoiceId: invId, amount: 300 }] }),
          res: makeMockRes(),
          authContext: { actor: { username: financeScope.username }, scope: financeScope },
        }),
        (err) => err.statusCode === 409 && err.code === 'ALLOCATION_TARGET_CONFLICT'
      );

      // Valid invoice-only allocation WITHOUT booking_id + contract-only allocation WITHOUT booking_id
      const rAlloc = makeMockRes();
      await handleFinanceRoute({
        method: 'POST',
        subPath: `/payments/${payId}/allocate`,
        query: new URLSearchParams(),
        req: makeJsonReq({
          idempotencyKey: `b5c-alloc-valid-${suffix}`,
          allocations: [
            { invoiceId: invId, amount: 600 },
            { contractId: c2.id, amount: 200 },
          ],
        }),
        res: rAlloc,
        authContext: { actor: { username: financeScope.username }, scope: financeScope },
      });
      assert.strictEqual(rAlloc.statusCode, 200);
      const allocRows = rAlloc.jsonBody.data.allocations;
      assert.strictEqual(allocRows.length, 2);
      assert.strictEqual(allocRows[0].booking_id, null);
      assert.strictEqual(allocRows[1].booking_id, null);

      const invAfter = (await pool.query(`SELECT allocated_amount, outstanding_balance FROM public.billing_documents WHERE id = $1`, [invId])).rows[0];
      assert.strictEqual(Number(invAfter.allocated_amount), 600);
      assert.strictEqual(Number(invAfter.outstanding_balance), 400);

      // listAllocations returns nullable booking_id allocations via LEFT JOIN
      const listed = await paymentsRepo.listAllocations({ paymentId: payId });
      assert.strictEqual(listed.length, 2);

      // Reverse invoice-only allocation cleanly via reverseAllocationPg
      const revRes = await financePg.reverseAllocationPg({
        allocationId: allocRows[0].id,
        reason: 'B5C invoice allocation reversal',
        actor: 'b5c_fin',
      });
      assert.strictEqual(revRes.allocation.status, 'reversed');
      const invRestored = (await pool.query(`SELECT allocated_amount, outstanding_balance FROM public.billing_documents WHERE id = $1`, [invId])).rows[0];
      assert.strictEqual(Number(invRestored.allocated_amount), 0);
      assert.strictEqual(Number(invRestored.outstanding_balance), 1000);

      // Reverse contract-only allocation cleanly via paymentService.reverseAllocation
      const revSvc = await paymentService.reverseAllocation({
        allocationId: allocRows[1].id,
        reason: 'B5C contract allocation reversal',
      }, 'b5c_fin');
      assert.strictEqual(revSvc.allocation.status, 'reversed');

      // Direct DB Trigger 072 Verification (matching multi-targets + fail-closed mismatch/missing/over-allocation)
      // Matching booking+invoice & contract+invoice succeed
      await pool.query(
        `INSERT INTO public.payment_allocations (payment_id, booking_id, invoice_id, contract_id, allocated_amount, status, allocated_by)
         VALUES ($1, $2, $3, $4, 100, 'active', 'b5c_trg')`,
        [payId, b1Id, invId, c1.id]
      );
      // Direct DB Trigger negative tests inside SAVEPOINTs
      const expectTriggerFail = async (fn) => {
        await pool.query('SAVEPOINT sp_trg_neg');
        let threw = false;
        try { await fn(); } catch (e) { threw = true; assert.ok(['P0001', '23503', '23514'].includes(e.code), `Unexpected trigger SQLSTATE: ${e.code} ${e.message}`); }
        await pool.query('ROLLBACK TO SAVEPOINT sp_trg_neg');
        assert.strictEqual(threw, true, 'Expected DB trigger fn_validate_payment_allocation to reject');
      };
      // Mismatched contract+invoice
      await expectTriggerFail(() => pool.query(
        `INSERT INTO public.payment_allocations (payment_id, booking_id, invoice_id, contract_id, allocated_amount, status, allocated_by)
         VALUES ($1, NULL, $2, $3, 50, 'active', 'b5c_trg')`,
        [payId, invId, c2.id]
      ));
      // Missing referenced invoice
      await expectTriggerFail(() => pool.query(
        `INSERT INTO public.payment_allocations (payment_id, booking_id, invoice_id, allocated_amount, status, allocated_by)
         VALUES ($1, NULL, $2, 50, 'active', 'b5c_trg')`,
        [payId, crypto.randomUUID()]
      ));
      // Customer mismatch on invoice-only allocation
      const otherCust = await createCustomerWithVehicle('c11_other');
      const otherInvId = crypto.randomUUID();
      await pool.query(
        `INSERT INTO public.billing_documents (
           id, document_number, financial_year, doc_type, document_status, business_unit_id, numbering_scope_id, city_id, customer_id,
           total_amount, outstanding_balance, issue_date, due_date
         ) VALUES ($1, $2, '2026-27', 'tax_invoice', 'issued', $3, $3, $4, $5, 500, 500, '2026-11-01', '2026-11-15')`,
        [otherInvId, `B5C-OINV-${suffix}`, buId, cityId, otherCust.customerId]
      );
      await expectTriggerFail(() => pool.query(
        `INSERT INTO public.payment_allocations (payment_id, booking_id, invoice_id, allocated_amount, status, allocated_by)
         VALUES ($1, NULL, $2, 50, 'active', 'b5c_trg')`,
        [payId, otherInvId]
      ));
      // Over-allocation on invoice-only
      await expectTriggerFail(() => pool.query(
        `INSERT INTO public.payment_allocations (payment_id, booking_id, invoice_id, allocated_amount, status, allocated_by)
         VALUES ($1, NULL, $2, 1150, 'active', 'b5c_trg')`,
        [payId, invId]
      ));
    });
    } // end rolled-back pool scope

    // Roll back Tests 2..11 completely and restore real db before C1..C5 concurrency runs!
    try { await rbClient.query('ROLLBACK'); } finally {
      db.query = origDbQuery;
      db.withTransaction = origDbWithTx;
      db.getPool = origDbGetPool;
      rbClient.release();
    }

    // Seed ONE minimal fixture context for C1..C5 real two-client concurrency tests
    const concCtx = await seedTestContext(realPool, `conc_${suffix}`, true);
    const { buId, cityId, staffId, svcId, payAccId, createCustomerWithVehicle } = concCtx;
    const contractsPg = createContractsPgRepo({ db });
    const dccEnt = createDccEntitlementService({ db });

    // 12..16: Real Two-Client PostgreSQL Concurrency Tests (C1..C5) on DB-DEV
    async function runTwoClientConcurrency({ label, setup, txA, txB, verify }) {
      const ctx = await setup();
      const cA = await pool.connect();
      const cB = await pool.connect();
      const outcomeA = { sqlstate: null, status: null, error: null, durationMs: 0, res: null };
      const outcomeB = { sqlstate: null, status: null, error: null, durationMs: 0, res: null };
      try {
        await cA.query('BEGIN');
        await cA.query(`SET LOCAL lock_timeout = '5000ms'`);
        await cB.query('BEGIN');
        await cB.query(`SET LOCAL lock_timeout = '5000ms'`);

        const pA = (async () => {
          const t0 = Date.now();
          try {
            const res = await txA(cA, ctx);
            await cA.query('COMMIT');
            outcomeA.status = 'COMMIT';
            outcomeA.res = res;
          } catch (e) {
            try { await cA.query('ROLLBACK'); } catch {}
            outcomeA.status = 'ROLLBACK';
            outcomeA.sqlstate = e.code || null;
            outcomeA.error = e.message;
          } finally {
            outcomeA.durationMs = Date.now() - t0;
          }
        })();

        await sleep(40); // Ensure txA holds first lock so txB hits genuine lock contention

        const pB = (async () => {
          const t0 = Date.now();
          try {
            const res = await txB(cB, ctx);
            await cB.query('COMMIT');
            outcomeB.status = 'COMMIT';
            outcomeB.res = res;
          } catch (e) {
            try { await cB.query('ROLLBACK'); } catch {}
            outcomeB.status = 'ROLLBACK';
            outcomeB.sqlstate = e.code || null;
            outcomeB.error = e.message;
          } finally {
            outcomeB.durationMs = Date.now() - t0;
          }
        })();

        await Promise.all([pA, pB]);
        assert.notStrictEqual(outcomeA.sqlstate, '40P01', `${label}: Deadlock 40P01 detected in txA`);
        assert.notStrictEqual(outcomeB.sqlstate, '40P01', `${label}: Deadlock 40P01 detected in txB`);
        await verify(ctx, outcomeA, outcomeB);
        concurrencyReport.push({
          label,
          txA: { status: outcomeA.status, sqlstate: outcomeA.sqlstate, durationMs: outcomeA.durationMs },
          txB: { status: outcomeB.status, sqlstate: outcomeB.sqlstate, durationMs: outcomeB.durationMs },
        });
      } finally {
        cA.release();
        cB.release();
      }
    }

    await test('12. Real PG Concurrency C1: Simultaneous DCC completions serialize with zero double consumption', async () => {
      await runTwoClientConcurrency({
        label: 'C1_Simultaneous_DCC_Completions',
        setup: async () => {
          const f = await createCustomerWithVehicle('cc1');
          const { contract } = await contractsPg.createContract({
            contractNumber: `B5C-CC1-${suffix}`, contractType: 'dcc',
            customerId: f.customerId, assetId: f.vehicleId, businessUnitId: buId, cityId,
            serviceId: svcId, startDate: '2026-11-01', endDate: '2026-11-30', actor: 'b5c_test',
          });
          createdIds.contract.push(contract.id);
          const act = await contractsPg.activateContract({ contractId: contract.id, actor: 'b5c_test' });
          const accId = act.entitlementAccounts[0].id;
          createdIds.acc.push(accId);
          const dj = await pool.query(
            `INSERT INTO public.dcc_daily_jobs (job_date, contract_id, entitlement_account_id, vehicle_id, customer_id, location_id, assigned_staff_id, status)
             VALUES ('2026-11-14', $1, $2, $3, $4, $5, $6, 'auto_generated') RETURNING id`,
            [contract.id, accId, f.vehicleId, f.customerId, f.locationId, staffId]
          );
          createdIds.dj.push(dj.rows[0].id);
          return { f, contract, accId, jobId: dj.rows[0].id };
        },
        txA: async (client, ctx) => {
          const r = await dccEnt.punchDccJobWithEntitlement(client, {
            jobDateIst: '2026-11-14', completedAt: '2026-11-14T04:00:00.000Z', mutationId: crypto.randomUUID(),
            contractId: ctx.contract.id, vehicleId: ctx.f.vehicleId, customerId: ctx.f.customerId,
            locationId: ctx.f.locationId, assignedStaffId: staffId, status: 'completed', photoUrl: 'https://example.test/c1a.jpg',
          });
          await sleep(120);
          return r;
        },
        txB: (client, ctx) => dccEnt.punchDccJobWithEntitlement(client, {
          jobDateIst: '2026-11-14', completedAt: '2026-11-14T04:01:00.000Z', mutationId: crypto.randomUUID(),
          contractId: ctx.contract.id, vehicleId: ctx.f.vehicleId, customerId: ctx.f.customerId,
          locationId: ctx.f.locationId, assignedStaffId: staffId, status: 'completed', photoUrl: 'https://example.test/c1b.jpg',
        }),
        verify: async (ctx, outA, outB) => {
          assert.strictEqual(outA.status, 'COMMIT');
          assert.strictEqual(outB.status, 'COMMIT');
          const acc = (await pool.query('SELECT * FROM public.entitlement_accounts WHERE id = $1', [ctx.accId])).rows[0];
          const consCnt = (await pool.query(
            `SELECT COUNT(*)::int AS cnt FROM public.entitlement_ledger WHERE entitlement_account_id = $1 AND COALESCE(entry_type, event_type) = 'consume'`,
            [ctx.accId]
          )).rows[0].cnt;
          assert.strictEqual(Number(acc.consumed_qty), 1);
          assert.strictEqual(Number(acc.remaining_qty), 25);
          assert.strictEqual(consCnt, 1);
        },
      });
    });

    await test('13. Real PG Concurrency C2: Concurrent DCC completion vs Contract Cancellation serializes via Hierarchy 1 with zero deadlock', async () => {
      await runTwoClientConcurrency({
        label: 'C2_Completion_vs_Contract_Cancel',
        setup: async () => {
          const f = await createCustomerWithVehicle('cc2');
          const { contract } = await contractsPg.createContract({
            contractNumber: `B5C-CC2-${suffix}`, contractType: 'dcc',
            customerId: f.customerId, assetId: f.vehicleId, businessUnitId: buId, cityId,
            serviceId: svcId, startDate: '2026-11-01', endDate: '2026-11-30', actor: 'b5c_test',
          });
          createdIds.contract.push(contract.id);
          const act = await contractsPg.activateContract({ contractId: contract.id, actor: 'b5c_test' });
          const accId = act.entitlementAccounts[0].id;
          createdIds.acc.push(accId);
          return { f, contract, accId };
        },
        txA: async (client, ctx) => {
          const r = await dccEnt.punchDccJobWithEntitlement(client, {
            jobDateIst: '2026-11-16', completedAt: '2026-11-16T04:00:00.000Z', mutationId: crypto.randomUUID(),
            contractId: ctx.contract.id, vehicleId: ctx.f.vehicleId, customerId: ctx.f.customerId,
            locationId: ctx.f.locationId, assignedStaffId: staffId, status: 'completed', photoUrl: 'https://example.test/c2.jpg',
          });
          createdIds.dj.push(r.job.id);
          await sleep(120);
          return r;
        },
        txB: (client, ctx) => dccEnt.cancelDccContractAndEntitlements({
          contractId: ctx.contract.id, actor: 'b5c_admin', reason: 'Concurrent cancel C2', todayIst: '2026-11-16',
        }, client),
        verify: async (ctx, outA, outB) => {
          assert.strictEqual(outB.status, 'COMMIT');
          const acc = (await pool.query('SELECT * FROM public.entitlement_accounts WHERE id = $1', [ctx.accId])).rows[0];
          assert.strictEqual(acc.status, 'cancelled');
          if (outA.status === 'COMMIT') {
            assert.strictEqual(Number(acc.consumed_qty), 1);
            assert.strictEqual(Number(acc.adjusted_qty), -25);
          } else {
            assert.strictEqual(outA.status, 'ROLLBACK');
            assert.ok(['DCC_ENTITLEMENT_CANCELLED', '55P03'].includes(outA.sqlstate));
            assert.strictEqual(Number(acc.consumed_qty), 0);
            assert.strictEqual(Number(acc.adjusted_qty), -26);
          }
          assert.strictEqual(Number(acc.remaining_qty), 0);
          assert.strictEqual(Number(acc.consumed_qty) + Number(acc.remaining_qty) + Number(acc.reserved_qty) + Number(acc.expired_qty) + Number(acc.refunded_qty) - Number(acc.adjusted_qty), 26);
        },
      });
    });

    await test('14. Real PG Concurrency C3: Concurrent DCC completion vs Cycle Expiry Sweep completes cleanly with exact accounting', async () => {
      await runTwoClientConcurrency({
        label: 'C3_Completion_vs_Expiry_Sweep',
        setup: async () => {
          const f = await createCustomerWithVehicle('cc3');
          const { contract } = await contractsPg.createContract({
            contractNumber: `B5C-CC3-${suffix}`, contractType: 'dcc',
            customerId: f.customerId, assetId: f.vehicleId, businessUnitId: buId, cityId,
            serviceId: svcId, startDate: '2026-10-01', endDate: '2026-10-31', actor: 'b5c_test',
          });
          createdIds.contract.push(contract.id);
          const act = await contractsPg.activateContract({ contractId: contract.id, actor: 'b5c_test' });
          const accId = act.entitlementAccounts[0].id;
          createdIds.acc.push(accId);
          return { f, contract, accId };
        },
        txA: async (client, ctx) => {
          const r = await dccEnt.punchDccJobWithEntitlement(client, {
            jobDateIst: '2026-10-31', completedAt: '2026-10-31T18:00:00.000Z', mutationId: crypto.randomUUID(),
            contractId: ctx.contract.id, vehicleId: ctx.f.vehicleId, customerId: ctx.f.customerId,
            locationId: ctx.f.locationId, assignedStaffId: staffId, status: 'completed', photoUrl: 'https://example.test/c3.jpg',
          });
          createdIds.dj.push(r.job.id);
          await sleep(120);
          return r;
        },
        txB: (client) => dccEnt.expireElapsedDccEntitlements({ asOfIst: '2026-11-01', actor: 'b5c_sched' }, client),
        verify: async (ctx, outA, outB) => {
          assert.strictEqual(outB.status, 'COMMIT');
          // Run catch-up expiry sweep after contention so skipped locked account is finalized
          await dccEnt.expireElapsedDccEntitlements({ asOfIst: '2026-11-01', actor: 'b5c_sched' });
          const acc = (await pool.query('SELECT * FROM public.entitlement_accounts WHERE id = $1', [ctx.accId])).rows[0];
          assert.strictEqual(acc.status, 'expired');
          if (outA.status === 'COMMIT') {
            assert.strictEqual(Number(acc.consumed_qty), 1);
            assert.strictEqual(Number(acc.expired_qty), 25);
          } else {
            assert.strictEqual(outA.status, 'ROLLBACK');
            assert.ok(['DCC_ENTITLEMENT_EXPIRED', '55P03'].includes(outA.sqlstate));
            assert.strictEqual(Number(acc.consumed_qty), 0);
            assert.strictEqual(Number(acc.expired_qty), 26);
          }
          assert.strictEqual(Number(acc.remaining_qty), 0);
        },
      });
    });

    await test('15. Real PG Concurrency C4: Concurrent Contract Activation vs Duplicate Activation produces single entitlement account', async () => {
      await runTwoClientConcurrency({
        label: 'C4_Concurrent_Contract_Activation',
        setup: async () => {
          const f = await createCustomerWithVehicle('cc4');
          const { contract } = await contractsPg.createContract({
            contractNumber: `B5C-CC4-${suffix}`, contractType: 'dcc',
            customerId: f.customerId, assetId: f.vehicleId, businessUnitId: buId, cityId,
            serviceId: svcId, startDate: '2026-11-01', endDate: '2026-11-30', actor: 'b5c_test',
          });
          createdIds.contract.push(contract.id);
          return { f, contract };
        },
        txA: async (client, ctx) => {
          const res = await contractsPg.activateContract({ contractId: ctx.contract.id, actor: 'b5c_a' }, client);
          await sleep(120);
          return res;
        },
        txB: (client, ctx) => contractsPg.activateContract({ contractId: ctx.contract.id, actor: 'b5c_b' }, client),
        verify: async (ctx, outA, outB) => {
          const winner = outA.status === 'COMMIT' ? outA : outB;
          const loser = outA.status === 'COMMIT' ? outB : outA;
          assert.strictEqual(winner.status, 'COMMIT', 'Exactly one concurrent activation must commit');
          assert.strictEqual(loser.status, 'ROLLBACK', 'Second concurrent activation without idempotency key must reject active contract');
          assert.strictEqual(loser.sqlstate, 'CONTRACT_ALREADY_ACTIVE', `Expected CONTRACT_ALREADY_ACTIVE, got ${loser.sqlstate}`);
          const accRes = await pool.query(`SELECT id, remaining_qty, consumed_qty FROM public.entitlement_accounts WHERE contract_id = $1`, [ctx.contract.id]);
          assert.strictEqual(accRes.rows.length, 1, 'Exactly one entitlement account must exist');
          createdIds.acc.push(...accRes.rows.map((a) => a.id));
          assert.strictEqual(Number(accRes.rows[0].remaining_qty), 26);
          assert.strictEqual(Number(accRes.rows[0].consumed_qty), 0);
          const ledgerCnt = (await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.entitlement_ledger WHERE entitlement_account_id = $1`, [accRes.rows[0].id])).rows[0].cnt;
          assert.strictEqual(ledgerCnt, 1, 'Exactly one entitlement ledger entry must exist');
          const cStatus = (await pool.query(`SELECT status FROM public.contracts WHERE id = $1`, [ctx.contract.id])).rows[0].status;
          assert.strictEqual(cStatus, 'active');
        },
      });
    });

    await test('16. Real PG Concurrency C5: Concurrent Finance Allocation vs Reversal follows Hierarchy 2 with zero lost updates', async () => {
      await runTwoClientConcurrency({
        label: 'C5_Finance_Allocation_vs_Reversal',
        setup: async () => {
          const f = await createCustomerWithVehicle('cc5');
          const invId = crypto.randomUUID();
          createdIds.invoice.push(invId);
          await pool.query(
            `INSERT INTO public.billing_documents (
               id, document_number, financial_year, doc_type, document_status, business_unit_id, numbering_scope_id, city_id, customer_id,
               total_amount, allocated_amount, outstanding_balance, issue_date, due_date
             ) VALUES ($1, $2, '2026-27', 'tax_invoice', 'issued', $3, $3, $4, $5, 1000, 400, 600, '2026-11-01', '2026-11-15')`,
            [invId, `B5C-CC5-INV-${suffix}`, buId, cityId, f.customerId]
          );
          const payId = crypto.randomUUID();
          createdIds.payment.push(payId);
          await pool.query(
            `INSERT INTO public.payments (
               id, business_unit_id, receipt_number, customer_id, booking_id, amount, payment_mode, receiving_account_id, payment_date, verification_status, recorded_by
             ) VALUES ($1, $2, $3, $4, NULL, 1000, 'upi', $5, '2026-11-02', 'confirmed', 'b5c_test')`,
            [payId, buId, `B5C-CC5-RCPT-${suffix}`, f.customerId, payAccId]
          );
          const allocA = (await pool.query(
            `INSERT INTO public.payment_allocations (payment_id, booking_id, invoice_id, allocated_amount, status, allocated_by)
             VALUES ($1, NULL, $2, 400, 'active', 'b5c_test') RETURNING *`,
            [payId, invId]
          )).rows[0];
          return { f, invId, payId, allocAId: allocA.id };
        },
        txA: async (client, ctx) => {
          // txA allocates 300 on same payment & invoice following Hierarchy 2 (payments -> payment_allocations -> invoices)
          await client.query(`SELECT * FROM public.payments WHERE id = $1 FOR UPDATE`, [ctx.payId]);
          await client.query(`SELECT id, allocated_amount FROM public.payment_allocations WHERE payment_id = $1 AND status = 'active' ORDER BY id FOR UPDATE`, [ctx.payId]);
          await client.query(`SELECT * FROM public.billing_documents WHERE id = $1 FOR UPDATE`, [ctx.invId]);
          await sleep(120);
          await client.query(`UPDATE public.billing_documents SET allocated_amount = allocated_amount + 300, outstanding_balance = outstanding_balance - 300 WHERE id = $1`, [ctx.invId]);
          const pa = await client.query(
            `INSERT INTO public.payment_allocations (payment_id, booking_id, invoice_id, allocated_amount, status, allocated_by)
             VALUES ($1, NULL, $2, 300, 'active', 'b5c_txA') RETURNING *`,
            [ctx.payId, ctx.invId]
          );
          return pa.rows[0];
        },
        txB: async (client, ctx) => {
          // txB reverses allocA (400) following Hierarchy 2 (payments -> payment_allocations -> invoices)
          await client.query(`SELECT * FROM public.payments WHERE id = $1 FOR UPDATE`, [ctx.payId]);
          const aRes = await client.query(`SELECT * FROM public.payment_allocations WHERE id = $1 FOR UPDATE`, [ctx.allocAId]);
          assert.strictEqual(aRes.rows[0].status, 'active');
          await client.query(`SELECT * FROM public.billing_documents WHERE id = $1 FOR UPDATE`, [ctx.invId]);
          await client.query(
            `UPDATE public.payment_allocations SET status = 'reversed', reversed_by = 'b5c_txB', reversed_at = CURRENT_TIMESTAMP, reversal_reason = 'Concurrent reversal' WHERE id = $1`,
            [ctx.allocAId]
          );
          await client.query(`UPDATE public.billing_documents SET allocated_amount = GREATEST(0, allocated_amount - 400), outstanding_balance = outstanding_balance + 400 WHERE id = $1`, [ctx.invId]);
          return { reversed: ctx.allocAId };
        },
        verify: async (ctx, outA, outB) => {
          assert.strictEqual(outA.status, 'COMMIT');
          assert.strictEqual(outB.status, 'COMMIT');
          const inv = (await pool.query(`SELECT allocated_amount, outstanding_balance FROM public.billing_documents WHERE id = $1`, [ctx.invId])).rows[0];
          const activeSum = (await pool.query(`SELECT COALESCE(SUM(allocated_amount),0)::numeric AS s FROM public.payment_allocations WHERE invoice_id = $1 AND status = 'active'`, [ctx.invId])).rows[0].s;
          assert.strictEqual(Number(activeSum), 300);
          assert.strictEqual(Number(inv.allocated_amount), 300);
          assert.strictEqual(Number(inv.outstanding_balance), 700);
        },
      });
    });

    console.log('\n[Concurrency Execution Matrix]', JSON.stringify(concurrencyReport, null, 2));
  } catch (err) {
    failed += 1;
    console.error('Fatal test suite error:', err);
  } finally {
    // Clean up mutable B5C fixture IDs cleanly (append-only ledger/audit/payment tables are protected by DB immutability triggers)
    try {
      const custIds = createdIds.cust;
      const tryDel = async (sql, params) => {
        try { await pool.query(sql, params); }
        catch (e) { if (e.code !== 'P0001' && e.code !== '23503' && e.code !== '23001') throw e; }
      };
      if (createdIds.payment.length) {
        await tryDel(`DELETE FROM public.payment_allocations WHERE payment_id = ANY($1::uuid[])`, [createdIds.payment]);
      }
      if (createdIds.invoice.length) {
        await tryDel(`DELETE FROM public.billing_documents WHERE id = ANY($1::uuid[])`, [createdIds.invoice]);
      }
      if (custIds.length) {
        await tryDel(`DELETE FROM public.dcc_daily_jobs WHERE customer_id = ANY($1::uuid[])`, [custIds]);
        await tryDel(`DELETE FROM public.slot_reservations WHERE booking_id = ANY($1::uuid[])`, [
          createdIds.booking.length ? createdIds.booking : ['00000000-0000-0000-0000-000000000000'],
        ]);
        await tryDel(`DELETE FROM public.service_jobs WHERE customer_id = ANY($1::uuid[])`, [custIds]);
        await tryDel(`DELETE FROM public.work_occurrences WHERE customer_id = ANY($1::uuid[])`, [custIds]);
      }
      if (createdIds.contract.length) {
        await tryDel(`DELETE FROM public.contract_events WHERE contract_id = ANY($1::uuid[])`, [createdIds.contract]);
        await tryDel(`DELETE FROM public.contracts WHERE id = ANY($1::uuid[])`, [createdIds.contract]);
      }
      if (createdIds.booking.length) {
        await tryDel(`DELETE FROM public.bookings WHERE id = ANY($1::uuid[])`, [createdIds.booking]);
      }

      if (preSnapshot) {
        const postSnapshot = await captureHistoricalSnapshot(pool);
        console.log('[Post-Test Historical Snapshot]', JSON.stringify(postSnapshot));
        assert.deepStrictEqual(postSnapshot, preSnapshot, 'Historical DB-DEV checksums or counts changed!');
        console.log('  PASS: Post-test cleanup & historical data checksum preservation verified 100%');
      }
    } catch (cleanErr) {
      failed += 1;
      console.error('Cleanup/snapshot verification failed:', cleanErr);
    }

    await pool.end();
    if (typeof db.close === 'function') {
      try { await db.close(); } catch {}
    } else if (db.getPool && db.getPool()) {
      try { await db.getPool().end(); } catch {}
    }
  }

  console.log(`\nB5-C QA Summary: ${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

main();

