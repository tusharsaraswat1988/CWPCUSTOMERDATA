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

// 3. Canonical /api/v1/bookings wiring check (legacy server.js POST /api action switches are retired)
const bookingsRouterSrc = fs.readFileSync(path.join(__dirname, '..', 'routes', 'v1', 'bookingsRouter.js'), 'utf8');
assert(bookingsRouterSrc.includes('cancellation-preview'), 'bookingsRouter.js must expose GET /:id/cancellation-preview');
assert(bookingsRouterSrc.includes('cancel-and-settle'), 'bookingsRouter.js must expose POST /:id/cancel-and-settle');
assert(bookingsRouterSrc.includes('bookingService.getBookingCancellationPreview('), 'bookingsRouter.js must invoke getBookingCancellationPreview');
assert(bookingsRouterSrc.includes('bookingService.cancelAndSettleCentralBooking('), 'bookingsRouter.js must invoke cancelAndSettleCentralBooking');

// 4. Date normalization & pg Date object regression tests (prevents "Mon Nov 30" Postgres date errors)
assert.strictEqual(typeof bookingService.toYmdDate, 'function');
assert.strictEqual(bookingService.toYmdDate(new Date(2026, 10, 30)), '2026-11-30');
assert.strictEqual(bookingService.toYmdDate('2026-11-30'), '2026-11-30');
assert.strictEqual(bookingService.toYmdDate('2026-11-30T00:00:00Z'), '2026-11-30');
assert.strictEqual(bookingService.toYmdDate('Mon Nov 30 2026 00:00:00 GMT+0530'), '2026-11-30');
assert.strictEqual(bookingService.toYmdDate(null), null);

{
  // pg returns DATE columns as local-midnight Date objects; must not fall back to totalCount=2
  const res = bookingService.computeProRataSettlement({
    totalAmount: 1900,
    startDate: new Date(2026, 10, 30),
    endDate: new Date(2026, 11, 29),
    totalCount: 2,
    daysServed: 10
  });
  assert.strictEqual(res.totalDays, 30, 'Expected 30 inclusive days when startDate/endDate are Date objects');
}

// 5. React Admin cancellation UI contract check (legacy public/admin-v2 is retired)
const bookingsPageSrc = fs.readFileSync(path.join(__dirname, '..', 'admin-react', 'src', 'modules', 'BookingsPage.jsx'), 'utf8');
assert(/cancellation-preview|cancel-and-settle/i.test(bookingsPageSrc), 'BookingsPage.jsx must wire canonical cancel/settlement endpoints');
assert(/Cancel.*Booking|Cancel & Settle/i.test(bookingsPageSrc), 'BookingsPage.jsx must provide Cancel Booking UI');

// 6. cancelAndSettleCentralBooking must pass valid YYYY-MM-DD endDate when existing.start_date is a pg Date
(async () => {
  const db = require('../db/index');
  const repos = require('../db/repositories/index');
  const origIsConfigured = db.isConfigured;
  const origWithTx = db.withTransaction;
  const origFindForUpdate = repos.bookings.findByIdForUpdate;
  const origUpdateBooking = repos.bookings.updateBooking;
  let capturedUpdate = null;

  try {
    db.isConfigured = () => true;
    const capturedQueries = [];
    db.withTransaction = async (fn) => fn({
      query: async (sql, params) => {
        const s = String(sql || '');
        capturedQueries.push({ sql: s, params });
        if (/to_regclass/i.test(s)) {
          return { rows: [{ ready: true }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }
    });
    repos.bookings.findByIdForUpdate = async () => ({
      id: 'bk-test-mon-nov-30',
      customer_id: 'cust-1',
      vehicle_id: 'veh-1',
      status: 'active',
      total_amount: 1900,
      payment_status: 'unpaid',
      start_date: new Date(2026, 10, 30),
      end_date: new Date(2026, 11, 29),
      notes: ''
    });
    repos.bookings.updateBooking = async (_id, patch) => {
      capturedUpdate = patch;
      return { id: 'bk-test-mon-nov-30', ...patch };
    };

    const out = await bookingService.cancelAndSettleCentralBooking({
      bookingId: 'bk-test-mon-nov-30',
      reason: 'Customer asked to stop',
      settlementMode: 'waive',
      settledAmount: 0,
      effectiveEndDate: '2026-12-15'
    }, 'admin');

    assert.strictEqual(out.success, true);
    assert(capturedUpdate, 'updateBooking must be called');
    assert.strictEqual(capturedUpdate.endDate, '2026-12-15', 'endDate must be YYYY-MM-DD, not "Mon Nov 30"');
    assert(/^\d{4}-\d{2}-\d{2}$/.test(capturedUpdate.endDate), 'endDate must match YYYY-MM-DD');

    // Also verify clamping when effectiveEndDate < start_date (e.g. cancelling before start_date)
    await bookingService.cancelAndSettleCentralBooking({
      bookingId: 'bk-test-mon-nov-30',
      reason: 'Cancelled before start',
      settlementMode: 'waive',
      settledAmount: 0,
      effectiveEndDate: '2026-11-15'
    }, 'admin');
    assert.strictEqual(capturedUpdate.endDate, '2026-11-30', 'endDate must clamp to YYYY-MM-DD start_date');

    // 7. Regression check: cancellation voids open draft billing_documents, cancels booking_consumables,
    //    and never references non-existent subscriptions.vehicle_id column
    const voidDraftQueries = capturedQueries.filter((q) => /UPDATE\s+public\.billing_documents/i.test(q.sql) && /void_draft/i.test(q.sql));
    assert(voidDraftQueries.length >= 1, 'Expected UPDATE public.billing_documents setting void_draft on cancellation');
    const consumableQueries = capturedQueries.filter((q) => /UPDATE\s+public\.booking_consumables/i.test(q.sql));
    assert(consumableQueries.length >= 1, 'Expected UPDATE public.booking_consumables on cancellation');
    const badSubQueries = capturedQueries.filter((q) => /UPDATE\s+public\.subscriptions/i.test(q.sql) && /WHERE[\s\S]*\bAND\s+vehicle_id\s*=/i.test(q.sql));
    assert.strictEqual(badSubQueries.length, 0, 'Must never reference non-existent subscriptions.vehicle_id column');

    console.log('All Booking Cancel & Settle QA checks passed!');
  } finally {
    db.isConfigured = origIsConfigured;
    db.withTransaction = origWithTx;
    repos.bookings.findByIdForUpdate = origFindForUpdate;
    repos.bookings.updateBooking = origUpdateBooking;
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
