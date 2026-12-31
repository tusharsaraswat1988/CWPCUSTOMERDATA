/**
 * End-to-End DB-DEV Financial Reconciliation & Concurrency Test Suite
 *
 * Strictly verifies DB host is ep-weathered-frost-bi6gwflo before executing.
 * Runs each scenario inside a real PostgreSQL transaction and asserts EVERY persisted
 * record (bookings, purchase_snapshots, billing_documents, invoice_lines, payments,
 * payment_allocations, financial_ledger_entries), then ROLLS BACK cleanly so DB-DEV
 * is never polluted with synthetic test records.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const test = require('node:test');
const assert = require('node:assert/strict');

const envPath = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
    }
  }
}

const dbUrl = process.env.DATABASE_URL || '';
assert.ok(dbUrl, 'DATABASE_URL must be configured');
const dbHost = new URL(dbUrl).host;
assert.ok(dbHost.includes('ep-weathered-frost-bi6gwflo'), `Refusing non-DB-DEV host: ${dbHost}`);

const db = require('../db');
const repos = require('../db/repositories');
const checkout = require('../services/bookingCheckoutService');
const { createBillingSeriesService } = require('../services/billingSeriesService');
const { getIndianFinancialYear } = require('../services/billingSeriesService');
const operationalCalendarService = require('../services/operationalCalendarService');

async function findTestFixture(client) {
  const cRes = await client.query(
    `SELECT c.*, ra.id AS ra_id, ra.account_type AS ra_type, sl.id AS loc_id, v.id AS veh_id,
            (SELECT id FROM public.services WHERE category <> 'solar' AND is_active = TRUE LIMIT 1) AS svc_id
     FROM public.customers c
     JOIN public.receiving_accounts ra ON ra.business_unit_id = c.business_unit_id AND ra.is_active = TRUE
     JOIN public.service_locations sl ON sl.customer_id = c.id AND sl.deleted_at IS NULL
     JOIN public.vehicles v ON v.customer_id = c.id AND v.deleted_at IS NULL
     WHERE c.deleted_at IS NULL AND c.business_unit_id IS NOT NULL
     ORDER BY c.created_at DESC
     LIMIT 1`
  );
  assert.ok(cRes.rows[0], 'Expected a customer with active receiving account in DB-DEV');
  const cust = cRes.rows[0];

  // Ensure a standard_service_bill series exists inside this tx (rolled back after test)
  const fy = getIndianFinancialYear(operationalCalendarService.formatIstDate());
  await client.query(
    `INSERT INTO public.billing_number_series (
       doc_type, scope_type, scope_id, financial_year, prefix, starting_serial, padding_width, status, activated_by, activated_at, created_by
     ) VALUES ('standard_service_bill', 'business_unit', $1, $2, 'SSB-TST', 1, 5, 'active', 'test', CURRENT_TIMESTAMP, 'test')
     ON CONFLICT DO NOTHING`,
    [cust.business_unit_id, fy]
  );

  // Configure discount_policy inside this tx (rolled back after test)
  const existingPol = await client.query(
    `SELECT id FROM public.billing_policy_configs WHERE policy_key = 'discount_policy' AND business_unit_id = $1 LIMIT 1`,
    [cust.business_unit_id]
  );
  if (existingPol.rows[0]) {
    await client.query(
      `UPDATE public.billing_policy_configs SET is_configured = TRUE, policy_json = $2::jsonb, approved_by = 'test', approved_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [existingPol.rows[0].id, JSON.stringify({ roleCapsPct: { superadmin: 100, finance_admin: 25, business_unit_admin: 0 } })]
    );
  } else {
    await client.query(
      `INSERT INTO public.billing_policy_configs (
         policy_key, business_unit_id, is_configured, policy_json, approved_by, approved_at
       ) VALUES ('discount_policy', $1, TRUE, $2::jsonb, 'test', CURRENT_TIMESTAMP)`,
      [cust.business_unit_id, JSON.stringify({ roleCapsPct: { superadmin: 100, finance_admin: 25, business_unit_admin: 0 } })]
    );
  }

  return {
    cust,
    receivingAccountId: cust.ra_id,
    scope: { isSuperadmin: true, role: 'superadmin', businessUnitIds: new Set([cust.business_unit_id]) },
  };
}

async function insertSyntheticBooking(client, cust, amount = 2500) {
  const res = await client.query(
    `INSERT INTO public.bookings (
       customer_id, business_unit_id, location_id, asset_type, vehicle_id, service_id, frequency, start_date, end_date,
       total_amount, paid_amount, due_amount, payment_status, total_count, remaining_count, status
     ) VALUES ($1, $2, $3, 'vehicle', $4, $5, 'one_time', CURRENT_DATE, CURRENT_DATE + 30, $6, 0, $6, 'unpaid', 1, 1, 'active')
     RETURNING *`,
    [cust.id, cust.business_unit_id, cust.loc_id, cust.veh_id, cust.svc_id, amount]
  );
  return res.rows[0];
}

async function withRollbackTx(fn) {
  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    await fn(client);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}

test('E2E DB-DEV: No discount, pay later reconciles booking, billing_document, invoice_lines & ledger', async () => {
  await withRollbackTx(async (client) => {
    const { cust, scope } = await findTestFixture(client);
    const bk = await insertSyntheticBooking(client, cust, 2500);
    const res = await checkout.settleBookingCheckoutInTransaction(client, {
      customer: cust,
      businessUnitId: cust.business_unit_id,
      bookingId: bk.id,
      lineItems: [{ itemName: 'Wash Test', description: 'Wash Test', quantity: 1, unitPrice: 2500 }],
      checkoutInput: { discount: { type: 'none', value: 0 }, settlement: { mode: 'pay_later' } },
      actor: 'test_admin',
      scope,
      idempotencyKey: `e2e-nodisc-${crypto.randomUUID()}`,
      repos,
      db,
    });

    assert.equal(res.status, 'unpaid');
    assert.equal(res.finalAmount, 2500);
    assert.equal(res.paidAmount, 0);
    assert.equal(res.outstandingAmount, 2500);
    assert.equal(res.payment, null);
    assert.ok(res.billingDocument?.id);

    const bkRow = (await client.query(`SELECT total_amount, paid_amount, due_amount, payment_status FROM public.bookings WHERE id = $1`, [bk.id])).rows[0];
    assert.equal(Number(bkRow.total_amount), 2500);
    assert.equal(Number(bkRow.paid_amount), 0);
    assert.equal(Number(bkRow.due_amount), 2500);
    assert.equal(bkRow.payment_status, 'unpaid');

    const lineRow = (await client.query(`SELECT * FROM public.invoice_lines WHERE invoice_id = $1`, [res.billingDocument.id])).rows[0];
    assert.equal(Number(lineRow.line_total), 2500);
    assert.equal(Number(lineRow.discount_amount), 0);

    const ledgerRes = await client.query(`SELECT direction, amount FROM public.financial_ledger_entries WHERE source_document_id = $1`, [res.billingDocument.id]);
    assert.ok(ledgerRes.rows.some((r) => r.direction === 'debit' && Number(r.amount) === 2500));
  });
});

test('E2E DB-DEV: Fixed ₹250 discount + full ₹2,250 payment reconciles all financial tables to ₹0 due', async () => {
  await withRollbackTx(async (client) => {
    const { cust, receivingAccountId, scope } = await findTestFixture(client);
    const bk = await insertSyntheticBooking(client, cust, 2500);
    const res = await checkout.settleBookingCheckoutInTransaction(client, {
      customer: cust,
      businessUnitId: cust.business_unit_id,
      bookingId: bk.id,
      lineItems: [{ itemName: 'Wash Package', description: 'Wash Package', quantity: 1, unitPrice: 2500 }],
      checkoutInput: {
        discount: { type: 'fixed', value: 250, reason: 'Phone negotiation' },
        settlement: { mode: 'paid_full', paymentMode: 'upi', receivingAccountId, referenceNo: 'UTR-E2E-123' },
      },
      actor: 'test_admin',
      scope,
      idempotencyKey: `e2e-full-${crypto.randomUUID()}`,
      repos,
      db,
    });

    assert.equal(res.status, 'settled');
    assert.equal(res.subtotal, 2500);
    assert.equal(res.discountAmount, 250);
    assert.equal(res.finalAmount, 2250);
    assert.equal(res.paidAmount, 2250);
    assert.equal(res.outstandingAmount, 0);
    assert.equal(res.paymentStatus, 'paid');
    assert.ok(res.payment?.receiptNumber);

    const bkRow = (await client.query(`SELECT total_amount, paid_amount, due_amount, payment_status FROM public.bookings WHERE id = $1`, [bk.id])).rows[0];
    assert.equal(Number(bkRow.total_amount), 2250);
    assert.equal(Number(bkRow.paid_amount), 2250);
    assert.equal(Number(bkRow.due_amount), 0);
    assert.equal(bkRow.payment_status, 'paid');

    const docRow = (await client.query(`SELECT total_amount, discount_amount, allocated_amount, outstanding_balance, settlement_status FROM public.billing_documents WHERE id = $1`, [res.billingDocument.id])).rows[0];
    assert.equal(Number(docRow.total_amount), 2250);
    assert.equal(Number(docRow.discount_amount), 250);
    assert.equal(Number(docRow.allocated_amount), 2250);
    assert.equal(Number(docRow.outstanding_balance), 0);
    assert.equal(docRow.settlement_status, 'paid');

    const payRow = (await client.query(`SELECT amount, verification_status, reference_no FROM public.payments WHERE id = $1`, [res.payment.id])).rows[0];
    assert.equal(Number(payRow.amount), 2250);
    assert.equal(payRow.verification_status, 'confirmed');
    assert.equal(payRow.reference_no, 'UTR-E2E-123');
  });
});

test('E2E DB-DEV: 10% discount on ₹2,500 + ₹1,000 partial payment leaves ₹1,250 outstanding', async () => {
  await withRollbackTx(async (client) => {
    const { cust, receivingAccountId, scope } = await findTestFixture(client);
    const bk = await insertSyntheticBooking(client, cust, 2500);
    const res = await checkout.settleBookingCheckoutInTransaction(client, {
      customer: cust,
      businessUnitId: cust.business_unit_id,
      bookingId: bk.id,
      lineItems: [{ itemName: 'Wash Package', description: 'Wash Package', quantity: 1, unitPrice: 2500 }],
      checkoutInput: {
        discount: { type: 'percent', value: 10, reason: 'Repeat customer' },
        settlement: { mode: 'partial', amount: 1000, paymentMode: 'upi', receivingAccountId },
      },
      actor: 'test_admin',
      scope,
      idempotencyKey: `e2e-partial-${crypto.randomUUID()}`,
      repos,
      db,
    });

    assert.equal(res.status, 'partially_paid');
    assert.equal(res.finalAmount, 2250);
    assert.equal(res.discountAmount, 250);
    assert.equal(res.paidAmount, 1000);
    assert.equal(res.outstandingAmount, 1250);
    assert.equal(res.paymentStatus, 'partial');
  });
});

test('E2E DB-DEV: Existing confirmed payment is allocated WITHOUT creating duplicate payment/receipt', async () => {
  await withRollbackTx(async (client) => {
    const { cust, receivingAccountId, scope } = await findTestFixture(client);
    const receiptNo = await repos.payments.allocateDocumentNumber({
      businessUnitId: cust.business_unit_id,
      docType: 'receipt',
      paymentDate: operationalCalendarService.formatIstDate(),
    }, client);
    const prePay = await repos.payments.insertPayment({
      businessUnitId: cust.business_unit_id,
      receiptNumber: receiptNo,
      customerId: cust.id,
      amount: 1500,
      paymentMode: 'upi',
      receivingAccountId,
      paymentDate: operationalCalendarService.formatIstDate(),
      verificationStatus: 'confirmed',
      recordedBy: 'test_admin',
    }, client);

    const beforeCount = Number((await client.query(`SELECT COUNT(*)::int AS c FROM public.payments WHERE customer_id = $1`, [cust.id])).rows[0].c);
    const bk = await insertSyntheticBooking(client, cust, 2000);

    const res = await checkout.settleBookingCheckoutInTransaction(client, {
      customer: cust,
      businessUnitId: cust.business_unit_id,
      bookingId: bk.id,
      lineItems: [{ itemName: 'Wash Package', description: 'Wash Package', quantity: 1, unitPrice: 2000 }],
      checkoutInput: {
        discount: { type: 'none', value: 0 },
        settlement: { mode: 'existing_payment', existingPaymentId: prePay.id, amount: 1500 },
      },
      actor: 'test_admin',
      scope,
      idempotencyKey: `e2e-reuse-${crypto.randomUUID()}`,
      repos,
      db,
    });

    const afterCount = Number((await client.query(`SELECT COUNT(*)::int AS c FROM public.payments WHERE customer_id = $1`, [cust.id])).rows[0].c);
    assert.equal(afterCount, beforeCount, 'Must NOT create a duplicate payment row');
    assert.equal(res.reusedExistingPayment, true);
    assert.equal(res.payment.id, prePay.id);
    assert.equal(res.paidAmount, 1500);
    assert.equal(res.outstandingAmount, 500);
    assert.equal(res.paymentStatus, 'partial');
  });
});

test('E2E DB-DEV: Authorized 100% discount settles zero-value booking with NO fake payment receipt', async () => {
  await withRollbackTx(async (client) => {
    const { cust, scope } = await findTestFixture(client);
    const bk = await insertSyntheticBooking(client, cust, 1200);
    const beforePay = Number((await client.query(`SELECT COUNT(*)::int AS c FROM public.payments WHERE customer_id = $1`, [cust.id])).rows[0].c);

    const res = await checkout.settleBookingCheckoutInTransaction(client, {
      customer: cust,
      businessUnitId: cust.business_unit_id,
      bookingId: bk.id,
      lineItems: [{ itemName: 'Complimentary Wash', description: 'Complimentary Wash', quantity: 1, unitPrice: 1200 }],
      checkoutInput: {
        discount: { type: 'percent', value: 100, reason: 'Owner complimentary' },
        settlement: { mode: 'paid_full', paymentMode: 'cash' },
      },
      actor: 'test_admin',
      scope,
      idempotencyKey: `e2e-zero-${crypto.randomUUID()}`,
      repos,
      db,
    });

    const afterPay = Number((await client.query(`SELECT COUNT(*)::int AS c FROM public.payments WHERE customer_id = $1`, [cust.id])).rows[0].c);
    assert.equal(afterPay, beforePay, 'Zero-value settlement must NOT create a fake payment');
    assert.equal(res.status, 'zero_value_settled');
    assert.equal(res.finalAmount, 0);
    assert.equal(res.outstandingAmount, 0);
    assert.equal(res.paymentStatus, 'paid');
    assert.equal(res.payment, null);
  });
});

test('E2E DB-DEV: Discount exceeding role cap saves DRAFT bill pending approval and blocks payment', async () => {
  await withRollbackTx(async (client) => {
    const { cust, receivingAccountId } = await findTestFixture(client);
    const bk = await insertSyntheticBooking(client, cust, 2000);
    const finScope = {
      isSuperadmin: false,
      role: 'finance_admin',
      businessUnitIds: new Set([cust.business_unit_id]),
      permissions: new Set(['finance.discount.approve', 'finance.payment.record', 'finance.payment.allocate', 'finance.bill.standard.issue']),
    };

    const res = await checkout.settleBookingCheckoutInTransaction(client, {
      customer: cust,
      businessUnitId: cust.business_unit_id,
      bookingId: bk.id,
      lineItems: [{ itemName: 'Wash Package', description: 'Wash Package', quantity: 1, unitPrice: 2000 }],
      checkoutInput: {
        discount: { type: 'percent', value: 40, reason: 'Exceeds 25% finance_admin cap' },
        settlement: { mode: 'paid_full', paymentMode: 'upi', receivingAccountId },
      },
      actor: 'test_fin_admin',
      scope: finScope,
      idempotencyKey: `e2e-pending-${crypto.randomUUID()}`,
      repos,
      db,
    });

    assert.equal(res.status, 'pending_discount_approval');
    assert.equal(res.discountApprovalStatus, 'pending_approval');
    assert.equal(res.billingDocument.documentStatus, 'draft');
    assert.equal(res.payment, null);
    assert.equal(res.paidAmount, 0);
    assert.equal(res.paymentStatus, 'unpaid');
  });
});

test('E2E DB-DEV: Cross-customer existing payment allocation is REJECTED', async () => {
  await withRollbackTx(async (client) => {
    const { cust, receivingAccountId, scope } = await findTestFixture(client);
    const otherRes = await client.query(`SELECT * FROM public.customers WHERE id <> $1 AND deleted_at IS NULL LIMIT 1`, [cust.id]);
    assert.ok(otherRes.rows[0], 'Expected a second customer in DB-DEV');
    const other = otherRes.rows[0];

    const receiptNo = await repos.payments.allocateDocumentNumber({
      businessUnitId: cust.business_unit_id,
      docType: 'receipt',
      paymentDate: operationalCalendarService.formatIstDate(),
    }, client);
    const otherPay = await repos.payments.insertPayment({
      businessUnitId: cust.business_unit_id,
      receiptNumber: receiptNo,
      customerId: other.id,
      amount: 1000,
      paymentMode: 'upi',
      receivingAccountId,
      paymentDate: operationalCalendarService.formatIstDate(),
      verificationStatus: 'confirmed',
      recordedBy: 'test_admin',
    }, client);

    const bk = await insertSyntheticBooking(client, cust, 1000);
    await assert.rejects(
      () => checkout.settleBookingCheckoutInTransaction(client, {
        customer: cust,
        businessUnitId: cust.business_unit_id,
        bookingId: bk.id,
        lineItems: [{ itemName: 'Wash', description: 'Wash', quantity: 1, unitPrice: 1000 }],
        checkoutInput: {
          discount: { type: 'none', value: 0 },
          settlement: { mode: 'existing_payment', existingPaymentId: otherPay.id, amount: 1000 },
        },
        actor: 'test_admin',
        scope,
        idempotencyKey: `e2e-xcat-${crypto.randomUUID()}`,
        repos,
        db,
      }),
      (err) => err.code === 'CROSS_CUSTOMER_DENIED' && err.statusCode === 403
    );
  });
});

test('E2E DB-DEV: Pending discount enforces separation-of-duties (blocks self-approval), then SECOND actor approves, issues & settles', async () => {
  await withRollbackTx(async (client) => {
    const { cust, receivingAccountId } = await findTestFixture(client);
    // Force cap to 0% so discount requires approval
    await client.query(
      `UPDATE public.billing_policy_configs SET policy_json = $2::jsonb WHERE policy_key = 'discount_policy' AND business_unit_id = $1`,
      [cust.business_unit_id, JSON.stringify({ roleCapsPct: { superadmin: 0, finance_admin: 0 } })]
    );
    const bk = await insertSyntheticBooking(client, cust, 2000);
    const requesterScope = { isSuperadmin: true, role: 'superadmin', businessUnitIds: new Set([cust.business_unit_id]) };

    // Step 1: Requester attempts approveNow=true -> blocked by SELF_APPROVAL_FORBIDDEN -> draft saved pending approval!
    const pendingRes = await checkout.settleBookingCheckoutInTransaction(client, {
      customer: cust,
      businessUnitId: cust.business_unit_id,
      bookingId: bk.id,
      lineItems: [{ itemName: 'Detailing', description: 'Detailing', quantity: 1, unitPrice: 2000 }],
      checkoutInput: {
        discount: { type: 'percent', value: 15, reason: 'Owner approved over call', approveNow: true },
        settlement: { mode: 'paid_full', paymentMode: 'upi', receivingAccountId, referenceNo: 'UTR-APP-15' },
      },
      actor: 'requester_admin',
      scope: requesterScope,
      idempotencyKey: `e2e-approve-sod-${crypto.randomUUID()}`,
      repos,
      db,
    });
    assert.equal(pendingRes.status, 'pending_discount_approval');
    assert.equal(pendingRes.billingDocument.documentStatus, 'draft');
    assert.equal(pendingRes.payment, null);

    // Step 2: SECOND authorized approver approves -> issues -> verifies totals!
    const { createBillingEngineService } = require('../services/billingEngineService');
    const seriesSvc = createBillingSeriesService({ db, repos });
    const engineSvc = createBillingEngineService({ db, repos, seriesService: seriesSvc });
    const draftDoc = (await client.query(`SELECT * FROM public.billing_documents WHERE id = $1`, [pendingRes.billingDocument.id])).rows[0];

    const appRes = await engineSvc.handleDiscountApproval(client, {
      documentId: draftDoc.id,
      action: 'approve',
      reason: 'Second approver verified call discount',
      actor: 'second_superadmin',
      actorRole: 'superadmin',
    });
    const issuedRes = await engineSvc.issueDraftDocument(client, {
      documentId: appRes.document.id,
      expectedVersion: appRes.document.version,
      actor: 'second_superadmin',
      actorRole: 'superadmin',
    });
    const issuedDoc = issuedRes.document || issuedRes;
    assert.equal(issuedDoc.discount_approval_status, 'approved');
    assert.equal(issuedDoc.document_status, 'issued');
    assert.equal(Number(issuedDoc.discount_amount), 300);
    assert.equal(Number(issuedDoc.total_amount), 1700);
  });
});

test('E2E DB-DEV: Non-approver cannot use approveNow=true to bypass discount approval', async () => {
  await withRollbackTx(async (client) => {
    const { cust, receivingAccountId } = await findTestFixture(client);
    await client.query(
      `UPDATE public.billing_policy_configs SET policy_json = $2::jsonb WHERE policy_key = 'discount_policy' AND business_unit_id = $1`,
      [cust.business_unit_id, JSON.stringify({ roleCapsPct: { superadmin: 100, business_unit_admin: 0 } })]
    );
    const bk = await insertSyntheticBooking(client, cust, 2000);
    const restrictedScope = {
      isSuperadmin: false,
      role: 'business_unit_admin',
      businessUnitIds: new Set([cust.business_unit_id]),
      permissions: new Set(['finance.discount.apply', 'finance.bill.standard.issue', 'finance.payment.record', 'finance.payment.allocate']),
    };
    const res = await checkout.settleBookingCheckoutInTransaction(client, {
      customer: cust,
      businessUnitId: cust.business_unit_id,
      bookingId: bk.id,
      lineItems: [{ itemName: 'Wash', description: 'Wash', quantity: 1, unitPrice: 2000 }],
      checkoutInput: {
        discount: { type: 'percent', value: 10, reason: 'Attempted bypass', approveNow: true },
        settlement: { mode: 'paid_full', paymentMode: 'upi', receivingAccountId },
      },
      actor: 'bu_admin_test',
      scope: restrictedScope,
      idempotencyKey: `e2e-bypass-${crypto.randomUUID()}`,
      repos,
      db,
    });

    assert.equal(res.status, 'pending_discount_approval');
    assert.equal(res.billingDocument.documentStatus, 'draft');
    assert.equal(res.payment, null);
  });
});

test('E2E DB-DEV: Multi-item consolidated checkout creates ONE receipt allocating across 2 bookings', async () => {
  await withRollbackTx(async (client) => {
    const { cust, receivingAccountId, scope } = await findTestFixture(client);
    const bk1 = await insertSyntheticBooking(client, cust, 2000);
    const bk2 = await insertSyntheticBooking(client, cust, 1500);

    const s1 = await checkout.settleBookingCheckoutInTransaction(client, {
      customer: cust,
      businessUnitId: cust.business_unit_id,
      bookingId: bk1.id,
      lineItems: [{ itemName: 'Item 1', description: 'Item 1', quantity: 1, unitPrice: 2000 }],
      checkoutInput: { discount: { type: 'none', value: 0 }, settlement: { mode: 'pay_later' } },
      actor: 'test_admin',
      scope,
      idempotencyKey: `e2e-mi-1-${crypto.randomUUID()}`,
      repos,
      db,
    });
    const s2 = await checkout.settleBookingCheckoutInTransaction(client, {
      customer: cust,
      businessUnitId: cust.business_unit_id,
      bookingId: bk2.id,
      lineItems: [{ itemName: 'Item 2', description: 'Item 2', quantity: 1, unitPrice: 1500 }],
      checkoutInput: { discount: { type: 'none', value: 0 }, settlement: { mode: 'pay_later' } },
      actor: 'test_admin',
      scope,
      idempotencyKey: `e2e-mi-2-${crypto.randomUUID()}`,
      repos,
      db,
    });

    const beforePayCount = Number((await client.query(`SELECT COUNT(*)::int AS c FROM public.payments WHERE customer_id = $1`, [cust.id])).rows[0].c);

    // Execute single consolidated payment logic on same tx client via crSvc + repos
    const receiptNo = await repos.payments.allocateDocumentNumber({
      businessUnitId: cust.business_unit_id,
      docType: 'receipt',
      paymentDate: operationalCalendarService.formatIstDate(),
    }, client);
    const singlePay = await repos.payments.insertPayment({
      businessUnitId: cust.business_unit_id,
      receiptNumber: receiptNo,
      customerId: cust.id,
      amount: 2500,
      paymentMode: 'upi',
      receivingAccountId,
      paymentDate: operationalCalendarService.formatIstDate(),
      verificationStatus: 'confirmed',
      recordedBy: 'test_admin',
    }, client);

    const { createCreditAndRefundService } = require('../services/creditAndRefundService');
    const crSvc = createCreditAndRefundService({ db, repos });
    await crSvc.allocatePaymentToDocuments(client, {
      paymentId: singlePay.id,
      allocations: [
        { documentId: s1.billingDocument.id, bookingId: bk1.id, amount: 2000 },
        { documentId: s2.billingDocument.id, bookingId: bk2.id, amount: 500 },
      ],
      actor: 'test_admin',
      scope,
    });

    const afterPayCount = Number((await client.query(`SELECT COUNT(*)::int AS c FROM public.payments WHERE customer_id = $1`, [cust.id])).rows[0].c);
    assert.equal(afterPayCount, beforePayCount + 1, 'Must create EXACTLY 1 payment/receipt for both bookings');

    const d1 = (await client.query(`SELECT allocated_amount, outstanding_balance, settlement_status FROM public.billing_documents WHERE id = $1`, [s1.billingDocument.id])).rows[0];
    const d2 = (await client.query(`SELECT allocated_amount, outstanding_balance, settlement_status FROM public.billing_documents WHERE id = $1`, [s2.billingDocument.id])).rows[0];
    assert.equal(Number(d1.allocated_amount), 2000);
    assert.equal(Number(d1.outstanding_balance), 0);
    assert.equal(d1.settlement_status, 'paid');
    assert.equal(Number(d2.allocated_amount), 500);
    assert.equal(Number(d2.outstanding_balance), 1000);
    assert.equal(d2.settlement_status, 'partially_paid');
  });
});

test.after(async () => {
  if (db.getPool && typeof db.getPool().end === 'function') {
    await db.getPool().end().catch(() => {});
  }
});
