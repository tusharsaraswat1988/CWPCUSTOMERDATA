'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const { initialManualPaymentStatus, normalizeRequestedAllocations, paymentVerificationDecision } = require('../services/manualPaymentPolicy');
const { handleFinanceRoute } = require('../routes/v1/financeRouter');
const { sendError } = require('../routes/v1/apiResponse');

async function main() {
  for (const mode of ['upi', 'bank_transfer', 'netbanking', 'online']) {
    assert.equal(initialManualPaymentStatus({ paymentMode: mode, confirmImmediately: true }), 'pending_verification');
  }
  assert.equal(initialManualPaymentStatus({ paymentMode: 'cash', confirmImmediately: true }), 'confirmed');
  assert.equal(initialManualPaymentStatus({ paymentMode: 'cash', collectedByStaffId: 'staff', confirmImmediately: true }), 'pending_verification');
  assert.equal(initialManualPaymentStatus({ paymentMode: 'cash' }), 'pending_verification');
  assert.equal(paymentVerificationDecision('confirm'), 'confirmed');
  assert.equal(paymentVerificationDecision('reject'), 'rejected');
  for (const value of [undefined, '', 'unexpected']) assert.throws(() => paymentVerificationDecision(value));
  assert.deepEqual(normalizeRequestedAllocations([{ documentId: 'inv', amount: 40 }, { bookingId: 'book', amount: 20 }], 60),
    [{ invoiceId: 'inv', amount: 40 }, { bookingId: 'book', amount: 20 }]);
  for (const items of [[{ bookingId: 'book', amount: 61 }], [{ amount: 1 }], [{ bookingId: 'book', amount: -1 }], [{ bookingId: 'book', amount: 0.001 }]]) {
    assert.throws(() => normalizeRequestedAllocations(items, 60));
  }
  const db = {
    isConfigured: () => true,
    withTransaction: fn => fn({ query: async (sql, params) => {
      if (sql.includes('FROM public.receiving_accounts')) return { rows: [{ id: 'account', business_unit_id: 'bu', account_type: 'bank', is_active: true }] };
      if (sql.includes('FROM public.bookings')) return { rows: [{ id: 'book', customer_id: 'customer', business_unit_id: 'bu', status: 'active' }] };
      if (sql.includes('INSERT INTO public.payments')) return { rows: [{
        id: 'payment', verification_status: params[9], requested_allocations: params[16] ? JSON.parse(params[16]) : null,
      }] };
      throw Error('Unexpected fixture query');
    } }),
  };
  const server = http.createServer((req, res) => {
    handleFinanceRoute({
      method: 'POST', subPath: '/payments', req, res, deps: { db },
      authContext: { actor: {}, scope: { isSuperadmin: true, role: 'superadmin', username: 'fixture' } },
    }).catch(err => sendError(res, err));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch('http://127.0.0.1:' + server.address().port, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId: 'customer', businessUnitId: 'bu', receivingAccountId: 'account',
        paymentMode: 'bank_transfer', amount: 60, confirmImmediately: true,
        allocations: [{ bookingId: 'book', amount: 40 }] }),
    });
    const result = await response.json();
    assert.equal(response.status, 201, JSON.stringify(result));
    assert.equal(result.data.payment.verification_status, 'pending_verification');
    assert.deepEqual(result.data.payment.requested_allocations, [{ bookingId: 'book', amount: 40 }]);
  } finally { await new Promise(resolve => server.close(resolve)); }
  console.log('Manual payment policy and recording fixture passed');
}
main().catch(err => { console.error(err); process.exitCode = 1; });
