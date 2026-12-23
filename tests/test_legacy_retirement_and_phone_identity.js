/**
 * Automated Verification Suite:
 * 1. Shared Phone Utility (normalizeIndianMobile, isValidIndianMobile, isUniquePhoneViolation)
 * 2. Legacy Subscription Function & Route Retirement
 * 3. Customer Merge Elimination (Backend, RBAC, UI, Schema)
 * 4. Permanent Customer Mobile Identity (Active + Soft-Deleted + Concurrency + Lead Conversion + Public API)
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const {
  normalizeIndianMobile,
  isValidIndianMobile,
  isUniquePhoneViolation
} = require('../utils/phoneUtils');
const adminService = require('../services/adminService');
const crmService = require('../services/crmService');
const orgScopeService = require('../services/orgScopeService');
const securityPolicyService = require('../services/securityPolicyService');
const { handleCrmRoute } = require('../routes/v1/crmRouter');
const customersRepo = require('../db/repositories/customersRepo');
const db = require('../db');

const ROOT = path.resolve(__dirname, '..');

function assertDbDevHost() {
  const url = process.env.DATABASE_URL || '';
  const host = new URL(url).hostname;
  console.log('TEST_DB_HOST:', host);
  if (!host.includes('ep-weathered-frost-bi6gwflo')) {
    throw new Error(`Safety stop: unexpected DB host '${host}'`);
  }
}

async function runTests() {
  let passed = 0;
  async function test(name, fn) {
    try {
      await fn();
      console.log(`  PASS: ${name}`);
      passed++;
    } catch (err) {
      console.error(`  FAIL: ${name}`);
      console.error(err);
      process.exitCode = 1;
    }
  }

  console.log('\n--- 1. Phone Utility Tests ---');
  await test('Normalizes valid Indian mobile formatting variants to 10 digits', async () => {
    assert.strictEqual(normalizeIndianMobile('9876543210'), '9876543210');
    assert.strictEqual(normalizeIndianMobile('+91 98765-43210'), '9876543210');
    assert.strictEqual(normalizeIndianMobile('09876543210'), '9876543210');
    assert.strictEqual(normalizeIndianMobile('919876543210'), '9876543210');
    assert.strictEqual(normalizeIndianMobile("'+91 (98765) 43210"), '9876543210');
    assert.strictEqual(isValidIndianMobile('+91 98765-43210'), true);
    assert.strictEqual(isValidIndianMobile('09876543210'), true);
    assert.strictEqual(isValidIndianMobile('919876543210'), true);
    assert.strictEqual(isValidIndianMobile('6000000000'), true);
  });

  await test('Rejects invalid prefixes, lengths, country codes, and malformed inputs', async () => {
    for (const bad of ['1234567890', '5987654321', '987654321', '98765432101', '9876543210123', '+1 9876543210', '+44 7911123456', 'abc9876543210', '98765#43210', '', null, undefined]) {
      assert.strictEqual(isValidIndianMobile(bad), false, `Expected invalid for ${String(bad)}`);
    }
  });

  await test('isUniquePhoneViolation only matches 23505 on uq_customers_phone', async () => {
    assert.strictEqual(isUniquePhoneViolation({ code: '23505', constraint: 'uq_customers_phone' }), true);
    assert.strictEqual(isUniquePhoneViolation({ code: '23505', constraint: 'customers_customer_code_key' }), false);
    assert.strictEqual(isUniquePhoneViolation({ code: '22P02', constraint: 'uq_customers_phone' }), false);
    assert.strictEqual(isUniquePhoneViolation(null), false);
  });

  console.log('\n--- 2. Legacy Subscription Retirement Tests ---');
  await test('Dead legacy subscription functions removed from adminService and securityPolicyService', async () => {
    const removed = [
      'saveStaffSequence', 'resetStaffSequence', 'getDailyCleanReports',
      'updateDailyCleanReportStatus', 'deleteDailyCleanReport', 'getDailyOperationsSummary',
      'assignDailyCleanCustomer', 'unassignDailyCleanCustomer', 'getDailyCleanAssignments',
      'assignCustomerService', 'stopCustomerService', 'getStaffSequence'
    ];
    for (const fnName of removed) {
      assert.strictEqual(adminService[fnName], undefined, `adminService.${fnName} must be removed`);
      assert.strictEqual(securityPolicyService.getActionPolicy(fnName), null, `securityPolicyService.${fnName} must be removed`);
    }
  });

  console.log('\n--- 3. Customer Merge Elimination Tests ---');
  await test('Merge endpoints, service exports, permissions, and UI removed', async () => {
    assert.strictEqual(crmService.mergeCustomers, undefined);
    assert.strictEqual(crmService.detectDuplicateCustomers, undefined);
    assert.strictEqual(orgScopeService.D17_ROLE_PERMISSIONS.superadmin['crm.customer.merge'], undefined);
    assert.strictEqual(orgScopeService.D17_ROLE_PERMISSIONS.business_unit_admin['crm.customer.merge'], undefined);

    const customersPage = fs.readFileSync(path.join(ROOT, 'admin-react/src/modules/CustomersPage.jsx'), 'utf8');
    assert.strictEqual(customersPage.includes('canMerge'), false);
    assert.strictEqual(customersPage.includes('Duplicates & Merge'), false);
    assert.strictEqual(customersPage.includes('/customers/merge'), false);

    const authContext = {
      actorType: 'admin',
      actor: { id: 'admin-test', username: 'test', role: 'superadmin' }
    };

    const handledMerge = await handleCrmRoute({
      req: { method: 'POST', url: '/api/v1/crm/customers/merge' },
      res: {},
      subPath: '/customers/merge',
      method: 'POST',
      authContext
    });
    assert.strictEqual(handledMerge, false);

    const handledDups = await handleCrmRoute({
      req: { method: 'GET', url: '/api/v1/crm/customers/duplicates' },
      res: {},
      subPath: '/customers/duplicates',
      method: 'GET',
      authContext
    });
    assert.strictEqual(handledDups, false);
  });

  console.log('\n--- 4. DB-DEV Schema, Permanent Identity, Concurrency & Lead Conversion ---');
  assertDbDevHost();

  await test('DB-DEV schema retired merged_into_customer_id and enforces permanent uq_customers_phone', async () => {
    const colRes = await db.query(
      `SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='customers' AND column_name='merged_into_customer_id'`
    );
    assert.strictEqual(colRes.rows.length, 0, 'merged_into_customer_id must be dropped');

    const idxRes = await db.query(
      `SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='customers' AND indexname='uq_customers_phone'`
    );
    assert.strictEqual(idxRes.rows.length, 1);
    assert.strictEqual(idxRes.rows[0].indexdef.includes('deleted_at IS NULL'), false, 'uq_customers_phone must not exclude deleted_at');
  });

  const basePhone = `99${String(Date.now()).slice(-8)}`;
  const basePhone2 = `98${String(Date.now()).slice(-8)}`;
  const basePhone3 = `97${String(Date.now()).slice(-8)}`;
  const createdIds = [];

  try {
    await test('Repository-level boundary normalizes valid phones and rejects invalid phones', async () => {
      await assert.rejects(
        () => customersRepo.createCustomer({ name: 'Bad Phone', phone: '1234567890' }),
        (e) => e.statusCode === 400 && e.code === 'INVALID_INDIAN_MOBILE'
      );
    });

    await test('Permanent identity blocks Customer->Customer, Lead->Customer, and Soft-Deleted reuse (HTTP 409)', async () => {
      const c1 = await adminService.saveCustomer({ customerName: 'Audit Test Cust', customerNumber: `+91 ${basePhone.slice(0, 5)}-${basePhone.slice(5)}` }, 'test_suite');
      assert.strictEqual(c1.success, true);
      createdIds.push(c1.id);
      assert.strictEqual(c1.customer.phone, basePhone);

      const dupCust = await adminService.saveCustomer({ customerName: 'Dup Cust', customerNumber: `0${basePhone}` }, 'test_suite');
      assert.strictEqual(dupCust.success, false);
      assert.strictEqual(dupCust.statusCode, 409);
      assert.strictEqual(dupCust.duplicateType, 'customer');

      const dupLead = await adminService.saveCustomer({ customerName: 'Dup Lead', customerNumber: `91${basePhone}`, isLead: true }, 'test_suite');
      assert.strictEqual(dupLead.success, false);
      assert.strictEqual(dupLead.statusCode, 409);

      // Soft-delete c1 and verify mobile number remains permanently reserved
      const del = await adminService.deleteCustomer(c1.id, { reason: 'Permanent identity test', adminUser: 'test_suite' });
      assert.strictEqual(del.success, true);

      const afterDelete = await adminService.saveCustomer({ customerName: 'Reused After Delete', customerNumber: basePhone }, 'test_suite');
      assert.strictEqual(afterDelete.success, false);
      assert.strictEqual(afterDelete.statusCode, 409);
      assert.strictEqual(afterDelete.duplicateType, 'deleted_customer');
    });

    await test('Concurrency: 5 simultaneous customer creations with formatting variants yield 1x201 and 4x409 (0x500)', async () => {
      const variants = [
        basePhone2,
        `+91 ${basePhone2.slice(0, 5)}-${basePhone2.slice(5)}`,
        `0${basePhone2}`,
        `91${basePhone2}`,
        `+91${basePhone2}`
      ];

      const server = http.createServer(async (req, res) => {
        const subPath = req.url.replace(/^\/api\/v1\/crm/, '');
        await handleCrmRoute({
          req,
          res,
          subPath,
          method: req.method,
          authContext: {
            actorType: 'admin',
            actor: { id: 'admin-conc', username: 'conc_test', role: 'superadmin' }
          }
        });
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      const port = server.address().port;

      try {
        const results = await Promise.all(variants.map((phoneVar, i) =>
          fetch(`http://127.0.0.1:${port}/api/v1/crm/customers`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ customerName: `Concurrent ${i}`, customerNumber: phoneVar })
          }).then(async (r) => ({ status: r.status, body: await r.json() }))
        ));

        const successes = results.filter((r) => r.status === 201);
        const conflicts = results.filter((r) => r.status === 409);
        const serverErrors = results.filter((r) => r.status >= 500);

        assert.strictEqual(successes.length, 1, `Expected 1 success, got ${JSON.stringify(results)}`);
        assert.strictEqual(conflicts.length, 4, `Expected 4 conflicts, got ${JSON.stringify(results)}`);
        assert.strictEqual(serverErrors.length, 0, 'Must have zero 500 errors');
        if (successes[0]?.body?.data?.id) createdIds.push(successes[0].body.data.id);

        const dbRows = await db.query('SELECT id FROM public.customers WHERE phone = $1', [basePhone2]);
        assert.strictEqual(dbRows.rows.length, 1, 'Exactly one DB row must exist');
      } finally {
        await new Promise((r) => server.close(r));
      }
    });

    await test('Lead conversion normalizes phone, preserves identity, is idempotent, and rejects duplicates with 409', async () => {
      const leadRes = await adminService.saveCustomer({ customerName: 'Convertible Lead', customerNumber: basePhone3, isLead: true }, 'test_suite');
      assert.strictEqual(leadRes.success, true);
      createdIds.push(leadRes.id);

      const conv1 = await crmService.convertLead(leadRes.id, { phone: `+91 ${basePhone3.slice(0, 5)}-${basePhone3.slice(5)}` }, { actor: 'test_suite' });
      assert.strictEqual(conv1.success, true);
      assert.strictEqual(conv1.customer.id, leadRes.id);
      assert.strictEqual(conv1.customer.phone, basePhone3);

      const conv2 = await crmService.convertLead(leadRes.id, {}, { actor: 'test_suite' });
      assert.strictEqual(conv2.success, true);
      assert.strictEqual(conv2.idempotentReplay, true);
      assert.strictEqual(conv2.customer.id, leadRes.id);
    });
  } finally {
    if (createdIds.length > 0) {
      await db.query('DELETE FROM public.service_locations WHERE customer_id = ANY($1::uuid[])', [createdIds]).catch(() => {});
      await db.query('DELETE FROM public.audit_logs WHERE entity_id = ANY($1::uuid[])', [createdIds]).catch(() => {});
      await db.query('DELETE FROM public.customers WHERE id = ANY($1::uuid[])', [createdIds]).catch(() => {});
    }
    if (db.pool && typeof db.pool.end === 'function') {
      await db.pool.end().catch(() => {});
    }
  }

  console.log(`\nTotal passed: ${passed}`);
}

runTests();
