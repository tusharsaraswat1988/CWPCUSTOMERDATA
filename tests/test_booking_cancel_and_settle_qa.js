'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const bookingService = require('../services/bookingService');

console.log('Running Booking Cancel & Settle QA Suite...');

// 1. Pro-rata unit tests
{
  const res = bookingService.computeProRataSettlement({
    totalAmount: 900,
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    daysServed: 3
  });
  assert.strictEqual(res.totalDays, 30, 'Expected 30 inclusive days in Nov');
  assert.strictEqual(res.perDayRate, 30, 'Expected 30/day rate');
  assert.strictEqual(res.suggestedAmount, 90, 'Expected ₹90 for 3 days served');
}

{
  const res = bookingService.computeProRataSettlement({
    totalAmount: 1500,
    daysServed: 0
  });
  assert.strictEqual(res.totalDays, 30);
  assert.strictEqual(res.suggestedAmount, 0);
}

{
  const res = bookingService.computeProRataSettlement({
    totalAmount: 500,
    startDate: '2026-11-01',
    endDate: '2026-11-10',
    daysServed: 15
  });
  assert.strictEqual(res.totalDays, 10);
  assert.strictEqual(res.suggestedAmount, 500, 'Suggested amount must cap at totalAmount');
}

// 2. Service exports check
assert.strictEqual(typeof bookingService.getBookingCancellationPreview, 'function');
assert.strictEqual(typeof bookingService.cancelAndSettleCentralBooking, 'function');

// 3. Server wiring check
const serverSrc = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
assert(serverSrc.includes("'getBookingCancellationPreview'"), 'server.js must allowlist getBookingCancellationPreview');
assert(serverSrc.includes("'cancelAndSettleBooking'"), 'server.js must allowlist cancelAndSettleBooking');
assert(serverSrc.includes('bookingService.cancelAndSettleCentralBooking('), 'server.js must invoke cancelAndSettleCentralBooking');

// 4. Admin V2 UI & cache-busting contract check
const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-v2', 'index.html'), 'utf8');
assert(indexHtml.includes('id="v2ModalCancelBooking"'), 'v2ModalCancelBooking must exist in admin-v2/index.html');
assert(indexHtml.includes('id="v2BkCancelReasonChips"'), 'v2BkCancelReasonChips must exist');
assert(indexHtml.includes('id="v2BkCancelSettleOptions"'), 'v2BkCancelSettleOptions must exist');
assert(indexHtml.includes('id="v2BkCancelSettledAmount"'), 'v2BkCancelSettledAmount must exist');
assert(indexHtml.includes('v2-bookings.css?v=2.2.8'), 'v2-bookings.css cache-buster must be bumped to 2.2.8');
assert(indexHtml.includes('v2-bookings.js?v=2.3.3'), 'v2-bookings.js cache-buster must be bumped to 2.3.3');
assert(indexHtml.includes('v2-customers.js?v=2.5.17'), 'v2-customers.js cache-buster must be bumped to 2.5.17');

console.log('All Booking Cancel & Settle QA checks passed!');
