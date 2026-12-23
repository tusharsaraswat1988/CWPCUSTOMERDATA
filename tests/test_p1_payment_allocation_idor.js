'use strict';

/**
 * P1 Security Remediation Verification Suite — Payment Allocation Cross-BU IDOR
 * Tests all required scenarios in routes/v1/financeRouter.js + services/creditAndRefundService.js.
 */

const assert = require('assert');
const { handleFinanceRoute } = require('../routes/v1/financeRouter');
const { createCreditAndRefundService } = require('../services/creditAndRefundService');

const BU_A = '11111111-1111-4111-8111-111111111111';
const BU_B = '22222222-2222-4222-8222-222222222222';
const CUST_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PAY_A = '33333333-3333-4333-8333-333333333333';
const PAY_B = '44444444-4444-4444-8444-444444444444';
const DOC_A = '55555555-5555-4555-8555-555555555555';
const DOC_B = '66666666-6666-4666-8666-666666666666';
const DOC_CANCEL = '77777777-7777-4777-8777-777777777777';

function makeReq(body, headers = {}) {
  return { headers, on: () => {}, body };
}
function makeRes() {
  return {
    statusCode: 200,
    writeHead(code) { this.statusCode = code; },
    end(raw) { this.body = raw ? JSON.parse(raw) : null; },
  };
}

function makeMockTxDb({ payments, docs, idempotencyStore = new Map() }) {
  let allocCount = 0;
  let ledgerCount = 0;
  return {
    getCounts: () => ({ allocCount, ledgerCount }),
    isConfigured: () => true,
    withTransaction: async (fn) => {
      const snapAlloc = allocCount;
      const snapLedger = ledgerCount;
      const client = {
        query: async (sql, params = []) => {
          if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };
          if (sql.includes('FROM public.idempotency_keys')) {
            const hit = idempotencyStore.get(params[1]);
            return { rows: hit ? [hit] : [] };
          }
          if (sql.includes('INSERT INTO public.idempotency_keys')) {
            const hash = params.find((p) => typeof p === 'string' && /^[a-f0-9]{64}$/.test(p));
            idempotencyStore.set(params[1], { status: 'completed', request_hash: hash, response_status: 200, response_body: {} });
            return { rows: [] };
          }
          if (sql.includes('UPDATE public.idempotency_keys')) return { rows: [] };
          if (sql.includes('FROM public.payments')) {
            const p = payments.get(params[0]);
            return { rows: p ? [p] : [] };
          }
          if (sql.includes('FROM public.payment_allocations')) return { rows: [] };
          if (sql.includes('FROM public.refund_requests')) return { rows: [{ ref_locked: 0 }] };
          if (sql.includes('FROM public.billing_documents') || sql.includes('FROM public.invoices')) {
            const ids = Array.isArray(params[0]) ? params[0] : [params[0]];
            return { rows: ids.map((id) => docs.get(id)).filter(Boolean) };
          }
          if (sql.includes('UPDATE public.billing_documents')) return { rows: [docs.get(params[0])] };
          if (sql.includes('INSERT INTO public.payment_allocations')) {
            allocCount += 1;
            return { rows: [{ id: `00000000-0000-4000-8000-00000000000${allocCount}`, allocated_amount: params[4] }] };
          }
          if (sql.includes('INSERT INTO public.financial_ledger_entries')) {
            ledgerCount += 1;
            return { rows: [{ id: `led-${ledgerCount}` }] };
          }
          if (sql.includes('FROM public.v_payments_effective')) {
            return { rows: [payments.get(params[0])] };
          }
          return { rows: [] };
        },
      };
      try {
        return await fn(client);
      } catch (err) {
        allocCount = snapAlloc;
        ledgerCount = snapLedger;
        throw err;
      }
    },
  };
}

