'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Readable } = require('node:stream');
const { createBatch03Pool, configureBatch03Environment } = require('./helpers/batch03Db.cjs');
configureBatch03Environment();
const db = require('../db');
const { handleFinanceRoute } = require('../routes/v1/financeRouter');
const { sendError } = require('../routes/v1/apiResponse');
const { createFinanceGstPgRepo } = require('../db/repositories/financeGstPgRepo');
const paymentsRepo = require('../db/repositories/paymentsRepo');
const scope = { isSuperadmin: true, role: 'superadmin', username: 'batch03' };

async function main() {
  const pool = createBatch03Pool();
  const c = await pool.connect();
  const original = db.withTransaction;
  let seq = 0, passed = 0;
  db.withTransaction = async fn => {
    const sp = 'batch03_' + (++seq);
    await c.query('SAVEPOINT ' + sp);
    try { const result = await fn(c); await c.query('RELEASE SAVEPOINT ' + sp); return result; }
    catch (e) { await c.query('ROLLBACK TO SAVEPOINT ' + sp); await c.query('RELEASE SAVEPOINT ' + sp); throw e; }
  };
  async function call(subPath, body) {
    const req = Readable.from([Buffer.from(JSON.stringify(body))]); req.headers = {};
    let status, result;
    const res = { getHeader: () => undefined, setHeader: () => {}, writeHead: n => { status = n; },
      end: data => { result = JSON.parse(data); } };
    try { await handleFinanceRoute({ method: 'POST', subPath, req, res,
      authContext: { actor: { role: 'superadmin' }, scope } }); }
    catch (err) { sendError(res, err); }
    if (status >= 400) console.log('Route result ' + subPath.replace(/\/[0-9a-f-]{36}/g, '/<id>'), status, result?.error?.code, result?.error?.message);
    return { status, ...result };
  }
  async function check(name, fn) { await fn(); passed++; console.log('PASS ' + name); }
  try {
    await c.query('BEGIN');
    const bu = (await c.query('SELECT id FROM public.business_units WHERE is_active=TRUE LIMIT 1')).rows[0]?.id;
    assert.ok(bu, 'Active business unit required');
    const customer = randomUUID(), suffix = randomUUID().slice(0, 8);
    await c.query('INSERT INTO public.customers(id,customer_code,business_unit_id,name,is_lead) VALUES($1,$2,$3,$4,FALSE)',
      [customer, 'B03-' + suffix, bu, 'Batch 03 fixture']);
    const accounts = {};
    for (const type of ['cash','bank','upi']) {
      accounts[type] = (await c.query(
        'INSERT INTO public.receiving_accounts(business_unit_id,name,account_type,account_identifier,is_active) VALUES($1,$2,$3,$4,TRUE) RETURNING id',
        [bu, 'Batch 03 ' + type, type, 'B03-' + suffix + '-' + type])).rows[0].id;
    }
    const pg = createFinanceGstPgRepo({ db });
    async function invoice(n) {
      const out = await pg.issueInvoice({ header: { invoiceNumber: 'B03-' + suffix + '-' + n,
        financialYear: '2026-27', docType: 'standard_service_bill', billingTrigger: 'advance',
        businessUnitId: bu, customerId: customer, subtotal: 100, taxableValue: 100, totalAmount: 100,
        issueDate: '2026-12-26', dueDate: '2026-12-30', idempotencyKey: randomUUID(), actor: 'batch03' },
        lines: [{ description: 'Fixture service', quantity: 1, unitPrice: 100, taxableValue: 100, lineTotal: 100 }] }, c);
      return out.invoice.id;
    }
    const i1 = await invoice(1), i2 = await invoice(2);
    const base = { customerId: customer, businessUnitId: bu, paymentDate: '2026-12-26' };
    async function record(mode, amount, extra = {}) {
      return call('/payments', { ...base, paymentMode: mode, receivingAccountId: accounts[mode === 'bank_transfer' ? 'bank' : mode],
        amount, confirmImmediately: true, idempotencyKey: randomUUID(), ...extra });
    }
    let pending;
    await check('cash, UPI and bank initial status', async () => {
      const cash = await record('cash', 10); assert.equal(cash.status, 201); assert.equal(cash.data.payment.verification_status, 'confirmed');
      const upi = await record('upi', 70, { allocations: [{ invoiceId: i1, amount: 40 }, { invoiceId: i2, amount: 20 }] });
      assert.equal(upi.status, 201, JSON.stringify(upi.error)); assert.equal(upi.data.payment.verification_status, 'pending_verification');
      pending = upi.data.payment.id;
      const bank = await record('bank_transfer', 15); assert.equal(bank.status, 201); assert.equal(bank.data.payment.verification_status, 'pending_verification');
      const rejected = await call('/payments/' + bank.data.payment.id + '/verify', { decision: 'reject', reason: 'Fixture rejection', idempotencyKey: randomUUID() });
      assert.equal(rejected.status, 200, JSON.stringify(rejected.error)); assert.equal(rejected.data.payment.verification_status, 'rejected');
    });
    await check('pending balances, explicit decision and multi-invoice confirmation', async () => {
      const queue = await paymentsRepo.listEffectivePayments({customerId: customer, verificationStatus: 'pending_verification', client: c});
      assert.deepEqual(queue.find(p => p.id === pending).requested_allocations, [{invoiceId:i1,amount:40},{invoiceId:i2,amount:20}]);
      const before = await c.query('SELECT outstanding_balance FROM public.billing_documents WHERE id=ANY($1::uuid[])', [[i1,i2]]);
      assert.ok(before.rows.every(r => Number(r.outstanding_balance) === 100));
      const invalid = await call('/payments/' + pending + '/verify', { idempotencyKey: randomUUID() }); assert.equal(invalid.status, 400);
      const key = randomUUID();
      const confirmed = await call('/payments/' + pending + '/verify', { decision: 'confirm', idempotencyKey: key });
      assert.equal(confirmed.status, 200, JSON.stringify(confirmed.error)); assert.equal(confirmed.data.allocations.length, 2);
      const replay = await call('/payments/' + pending + '/verify', { decision: 'confirm', idempotencyKey: key });
      assert.equal(replay.status, 200); assert.equal(replay.data.idempotentReplay, true);
      const balances = await c.query('SELECT id,outstanding_balance FROM public.billing_documents WHERE id=ANY($1::uuid[])', [[i1,i2]]);
      const map = new Map(balances.rows.map(r => [r.id, Number(r.outstanding_balance)]));
      assert.equal(map.get(i1), 60); assert.equal(map.get(i2), 80);
      const eff = (await c.query('SELECT unallocated_balance FROM public.v_payments_effective WHERE id=$1', [pending])).rows[0];
      assert.equal(Number(eff.unallocated_balance), 10);
      const events = await c.query('SELECT event_type FROM public.payment_verification_events WHERE payment_id=$1', [pending]);
      assert.deepEqual(events.rows.map(r => r.event_type).sort(), ['confirmed_by_admin','submitted_by_admin']);
      const ledger = await c.query("SELECT COUNT(*)::int AS n FROM public.financial_ledger_entries WHERE source_document_type='payment' AND source_document_id=$1", [pending]);
      assert.equal(ledger.rows[0].n, 1);
    });
    await check('record replay and changed balance rollback', async () => {
      const key = randomUUID(), payload = { ...base, paymentMode: 'upi', receivingAccountId: accounts.upi, amount: 50,
        allocations: [{ invoiceId: i1, amount: 50 }], idempotencyKey: key };
      const first = await call('/payments', payload), replay = await call('/payments', payload);
      assert.equal(first.status, 201); assert.equal(replay.data.payment.id, first.data.payment.id);
      const cash = await record('cash', 30, { allocations: [{ invoiceId: i1, amount: 30 }] }); assert.equal(cash.status, 201);
      const failed = await call('/payments/' + first.data.payment.id + '/verify', { decision: 'confirm', idempotencyKey: randomUUID() });
      assert.equal(failed.status, 409, JSON.stringify(failed.error));
      const row = (await c.query('SELECT verification_status FROM public.payments WHERE id=$1', [first.data.payment.id])).rows[0];
      assert.equal(row.verification_status, 'pending_verification');
      const ledger = await c.query("SELECT COUNT(*)::int AS n FROM public.financial_ledger_entries WHERE source_document_type='payment' AND source_document_id=$1", [first.data.payment.id]);
      assert.equal(ledger.rows[0].n, 0);
    });
    await check('account classification and payload conflict', async () => {
      const mismatch = await call('/payments', { ...base, paymentMode: 'cash', receivingAccountId: accounts.bank, amount: 1, idempotencyKey: randomUUID() });
      assert.equal(mismatch.status, 400);
      const key = randomUUID(); const a = await record('upi', 1, { idempotencyKey: key }); assert.equal(a.status, 201);
      const b = await record('upi', 2, { idempotencyKey: key }); assert.equal(b.status, 409);
    });
    console.log('Finance PostgreSQL checks passed: ' + passed);
  } finally {
    db.withTransaction = original;
    await c.query('ROLLBACK').catch(() => {}); c.release(); await pool.end();
  }
}
main().catch(e => { console.error('Finance integration failed:', e.code || e.name, e.message, String(e.stack).split('\n').slice(1, 4).join('\n')); process.exitCode = 1; });
