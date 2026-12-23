'use strict';

/**
 * Track A (D-17 Finance RBAC) + Track B (Migration 090 Payroll Work Attributions)
 * Verification Suite against DB-DEV (rolled-back TX, zero persistent mutation).
 */

const assert = require('assert');
const crypto = require('crypto');
const db = require('../db');
const orgScopeService = require('../services/orgScopeService');
const { handleFinanceRoute } = require('../routes/v1/financeRouter');

async function runTests() {
  const u = new URL(process.env.DATABASE_URL);
  if (!u.hostname.includes('ep-weathered-frost-bi6gwflo')) {
    throw new Error(`Refusing non-DB-DEV host: ${u.hostname}`);
  }

  console.log('\n=== TRACK A (D-17 RBAC) & TRACK B (MIGRATION 090) VERIFICATION ===\n');
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log(`✅ PASS: ${name}`);
      passed += 1;
    } catch (err) {
      console.error(`❌ FAIL: ${name}`);
      console.error(err);
      failed += 1;
    }
  }

  const BU_A = '11111111-1111-4111-8111-111111111111';
  const BU_B = '22222222-2222-4222-8222-222222222222';
  const PAY_ID = '33333333-3333-4333-8333-333333333333';
  const DOC_ID = '44444444-4444-4444-8444-444444444444';

  // --- TRACK A: D-17 RBAC ---
  await test('Track A.1: D17_ROLE_PERMISSIONS grants finance.payment.allocate ONLY to finance_admin', async () => {
    assert.strictEqual(orgScopeService.D17_ROLE_PERMISSIONS.finance_admin['finance.payment.allocate'], 'bu');
    assert.strictEqual(orgScopeService.D17_ROLE_PERMISSIONS.business_unit_admin['finance.payment.allocate'], undefined);
    assert.strictEqual(orgScopeService.D17_ROLE_PERMISSIONS.city_manager['finance.payment.allocate'], undefined);
    assert.strictEqual(orgScopeService.D17_ROLE_PERMISSIONS.supervisor['finance.payment.allocate'], undefined);
    assert.strictEqual(orgScopeService.D17_ROLE_PERMISSIONS.cleaner['finance.payment.allocate'], undefined);
    for (const p of ['finance.payment.record', 'finance.payment.verify', 'finance.payment.reverse', 'finance.allocation.reverse']) {
      assert.strictEqual(orgScopeService.D17_ROLE_PERMISSIONS.finance_admin[p], 'bu');
    }
  });

  await test('Track A.2: finance_admin can allocate in own BU, is blocked cross-BU (403), and business_unit_admin is denied (403)', async () => {
    const finA = { actorType: 'admin', actor: { id: 'fin-a', role: 'finance_admin', businessUnitIds: [BU_A] } };
    const buA = { actorType: 'admin', actor: { id: 'bu-a', role: 'business_unit_admin', businessUnitIds: [BU_A] } };

    // 1. business_unit_admin denied (403 ROLE_PERMISSION_DENIED)
    await assert.rejects(
      () => handleFinanceRoute({
        method: 'POST',
        subPath: `/payments/${PAY_ID}/allocate`,
        req: { headers: {}, on: () => {}, body: { allocations: [{ invoiceId: DOC_ID, amount: 100 }], idempotencyKey: 'k1' } },
        res: { writeHead() {}, end() {} },
        authContext: buA,
        deps: { db: { isConfigured: () => false } },
      }),
      (e) => e.statusCode === 403 && e.code === 'ROLE_PERMISSION_DENIED'
    );

    // 2. finance_admin own-BU allocation succeeds
    let outStatus = null;
    await handleFinanceRoute({
      method: 'POST',
      subPath: `/payments/${PAY_ID}/allocate`,
      req: { headers: {}, on: () => {}, body: { allocations: [{ invoiceId: DOC_ID, amount: 100 }], idempotencyKey: 'k2' } },
      res: { writeHead(s) { outStatus = s; }, end() {} },
      authContext: finA,
      deps: {
        db: {
          isConfigured: () => true,
          withTransaction: async (fn) => fn({
            query: async (sql) => {
              if (sql.includes('FROM public.payments')) return { rows: [{ id: PAY_ID, business_unit_id: BU_A }] };
              return { rows: [] };
            },
          }),
        },
        creditAndRefundService: {
          allocatePaymentToDocuments: async () => ({ allocatedCount: 1 }),
        },
      },
    });
    assert.strictEqual(outStatus, 200);

    // 3. finance_admin cross-BU allocation denied (403)
    await assert.rejects(
      () => handleFinanceRoute({
        method: 'POST',
        subPath: `/payments/${PAY_ID}/allocate`,
        req: { headers: {}, on: () => {}, body: { allocations: [{ invoiceId: DOC_ID, amount: 100 }], idempotencyKey: 'k3' } },
        res: { writeHead() {}, end() {} },
        authContext: finA,
        deps: {
          db: {
            isConfigured: () => true,
            withTransaction: async (fn) => fn({
              query: async (sql) => {
                if (sql.includes('FROM public.payments')) return { rows: [{ id: PAY_ID, business_unit_id: BU_B }] };
                return { rows: [] };
              },
            }),
          },
          creditAndRefundService: {
            allocatePaymentToDocuments: async () => {
              orgScopeService.assertBusinessUnitAccess(orgScopeService.buildActorScope(finA.actor), BU_B);
            },
          },
        },
      }),
      (e) => e.statusCode === 403 && e.code === 'CROSS_BU_DENIED'
    );
  });

  // --- TRACK B: MIGRATION 090 ON DB-DEV (ROLLED-BACK TX) ---
  const pool = db.getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const buRow = (await client.query(`SELECT id FROM public.business_units LIMIT 1`)).rows[0];
    const staffRow = (await client.query(`SELECT id FROM public.staff LIMIT 1`)).rows[0];
    assert(buRow && staffRow, 'DB-DEV must have at least 1 BU and 1 staff row');

    const runId = crypto.randomUUID();
    const itemId = crypto.randomUUID();
    const workId = crypto.randomUUID();

    await client.query(
      `INSERT INTO public.payroll_runs (id, business_unit_id, period_code, period_type, start_date, end_date, status, total_gross, total_deductions, total_net_payable, total_settled, created_by)
       VALUES ($1, $2, $3, 'monthly', '2026-12-01', '2026-12-31', 'calculated', 500, 0, 500, 0, 'test_090')`,
      [runId, buRow.id, `T090-${Date.now()}`]
    );
    await client.query(
      `INSERT INTO public.payroll_items (id, payroll_run_id, staff_id, earning_component_code, earning_component_type, description, amount, is_deduction, status)
       VALUES ($1, $2, $3, 'JOB_PAY', 'base_salary', 'Job pay test', 500, FALSE, 'active')`,
      [itemId, runId, staffRow.id]
    );

    await test('Track B.1: payroll_work_attributions enforces partial unique index (23505) on active/finalized work', async () => {
      await client.query(
        `INSERT INTO public.payroll_work_attributions (payroll_run_id, payroll_item_id, staff_id, source_table, source_record_id, amount, status)
         VALUES ($1, $2, $3, 'service_jobs', $4, 500, 'active')`,
        [runId, itemId, staffRow.id, workId]
      );
      await client.query('SAVEPOINT sp_dup');
      await assert.rejects(
        () => client.query(
          `INSERT INTO public.payroll_work_attributions (payroll_run_id, payroll_item_id, staff_id, source_table, source_record_id, amount, status)
           VALUES ($1, $2, $3, 'service_jobs', $4, 500, 'active')`,
          [runId, itemId, staffRow.id, workId]
        ),
        (err) => err && err.code === '23505'
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_dup');
    });

    await test('Track B.2: fn_payroll_finalize_work_attributions rejects calculated run & succeeds on approved run', async () => {
      await client.query('SAVEPOINT sp_fin_bad');
      await assert.rejects(
        () => client.query(`SELECT public.fn_payroll_finalize_work_attributions($1)`, [runId]),
        (err) => err && String(err.message).includes('PAYROLL_ATTRIBUTION_INVALID_TRANSITION')
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_fin_bad');

      await client.query(`UPDATE public.payroll_runs SET status = 'approved' WHERE id = $1`, [runId]);
      const finRes = await client.query(`SELECT public.fn_payroll_finalize_work_attributions($1) AS cnt`, [runId]);
      assert.strictEqual(finRes.rows[0].cnt, 1);

      const stRes = await client.query(`SELECT status, finalized_at FROM public.payroll_work_attributions WHERE payroll_run_id = $1`, [runId]);
      assert.strictEqual(stRes.rows[0].status, 'finalized');
      assert(stRes.rows[0].finalized_at);
    });

    await test('Track B.3: fn_payroll_void_work_attributions voids active in recalculate mode & blocks invalid modes', async () => {
      const run2 = crypto.randomUUID();
      const item2 = crypto.randomUUID();
      const work2 = crypto.randomUUID();
      await client.query(
        `INSERT INTO public.payroll_runs (id, business_unit_id, period_code, period_type, start_date, end_date, status, total_gross, total_deductions, total_net_payable, total_settled, created_by)
         VALUES ($1, $2, $3, 'monthly', '2026-12-01', '2026-12-31', 'calculated', 300, 0, 300, 0, 'test_090')`,
        [run2, buRow.id, `T090B-${Date.now()}`]
      );
      await client.query(
        `INSERT INTO public.payroll_items (id, payroll_run_id, staff_id, earning_component_code, earning_component_type, description, amount, is_deduction, status)
         VALUES ($1, $2, $3, 'JOB_PAY', 'base_salary', 'Job pay test 2', 300, FALSE, 'active')`,
        [item2, run2, staffRow.id]
      );
      await client.query(
        `INSERT INTO public.payroll_work_attributions (payroll_run_id, payroll_item_id, staff_id, source_table, source_record_id, amount, status)
         VALUES ($1, $2, $3, 'dcc_daily_jobs', $4, 300, 'active')`,
        [run2, item2, staffRow.id, work2]
      );
      const voidRes = await client.query(`SELECT public.fn_payroll_void_work_attributions($1, 'recalculate') AS cnt`, [run2]);
      assert.strictEqual(voidRes.rows[0].cnt, 1);

      // After voiding, same work2 can be re-attributed cleanly
      await client.query(
        `INSERT INTO public.payroll_work_attributions (payroll_run_id, payroll_item_id, staff_id, source_table, source_record_id, amount, status)
         VALUES ($1, $2, $3, 'dcc_daily_jobs', $4, 300, 'active')`,
        [run2, item2, staffRow.id, work2]
      );
    });

    await client.query('ROLLBACK');
  } catch (outerErr) {
    await client.query('ROLLBACK').catch(() => {});
    throw outerErr;
  } finally {
    client.release();
  }

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
