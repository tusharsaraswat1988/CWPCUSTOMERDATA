/**
 * DB-DEV Integration Test: Universal Booking Checkout & Financial Settlement
 *
 * Strictly verifies DB host is ep-weathered-frost-bi6gwflo before running any query.
 * Runs non-destructively (read-only context + rolled-back transaction assertions).
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

// Load .env cleanly if DATABASE_URL not already set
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
assert.ok(
  dbHost.includes('ep-weathered-frost-bi6gwflo'),
  `Refusing to run test against non-DB-DEV host: ${dbHost}`
);

const db = require('../db');
const checkout = require('../services/bookingCheckoutService');

test('DB-DEV getCheckoutContext returns live receiving accounts and policy without errors', async () => {
  const cRes = await db.query(
    `SELECT id, business_unit_id FROM public.customers WHERE deleted_at IS NULL AND business_unit_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`
  );
  const cust = cRes.rows[0];
  assert.ok(cust, 'Expected at least one customer with business_unit_id in DB-DEV');

  const ctx = await checkout.getCheckoutContext({
    customerId: cust.id,
    businessUnitId: cust.business_unit_id,
    scope: { isSuperadmin: true, role: 'superadmin', businessUnitIds: new Set([cust.business_unit_id]) },
    db,
  });

  assert.equal(ctx.businessUnitId, cust.business_unit_id);
  assert.equal(typeof ctx.permissions.canApplyDiscount, 'boolean');
  assert.equal(typeof ctx.permissions.canRecordPayment, 'boolean');
  assert.equal(typeof ctx.permissions.canAllocatePayment, 'boolean');
  assert.ok(Array.isArray(ctx.receivingAccounts));
  assert.ok(Array.isArray(ctx.unallocatedPayments));
  assert.ok(Array.isArray(ctx.customerCredits));
  assert.equal(ctx.billingPolicy.statutoryAutoIssueEnabled, false);
});

test('DB-DEV settleBookingCheckoutInTransaction enforces RBAC & rejects unauthorized discount', async () => {
  const cRes = await db.query(
    `SELECT * FROM public.customers WHERE deleted_at IS NULL AND business_unit_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`
  );
  const cust = cRes.rows[0];
  assert.ok(cust);

  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    await assert.rejects(
      () => checkout.settleBookingCheckoutInTransaction(client, {
        customer: cust,
        businessUnitId: cust.business_unit_id,
        lineItems: [{ itemName: 'Test Wash', description: 'Test Wash', quantity: 1, unitPrice: 1000 }],
        checkoutInput: {
          discount: { type: 'percent', value: 10, reason: 'Unauthorized test' },
          settlement: { mode: 'pay_later' },
        },
        actor: 'test_supervisor',
        scope: {
          isSuperadmin: false,
          role: 'supervisor',
          businessUnitIds: new Set([cust.business_unit_id]),
          permissions: new Set(['ops.bookings.manage']),
        },
        db,
      }),
      (err) => err.code === 'DISCOUNT_FORBIDDEN' && err.statusCode === 403
    );
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});

test('DB-DEV settleBookingCheckoutInTransaction enforces RBAC & rejects unauthorized payment recording', async () => {
  const cRes = await db.query(
    `SELECT * FROM public.customers WHERE deleted_at IS NULL AND business_unit_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`
  );
  const cust = cRes.rows[0];
  assert.ok(cust);

  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    await assert.rejects(
      () => checkout.settleBookingCheckoutInTransaction(client, {
        customer: cust,
        businessUnitId: cust.business_unit_id,
        lineItems: [{ itemName: 'Test Wash', description: 'Test Wash', quantity: 1, unitPrice: 1000 }],
        checkoutInput: {
          discount: { type: 'none', value: 0 },
          settlement: { mode: 'paid_full', paymentMode: 'upi' },
        },
        actor: 'test_bu_admin',
        scope: {
          isSuperadmin: false,
          role: 'business_unit_admin',
          businessUnitIds: new Set([cust.business_unit_id]),
          permissions: new Set(['ops.bookings.manage']),
        },
        db,
      }),
      (err) => err.code === 'PAYMENT_RECORD_FORBIDDEN' && err.statusCode === 403
    );
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});

test('DB-DEV settleBookingCheckoutInTransaction rejects fixed discount exceeding subtotal', async () => {
  const cRes = await db.query(
    `SELECT * FROM public.customers WHERE deleted_at IS NULL AND business_unit_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`
  );
  const cust = cRes.rows[0];
  assert.ok(cust);

  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    await assert.rejects(
      () => checkout.settleBookingCheckoutInTransaction(client, {
        customer: cust,
        businessUnitId: cust.business_unit_id,
        lineItems: [{ itemName: 'Test Wash', description: 'Test Wash', quantity: 1, unitPrice: 500 }],
        checkoutInput: {
          discount: { type: 'fixed', value: 800, reason: 'Over discount' },
          settlement: { mode: 'pay_later' },
        },
        actor: 'admin',
        scope: { isSuperadmin: true, role: 'superadmin', businessUnitIds: new Set([cust.business_unit_id]) },
        db,
      }),
      (err) => err.code === 'DISCOUNT_EXCEEDS_SUBTOTAL' && err.statusCode === 400
    );
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
});

test.after(async () => {
  if (db.getPool && typeof db.getPool().end === 'function') {
    await db.getPool().end().catch(() => {});
  }
});
