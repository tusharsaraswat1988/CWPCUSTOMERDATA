/**
 * CWP Phase 6 — Financial Completion, GST Invoicing & Receivables Test Suite
 *
 * NOTE: All tests below execute against in-memory stores / mocked HTTP req/res
 * (no production/staging DB access; migration 055 is unexecuted local draft).
 */
const assert = require('assert');
const { Readable } = require('stream');

const orgScopeService = require('../services/orgScopeService');
const financialLedgerService = require('../services/financialLedgerService');
const gstInvoiceService = require('../services/gstInvoiceService');
const receivablesService = require('../services/receivablesService');
const billingIntegrationService = require('../services/billingIntegrationService');
const reconciliationService = require('../services/reconciliationService');
const { handleApiV1Request } = require('../routes/v1/router');

const BU_A = '11111111-1111-1111-1111-111111111111';
const BU_B = '22222222-2222-2222-2222-222222222222';
const CUST_1 = 'cust-fin-1';

function makeHarness({ auditSink = null } = {}) {
  const ledgerEngine = financialLedgerService.createFinancialLedgerEngine({ auditSink });
  const invoiceEngine = gstInvoiceService.createGstInvoiceEngine({ ledgerEngine });
  const receivablesEngine = receivablesService.createReceivablesEngine({ ledgerEngine, invoiceEngine });
  const billingIntegration = billingIntegrationService.createBillingIntegrationService({ invoiceEngine, receivablesEngine });
  const reconciliationSvc = reconciliationService.createReconciliationService({ invoiceEngine, receivablesEngine });

  const accCash = receivablesEngine.registerReceivingAccount({
    id: 'ra-cash-a',
    businessUnitId: BU_A,
    name: 'Cash Drawer A',
    accountType: 'cash',
    accountIdentifier: 'CASH-A-001'
  });
  const accBank = receivablesEngine.registerReceivingAccount({
    id: 'ra-bank-a',
    businessUnitId: BU_A,
    name: 'Bank Current A',
    accountType: 'bank',
    accountIdentifier: '998877665544',
    ifscCode: 'HDFC0000123'
  });
  const accBankB = receivablesEngine.registerReceivingAccount({
    id: 'ra-bank-b',
    businessUnitId: BU_B,
    name: 'Bank Current B',
    accountType: 'bank',
    accountIdentifier: '112233445566',
    ifscCode: 'ICIC0000456'
  });

  return {
    ledgerEngine,
    invoiceEngine,
    receivablesEngine,
    billingIntegration,
    reconciliationSvc,
    accCash,
    accBank,
    accBankB
  };
}

async function callV1({ method, path, body = null, actor, headers = {}, deps = {} }) {
  const payloadStr = body ? JSON.stringify(body) : '';
  const req = Readable.from(payloadStr ? [Buffer.from(payloadStr)] : []);
  req.method = method;
  req.url = path;
  req.headers = { host: 'localhost', 'content-type': 'application/json', ...headers };

  let statusCode = 200;
  let responseBody = '';
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    writeHead(code, hdrs = {}) {
      statusCode = code;
      this.statusCode = code;
      for (const [k, v] of Object.entries(hdrs)) this.headers[k.toLowerCase()] = v;
    },
    end(chunk) {
      if (chunk) responseBody += chunk.toString();
    }
  };

  const parsedUrl = new URL(path, 'http://localhost');
  await handleApiV1Request(req, res, parsedUrl, {
    resolveAuthContext: async () => actor ? { actor, scope: orgScopeService.buildActorScope(actor), usedCookieAuth: false } : null,
    deps
  });

  return {
    statusCode,
    json: responseBody ? JSON.parse(responseBody) : null
  };
}