async function runTests() {
  console.log('\n=== P1 PAYMENT ALLOCATION CROSS-BU IDOR SUITE ===\n');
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

  const finA = { actorType: 'admin', actor: { id: 'fin-a', username: 'fin_a', role: 'finance_admin', businessUnitIds: [BU_A] } };
  const buAdminA = { actorType: 'admin', actor: { id: 'bu-a', username: 'bu_a', role: 'business_unit_admin', businessUnitIds: [BU_A] } };

  const payments = new Map([
    [PAY_A, { id: PAY_A, business_unit_id: BU_A, customer_id: CUST_A, verification_status: 'confirmed', amount: 1000, currency_code: 'INR', receipt_number: 'R-A' }],
    [PAY_B, { id: PAY_B, business_unit_id: BU_B, customer_id: CUST_A, verification_status: 'confirmed', amount: 1000, currency_code: 'INR', receipt_number: 'R-B' }],
  ]);
  const docs = new Map([
    [DOC_A, { id: DOC_A, business_unit_id: BU_A, customer_id: CUST_A, doc_type: 'tax_invoice', document_status: 'issued', total_amount: 1000, allocated_amount: 0, outstanding_balance: 1000, currency_code: 'INR' }],
    [DOC_B, { id: DOC_B, business_unit_id: BU_B, customer_id: CUST_A, doc_type: 'tax_invoice', document_status: 'issued', total_amount: 1000, allocated_amount: 0, outstanding_balance: 1000, currency_code: 'INR' }],
    [DOC_CANCEL, { id: DOC_CANCEL, business_unit_id: BU_A, customer_id: CUST_A, doc_type: 'tax_invoice', document_status: 'cancelled', total_amount: 1000, allocated_amount: 0, outstanding_balance: 1000, currency_code: 'INR' }],
  ]);

  await test('1. Finance Admin allocates payment within own BU (200)', async () => {
    const db = makeMockTxDb({ payments, docs });
    const res = makeRes();
    await handleFinanceRoute({
      method: 'POST', subPath: `/payments/${PAY_A}/allocate`,
      req: makeReq({ allocations: [{ documentId: DOC_A, amount: 250 }], idempotencyKey: 'idor-ok-1' }),
      res, authContext: finA, deps: { db },
    });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(db.getCounts().allocCount, 1);
    assert.strictEqual(db.getCounts().ledgerCount, 1);
  });

  await test('2. Finance Admin allocating another BU payment rejected with 403 CROSS_BU_DENIED (zero mutation)', async () => {
    const db = makeMockTxDb({ payments, docs });
    await assert.rejects(
      () => handleFinanceRoute({
        method: 'POST', subPath: `/payments/${PAY_B}/allocate`,
        req: makeReq({ allocations: [{ documentId: DOC_B, amount: 250 }], idempotencyKey: 'idor-pay-b' }),
        res: makeRes(), authContext: finA, deps: { db },
      }),
      (e) => e.statusCode === 403 && e.code === 'CROSS_BU_DENIED'
    );
    assert.strictEqual(db.getCounts().allocCount, 0);
    assert.strictEqual(db.getCounts().ledgerCount, 0);
  });

  await test('3. Finance Admin allocating own-BU payment to another BU document rejected with 403', async () => {
    const db = makeMockTxDb({ payments, docs });
    await assert.rejects(
      () => handleFinanceRoute({
        method: 'POST', subPath: `/payments/${PAY_A}/allocate`,
        req: makeReq({ allocations: [{ documentId: DOC_B, amount: 250 }], idempotencyKey: 'idor-doc-b' }),
        res: makeRes(), authContext: finA, deps: { db },
      }),
      (e) => e.statusCode === 403
    );
    assert.strictEqual(db.getCounts().allocCount, 0);
  });

  await test('4. Mixed-BU destination documents rejected with 403 and zero partial allocations', async () => {
    const db = makeMockTxDb({ payments, docs });
    await assert.rejects(
      () => handleFinanceRoute({
        method: 'POST', subPath: `/payments/${PAY_A}/allocate`,
        req: makeReq({ allocations: [{ documentId: DOC_A, amount: 100 }, { documentId: DOC_B, amount: 100 }], idempotencyKey: 'idor-mixed' }),
        res: makeRes(), authContext: finA, deps: { db },
      }),
      (e) => e.statusCode === 403
    );
    assert.strictEqual(db.getCounts().allocCount, 0);
    assert.strictEqual(db.getCounts().ledgerCount, 0);
  });

  await test('5. Business Unit Admin allocation denied with 403 ROLE_PERMISSION_DENIED', async () => {
    const db = makeMockTxDb({ payments, docs });
    await assert.rejects(
      () => handleFinanceRoute({
        method: 'POST', subPath: `/payments/${PAY_A}/allocate`,
        req: makeReq({ allocations: [{ documentId: DOC_A, amount: 100 }], idempotencyKey: 'idor-bu-admin' }),
        res: makeRes(), authContext: buAdminA, deps: { db },
      }),
      (e) => e.statusCode === 403 && e.code === 'ROLE_PERMISSION_DENIED'
    );
  });

  await test('6. Missing idempotency key rejected with 400', async () => {
    const db = makeMockTxDb({ payments, docs });
    await assert.rejects(
      () => handleFinanceRoute({
        method: 'POST', subPath: `/payments/${PAY_A}/allocate`,
        req: makeReq({ allocations: [{ documentId: DOC_A, amount: 100 }] }),
        res: makeRes(), authContext: finA, deps: { db },
      }),
      (e) => e.statusCode === 400
    );
  });

  await test('7. Valid idempotency replay produces no duplicate allocation', async () => {
    const idempotencyStore = new Map();
    const db = makeMockTxDb({ payments, docs, idempotencyStore });
    await handleFinanceRoute({
      method: 'POST', subPath: `/payments/${PAY_A}/allocate`,
      req: makeReq({ allocations: [{ documentId: DOC_A, amount: 100 }], idempotencyKey: 'idor-replay-1' }),
      res: makeRes(), authContext: finA, deps: { db },
    });
    await handleFinanceRoute({
      method: 'POST', subPath: `/payments/${PAY_A}/allocate`,
      req: makeReq({ allocations: [{ documentId: DOC_A, amount: 100 }], idempotencyKey: 'idor-replay-1' }),
      res: makeRes(), authContext: finA, deps: { db },
    });
    assert.strictEqual(db.getCounts().allocCount, 1);
  });

  await test('8. Cancelled document allocation rejected with 409 INVALID_DOCUMENT_STATE', async () => {
    const db = makeMockTxDb({ payments, docs });
    await assert.rejects(
      () => handleFinanceRoute({
        method: 'POST', subPath: `/payments/${PAY_A}/allocate`,
        req: makeReq({ allocations: [{ documentId: DOC_CANCEL, amount: 100 }], idempotencyKey: 'idor-cancel' }),
        res: makeRes(), authContext: finA, deps: { db },
      }),
      (e) => e.statusCode === 409 && e.code === 'INVALID_DOCUMENT_STATE'
    );
    assert.strictEqual(db.getCounts().allocCount, 0);
  });

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((e) => { console.error(e); process.exit(1); });
