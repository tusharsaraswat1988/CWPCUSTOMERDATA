/**
 * Tests for DCC Lifecycle Customer / Mobile / Vehicle Search
 *
 * Covers:
 *   1. contractsPgRepo.listContractsPaginated & listContracts SQL generation
 *      (including vehicles JOIN in countSql, alt_phone/customer_code projection,
 *       vehicle plate space/hyphen normalization, Indian phone digit normalization,
 *       strict parameterization, and D-17 scope AND/OR precedence)
 *   2. GET /api/v1/contracts/admin/renewals/runs?search=... router SQL generation
 *   3. Frontend matchesDccLifecycleSearch helper extracted from ContractsPage.jsx
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { createContractsPgRepo } = require('../db/repositories/contractsPgRepo');
const { handleContractsRoute } = require('../routes/v1/contractsRouter');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL ${name}: ${err.message}`);
  }
}

function makeMockDb(rows = [], total = 0) {
  const queries = [];
  return {
    queries,
    isConfigured: () => true,
    async query(sql, params = []) {
      queries.push({ sql: String(sql), params });
      if (String(sql).includes('to_regclass')) return { rows: [{ ready: true }] };
      if (String(sql).includes('COUNT(*)::int AS total')) return { rows: [{ total }] };
      return { rows };
    },
  };
}

function makeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    writeHead(code, headers = {}) {
      this.statusCode = code;
      this.headers = headers;
    },
    end(payload) {
      this.body = payload ? JSON.parse(payload) : null;
    },
  };
}

function loadFrontendSearchHelper() {
  const filePath = path.join(__dirname, '..', 'admin-react', 'src', 'modules', 'ContractsPage.jsx');
  const source = fs.readFileSync(filePath, 'utf8');
  const match = source.match(/export (function matchesDccLifecycleSearch\([\s\S]*?\r?\n\})\r?\n/);
  assert(match, 'matchesDccLifecycleSearch must be exported from ContractsPage.jsx');
  // eslint-disable-next-line no-new-func
  return new Function(`return (${match[1]});`)();
}

(async () => {
  console.log('\n=== DCC Lifecycle Search Audit & Regression Tests ===');

  await test('contractsPgRepo countSql joins vehicles and searches name, phone, alt_phone, customer_code, vehicle reg, contract, package', async () => {
    const db = makeMockDb([], 0);
    const repo = createContractsPgRepo({ db });
    await repo.listContractsPaginated({ search: 'Pawan', page: 1, limit: 25 });

    const countQuery = db.queries.find((q) => q.sql.includes('COUNT(*)::int AS total'));
    const listQuery = db.queries.find((q) => q.sql.includes('ORDER BY c.created_at DESC'));
    assert(countQuery, 'countSql must run');
    assert(listQuery, 'listSql must run');

    assert(/LEFT JOIN public\.vehicles v ON v\.id = c\.asset_id/.test(countQuery.sql), 'countSql must join vehicles');
    for (const col of [
      'c.contract_number ILIKE',
      'cust.name ILIKE',
      'cust.phone ILIKE',
      'cust.alt_phone ILIKE',
      'cust.customer_code ILIKE',
      'v.registration_no ILIKE',
      'pkg.name ILIKE',
    ]) {
      assert(countQuery.sql.includes(col), `countSql must include ${col}`);
      assert(listQuery.sql.includes(col), `listSql must include ${col}`);
    }
    assert(listQuery.sql.includes('cust.alt_phone AS customer_alt_phone'), 'listSql must project customer_alt_phone');
    assert(listQuery.sql.includes('cust.customer_code AS customer_code'), 'listSql must project customer_code');
    assert.deepStrictEqual(countQuery.params, ['%Pawan%']);
    assert(!countQuery.sql.includes('Pawan'), 'search text must stay parameterized');
  });

  await test('contractsPgRepo normalizes spaced vehicle registration queries', async () => {
    const db = makeMockDb([], 1);
    const repo = createContractsPgRepo({ db });
    await repo.listContractsPaginated({ search: 'UP 65 GK 9081' });

    const countQuery = db.queries.find((q) => q.sql.includes('COUNT(*)::int AS total'));
    assert(countQuery.sql.includes("REGEXP_REPLACE(COALESCE(v.registration_no, ''), '[[:space:]-]+', '', 'g') ILIKE"));
    assert(countQuery.params.includes('%UP 65 GK 9081%'));
    assert(countQuery.params.includes('%UP65GK9081%'));
    assert(!countQuery.sql.includes('[^0-9]'), 'alphanumeric plate query must not trigger phone-digit-only clause');
  });

  await test('contractsPgRepo normalizes Indian mobile number queries (+91, 0 prefix, spaces)', async () => {
    for (const input of ['+91 98765 43210', '09876543210', '98765-43210']) {
      const db = makeMockDb([], 1);
      const repo = createContractsPgRepo({ db });
      await repo.listContractsPaginated({ search: input });

      const countQuery = db.queries.find((q) => q.sql.includes('COUNT(*)::int AS total'));
      assert(countQuery.sql.includes("REGEXP_REPLACE(COALESCE(cust.phone, ''), '[^0-9]', '', 'g') LIKE"), `phone regex missing for ${input}`);
      assert(countQuery.sql.includes("REGEXP_REPLACE(COALESCE(cust.alt_phone, ''), '[^0-9]', '', 'g') LIKE"), `alt_phone regex missing for ${input}`);
      assert(countQuery.params.includes('%9876543210%'), `normalized 10-digit param missing for ${input}`);
    }
  });

  await test('contractsPgRepo preserves D-17 BU/City scope AND precedence with search OR group and parameterizes SQLi attempts', async () => {
    const db = makeMockDb([], 0);
    const repo = createContractsPgRepo({ db });
    const sqli = "' OR 1=1 --";
    await repo.listContractsPaginated({
      businessUnitId: '11111111-1111-1111-1111-111111111111',
      cityId: '22222222-2222-2222-2222-222222222222',
      search: sqli,
    });
    const countQuery = db.queries.find((q) => q.sql.includes('COUNT(*)::int AS total'));
    assert(countQuery.sql.includes('c.business_unit_id = $1 AND c.city_id = $2 AND ('), 'OR group must be parenthesized after AND scope filters');
    assert(!countQuery.sql.includes('OR 1=1'), 'SQLi input must never be interpolated');
    assert(countQuery.params.includes(`%${sqli}%`), 'raw search string must be passed as bound parameter');
  });

  await test('GET /api/v1/contracts/admin/renewals/runs supports parameterized search with D-17 scope', async () => {
    const db = makeMockDb([{ id: 'r1' }], 1);
    const res = makeRes();
    const query = new URLSearchParams({ search: '+91 99887 76655', status: 'failed' });
    await handleContractsRoute({
      method: 'GET',
      subPath: '/admin/renewals/runs',
      query,
      req: { headers: {} },
      res,
      authContext: {
        actor: { role: 'city_manager', username: 'cm1', businessUnitIds: ['bu-1'], cityIds: ['city-1'] },
        scope: {
          isSuperadmin: false,
          role: 'city_manager',
          username: 'cm1',
          permissions: new Set(['ops.contracts.read']),
          businessUnitIds: new Set(['bu-1']),
          cityIds: new Set(['city-1']),
        },
      },
      deps: { db },
    });
    assert.strictEqual(res.statusCode, 200);
    const sqlCall = db.queries[0];
    assert(sqlCall.sql.includes('cust.alt_phone AS customer_alt_phone'));
    assert(sqlCall.sql.includes('cust.customer_code AS customer_code'));
    assert(sqlCall.sql.includes('v.registration_no ILIKE'));
    assert(sqlCall.sql.includes('inv.document_number ILIKE'));
    assert(sqlCall.sql.includes('c.business_unit_id = ANY('));
    assert(sqlCall.sql.includes('r.status = $1 AND ('));
    assert(sqlCall.params.includes('%9988776655%'));
  });

  await test('frontend matchesDccLifecycleSearch matches name, mobile, alt_phone, spaced/compact vehicle plate, and contract number', () => {
    const matches = loadFrontendSearchHelper();
    const row = {
      contract_number: 'CNT-DCC-MIG-043-C2',
      customer_name: 'Pawan Agarwal',
      customer_phone: '+91 98765 43210',
      customer_alt_phone: '9123456789',
      customer_code: 'CUST-043',
      vehicle_registration_no: 'UP 65 GK 9081',
      package_name: 'Daily Car Cleaning',
      latest_invoice_number: 'ADV-DCC-2-740E590C',
    };
    const fields = [
      'customer_name',
      'customer_phone',
      'customer_alt_phone',
      'customer_code',
      'vehicle_registration_no',
      'contract_number',
      'package_name',
      'latest_invoice_number',
    ];

    assert.strictEqual(matches(row, '', fields), true);
    assert.strictEqual(matches(row, '   ', fields), true);
    assert.strictEqual(matches(row, 'pawan', fields), true);
    assert.strictEqual(matches(row, 'Agarwal', fields), true);
    assert.strictEqual(matches(row, '9876543210', fields), true);
    assert.strictEqual(matches(row, '09876543210', fields), true);
    assert.strictEqual(matches(row, '+919876543210', fields), true);
    assert.strictEqual(matches(row, '91234 56789', fields), true);
    assert.strictEqual(matches(row, 'UP65GK9081', fields), true);
    assert.strictEqual(matches(row, 'up 65 gk', fields), true);
    assert.strictEqual(matches(row, 'gk-9081', fields), true);
    assert.strictEqual(matches(row, '9081', fields), true);
    assert.strictEqual(matches(row, 'CNT-DCC-MIG-043', fields), true);
    assert.strictEqual(matches(row, '740E590C', fields), true);
    assert.strictEqual(matches(row, 'UP16DD3488', fields), false);
    assert.strictEqual(matches(row, 'Bharti', fields), false);
    assert.strictEqual(matches(row, '9999999999', fields), false);
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
})();
