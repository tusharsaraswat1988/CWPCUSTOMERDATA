/**
 * Phase 1A — Operational Financial Subledger Automated Verification Suite
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

// Load .env for DB integration verification
const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx > 0 && !line.trim().startsWith('#')) {
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

const crypto = require('crypto');
const db = require('../db/index');
const repos = require('../db/repositories/index');
const paymentService = require('../services/paymentService');

async function run() {
  console.log('===============================================================');
  console.log('🚀 RUNNING PHASE 1A FINANCIAL FOUNDATION TEST SUITE');
  console.log('===============================================================');

  let passed = 0;
  function pass(msg) {
    passed++;
    console.log(`✅ PASS: ${msg}`);
  }

  // 1. Repository & Service Exports
  assert.strictEqual(typeof repos.payments.listBusinessUnits, 'function');
  assert.strictEqual(typeof repos.payments.listReceivingAccounts, 'function');
  assert.strictEqual(typeof paymentService.recordPayment, 'function');
  assert.strictEqual(typeof paymentService.verifyStaffPayment, 'function');
  assert.strictEqual(typeof paymentService.allocatePayment, 'function');
  assert.strictEqual(typeof paymentService.reverseAllocation, 'function');
  assert.strictEqual(typeof paymentService.correctOrReversePayment, 'function');
  pass('1.1 Phase 1A repository and service exports verified');

  // 2. Historical Data Integrity (Zero Synthetic Payments)
  const payCountRes = await db.query("SELECT COUNT(*)::int AS cnt FROM public.payments WHERE notes LIKE '%Legacy%'");
  assert.strictEqual(payCountRes.rows[0].cnt, 0, 'No synthetic legacy payments may exist');
  const legBookingsRes = await db.query(
    "SELECT COUNT(*)::int AS cnt FROM public.bookings WHERE payment_status = 'paid' AND historical_classification = 'legacy_unverified'"
  );
  assert.strictEqual(legBookingsRes.rows[0].cnt, 0, 'Legacy paid bookings must not retain payment_status=paid');
  pass('1.2 Historical classification verified (zero synthetic payments fabricated)');

  // 3. Business Units & Receiving Accounts Seeded
  const bus = await repos.payments.listBusinessUnits();
  assert(bus.length >= 1, 'At least one business unit seeded');
  const vns = bus.find(b => b.code === 'VNS-HQ') || bus[0];
  const accts = await repos.payments.listReceivingAccounts({ businessUnitId: vns.id });
  assert(accts.length >= 3, 'Default receiving accounts (Cash, Bank, UPI) seeded');
  const cashAcct = accts.find(a => a.account_type === 'cash') || accts[0];
  const upiAcct = accts.find(a => a.account_type === 'upi') || accts[1];
  pass('1.3 Business units & receiving accounts verified');

  // 4. Pick or create a test customer & booking for transactional lifecycle test (cleaned up or isolated)
  const custRes = await db.query("SELECT id FROM public.customers WHERE is_lead = FALSE AND deleted_at IS NULL LIMIT 1");
  assert(custRes.rows[0], 'Need at least one customer in dev DB for Phase 1A integration test');
  const custId = custRes.rows[0].id;

  const bkRes = await db.query(
    "SELECT id, total_amount FROM public.bookings WHERE customer_id = $1 AND status = 'active' LIMIT 1",
    [custId]
  );

  // 5. Unallocated Payment -> Customer Credit
  const recRes = await paymentService.recordPayment({
    customerId: custId,
    businessUnitId: vns.id,
    receivingAccountId: cashAcct.id,
    paymentMode: 'cash',
    paymentDate: '2026-12-15',
    amount: 500,
    referenceNo: 'TEST-1A-UNALLOC',
    notes: 'Automated Phase 1A test'
  }, 'test_runner');
  assert.strictEqual(recRes.success, true);
  assert.strictEqual(Number(recRes.payment.amount), 500);
  assert.strictEqual(Number(recRes.payment.unallocated_credit_amount), 500);
  assert.strictEqual(recRes.payment.verification_status, 'confirmed');
  pass('1.4 Unallocated payment recorded cleanly as customer credit (₹500)');

  // 6. Immutability Trigger Verification (DELETE & amount UPDATE blocked)
  let deleteBlocked = false;
  try {
    await db.query('DELETE FROM public.payments WHERE id = $1', [recRes.payment.id]);
  } catch (e) {
    deleteBlocked = /immutable/i.test(e.message);
  }
  assert.strictEqual(deleteBlocked, true, 'DELETE on payments must be blocked by DB trigger');

  let updateBlocked = false;
  try {
    await db.query('UPDATE public.payments SET amount = 999 WHERE id = $1', [recRes.payment.id]);
  } catch (e) {
    updateBlocked = /immutable/i.test(e.message);
  }
  assert.strictEqual(updateBlocked, true, 'UPDATE amount on payments must be blocked by DB trigger');
  pass('1.5 DB immutability trigger blocks DELETE and original-fact UPDATE on payments');

  // 7. Account Reclassification (Effective-Facts Projection)
  if (upiAcct && upiAcct.id !== cashAcct.id) {
    const corrRes = await paymentService.correctOrReversePayment({
      paymentId: recRes.payment.id,
      eventType: 'account_reclassification',
      effectiveReceivingAccountId: upiAcct.id,
      reason: 'QA test reclassification'
    }, 'test_runner');
    assert.strictEqual(corrRes.payment.original_receiving_account_id, cashAcct.id);
    assert.strictEqual(corrRes.payment.effective_receiving_account_id, upiAcct.id);
    pass('1.6 Effective-facts projection preserves original account while updating effective account');
  }

  // 8. Allocation -> Reversal -> False Confirmation Reversal
  if (bkRes.rows[0]) {
    const bId = bkRes.rows[0].id;
    const allocRes = await paymentService.allocatePayment({
      paymentId: recRes.payment.id,
      allocations: [{ bookingId: bId, amount: 200 }]
    }, 'test_runner');
    assert.strictEqual(Number(allocRes.payment.allocated_amount), 200);
    assert.strictEqual(Number(allocRes.payment.unallocated_credit_amount), 300);

    const revAllocRes = await paymentService.reverseAllocation({
      allocationId: allocRes.allocations[0].id,
      reason: 'QA test allocation reversal'
    }, 'test_runner');
    assert.strictEqual(Number(revAllocRes.payment.unallocated_credit_amount), 500);
    pass('1.7 Allocation and allocation reversal update unallocated credit & booking summary');
  }

  const revPayRes = await paymentService.correctOrReversePayment({
    paymentId: recRes.payment.id,
    eventType: 'false_confirmation_reversal',
    reason: 'QA cleanup reversal'
  }, 'test_runner');
  assert.strictEqual(revPayRes.payment.verification_status, 'reversed');
  assert.strictEqual(Number(revPayRes.payment.unallocated_credit_amount), 0);
  pass('1.8 False confirmation reversal transitions payment to reversed and zeroes credit');

  // 9. Staff Pending Verification -> Admin Confirm
  const staffPay = await paymentService.recordPayment({
    customerId: custId,
    businessUnitId: vns.id,
    receivingAccountId: cashAcct.id,
    paymentMode: 'cash',
    paymentDate: '2026-12-15',
    amount: 250,
    notes: 'QA staff pending test'
  }, 'STF001', { isStaffCollection: true });
  assert.strictEqual(staffPay.payment.verification_status, 'pending_verification');

  const verified = await paymentService.verifyStaffPayment({
    paymentId: staffPay.payment.id,
    action: 'confirm'
  }, 'test_admin');
  assert.strictEqual(verified.payment.verification_status, 'confirmed');
  await paymentService.correctOrReversePayment({
    paymentId: staffPay.payment.id,
    eventType: 'data_entry_reversal',
    reason: 'QA cleanup'
  }, 'test_admin');
  pass('1.9 Staff pending_verification -> Admin confirmed -> reversed lifecycle verified');

  // 10. Idempotency (recordPayment, allocatePayment, correctOrReversePayment)
  const idemPayKey = crypto.randomUUID();
  const idem1 = await paymentService.recordPayment({
    customerId: custId,
    businessUnitId: vns.id,
    receivingAccountId: cashAcct.id,
    paymentMode: 'upi',
    paymentDate: '2026-12-15',
    amount: 500,
    referenceNo: 'TEST-1A-UNALLOC',
    notes: 'QA idempotency test',
    idempotencyKey: idemPayKey
  }, 'qa_idem_actor');
  const idem2 = await paymentService.recordPayment({
    customerId: custId,
    businessUnitId: vns.id,
    receivingAccountId: cashAcct.id,
    paymentMode: 'upi',
    paymentDate: '2026-12-15',
    amount: 500,
    referenceNo: 'TEST-1A-UNALLOC',
    notes: 'QA idempotency test',
    idempotencyKey: idemPayKey
  }, 'qa_idem_actor');
  assert.strictEqual(idem2.idempotent, true);
  assert.strictEqual(idem1.payment.id, idem2.payment.id);

  // 11. Concurrency & Business-Unit Integrity
  if (bkRes.rows[0]) {
    const bId = bkRes.rows[0].id;
    const idemAllocKey = crypto.randomUUID();
    const a1 = await paymentService.allocatePayment({
      paymentId: idem1.payment.id,
      allocations: [{ bookingId: bId, amount: 100 }],
      idempotencyKey: idemAllocKey
    }, 'qa_idem_actor');
    const a2 = await paymentService.allocatePayment({
      paymentId: idem1.payment.id,
      allocations: [{ bookingId: bId, amount: 100 }],
      idempotencyKey: idemAllocKey
    }, 'qa_idem_actor');
    assert.strictEqual(a2.idempotent, true);
    assert.strictEqual(a1.allocations[0].id, a2.allocations[0].id);

    // Parallel race: remaining credit is ₹400; two concurrent ₹300 allocations -> 1 must fail
    const race = await Promise.allSettled([
      paymentService.allocatePayment({ paymentId: idem1.payment.id, allocations: [{ bookingId: bId, amount: 300 }] }, 'qa_race_1'),
      paymentService.allocatePayment({ paymentId: idem1.payment.id, allocations: [{ bookingId: bId, amount: 300 }] }, 'qa_race_2')
    ]);
    const fulfilled = race.filter(r => r.status === 'fulfilled');
    const rejected = race.filter(r => r.status === 'rejected');
    assert.strictEqual(fulfilled.length, 1, 'Exactly one concurrent allocation may succeed');
    assert.strictEqual(rejected.length, 1, 'Second concurrent allocation must be rejected');
    assert(/exceeds payment amount/i.test(rejected[0].reason.message));
    pass('1.10 Concurrency & allocation idempotency verified (parallel over-allocation blocked)');

    // Cross-BU access control check
    const fakeRestrictedAdmin = { id: crypto.randomUUID(), role: 'city_manager' };
    const denied = await repos.payments.checkAdminBusinessUnitAccess(fakeRestrictedAdmin, vns.id);
    assert.strictEqual(denied, false, 'Unmapped non-superadmin must be denied BU access');
    pass('1.11 Business-unit authorization guard verified');
  }

  const idemCorrKey = crypto.randomUUID();
  const c1 = await paymentService.correctOrReversePayment({
    paymentId: idem1.payment.id,
    eventType: 'false_confirmation_reversal',
    reason: 'QA cleanup & idempotency',
    idempotencyKey: idemCorrKey
  }, 'qa_idem_actor');
  const c2 = await paymentService.correctOrReversePayment({
    paymentId: idem1.payment.id,
    eventType: 'false_confirmation_reversal',
    reason: 'QA cleanup & idempotency',
    idempotencyKey: idemCorrKey
  }, 'qa_idem_actor');
  assert.strictEqual(c2.idempotent, true);
  pass('1.12 Correction/reversal idempotency verified');

  // 12. Audit Log Traceability Check
  const auditRes = await db.query(
    `SELECT action, changed_by, after_state->>'businessUnitId' AS bu_id
     FROM public.audit_logs
     WHERE entity_id = $1 ORDER BY created_at DESC`,
    [idem1.payment.id]
  );
  assert(auditRes.rows.length >= 2, 'Audit logs recorded for payment lifecycle');
  assert(auditRes.rows.every(r => r.changed_by && r.bu_id === vns.id), 'All audit entries include actor & businessUnitId');
  pass('1.13 Audit log traceability (actor + businessUnitId) verified');

  // 13. Static HTML/JS Cache-Buster & Syntax Check
  const indexHtml = fs.readFileSync(path.resolve(__dirname, '../public/admin-v2/index.html'), 'utf8');
  assert(indexHtml.includes('v2-payments.js?v=1.0.0'), 'index.html loads v2-payments.js');
  assert(indexHtml.includes('v2-payments.css?v=1.0.1'), 'index.html loads v2-payments.css?v=1.0.1');
  assert(/v2-shell\.js\?v=2\.1\.[89]/.test(indexHtml), 'index.html bumps v2-shell.js cache buster');
  pass('1.14 Admin V2 asset links & cache-busters verified');

  console.log(`\n===============================================================`);
  console.log(`PHASE 1A TEST SUMMARY: ${passed} passed, 0 failed`);
  console.log(`===============================================================`);
  await db.end?.().catch(() => null);
  process.exit(0);
}

run().catch(err => {
  console.error('❌ FAIL:', err);
  process.exit(1);
});
