/**
 * Automated Unit & Validation Tests: Universal Booking Checkout Service
 *
 * Tests server-authoritative pricing, discount validation, settlement normalization,
 * GST-inclusive/exclusive math, paise rounding, zero-value handling, and idempotency key derivation.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const checkout = require('../services/bookingCheckoutService');

test('normalizeCheckoutInput returns null for missing/non-object input', () => {
  assert.equal(checkout.normalizeCheckoutInput(null), null);
  assert.equal(checkout.normalizeCheckoutInput(undefined), null);
  assert.equal(checkout.normalizeCheckoutInput('invalid'), null);
});

test('normalizeCheckoutInput defaults to no discount and pay_later', () => {
  const res = checkout.normalizeCheckoutInput({});
  assert.equal(res.discount.type, 'none');
  assert.equal(res.discount.value, 0);
  assert.equal(res.settlement.mode, 'pay_later');
  assert.equal(res.billing.docType, 'standard_service_bill');
});

test('normalizeCheckoutInput rejects negative discount', () => {
  assert.throws(
    () => checkout.normalizeCheckoutInput({ discount: { type: 'fixed', value: -50, reason: 'test' } }),
    (err) => err.code === 'INVALID_DISCOUNT_VALUE' && err.statusCode === 400
  );
});

test('normalizeCheckoutInput rejects percentage discount above 100%', () => {
  assert.throws(
    () => checkout.normalizeCheckoutInput({ discount: { type: 'percent', value: 120, reason: 'test' } }),
    (err) => err.code === 'DISCOUNT_EXCEEDS_LIMIT' && err.statusCode === 400
  );
});

test('normalizeCheckoutInput requires audit reason when manual discount > 0', () => {
  assert.throws(
    () => checkout.normalizeCheckoutInput({ discount: { type: 'percent', value: 10, reason: '   ' } }),
    (err) => err.code === 'DISCOUNT_REASON_REQUIRED' && err.statusCode === 400
  );
});

test('normalizeCheckoutInput rejects partial settlement without positive amount', () => {
  assert.throws(
    () => checkout.normalizeCheckoutInput({ settlement: { mode: 'partial' } }),
    (err) => err.code === 'PAYMENT_AMOUNT_REQUIRED'
  );
  assert.throws(
    () => checkout.normalizeCheckoutInput({ settlement: { mode: 'partial', amount: -100 } }),
    (err) => err.code === 'INVALID_PAYMENT_AMOUNT'
  );
});

test('normalizeCheckoutInput rejects existing_payment mode without valid UUID', () => {
  assert.throws(
    () => checkout.normalizeCheckoutInput({ settlement: { mode: 'existing_payment', existingPaymentId: 'not-a-uuid' } }),
    (err) => err.code === 'EXISTING_PAYMENT_REQUIRED'
  );
});

test('normalizeCheckoutInput rejects customer_credit mode without valid UUID', () => {
  assert.throws(
    () => checkout.normalizeCheckoutInput({ settlement: { mode: 'customer_credit', creditBalanceId: 'bad' } }),
    (err) => err.code === 'CREDIT_BALANCE_REQUIRED'
  );
});

test('normalizeCheckoutInput ignores untrusted client-supplied finalAmount, paidAmount, paymentStatus', () => {
  const res = checkout.normalizeCheckoutInput({
    finalAmount: 1,
    paidAmount: 99999,
    outstandingAmount: 0,
    paymentStatus: 'paid',
    discount: { type: 'none', value: 0 },
    settlement: { mode: 'pay_later' },
  });
  assert.equal(res.finalAmount, undefined);
  assert.equal(res.paidAmount, undefined);
  assert.equal(res.paymentStatus, undefined);
  assert.equal(res.settlement.mode, 'pay_later');
});

test('computeCheckoutPricing calculates 10% discount on ₹2,500 accurately', () => {
  const totals = checkout.computeCheckoutPricing({
    baseAmount: 2500,
    addonsTotal: 0,
    description: 'Car Wash Package',
    discount: { type: 'percent', value: 10 },
    docType: 'standard_service_bill',
  });
  assert.equal(totals.subtotal, 2500);
  assert.equal(totals.discountAmount, 250);
  assert.equal(totals.totalAmount, 2250);
  assert.equal(totals.cgstAmount, 0);
  assert.equal(totals.sgstAmount, 0);
});

test('computeCheckoutPricing calculates fixed discount and rejects discount > subtotal', () => {
  const ok = checkout.computeCheckoutPricing({
    baseAmount: 2500,
    discount: { type: 'fixed', value: 250 },
    docType: 'standard_service_bill',
  });
  assert.equal(ok.subtotal, 2500);
  assert.equal(ok.discountAmount, 250);
  assert.equal(ok.totalAmount, 2250);

  assert.throws(
    () => checkout.computeCheckoutPricing({
      baseAmount: 2500,
      discount: { type: 'fixed', value: 3000 },
      docType: 'standard_service_bill',
    }),
    (err) => err.code === 'DISCOUNT_EXCEEDS_SUBTOTAL'
  );
});

test('computeCheckoutPricing handles 100% authorized discount as zero-value', () => {
  const totals = checkout.computeCheckoutPricing({
    baseAmount: 1500,
    discount: { type: 'percent', value: 100 },
    docType: 'standard_service_bill',
  });
  assert.equal(totals.subtotal, 1500);
  assert.equal(totals.discountAmount, 1500);
  assert.equal(totals.totalAmount, 0);
});

test('computeCheckoutPricing supports GST-exclusive and GST-inclusive tax_invoice', () => {
  const excl = checkout.computeCheckoutPricing({
    baseAmount: 1000,
    discount: { type: 'fixed', value: 0 },
    docType: 'tax_invoice',
    taxPolicy: { taxEnabled: true, ratePct: 18, taxMode: 'exclusive' },
    sellerStateCode: '09',
    placeOfSupplyStateCode: '09',
  });
  assert.equal(excl.taxableValue, 1000);
  assert.equal(excl.cgstAmount, 90);
  assert.equal(excl.sgstAmount, 90);
  assert.equal(excl.igstAmount, 0);
  assert.equal(excl.totalAmount, 1180);

  const incl = checkout.computeCheckoutPricing({
    baseAmount: 1180,
    discount: { type: 'fixed', value: 0 },
    docType: 'tax_invoice',
    taxPolicy: { taxEnabled: true, ratePct: 18, taxMode: 'inclusive' },
    sellerStateCode: '09',
    placeOfSupplyStateCode: '09',
  });
  assert.equal(incl.taxableValue, 1000);
  assert.equal(incl.cgstAmount, 90);
  assert.equal(incl.sgstAmount, 90);
  assert.equal(incl.totalAmount, 1180);
});

test('uuidv5FromString is deterministic and RFC-4122 UUID formatted', () => {
  const a = checkout.uuidv5FromString('cwp:checkout-pay:bk-123');
  const b = checkout.uuidv5FromString('cwp:checkout-pay:bk-123');
  const c = checkout.uuidv5FromString('cwp:checkout-pay:bk-124');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
});
