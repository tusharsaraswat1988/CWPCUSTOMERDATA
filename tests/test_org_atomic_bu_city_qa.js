'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

// Load .env and assert safe DB-DEV host before touching db
const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const k = trimmed.slice(0, eqIdx).trim();
      const v = trimmed.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

const dbUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL;
const dbHost = new URL(dbUrl).hostname;
console.log('DB_HOST:', dbHost);
if (!dbHost.includes('ep-weathered-frost-bi6gwflo')) {
  throw new Error(`BLOCKED: Unsafe DB host ${dbHost}`);
}

const db = require('../db');
const orgRepo = require('../db/repositories/orgAccessRepo');
const { handleOrgRoute } = require('../routes/v1/orgRouter');

function makeMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    getHeader(k) {
      return this.headers[String(k).toLowerCase()];
    },
    setHeader(k, v) {
      this.headers[String(k).toLowerCase()] = v;
    },
    writeHead(code, headers) {
      this.statusCode = code;
      Object.assign(this.headers, headers || {});
    },
    end(payload) {
      this.body = payload ? JSON.parse(payload) : null;
    }
  };
}

const { Readable } = require('stream');

function makeMockReq(bodyObj) {
  const raw = JSON.stringify(bodyObj);
  const req = Readable.from([Buffer.from(raw, 'utf8')]);
  req.headers = { 'content-type': 'application/json' };
  return req;
}

