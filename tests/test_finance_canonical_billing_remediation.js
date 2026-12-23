'use strict';

/**
 * Finance & Billing Canonical Architecture Remediation Suite (Option B)
 * Tests canonical public.billing_documents callers against DB-DEV inside a rolled-back
 * transaction (zero persistent DB mutation), plus schemaPreflight positive & negative checks.
 */

const assert = require('assert');
const db = require('../db');
const { createFinanceGstPgRepo } = require('../db/repositories/financeGstPgRepo');
const { createContractsPgRepo } = require('../db/repositories/contractsPgRepo');
const { handleApiV1Request } = require('../routes/v1/router');
const orgScopeService = require('../services/orgScopeService');
const { runSchemaPreflight } = require('../lib/schemaPreflight');
const http = require('http');

async function runTests() {
  const u = new URL(process.env.DATABASE_URL);
  if (!u.hostname.includes('ep-weathered-frost-bi6gwflo')) {
    throw new Error(`Refusing non-DB-DEV host: ${u.hostname}`);
  }

  console.log('\n=== FINANCE & BILLING CANONICAL REMEDIATION SUITE (DB-DEV) ===\n');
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

  const pool = db.getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Seed deterministic dummy BU + Customer inside rolled-back TX
    const buRes = await client.query(`SELECT id FROM public.business_units LIMIT 1`);
    const buId = buRes.rows[0]?.id;
    assert(buId, 'Expected at least 1 business_unit in DB-DEV');

    const custId = '99999999-aaaa-4aaa-8aaa-999999999991';
    await client.query(
      `INSERT INTO public.customers (id, customer_code, business_unit_id, name, phone)
       VALUES ($1, 'CUST-CANON-01', $2, 'Canonical Billing Test Customer', '9999900001')
       ON CONFLICT (id) DO NOTHING`,
      [custId, buId]
    );

    const txDb = {
      isConfigured: () => true,
      query: (sql, params) => client.query(sql, params),
      withTransaction: async (fn) => fn(client),
    };
    const financePg = createFinanceGstPgRepo({ db: txDb });
    const contractsPg = createContractsPgRepo({ db: txDb });

    let issuedInvId = null;

    await test('1. financeGstPgRepo.issueInvoice writes to public.billing_documents & supports idempotent replay', async () => {
      const idem = `canon-inv-${Date.now()}`;
      const res1 = await financePg.issueInvoice({
        header: {
          invoiceNumber: `INV-CANON-${Date.now()}`,
          financialYear: '2026-27',
          docType: 'tax_invoice',
          billingTrigger: 'advance',
          businessUnitId: buId,
          customerId: custId,
          subtotal: 1000,
          discountAmount: 0,
          taxableValue: 1000,
          cgstAmount: 90,
          sgstAmount: 90,
          igstAmount: 0,
          roundOffAmount: 0,
          totalAmount: 1180,
          issueDate: '2026-12-23',
          dueDate: '2026-12-30',
          idempotencyKey: idem,
          actor: 'test_runner',
        },
        lines: [{
          description: 'Canonical GST Service',
          quantity: 1,
          unitPrice: 1000,
          taxableValue: 1000,
          taxRatePct: 18,
          cgstAmount: 90,
          sgstAmount: 90,
          lineTotal: 1180,
        }],
      }, client);

      assert.strictEqual(res1.idempotentReplay, false);
      assert(res1.invoice.id);
      assert.strictEqual(res1.invoice.document_status, 'issued');
      assert.strictEqual(res1.invoice.status, 'issued');
      assert.strictEqual(res1.invoice.document_number, res1.invoice.invoice_number);
      assert.strictEqual(res1.lines.length, 1);
      issuedInvId = res1.invoice.id;

      const res2 = await financePg.issueInvoice({
        header: { idempotencyKey: idem, businessUnitId: buId, customerId: custId, totalAmount: 1180, issueDate: '2026-12-23', dueDate: '2026-12-30' },
      }, client);
      assert.strictEqual(res2.idempotentReplay, true);
      assert.strictEqual(res2.invoice.id, issuedInvId);
    });

    await test('2. financeGstPgRepo.issueCreditNotePg links parent_document_id, updates balance & rejects over-credit', async () => {
      const cn = await financePg.issueCreditNotePg({
        parentInvoiceId: issuedInvId,
        amount: 180,
        reason: 'Partial adjustment',
        actor: 'test_runner',
        idempotencyKey: `canon-cn-${Date.now()}`,
      }, client);

      assert.strictEqual(cn.idempotentReplay, false);
      assert.strictEqual(cn.creditNote.parent_document_id, issuedInvId);
      assert.strictEqual(cn.creditNote.parent_invoice_id, issuedInvId);
      assert.strictEqual(Number(cn.parentInvoice.outstanding_balance), 1000);

      await assert.rejects(
        () => financePg.issueCreditNotePg({ parentInvoiceId: issuedInvId, amount: 5000, actor: 'test_runner' }, client),
        (err) => err && err.code === 'CREDIT_EXCEEDS_OUTSTANDING' && err.statusCode === 409
      );
    });

    await test('3. financeGstPgRepo.writeOffInvoicePg updates public.billing_documents', async () => {
      const wo = await financePg.writeOffInvoicePg({
        invoiceId: issuedInvId,
        amount: 200,
        reason: 'Goodwill write-off',
        actor: 'test_runner',
        idempotencyKey: `canon-wo-${Date.now()}`,
      });
      assert.strictEqual(Number(wo.invoice.outstanding_balance), 800);
      assert.strictEqual(Number(wo.invoice.written_off_amount), 200);
    });

    await test('4. contractsPgRepo.listContracts queries public.billing_documents without SQL errors', async () => {
      const rows = await contractsPg.listContracts({ businessUnitId: buId });
      assert(Array.isArray(rows));
    });

    await test('5. GET /api/v1/contracts/admin/renewals/runs & GET /api/v1/finance/customers/:id/ledger succeed against billing_documents', async () => {
      const superScope = orgScopeService.buildActorScope({ userType: 'admin', role: 'superadmin', username: 'test_admin' });
      const server = http.createServer(async (req, res) => {
        const parsed = new URL(req.url, 'http://127.0.0.1');
        const handled = await handleApiV1Request(req, res, parsed, {
          resolveAuthContext: async () => ({ actorType: 'admin', actor: { role: 'superadmin', username: 'test_admin' }, scope: superScope }),
          deps: { db: txDb },
        });
        if (!handled && !res.headersSent) { res.writeHead(404); res.end(); }
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      const port = server.address().port;
      try {
        const renRes = await fetch(`http://127.0.0.1:${port}/api/v1/contracts/admin/renewals/runs`);
        assert.strictEqual(renRes.status, 200);
        const ledRes = await fetch(`http://127.0.0.1:${port}/api/v1/finance/customer/${custId}/summary`);
        assert.strictEqual(ledRes.status, 200);
        const ledJson = await ledRes.json();
        assert(ledJson.data.invoices.length >= 2);
        assert(ledJson.data.invoices[0].invoice_number);
        assert(ledJson.data.invoices[0].status);
      } finally {
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
        await new Promise((r) => server.close(r));
      }
    });

    await test('6. schemaPreflight reports 0 missing tables/columns on DB-DEV & still detects genuine missing columns', async () => {
      const livePreflight = await runSchemaPreflight({ client: db });
      assert.deepStrictEqual(livePreflight.missingTables, []);
      assert.deepStrictEqual(livePreflight.missingColumns, []);

      // Negative check: remove one real column from snapshot -> must fail closed
      const snap = await require('../lib/schemaPreflight').readSnapshotFromClient(db);
      const negSnap = {
        ...snap,
        tables: {
          ...snap.tables,
          billing_documents: snap.tables.billing_documents.filter((c) => c !== 'document_number'),
        },
      };
      const negPreflight = await runSchemaPreflight({ snapshot: negSnap });
      assert.strictEqual(negPreflight.ok, false);
      assert(negPreflight.missingColumns.some((m) => m.table === 'billing_documents' && m.column === 'document_number'));
    });

    await client.query('ROLLBACK');
  } catch (outerErr) {
    await client.query('ROLLBACK').catch(() => {});
    throw outerErr;
  } finally {
    client.release();
  }

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
  process.exit(0);
}

runTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