async function runTests() {
  let passed = 0;
  const run = async (name, fn) => {
    await fn();
    passed += 1;
    console.log(`  PASS: ${name}`);
  };

  // 1. Payment recording & 2. Duplicate payment detection
  await run('Manual payment recording & duplicate UTR/idempotency detection', () => {
    const { receivablesEngine, accBank } = makeHarness();
    const p1 = receivablesEngine.recordManualPayment({
      businessUnitId: BU_A,
      customerId: CUST_1,
      receivingAccountId: accBank.id,
      paymentMode: 'upi',
      amount: 1500,
      referenceNo: 'UTR-123456',
      idempotencyKey: 'pay-k1'
    });
    assert.strictEqual(p1.payment.amount, 1500);
    assert.strictEqual(p1.payment.verificationStatus, 'pending_verification');
    assert.strictEqual(p1.payment.unallocatedAmount, 0);

    // Idempotent replay
    const p1Replay = receivablesEngine.recordManualPayment({
      businessUnitId: BU_A,
      customerId: CUST_1,
      receivingAccountId: accBank.id,
      paymentMode: 'upi',
      amount: 1500,
      referenceNo: 'UTR-123456',
      idempotencyKey: 'pay-k1'
    });
    assert.strictEqual(p1Replay.idempotentReplay, true);

    // Duplicate UTR with different idempotency key rejected
    assert.throws(
      () => receivablesEngine.recordManualPayment({
        businessUnitId: BU_A,
        customerId: CUST_1,
        receivingAccountId: accBank.id,
        paymentMode: 'upi',
        amount: 1500,
        referenceNo: 'UTR-123456',
        idempotencyKey: 'pay-k2'
      }),
      (err) => err.code === 'DUPLICATE_PAYMENT_REFERENCE'
    );
  });

  // 3. Partial & multiple allocations + 4. Allocation reversal + 5. Advances + 6. Overpayments
  await run('Partial/multiple allocations, allocation reversal, advance payments & overpayments', () => {
    const { invoiceEngine, receivablesEngine, accCash } = makeHarness();
    const inv1 = invoiceEngine.issueInvoice({
      businessUnitId: BU_A,
      customerId: CUST_1,
      lines: [{ description: 'DCC Month 1', quantity: 1, unitPrice: 1000 }],
      issueDate: '2026-12-01'
    }).invoice;
    const inv2 = invoiceEngine.issueInvoice({
      businessUnitId: BU_A,
      customerId: CUST_1,
      lines: [{ description: 'Add-on Foam Wash', quantity: 1, unitPrice: 400 }],
      issueDate: '2026-12-02'
    }).invoice;

    // Overpayment / advance of 1800 starts in pending_verification and cannot be allocated until confirmed
    const pay = receivablesEngine.recordManualPayment({
      businessUnitId: BU_A,
      customerId: CUST_1,
      receivingAccountId: accCash.id,
      paymentMode: 'cash',
      amount: 1800,
      isAdvance: true
    }).payment;
    assert.strictEqual(pay.verificationStatus, 'pending_verification');
    assert.strictEqual(pay.unallocatedAmount, 0);
    assert.throws(
      () => receivablesEngine.allocatePayment({
        paymentId: pay.id,
        allocations: [{ invoiceId: inv1.id, amount: 600 }]
      }),
      (err) => err.code === 'PAYMENT_NOT_CONFIRMED'
    );

    // Finance confirms manual payment -> unallocated credit unlocks & allocation succeeds
    receivablesEngine.verifyManualPayment(pay.id, { action: 'confirm', actor: 'finance_admin' });
    assert.strictEqual(pay.verificationStatus, 'confirmed');
    assert.strictEqual(pay.unallocatedAmount, 1800);

    // Allocate 600 (partial) to inv1 and 400 (full) to inv2 -> 800 remains unallocated advance
    const allocRes = receivablesEngine.allocatePayment({
      paymentId: pay.id,
      allocations: [{ invoiceId: inv1.id, amount: 600 }, { invoiceId: inv2.id, amount: 400 }]
    });
    assert.strictEqual(inv1.outstandingBalance, 400);
    assert.strictEqual(inv2.outstandingBalance, 0);
    assert.strictEqual(pay.unallocatedAmount, 800);

    // Reverse allocation on inv1
    receivablesEngine.reverseAllocation(allocRes.allocations[0].id, { reason: 'Wrong invoice' });
    assert.strictEqual(inv1.outstandingBalance, 1000);
    assert.strictEqual(pay.unallocatedAmount, 1400);
  });

  // 7. Invoice numbering concurrency & 8. GST calculation/rounding & 9. Immutable snapshot
  await run('GST calculation (CGST+SGST, IGST, inclusive, rounding), incomplete policy guard & immutable snapshot', async () => {
    const { invoiceEngine } = makeHarness();

    // Incomplete tax policy fails closed
    assert.throws(
      () => invoiceEngine.issueInvoice({
        businessUnitId: BU_A,
        customerId: CUST_1,
        lines: [{ description: 'Test', quantity: 1, unitPrice: 100 }],
        gstPolicy: { taxEnabled: true, ratePct: 18 } // missing SAC & GSTIN
      }),
      (err) => err.code === 'TAX_POLICY_INCOMPLETE'
    );

    const policy = invoiceEngine.setTaxPolicy(BU_A, {
      taxEnabled: true,
      ratePct: 18,
      sacCode: '998533',
      taxMode: 'exclusive',
      roundingMode: 'nearest_rupee',
      sellerGstin: '09AAACW1234F1Z5',
      sellerStateCode: '09',
      prefix: 'VNS'
    });

    // Intra-state (09 -> 09): CGST 9% + SGST 9%
    const intra = invoiceEngine.issueInvoice({
      businessUnitId: BU_A,
      customerId: CUST_1,
      placeOfSupplyStateCode: '09',
      lines: [{ description: 'Detailing', quantity: 1, unitPrice: 1001 }],
      issueDate: '2026-12-16'
    }).invoice;
    assert.strictEqual(intra.immutableSnapshot.cgstAmount, 90.09);
    assert.strictEqual(intra.immutableSnapshot.sgstAmount, 90.09);
    assert.strictEqual(intra.immutableSnapshot.igstAmount, 0);
    assert.strictEqual(intra.totalAmount, 1181); // nearest_rupee rounding of 1181.18
    assert.strictEqual(Object.isFrozen(intra.immutableSnapshot), true);

    // Inter-state (09 -> 07): IGST 18%
    const inter = invoiceEngine.issueInvoice({
      businessUnitId: BU_A,
      customerId: CUST_1,
      placeOfSupplyStateCode: '07',
      lines: [{ description: 'Solar AMC', quantity: 1, unitPrice: 1000 }],
      issueDate: '2026-12-16'
    }).invoice;
    assert.strictEqual(inter.immutableSnapshot.igstAmount, 180);
    assert.strictEqual(inter.immutableSnapshot.cgstAmount, 0);

    // Concurrent sequential numbering
    const concurrent = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        Promise.resolve().then(() =>
          invoiceEngine.issueInvoice({
            businessUnitId: BU_A,
            customerId: CUST_1,
            placeOfSupplyStateCode: '09',
            lines: [{ description: `Job ${idx}`, quantity: 1, unitPrice: 500 }],
            issueDate: '2026-12-16'
          }).invoice.invoiceNumber
        )
      )
    );
    const uniqueNums = new Set(concurrent);
    assert.strictEqual(uniqueNums.size, 5);
    assert.strictEqual(policy.prefix, 'VNS');
  });

  // 10. Credit notes & 11. Refund approval thresholds & 12. Refund processing/failure
  await run('Credit notes, fail-closed D-17 refund thresholds & refund processing/failure', () => {
    const { invoiceEngine, receivablesEngine, accBank } = makeHarness();
    const inv = invoiceEngine.issueInvoice({
      businessUnitId: BU_A,
      customerId: CUST_1,
      lines: [{ description: 'Solar AMC', quantity: 1, unitPrice: 2000 }]
    }).invoice;

    const cn = invoiceEngine.issueCreditNote(inv.id, { amount: 500, reason: 'Partial discount' });
    assert.strictEqual(cn.parentInvoice.outstandingBalance, 1500);

    const pay = receivablesEngine.recordManualPayment({
      businessUnitId: BU_A,
      customerId: CUST_1,
      receivingAccountId: accBank.id,
      paymentMode: 'bank_transfer',
      amount: 1500,
      referenceNo: 'NEFT-9001'
    }).payment;
    receivablesEngine.verifyManualPayment(pay.id, { action: 'confirm', actor: 'finance_admin' });

    const refReq = receivablesEngine.requestRefund({
      paymentId: pay.id,
      creditNoteId: cn.creditNote.id,
      amount: 500,
      reason: 'Customer overpayment refund',
      payoutAccountDetails: { accountNo: 'XXXX1234', ifsc: 'SBIN0001' }
    }).refund;

    const finAdminScope = orgScopeService.buildActorScope({ username: 'fin1', role: 'finance_admin', businessUnitIds: [BU_A] });

    // Missing threshold -> fail closed
    assert.throws(
      () => receivablesEngine.approveRefund(refReq.id, { scope: finAdminScope }),
      (err) => err.code === 'REFUND_THRESHOLD_NOT_CONFIGURED'
    );

    // Configured threshold 400 -> 500 exceeds
    receivablesEngine.configureRefundThreshold({ configured: true, maxThreshold: 400 });
    assert.throws(
      () => receivablesEngine.approveRefund(refReq.id, { scope: finAdminScope }),
      (err) => err.code === 'REFUND_THRESHOLD_EXCEEDED'
    );

    // Configured threshold 1000 -> approved (still NOT completed/paid)
    receivablesEngine.configureRefundThreshold({ configured: true, maxThreshold: 1000 });
    const app = receivablesEngine.approveRefund(refReq.id, { scope: finAdminScope }).refund;
    assert.strictEqual(app.status, 'approved');
    assert.strictEqual(pay.refundedAmount, 0);

    // Failed payout does not mutate payment.refundedAmount
    receivablesEngine.processRefund(refReq.id, { outcome: 'failed', failureReason: 'IFSC mismatch' });
    assert.strictEqual(refReq.status, 'failed');
    assert.strictEqual(pay.refundedAmount, 0);
  });

  // 13. Receivables ageing
  await run('Receivables ageing buckets & write-off invariant', () => {
    const { invoiceEngine, receivablesEngine } = makeHarness();
    invoiceEngine.issueInvoice({
      businessUnitId: BU_A,
      customerId: CUST_1,
      lines: [{ description: 'Current', quantity: 1, unitPrice: 300 }],
      issueDate: '2026-12-16',
      dueDate: '2026-12-20'
    });
    const oldInv = invoiceEngine.issueInvoice({
      businessUnitId: BU_A,
      customerId: CUST_1,
      lines: [{ description: 'Old 45d', quantity: 1, unitPrice: 700 }],
      issueDate: '2026-10-20',
      dueDate: '2026-11-01'
    }).invoice;

    const summary = receivablesEngine.getReceivablesSummary({ businessUnitId: BU_A, asOfDate: '2026-12-16' });
    assert.strictEqual(summary.ageing.current, 300);
    assert.strictEqual(summary.ageing.days_31_60, 700);
    assert.strictEqual(summary.totalOutstanding, 1000);

    receivablesEngine.writeOffInvoice(oldInv.id, { reason: 'Bad debt approved' });
    assert.strictEqual(oldInv.outstandingBalance, 0);
    assert.strictEqual(oldInv.writtenOffAmount, 700);
  });

  // 14. Cross-BU access, 15. Finance role isolation & bank redaction, 16. Customer self-scope
  await run('HTTP /api/v1/finance/* enforces cross-BU isolation, D-17 role isolation & customer self-scope', async () => {
    const h = makeHarness();
    const deps = {
      ledgerEngine: h.ledgerEngine,
      invoiceEngine: h.invoiceEngine,
      receivablesEngine: h.receivablesEngine,
      billingIntegration: h.billingIntegration,
      reconciliationService: h.reconciliationSvc
    };
    const finA = { username: 'fin_a', role: 'finance_admin', businessUnitIds: [BU_A] };
    const cityMgrA = { username: 'cm_a', role: 'city_manager', businessUnitIds: [BU_A], cityIds: ['city-1'] };
    const custActor = { username: 'cust1', role: 'customer', customerId: CUST_1 };

    // Cross-BU query denied for BU_A finance_admin querying BU_B
    const crossBu = await callV1({
      method: 'GET',
      path: `/api/v1/finance/receivables?businessUnitId=${BU_B}`,
      actor: finA,
      deps
    });
    assert.strictEqual(crossBu.statusCode, 403);

    // City manager cannot access finance.ar.view
    const cmFin = await callV1({
      method: 'GET',
      path: '/api/v1/finance/receiving-accounts',
      actor: cityMgrA,
      deps
    });
    assert.strictEqual(cmFin.statusCode, 403);

    // Finance admin can view receiving accounts with bank details
    const raRes = await callV1({
      method: 'GET',
      path: `/api/v1/finance/receiving-accounts?businessUnitId=${BU_A}`,
      actor: finA,
      deps
    });
    assert.strictEqual(raRes.statusCode, 200);
    assert.ok(raRes.json.data.receivingAccounts.some((a) => a.ifscCode === 'HDFC0000123'));

    // Customer self-scope (/api/v1/finance/my) works; cannot access admin /ledger
    const custAdmin = await callV1({ method: 'GET', path: '/api/v1/finance/ledger', actor: custActor, deps });
    assert.strictEqual(custAdmin.statusCode, 403);

    const custMy = await callV1({ method: 'GET', path: '/api/v1/finance/my', actor: custActor, deps });
    assert.strictEqual(custMy.statusCode, 200);
  });

  // 17. Rollback on ledger/audit failure & 18. Billing integration + Reconciliation invariants
  await run('Rollback on audit failure & reconciliation detects invariants + surfaces legacy_unverified', () => {
    const failingHarness = makeHarness({
      auditSink: () => {
        throw new Error('AUDIT_SINK_UNAVAILABLE');
      }
    });
    assert.throws(
      () => failingHarness.ledgerEngine.postEntry({
        businessUnitId: BU_A,
        customerId: CUST_1,
        sourceDocumentType: 'invoice',
        sourceDocumentId: 'inv-fail',
        entryType: 'customer_charge',
        direction: 'debit',
        amount: 500
      }),
      /AUDIT_SINK_UNAVAILABLE/
    );
    assert.strictEqual(failingHarness.ledgerEngine.store.entries.length, 0);

    const h = makeHarness();
    const inv = h.billingIntegration.billContract({
      contract: {
        id: 'cnt-1',
        contractNumber: 'CWP-CNT-001',
        contractType: 'dcc',
        businessUnitId: BU_A,
        customerId: CUST_1,
        commercialSnapshot: { totalAmount: 999 }
      }
    }).invoice;
    const pay = h.receivablesEngine.recordManualPayment({
      businessUnitId: BU_A,
      customerId: CUST_1,
      receivingAccountId: h.accCash.id,
      paymentMode: 'cash',
      amount: 999
    }).payment;
    h.receivablesEngine.verifyManualPayment(pay.id, { action: 'confirm', actor: 'finance_admin' });
    h.receivablesEngine.allocatePayment({ paymentId: pay.id, allocations: [{ invoiceId: inv.id, amount: 999 }] });

    const recon = h.reconciliationSvc.runFullReconciliation({
      businessUnitId: BU_A,
      bookings: [{ id: 'bk-leg-1', businessUnitId: BU_A, paymentStatus: 'legacy_unverified', totalAmount: 500, paidAmount: 0, dueAmount: 500 }],
      contracts: [{ id: 'cnt-1', contractNumber: 'CWP-CNT-001', businessUnitId: BU_A }]
    });
    assert.strictEqual(recon.consistent, true);
    assert.strictEqual(recon.legacyUnverifiedBookings.length, 1);
    assert.strictEqual(recon.receivingAccountBalances[h.accCash.id].netBalance, 999);
  });

  // 19. Stage 10.1: Contract billing defaults to advance & preserves explicit periodic mode
  await run('Contract billing defaults to advance and preserves explicit periodic_contract mode', () => {
    const h = makeHarness();
    const contract = {
      id: 'cnt-adv-1',
      contractNumber: 'CWP-CNT-ADV',
      contractType: 'solar_amc',
      businessUnitId: BU_A,
      customerId: CUST_1,
      commercialSnapshot: { totalAmount: 4800 }
    };

    const advInv = h.billingIntegration.billContract({ contract }).invoice;
    assert.strictEqual(advInv.billingTrigger, 'advance');
    assert.strictEqual(advInv.outstandingBalance, 4800);

    const perInv = h.billingIntegration.billContract({
      contract,
      billingTrigger: 'periodic_contract',
      amountOverride: 1200
    }).invoice;
    assert.strictEqual(perInv.billingTrigger, 'periodic_contract');
    assert.strictEqual(perInv.totalAmount, 1200);
  });

  // 20. Stage 10.1: Pending verification preserves receivables & exposes actionable HTTP workflow
  await run('Pending verification does not reduce receivables and exposes actionable HTTP verify workflow', async () => {
    const h = makeHarness();
    const deps = {
      ledgerEngine: h.ledgerEngine,
      invoiceEngine: h.invoiceEngine,
      receivablesEngine: h.receivablesEngine,
      billingIntegration: h.billingIntegration,
      reconciliationService: h.reconciliationSvc
    };
    const finA = { username: 'fin_a', role: 'finance_admin', businessUnitIds: [BU_A] };

    const inv = h.invoiceEngine.issueInvoice({
      businessUnitId: BU_A,
      customerId: CUST_1,
      lines: [{ description: 'Solar AMC Advance', quantity: 1, unitPrice: 3000 }],
      issueDate: '2026-12-16'
    }).invoice;

    // Record manual payment via HTTP -> must stay pending_verification and NOT reduce receivables or ledger
    const recRes = await callV1({
      method: 'POST',
      path: '/api/v1/finance/payments',
      actor: finA,
      deps,
      headers: { 'idempotency-key': 'http-pay-pend-1' },
      body: {
        businessUnitId: BU_A,
        customerId: CUST_1,
        receivingAccountId: h.accBank.id,
        paymentMode: 'upi',
        amount: 3000,
        referenceNo: 'UTR-PEND-1',
        verificationStatus: 'confirmed' // client spoof attempt must be ignored
      }
    });
    assert.strictEqual(recRes.statusCode, 201);
    const pendingPay = recRes.json.data.payment;
    assert.strictEqual(pendingPay.verificationStatus, 'pending_verification');
    assert.strictEqual(pendingPay.unallocatedAmount, 0);
    assert.strictEqual(inv.outstandingBalance, 3000);

    const sumBefore = h.receivablesEngine.getReceivablesSummary({ businessUnitId: BU_A });
    assert.strictEqual(sumBefore.totalOutstanding, 3000);
    assert.strictEqual(sumBefore.advanceBalance, 0);
    assert.strictEqual(sumBefore.confirmedCollections, 0);
    assert.strictEqual(sumBefore.pendingVerificationCount, 1);
    assert.strictEqual(sumBefore.pendingVerificationAmount, 3000);
    assert.strictEqual(h.ledgerEngine.store.entries.filter((e) => e.sourceDocumentType === 'payment').length, 0);

    // Pending list endpoint surfaces actionable payment
    const pendListRes = await callV1({
      method: 'GET',
      path: `/api/v1/finance/payments/pending?businessUnitId=${BU_A}`,
      actor: finA,
      deps
    });
    assert.strictEqual(pendListRes.statusCode, 200);
    assert.strictEqual(pendListRes.json.data.count, 1);
    assert.strictEqual(pendListRes.json.data.totalAmount, 3000);

    // Reject flow requires reason and keeps payment unconfirmed
    const pReject = h.receivablesEngine.recordManualPayment({
      businessUnitId: BU_A,
      customerId: CUST_1,
      receivingAccountId: h.accCash.id,
      paymentMode: 'cash',
      amount: 500
    }).payment;
    const badReject = await callV1({
      method: 'POST',
      path: `/api/v1/finance/payments/${pReject.id}/verify`,
      actor: finA,
      deps,
      body: { action: 'reject' }
    });
    assert.strictEqual(badReject.statusCode, 400);

    const goodReject = await callV1({
      method: 'POST',
      path: `/api/v1/finance/payments/${pReject.id}/verify`,
      actor: finA,
      deps,
      body: { action: 'reject', reason: 'Cash not received in drawer' }
    });
    assert.strictEqual(goodReject.statusCode, 200);
    assert.strictEqual(goodReject.json.data.payment.verificationStatus, 'rejected');

    // Confirm flow idempotently verifies payment & posts ledger credit
    const v1 = await callV1({
      method: 'POST',
      path: `/api/v1/finance/payments/${pendingPay.id}/verify`,
      actor: finA,
      deps,
      headers: { 'idempotency-key': 'verify-k1' },
      body: { action: 'confirm', reason: 'Bank statement matched' }
    });
    assert.strictEqual(v1.statusCode, 200);
    assert.strictEqual(v1.json.data.payment.verificationStatus, 'confirmed');
    assert.strictEqual(v1.json.data.payment.unallocatedAmount, 3000);

    const v2 = await callV1({
      method: 'POST',
      path: `/api/v1/finance/payments/${pendingPay.id}/verify`,
      actor: finA,
      deps,
      headers: { 'idempotency-key': 'verify-k1' },
      body: { action: 'confirm', reason: 'Bank statement matched' }
    });
    assert.strictEqual(v2.statusCode, 200);
    assert.strictEqual(v2.json.data.idempotentReplay, true);
    assert.strictEqual(h.ledgerEngine.store.entries.filter((e) => e.sourceDocumentType === 'payment').length, 1);

    // Reconciliation remains consistent
    const recon = h.reconciliationSvc.runFullReconciliation({ businessUnitId: BU_A });
    assert.strictEqual(recon.consistent, true);
    assert.strictEqual(recon.pendingVerificationPayments.length, 0);
  });

  // 20. Receiving accounts multi-account create, edit, default switching, duplicate guard, type validation & inactive filtering
  await run('Receiving accounts supports multiple accounts, PATCH edit/default/deactivate, duplicate guard & type validation', async () => {
    const h = makeHarness();
    const deps = {
      ledgerEngine: h.ledgerEngine,
      invoiceEngine: h.invoiceEngine,
      receivablesEngine: h.receivablesEngine,
      billingIntegration: h.billingIntegration,
      reconciliationService: h.reconciliationSvc
    };
    const finA = { username: 'fin-a', role: 'finance_admin', businessUnitIds: [BU_A] };
    const superAdmin = { username: 'owner', role: 'superadmin' };

    // Non-policy role (finance_admin) cannot create receiving accounts under D-17
    const finDenied = await callV1({
      method: 'POST',
      path: '/api/v1/finance/receiving-accounts',
      actor: finA,
      deps,
      body: { businessUnitId: BU_A, name: 'Blocked UPI', accountType: 'upi' }
    });
    assert.strictEqual(finDenied.statusCode, 403);

    // Reject unsupported account types (aligned with DB CHECK constraint)
    const badType = await callV1({
      method: 'POST',
      path: '/api/v1/finance/receiving-accounts',
      actor: superAdmin,
      deps,
      body: { businessUnitId: BU_A, name: 'POS Card Machine', accountType: 'card' }
    });
    assert.strictEqual(badType.statusCode, 400);

    // Create two UPI accounts in the same BU
    const upi1 = await callV1({
      method: 'POST',
      path: '/api/v1/finance/receiving-accounts',
      actor: superAdmin,
      deps,
      body: { businessUnitId: BU_A, name: 'HDFC Business UPI', accountType: 'upi', upiId: 'cwp@hdfc', isDefault: true }
    });
    assert.strictEqual(upi1.statusCode, 201);
    const upi1Id = upi1.json.data.receivingAccount.id;
    assert.strictEqual(upi1.json.data.receivingAccount.isDefault, true);

    const upi2 = await callV1({
      method: 'POST',
      path: '/api/v1/finance/receiving-accounts',
      actor: superAdmin,
      deps,
      body: { businessUnitId: BU_A, name: 'Kotak Personal UPI', accountType: 'upi', upiId: 'cwp@kotak', isDefault: true }
    });
    assert.strictEqual(upi2.statusCode, 201);
    const upi2Id = upi2.json.data.receivingAccount.id;
    assert.strictEqual(upi2.json.data.receivingAccount.isDefault, true);
    assert.strictEqual(h.receivablesEngine.store.receivingAccounts.get(upi1Id).isDefault, false, 'Previous default must be unset');

    // Duplicate name in same BU rejected with 409
    const dupRes = await callV1({
      method: 'POST',
      path: '/api/v1/finance/receiving-accounts',
      actor: superAdmin,
      deps,
      body: { businessUnitId: BU_A, name: 'Kotak Personal UPI', accountType: 'upi' }
    });
    assert.strictEqual(dupRes.statusCode, 409);

    // Edit & deactivate upi2 -> clears isDefault
    const patchDeact = await callV1({
      method: 'PATCH',
      path: `/api/v1/finance/receiving-accounts/${upi2Id}`,
      actor: superAdmin,
      deps,
      body: { name: 'Kotak UPI Old', isActive: false }
    });
    assert.strictEqual(patchDeact.statusCode, 200);
    assert.strictEqual(patchDeact.json.data.receivingAccount.isActive, false);
    assert.strictEqual(patchDeact.json.data.receivingAccount.isDefault, false);

    // Default GET hides inactive accounts; includeInactive=true returns them
    const activeOnly = await callV1({
      method: 'GET',
      path: `/api/v1/finance/receiving-accounts?businessUnitId=${BU_A}`,
      actor: finA,
      deps
    });
    assert.strictEqual(activeOnly.statusCode, 200);
    assert.ok(!activeOnly.json.data.receivingAccounts.some((a) => a.id === upi2Id));

    const withInactive = await callV1({
      method: 'GET',
      path: `/api/v1/finance/receiving-accounts?businessUnitId=${BU_A}&includeInactive=true`,
      actor: finA,
      deps
    });
    assert.strictEqual(withInactive.statusCode, 200);
    assert.ok(withInactive.json.data.receivingAccounts.some((a) => a.id === upi2Id));

    // finance_admin PATCH blocked under D-17
    const finPatchDenied = await callV1({
      method: 'PATCH',
      path: `/api/v1/finance/receiving-accounts/${upi1Id}`,
      actor: finA,
      deps,
      body: { name: 'Hijacked' }
    });
    assert.strictEqual(finPatchDenied.statusCode, 403);

    // Superadmin can promote upi1 back to default and reactivate upi2
    const reactivate = await callV1({
      method: 'PATCH',
      path: `/api/v1/finance/receiving-accounts/${upi2Id}`,
      actor: superAdmin,
      deps,
      body: { isActive: true, isDefault: true }
    });
    assert.strictEqual(reactivate.statusCode, 200);
    assert.strictEqual(reactivate.json.data.receivingAccount.isActive, true);
    assert.strictEqual(reactivate.json.data.receivingAccount.isDefault, true);
  });

  console.log(`\nPhase 6 Financial Suite Summary: ${passed} passed, 0 failed.`);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