async function runTests() {
  let passed = 0;
  let failed = 0;
  const suffix = Date.now().toString(36).toUpperCase().slice(-6);
  const createdBuCodes = [];
  const createdCityCodes = [];

  async function test(name, fn) {
    try {
      await fn();
      console.log(`  PASS: ${name}`);
      passed += 1;
    } catch (err) {
      console.error(`  FAIL: ${name}\n   -> ${err.stack || err.message}`);
      failed += 1;
    }
  }

  console.log('\n=== CWP Atomic BU + Operational City & D-17 Org Hierarchy QA ===');

  try {
    await test('1. D-17 RBAC denies non-superadmin on POST /business-units (atomic or solo)', async () => {
      const res = makeMockRes();
      let caught = null;
      try {
        await handleOrgRoute({
          method: 'POST',
          subPath: '/business-units',
          query: new URLSearchParams(),
          req: makeMockReq({
            code: `RBAC-${suffix}`,
            name: 'Unauthorized BU',
            city: 'Varanasi',
            stateName: 'Uttar Pradesh',
            stateCode: '09',
            legalEntityName: 'Test Entity',
            createOperationalCity: true
          }),
          res,
          authContext: {
            actorType: 'admin',
            actor: { id: 'bu-admin-1', role: 'business_unit_admin', businessUnitIds: ['bu-1'] }
          }
        });
      } catch (e) {
        caught = e;
      }
      assert(caught && caught.statusCode === 403, 'Expected 403 Forbidden for business_unit_admin');
    });

    await test('2. Create Business Unit without operational City (checkbox unchecked)', async () => {
      const buCode = `TST-SOLO-${suffix}`;
      createdBuCodes.push(buCode);
      const res = makeMockRes();
      const handled = await handleOrgRoute({
        method: 'POST',
        subPath: '/business-units',
        query: new URLSearchParams(),
        req: makeMockReq({
          code: buCode,
          name: 'CWP Solo Test BU',
          city: 'Varanasi',
          stateName: 'Uttar Pradesh',
          stateCode: '09',
          legalEntityName: 'CWP Detailers & Motors',
          receiptPrefix: 'SOLO',
          createOperationalCity: false
        }),
        res,
        authContext: {
          actorType: 'admin',
          actor: { id: 'super-1', role: 'superadmin' }
        }
      });
      assert.notStrictEqual(handled, false);
      assert.strictEqual(res.statusCode, 201);
      assert.strictEqual(res.body.success, true);
      assert.strictEqual(res.body.data.businessUnit.code, buCode);
      assert.strictEqual(res.body.data.operationalCity, undefined);

      const cityCheck = await db.query('SELECT COUNT(*)::int AS cnt FROM public.cities WHERE business_unit_id = $1', [res.body.data.businessUnit.id]);
      assert.strictEqual(cityCheck.rows[0].cnt, 0);
    });

    await test('3. Atomic BU + Operational City creation + adding 2nd City under same BU (1 BU -> N Cities)', async () => {
      const buCode = `TST-ATOM-${suffix}`;
      const city1Code = `TST-C1-${suffix}`;
      const city2Code = `TST-C2-${suffix}`;
      createdBuCodes.push(buCode);
      createdCityCodes.push(city1Code, city2Code);

      const res = makeMockRes();
      await handleOrgRoute({
        method: 'POST',
        subPath: '/business-units',
        query: new URLSearchParams(),
        req: makeMockReq({
          code: buCode,
          name: 'CWP Atomic Test BU',
          city: 'Varanasi',
          stateName: 'Uttar Pradesh',
          stateCode: '09',
          legalEntityName: 'CWP Detailers & Motors',
          gstin: '09AAACT0000T1Z5',
          receiptPrefix: 'ATOM',
          createOperationalCity: true,
          operationalCity: {
            code: city1Code,
            name: 'Varanasi',
            stateName: 'Uttar Pradesh',
            stateCode: '09'
          }
        }),
        res,
        authContext: {
          actorType: 'admin',
          actor: { id: 'super-1', role: 'superadmin' }
        }
      });
      assert.strictEqual(res.statusCode, 201);
      assert(res.body.data.businessUnit && res.body.data.businessUnit.id);
      assert(res.body.data.operationalCity && res.body.data.operationalCity.id);
      assert.strictEqual(res.body.data.operationalCity.business_unit_id, res.body.data.businessUnit.id);
      assert.strictEqual(res.body.data.operationalCity.code, city1Code);

      // Add 2nd operational city under the same BU
      const city2 = await orgRepo.createCity({
        businessUnitId: res.body.data.businessUnit.id,
        code: city2Code,
        name: 'Lucknow',
        stateName: 'Uttar Pradesh',
        stateCode: '09'
      });
      assert.strictEqual(city2.business_unit_id, res.body.data.businessUnit.id);

      const listRes = await db.query('SELECT code FROM public.cities WHERE business_unit_id = $1 ORDER BY code', [res.body.data.businessUnit.id]);
      assert.strictEqual(listRes.rows.length, 2);
    });

    await test('4. Atomic rollback when operational City creation fails (duplicate city code)', async () => {
      const buCode = `TST-RBACK-${suffix}`;
      const existingCityCode = `TST-C1-${suffix}`; // already created in test 3
      createdBuCodes.push(buCode);

      let caught = null;
      try {
        await orgRepo.createBusinessUnit({
          code: buCode,
          name: 'Should Rollback BU',
          city: 'Varanasi',
          stateName: 'Uttar Pradesh',
          stateCode: '09',
          legalEntityName: 'CWP Detailers & Motors',
          createOperationalCity: true,
          operationalCity: {
            code: existingCityCode,
            name: 'Varanasi',
            stateName: 'Uttar Pradesh',
            stateCode: '09'
          }
        });
      } catch (e) {
        caught = e;
      }
      assert(caught && caught.statusCode === 409 && caught.code === 'DUPLICATE_CITY_CODE', `Expected 409 DUPLICATE_CITY_CODE, got ${caught && caught.code}`);

      const buCheck = await db.query('SELECT COUNT(*)::int AS cnt FROM public.business_units WHERE code = $1', [buCode]);
      assert.strictEqual(buCheck.rows[0].cnt, 0, 'Business Unit must be rolled back when City insert fails');
    });

    await test('5. Duplicate BU retry returns 409 DUPLICATE_BU_CODE without duplicate rows', async () => {
      const existingBuCode = `TST-ATOM-${suffix}`;
      let caught = null;
      try {
        await orgRepo.createBusinessUnit({
          code: existingBuCode,
          name: 'Retry Duplicate BU',
          city: 'Varanasi',
          stateName: 'Uttar Pradesh',
          stateCode: '09',
          legalEntityName: 'CWP Detailers & Motors',
          createOperationalCity: true,
          operationalCity: {
            code: `TST-RETRY-${suffix}`,
            name: 'Varanasi',
            stateName: 'Uttar Pradesh',
            stateCode: '09'
          }
        });
      } catch (e) {
        caught = e;
      }
      assert(caught && caught.statusCode === 409 && caught.code === 'DUPLICATE_BU_CODE', `Expected 409 DUPLICATE_BU_CODE, got ${caught && caught.code}`);
      const retryCityCheck = await db.query('SELECT COUNT(*)::int AS cnt FROM public.cities WHERE code = $1', [`TST-RETRY-${suffix}`]);
      assert.strictEqual(retryCityCheck.rows[0].cnt, 0);
    });
  } finally {
    // Cleanup test rows on DB-DEV
    if (createdCityCodes.length > 0) {
      await db.query('DELETE FROM public.cities WHERE code = ANY($1)', [createdCityCodes]);
    }
    if (createdBuCodes.length > 0) {
      await db.query('DELETE FROM public.business_units WHERE code = ANY($1)', [createdBuCodes]);
    }
    await db.getPool().end();
  }

  console.log(`\nAtomic BU+City QA Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
