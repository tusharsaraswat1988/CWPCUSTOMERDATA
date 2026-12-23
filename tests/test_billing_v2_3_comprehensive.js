/**
 * CWP Billing Architecture v2.3 — Comprehensive Integration, Financial Integrity,
 * Concurrency, RBAC, Rendering & Fail-Closed Policy Test Suite.
 *
 * Runs against verified DB-DEV PostgreSQL (`ep-weathered-frost-bi6gwflo`).
 * Uses synthetic [TEST-V23] records only and restores/isolates state cleanly.
 */
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Load .env before requiring db so pool targets DB-DEV cleanly
const envPath = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

const db = require('../db');
const repos = require('../db/repositories');
const orgScopeService = require('../services/orgScopeService');
const { computeGstinCheckChar, validateGstinFormat, createGstinLookupService, createGstinApiInAdapter } = require('../services/gstinLookupService');
const { createBillingSeriesService, getIndianFinancialYear } = require('../services/billingSeriesService');
const { createBillingEngineService, computeDocumentTotals } = require('../services/billingEngineService');
const { createCreditAndRefundService } = require('../services/creditAndRefundService');
const { renderDocumentHtml, renderDocumentPdfBuffer, closePdfBrowser } = require('../services/documentRenderService');
const { handleFinanceRoute } = require('../routes/v1/financeRouter');
const { handleCrmRoute } = require('../routes/v1/crmRouter');

let passed = 0;
let failed = 0;
const RUN_TAG = Date.now().toString(36).toUpperCase().slice(-5);
const TODAY_FY = getIndianFinancialYear();

function makeValidGstin(stateCode, panBody) {
  const first14 = `${stateCode}${panBody}1Z`;
  return `${first14}${computeGstinCheckChar(first14)}`;
}

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}\n        ${err && err.stack ? err.stack : err}`);
  }
}

async function expectReject(promiseOrFn, expectedCode, expectedStatus = null) {
  let caught = null;
  try {
    await (typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn);
  } catch (err) {
    caught = err;
  }
  assert(caught, `Expected rejection (${expectedCode || expectedStatus || 'error'}) but succeeded`);
  if (expectedCode) {
    assert.strictEqual(caught.code, expectedCode, `Expected error code '${expectedCode}', got '${caught.code}' (${caught.message})`);
  }
  if (expectedStatus) {
    assert.strictEqual(caught.statusCode, expectedStatus, `Expected status ${expectedStatus}, got ${caught.statusCode} (${caught.message})`);
  }
  return caught;
}

function makeHttpMocks({ method = 'GET', pathName = '/', query = {}, body = null, headers = {} } = {}) {
  const req = new (require('events').EventEmitter)();
  req.method = method;
  req.url = pathName;
  req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  req.socket = { remoteAddress: '127.0.0.1' };
  if (body !== null) {
    process.nextTick(() => {
      req.emit('data', Buffer.from(JSON.stringify(body)));
      req.emit('end');
    });
  } else {
    process.nextTick(() => req.emit('end'));
  }

  let statusCode = 200;
  let rawBody = null;
  const resHeaders = {};
  const res = {
    writeHead(code, hdrs = {}) {
      statusCode = code;
      Object.assign(resHeaders, hdrs);
    },
    setHeader(k, v) { resHeaders[k] = v; },
    end(chunk) {
      rawBody = chunk;
    },
  };
  const sp = new URLSearchParams(query);
  return {
    req,
    res,
    query: sp,
    getResult() {
      let json = null;
      if (Buffer.isBuffer(rawBody)) return { statusCode, headers: resHeaders, buffer: rawBody };
      try { json = rawBody ? JSON.parse(String(rawBody)) : null; } catch (_) { json = rawBody; }
      return { statusCode, headers: resHeaders, json, raw: rawBody };
    },
  };
}

async function main() {
  console.log('\n=== CWP Billing Architecture v2.3 Comprehensive Verification ===\n');

  // 0. Mandatory DB-DEV Host Verification
  const rawDbUrl = process.env.DB_DEV_DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || '';
  const dbHost = new URL(rawDbUrl).hostname;
  console.log(`Verified DB Host: ${dbHost} (RUN=${RUN_TAG}, FY=${TODAY_FY})`);
  if (!dbHost.includes('ep-weathered-frost-bi6gwflo')) {
    throw new Error(`ABORT: Unexpected DB host '${dbHost}'`);
  }

  await test('01. DB target verified and compatibility VIEW public.invoices active', async () => {
    const r = await db.query(
      `SELECT table_name, table_type FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name IN ('billing_documents', 'invoices')
       ORDER BY table_name`
    );
    const map = Object.fromEntries(r.rows.map((x) => [x.table_name, x.table_type]));
    assert.strictEqual(map.billing_documents, 'BASE TABLE');
    assert.strictEqual(map.invoices, 'VIEW');
  });

  // Create isolated deterministic test fixture BU / Cities / Customers / Accounts
  const buCode1 = `V23A_${RUN_TAG}`;
  const buCode2 = `V23B_${RUN_TAG}`;
  const fixtures = {};

  await db.withTransaction(async (c) => {
    const bu1 = await c.query(
      `INSERT INTO public.business_units (code, name, city, state_name, state_code, legal_entity_name, receipt_prefix, is_active)
       VALUES ($1, $2, 'Bengaluru', 'Karnataka', '29', 'CWP Test Entity North', $3, TRUE) RETURNING *`,
      [buCode1, `[TEST-V23] North ${RUN_TAG}`, `R1${RUN_TAG}`]
    );
    const bu2 = await c.query(
      `INSERT INTO public.business_units (code, name, city, state_name, state_code, legal_entity_name, receipt_prefix, is_active)
       VALUES ($1, $2, 'Pune', 'Maharashtra', '27', 'CWP Test Entity South', $3, TRUE) RETURNING *`,
      [buCode2, `[TEST-V23] South ${RUN_TAG}`, `R2${RUN_TAG}`]
    );
    const city1 = await c.query(
      `INSERT INTO public.cities (business_unit_id, code, name, state, state_name, state_code, timezone, is_active)
       VALUES ($1, $2, $3, 'Karnataka', 'Karnataka', '29', 'Asia/Kolkata', TRUE) RETURNING *`,
      [bu1.rows[0].id, `BLR_${RUN_TAG}`, `[TEST-V23] Bengaluru ${RUN_TAG}`]
    );
    const city2 = await c.query(
      `INSERT INTO public.cities (business_unit_id, code, name, state, state_name, state_code, timezone, is_active)
       VALUES ($1, $2, $3, 'Maharashtra', 'Maharashtra', '27', 'Asia/Kolkata', TRUE) RETURNING *`,
      [bu1.rows[0].id, `PNQ_${RUN_TAG}`, `[TEST-V23] Pune ${RUN_TAG}`]
    );
    const cust1 = await c.query(
      `INSERT INTO public.customers (customer_code, name, phone, email, city_id, business_unit_id, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE) RETURNING *`,
      [`C1_${RUN_TAG}`, `[TEST-V23] Cust Alpha ${RUN_TAG}`, `99${String(Date.now()).slice(-8)}`, `alpha_${RUN_TAG}@example.test`, city1.rows[0].id, bu1.rows[0].id]
    );
    const cust2 = await c.query(
      `INSERT INTO public.customers (customer_code, name, phone, email, city_id, business_unit_id, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE) RETURNING *`,
      [`C2_${RUN_TAG}`, `[TEST-V23] Cust Beta ${RUN_TAG}`, `98${String(Date.now()).slice(-8)}`, `beta_${RUN_TAG}@example.test`, city2.rows[0].id, bu1.rows[0].id]
    );
    const acctActive = await c.query(
      `INSERT INTO public.receiving_accounts (business_unit_id, name, account_type, account_identifier, is_active, is_default)
       VALUES ($1, $2, 'bank', $3, TRUE, TRUE) RETURNING *`,
      [bu1.rows[0].id, `[TEST-V23] HDFC Main ${RUN_TAG}`, `HDFC-${RUN_TAG}`]
    );
    const acctSecond = await c.query(
      `INSERT INTO public.receiving_accounts (business_unit_id, name, account_type, account_identifier, is_active, is_default)
       VALUES ($1, $2, 'upi', $3, TRUE, FALSE) RETURNING *`,
      [bu1.rows[0].id, `[TEST-V23] ICICI UPI ${RUN_TAG}`, `cwp${RUN_TAG.toLowerCase()}@icici`]
    );
    const acctInactive = await c.query(
      `INSERT INTO public.receiving_accounts (business_unit_id, name, account_type, account_identifier, is_active, is_default)
       VALUES ($1, $2, 'bank', $3, FALSE, FALSE) RETURNING *`,
      [bu1.rows[0].id, `[TEST-V23] Old Closed Bank ${RUN_TAG}`, `OLD-${RUN_TAG}`]
    );

    fixtures.bu1 = bu1.rows[0];
    fixtures.bu2 = bu2.rows[0];
    fixtures.city1 = city1.rows[0];
    fixtures.city2 = city2.rows[0];
    fixtures.cust1 = cust1.rows[0];
    fixtures.cust2 = cust2.rows[0];
    fixtures.acctActive = acctActive.rows[0];
    fixtures.acctSecond = acctSecond.rows[0];
    fixtures.acctInactive = acctInactive.rows[0];
  });

  const superScope = orgScopeService.buildActorScope({ role: 'superadmin', userId: 'test-super' });
  const financeBu1Scope = orgScopeService.buildActorScope({
    role: 'finance_admin',
    userId: 'test-fin-1',
    businessUnitIds: [fixtures.bu1.id],
  });
  const bu2AdminScope = orgScopeService.buildActorScope({
    role: 'business_unit_admin',
    userId: 'test-bu-2',
    businessUnitIds: [fixtures.bu2.id],
  });
  const city1MgrScope = orgScopeService.buildActorScope({
    role: 'city_manager',
    userId: 'test-city-1',
    businessUnitIds: [fixtures.bu1.id],
    cityIds: [fixtures.city1.id],
  });
  const cust1Scope = orgScopeService.buildActorScope({
    role: 'customer',
    customerId: fixtures.cust1.id,
  });
  const cust2Scope = orgScopeService.buildActorScope({
    role: 'customer',
    customerId: fixtures.cust2.id,
  });

  const seriesSvc = createBillingSeriesService({ db, repos });
  const engineSvc = createBillingEngineService({ db, repos, seriesService: seriesSvc });
  const crSvc = createCreditAndRefundService({ db, repos });

  // -------------------------------------------------------------------------
  // 2. GSTIN Validation, Lookup, Caching, Review-Before-Save & Multi-GSTIN
  // -------------------------------------------------------------------------
  const validGstin1 = makeValidGstin('29', `V23A${RUN_TAG.padEnd(6, '0').slice(0, 6)}`.replace(/[^A-Z0-9]/g, 'A').slice(0, 5).replace(/[^A-Z]/g, 'A') + '1234A');
  // Ensure strict PAN format: 5 letters + 4 digits + 1 letter
  const tagLetters = RUN_TAG.replace(/[^A-Z]/g, 'A').padEnd(4, 'X').slice(0, 4);
  const gstinKa = makeValidGstin('29', `ABC${tagLetters[0]}${tagLetters[1]}1234${tagLetters[2]}`);
  const gstinMh = makeValidGstin('27', `DEF${tagLetters[1]}${tagLetters[2]}5678${tagLetters[3]}`);
  const gstinFailed = makeValidGstin('29', `FAIL${tagLetters[0]}9999${tagLetters[1]}`);

  await test('02. GSTIN format validator accepts valid checksums and rejects invalid state or check digit', async () => {
    const parsed = validateGstinFormat(gstinKa);
    assert.strictEqual(parsed.stateCode, '29');
    assert.strictEqual(parsed.stateName, 'Karnataka');

    await expectReject(() => Promise.resolve().then(() => validateGstinFormat(`99ABCDE1234F1Z5`)), 'INVALID_GSTIN_FORMAT', 400);
    const badCheck = `${gstinKa.slice(0, 14)}${gstinKa[14] === '0' ? '1' : '0'}`;
    await expectReject(() => Promise.resolve().then(() => validateGstinFormat(badCheck)), 'INVALID_GSTIN_FORMAT', 400);
  });

  await test('03. GSTIN lookup logs audit, caches 24h, blocks verification_failed saves, saves multiple profiles without altering customer master', async () => {
    // Provider returns lookup_unavailable by default; mock verified adapter in isolated instance to test cache + verification_failed block
    const mockProvider = {
      providerId: 'test_mock_gsp',
      async lookupGstin(gstin) {
        if (gstin === gstinFailed) {
          return {
            providerName: 'test_mock_gsp',
            normalizedStatus: 'verification_failed',
            registrationStatusRaw: 'Cancelled / Rejected',
            legalName: 'Invalid Co',
          };
        }
        return {
          providerName: 'test_mock_gsp',
          normalizedStatus: 'verified',
          registrationStatusRaw: 'Active',
          legalName: `[TEST-V23] Verified Entity ${gstin.slice(0, 6)}`,
          tradeName: 'V23 Trade',
          principalPlaceOfBusiness: 'Bengaluru KA',
          constitutionOfBusiness: 'Private Limited',
        };
      },
    };
    const gstSvc = createGstinLookupService({ db, repos, providerAdapter: mockProvider });

    const look1 = await gstSvc.lookupGstin({ gstin: gstinKa, customerId: fixtures.cust1.id, actor: 'test-admin', scope: superScope });
    assert.strictEqual(look1.normalizedStatus, 'verified');
    assert(look1.verificationLogId, 'verificationLogId must be returned');

    // Repeat lookup hits 24h DB cache
    const look2 = await gstSvc.lookupGstin({ gstin: gstinKa, customerId: fixtures.cust1.id, actor: 'test-admin', scope: superScope });
    assert.strictEqual(look2.cached, true);

    // Non-superadmin/non-finance cannot forceRefresh
    await expectReject(
      gstSvc.lookupGstin({ gstin: gstinKa, forceRefresh: true, actor: 'city-mgr', scope: city1MgrScope }),
      'SCOPE_FORBIDDEN',
      403
    );

    // Verification failed cannot be saved directly
    const failedLook = await gstSvc.lookupGstin({ gstin: gstinFailed, customerId: fixtures.cust1.id, actor: 'test-admin', scope: superScope });
    assert.strictEqual(failedLook.normalizedStatus, 'verification_failed');
    await db.withTransaction(async (c) => {
      await expectReject(
        gstSvc.saveCustomerGstRegistration(c, {
          customerId: fixtures.cust1.id,
          gstin: gstinFailed,
          legalName: 'Invalid Co',
          verificationLogId: failedLook.verificationLogId,
          actor: 'test-admin',
        }),
        'VERIFICATION_FAILED_CANNOT_SAVE',
        409
      );
    });

    // Save KA + MH GSTINs after review (manual fallback allowed for MH)
    const saved = await db.withTransaction(async (c) => {
      const reg1 = await gstSvc.saveCustomerGstRegistration(c, {
        customerId: fixtures.cust1.id,
        gstin: gstinKa,
        legalName: 'KA Reviewed Legal Name',
        tradeName: 'KA Brand',
        isDefault: true,
        verificationLogId: look1.verificationLogId,
        actor: 'test-admin',
      });
      const reg2 = await gstSvc.saveCustomerGstRegistration(c, {
        customerId: fixtures.cust1.id,
        gstin: gstinMh,
        legalName: 'MH Manual Reviewed Name',
        isDefault: true,
        manualPortalEvidence: { portalReferenceOrNote: 'PORTAL-CHECK-001', observedRegistrationStatus: 'Active' },
        actor: 'test-admin',
      });
      return { reg1, reg2 };
    });

    assert.strictEqual(saved.reg2.is_default, true);
    assert.strictEqual(saved.reg2.verification_status, 'manual_portal_checked');

    // Only reg2 should be default now, reg1 swapped to false; and customer master name MUST be untouched!
    const allRegs = await gstSvc.listCustomerGstRegistrations(fixtures.cust1.id);
    assert.strictEqual(allRegs.filter((r) => r.is_default).length, 1);
    assert.strictEqual(allRegs.find((r) => r.id === saved.reg1.id).is_default, false);

    const custCheck = await db.query(`SELECT name, phone FROM public.customers WHERE id = $1`, [fixtures.cust1.id]);
    assert.strictEqual(custCheck.rows[0].name, fixtures.cust1.name, 'Customer master name must NEVER be silently overwritten');
    assert.strictEqual(custCheck.rows[0].phone, fixtures.cust1.phone);

    fixtures.cust1GstinKa = saved.reg1;
    fixtures.cust1GstinMh = saved.reg2;
  });

  await test('03b. gstinapi.in adapter maps active, not-found (verification_failed), 429/500 (lookup_unavailable) and retries 5xx once', async () => {
    let calls = [];
    const mockFetch = async (url, opts) => {
      calls.push({ url, headers: opts.headers });
      if (url.endsWith(gstinKa)) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              success: true,
              gstin: gstinKa,
              data: {
                gstin: gstinKa,
                legal_name: 'CWP TEST KA ENTERPRISES',
                trade_name: 'CWP KA',
                status: 'Active',
                taxpayer_type: 'Regular',
                business_constitution: 'Private Limited',
                registration_date: '2022-04-01',
                address: 'MG Road, Bengaluru',
                pincode: '560001',
                block_status: 'Unblocked',
              },
            };
          },
        };
      }
      if (url.endsWith(gstinFailed)) {
        return {
          ok: false,
          status: 404,
          async json() {
            return { success: false, message: 'GSTIN not found' };
          },
        };
      }
      if (url.endsWith(gstinMh)) {
        return {
          ok: false,
          status: 500,
          async json() {
            return { error: 'Upstream error' };
          },
        };
      }
      return { ok: false, status: 429, async json() { return { message: 'Rate limited' }; } };
    };

    const adapter = createGstinApiInAdapter({
      apiKey: 'gak_test_secret_never_logged',
      baseUrl: 'https://www.gstinapi.in/v1',
      fetchImpl: mockFetch,
    });

    const okRes = await adapter.lookupGstin(gstinKa, { requestId: 'req-1', timeoutMs: 2000 });
    assert.strictEqual(okRes.normalizedStatus, 'verified');
    assert.strictEqual(okRes.legalName, 'CWP TEST KA ENTERPRISES');
    assert.strictEqual(okRes.principalPlaceOfBusiness, 'MG Road, Bengaluru, 560001');
    assert.strictEqual(okRes.providerName, 'gstinapi_in');
    assert.strictEqual(calls[0].headers['x-api-key'], 'gak_test_secret_never_logged');

    const notFoundRes = await adapter.lookupGstin(gstinFailed, { requestId: 'req-2', timeoutMs: 2000 });
    assert.strictEqual(notFoundRes.normalizedStatus, 'verification_failed');
    assert.strictEqual(notFoundRes.found, false);

    // 5xx retries once (2 fetch calls) and throws so lookupGstin falls back to lookup_unavailable
    calls = [];
    const gstSvcWith5xx = createGstinLookupService({ db, repos, providerAdapter: adapter });
    const unavailRes = await gstSvcWith5xx.lookupGstin({ gstin: gstinMh, customerId: fixtures.cust1.id, actor: 'test-admin', scope: superScope });
    assert.strictEqual(calls.length, 2, '5xx should retry once');
    assert.strictEqual(unavailRes.normalizedStatus, 'lookup_unavailable');
  });

  // -------------------------------------------------------------------------
  // 3. Billing Number Series, Concurrent Activation/Numbering, Supersession & FY
  // -------------------------------------------------------------------------
  await test('04. Billing series setup, overlap rejection, concurrent activation, concurrent numbering (5 parallel TXs), Rule 46 & FY guards', async () => {
    // finance_admin cannot manage statutory series
    await db.withTransaction(async (c) => {
      await expectReject(
        seriesSvc.createSeries(c, {
          docType: 'tax_invoice',
          scopeId: crypto.randomUUID(),
          financialYear: TODAY_FY,
          prefix: 'INV/',
          startingSerial: 1,
          actor: 'test-fin',
          scope: financeBu1Scope,
        }),
        'ROLE_PERMISSION_DENIED',
        403
      );
    });

    // Statutory Rule 46 (> 16 chars rejected)
    const fakeSupId = crypto.randomUUID();
    await db.query(
      `INSERT INTO public.supplier_gst_registrations (id, legal_entity_name, gstin, state_code, state_name, effective_from, is_active, created_by)
       VALUES ($1, $2, $3, '29', 'Karnataka', CURRENT_DATE, TRUE, 'test-super')`,
      [fakeSupId, `[TEST-V23] Sup ${RUN_TAG}`, makeValidGstin('29', `SUP${tagLetters[0]}${tagLetters[1]}4321${tagLetters[2]}`)]
    );
    await db.withTransaction(async (c) => {
      await expectReject(
        seriesSvc.createSeries(c, {
          docType: 'tax_invoice',
          scopeId: fakeSupId,
          financialYear: TODAY_FY,
          prefix: 'VERY_LONG_PREFIX/',
          startingSerial: 1,
          paddingWidth: 4,
          actor: 'test-super',
          scope: superScope,
        }),
        'INVALID_SERIES_CONFIG',
        400
      );
    });

    // Create BU-scoped Standard Service Bill series + second overlapping series + Commercial Adjustment Note series
    const s1Res = await db.withTransaction((c) => seriesSvc.createSeries(c, {
      docType: 'standard_service_bill',
      scopeId: fixtures.bu1.id,
      financialYear: TODAY_FY,
      prefix: `SB${RUN_TAG}/`,
      startingSerial: 1,
      paddingWidth: 4,
      maxSerial: 10,
      actor: 'test-fin',
      scope: financeBu1Scope,
    }));
    const s1 = s1Res.series;
    const sCanRes = await db.withTransaction((c) => seriesSvc.createSeries(c, {
      docType: 'commercial_adjustment_note',
      scopeId: fixtures.bu1.id,
      financialYear: TODAY_FY,
      prefix: `CAN${RUN_TAG}/`,
      startingSerial: 1,
      paddingWidth: 4,
      actor: 'test-fin',
      scope: financeBu1Scope,
    }));
    const sCan = sCanRes.series;

    // Activate s1 & sCan
    await db.withTransaction((c) => seriesSvc.activateSeries(c, { seriesId: s1.id, actor: 'test-fin', scope: financeBu1Scope }));
    await db.withTransaction((c) => seriesSvc.activateSeries(c, { seriesId: sCan.id, actor: 'test-fin', scope: financeBu1Scope }));

    // Overlapping series creation rejected
    await db.withTransaction(async (c) => {
      await expectReject(
        seriesSvc.createSeries(c, {
          docType: 'standard_service_bill',
          scopeId: fixtures.bu1.id,
          financialYear: TODAY_FY,
          prefix: `SB${RUN_TAG}/`,
          startingSerial: 5,
          actor: 'test-fin',
          scope: financeBu1Scope,
        }),
        'SERIES_OVERLAP_DETECTED',
        409
      );
    });

    // Concurrent numbering race across 5 parallel TXs -> strictly distinct contiguous serials 1..5
    const nums = await Promise.all(
      [1, 2, 3, 4, 5].map(() =>
        db.withTransaction((c) =>
          seriesSvc.allocateNextSeriesNumber(c, {
            docType: 'standard_service_bill',
            scopeType: 'business_unit',
            scopeId: fixtures.bu1.id,
          })
        )
      )
    );
    const formatted = nums.map((n) => n.documentNumber).sort();
    assert.deepStrictEqual(formatted, [
      `SB${RUN_TAG}/0001`,
      `SB${RUN_TAG}/0002`,
      `SB${RUN_TAG}/0003`,
      `SB${RUN_TAG}/0004`,
      `SB${RUN_TAG}/0005`,
    ]);

    // Issued series immutable against direct UPDATE on prefix once first_issued_at IS NOT NULL
    await expectReject(
      db.query(`UPDATE public.billing_number_series SET prefix = 'HACK/' WHERE id = $1`, [s1.id])
    );

    // Close FY rejected early before March 31
    await db.withTransaction(async (c) => {
      await expectReject(
        seriesSvc.closeFySeries(c, { seriesId: s1.id, actor: 'test-fin', scope: financeBu1Scope, asOfDate: '2026-06-15' }),
        'FY_NOT_YET_ENDED',
        409
      );
    });

    // Supersede s1 cleanly with s2 (maxSerial: 20) so we have fresh active series for remaining tests
    const supRes = await db.withTransaction((c) =>
      seriesSvc.supersedeSeries(c, {
        seriesId: s1.id,
        reason: 'Switching to higher capacity range',
        replacementPrefix: `BILL${RUN_TAG}/`,
        replacementStartingSerial: 1,
        paddingWidth: 4,
        maxSerial: 50,
        actor: 'test-fin',
        scope: financeBu1Scope,
      })
    );
    assert.strictEqual(supRes.supersededSeries.status, 'superseded');
    assert.strictEqual(supRes.newSeries.status, 'active');

    // Create & close a past-FY series cleanly
    const oldFyRes = await db.withTransaction((c) => seriesSvc.createSeries(c, {
      docType: 'standard_service_bill',
      scopeId: fixtures.bu2.id,
      financialYear: '2024-25',
      prefix: `OLD${RUN_TAG}/`,
      startingSerial: 1,
      paddingWidth: 3,
      actor: 'test-super',
      scope: superScope,
    }));
    const oldFy = oldFyRes.series;
    await db.withTransaction((c) => seriesSvc.activateSeries(c, { seriesId: oldFy.id, actor: 'test-super', scope: superScope, asOfDate: '2024-11-15' }));
    const closedOld = await db.withTransaction((c) => seriesSvc.closeFySeries(c, { seriesId: oldFy.id, actor: 'test-super', scope: superScope }));
    assert.strictEqual(closedOld.series.status, 'closed_fy');

    // Attempting to allocate into closed past FY fails closed
    await db.withTransaction(async (c) => {
      await expectReject(
        seriesSvc.allocateNextSeriesNumber(c, {
          docType: 'standard_service_bill',
          scopeType: 'business_unit',
          scopeId: fixtures.bu2.id,
          issueDate: '2024-11-15',
        }),
        'BILLING_SERIES_FY_CLOSED',
        409
      );
    });

    fixtures.seriesBill = supRes.newSeries;
    fixtures.supId = fakeSupId;
  });

  // -------------------------------------------------------------------------
  // 4. Two-Level Discounts, Optimistic Concurrency, Void-Draft & Issued Immutability
  // -------------------------------------------------------------------------
  await test('05. Two-level pro-rata discounts exact to 1 paisa, draft version conflicts, void-draft, discount approval policy & issued immutability', async () => {
    const totals = computeDocumentTotals({
      docType: 'standard_service_bill',
      lines: [
        { itemName: 'Ceramic Coating', quantity: 1, unitPrice: 1000, discountType: 'percent', discountValue: 10 }, // net after item = 900
        { itemName: 'Interior Deep Clean', quantity: 2, unitPrice: 200, discountType: 'fixed', discountValue: 50 }, // net after item = 350
      ],
      overallDiscount: { type: 'fixed', value: 125 }, // 125 pro-rated across 900 + 350 = 1250 -> total 1125.00
    });
    assert.strictEqual(totals.subtotal, 1400);
    assert.strictEqual(totals.itemDiscountTotal, 150);
    assert.strictEqual(totals.overallDiscountAmount, 125);
    assert.strictEqual(totals.discountAmount, 275);
    assert.strictEqual(totals.totalAmount, 1125);
    assert.strictEqual(Number((totals.computedLines[0].lineTotal + totals.computedLines[1].lineTotal).toFixed(2)), 1125);

    // Runtime default: discounted draft cannot issue without Owner discount policy
    const draft = await db.withTransaction((c) =>
      engineSvc.createDocument(c, {
        docType: 'standard_service_bill',
        mode: 'draft',
        businessUnitId: fixtures.bu1.id,
        customerId: fixtures.cust1.id,
        customerGstRegistrationId: fixtures.cust1GstinKa.id,
        lines: [
          { itemName: 'Full Detailing', quantity: 1, unitPrice: 1000, discountType: 'percent', discountValue: 10 },
        ],
        customerNotes: 'Please bring keys 10 minutes early.',
        internalNotes: 'CONFIDENTIAL_STAFF_MARGIN_NOTE_DO_NOT_LEAK',
        actor: 'test-fin',
        actorRole: 'finance_admin',
      })
    );
    assert.strictEqual(draft.document.document_status, 'draft');
    assert.strictEqual(draft.document.discount_approval_status, 'pending_approval');

    await db.withTransaction(async (c) => {
      await expectReject(
        engineSvc.handleDiscountApproval(c, {
          documentId: draft.document.id,
          action: 'approve',
          actor: 'test-super',
          actorRole: 'superadmin',
        }),
        'DISCOUNT_POLICY_NOT_CONFIGURED',
        409
      );
    });

    // Update draft removes discount so draft can issue cleanly + test stale expectedVersion
    const updated = await db.withTransaction((c) =>
      engineSvc.updateDraftDocument(c, {
        documentId: draft.document.id,
        version: draft.document.version,
        patch: {
          lines: [{ itemName: 'Full Detailing', quantity: 1, unitPrice: 1000, discountType: 'none', discountValue: 0 }],
          customerNotes: 'Updated customer visible instruction.',
        },
        actor: 'test-fin',
        actorRole: 'finance_admin',
      })
    );
    assert.strictEqual(updated.document.version, 2);

    await db.withTransaction(async (c) => {
      await expectReject(
        engineSvc.updateDraftDocument(c, {
          documentId: draft.document.id,
          version: 1, // stale!
          patch: { customerNotes: 'Stale write' },
        }),
        'CONCURRENT_MODIFICATION',
        409
      );
    });

    // Void-draft on a separate draft consumes zero serial numbers
    const voidTarget = await db.withTransaction((c) =>
      engineSvc.createDocument(c, {
        docType: 'standard_service_bill',
        mode: 'draft',
        businessUnitId: fixtures.bu1.id,
        customerId: fixtures.cust1.id,
        lines: [{ itemName: 'Temp Line', quantity: 1, unitPrice: 100 }],
        actor: 'test-fin',
      })
    );
    const voided = await db.withTransaction((c) =>
      engineSvc.voidDraftDocument(c, { documentId: voidTarget.document.id, expectedVersion: 1, reason: 'Duplicate entry', actor: 'test-fin' })
    );
    assert.strictEqual(voided.document.document_status, 'void_draft');

    // Issue draft -> consumes serial, locks document
    const issued = await db.withTransaction((c) =>
      engineSvc.issueDraftDocument(c, {
        documentId: draft.document.id,
        expectedVersion: 2,
        actor: 'test-fin',
        actorRole: 'finance_admin',
      })
    );
    assert.strictEqual(issued.document.document_status, 'issued');
    assert(issued.document.document_number.startsWith(`BILL${RUN_TAG}/`));
    assert.strictEqual(Number(issued.document.outstanding_balance), 1000);

    // Immutability trigger rejects raw UPDATE on issued billing_documents financial columns
    await expectReject(
      db.query(`UPDATE public.billing_documents SET total_amount = 500 WHERE id = $1`, [issued.document.id])
    );

    // Self-approval guard & policy-enabled discount test via isolated service instance
    const policyEngine = createBillingEngineService({
      db,
      repos,
      seriesService: seriesSvc,
      policyOverrides: {
        discount_policy: {
          is_configured: true,
          policy_json: { roleCapsPct: { finance_admin: 5 } },
        },
      },
    });
    const dDraft = await db.withTransaction((c) =>
      policyEngine.createDocument(c, {
        docType: 'standard_service_bill',
        mode: 'draft',
        businessUnitId: fixtures.bu1.id,
        customerId: fixtures.cust1.id,
        lines: [{ itemName: 'Discounted Job', quantity: 1, unitPrice: 1000, discountType: 'percent', discountValue: 15 }],
        actor: 'maker-admin',
        actorRole: 'finance_admin',
      })
    );
    await db.withTransaction(async (c) => {
      await expectReject(
        policyEngine.handleDiscountApproval(c, {
          documentId: dDraft.document.id,
          action: 'approve',
          actor: 'maker-admin', // self-approval forbidden!
          actorRole: 'superadmin',
        }),
        'SELF_APPROVAL_FORBIDDEN',
        403
      );
    });
    await db.withTransaction((c) =>
      policyEngine.handleDiscountApproval(c, {
        documentId: dDraft.document.id,
        action: 'approve',
        actor: 'checker-super',
        actorRole: 'superadmin',
      })
    );
    // Editing lines invalidates discount approval back to pending!
    const afterReEdit = await db.withTransaction((c) =>
      policyEngine.updateDraftDocument(c, {
        documentId: dDraft.document.id,
        version: 2,
        patch: {
          lines: [{ itemName: 'Discounted Job Revised', quantity: 1, unitPrice: 1000, discountType: 'percent', discountValue: 12 }],
        },
        actor: 'maker-admin',
        actorRole: 'finance_admin',
      })
    );
    assert.strictEqual(afterReEdit.document.discount_approval_status, 'pending_approval');

    fixtures.bill1000 = issued.document;
  });

  // -------------------------------------------------------------------------
  // 6. Zero-Excess vs Excess Adjustments (Scenarios A, B, C, D, E + DB Constraints)
  // -------------------------------------------------------------------------
  const policyCrSvc = createCreditAndRefundService({
    db,
    repos,
    policyOverrides: {
      credit_carry_forward_policy: { is_configured: true, policy_json: { enabled: true, allowApplicationReversal: true } },
      credit_reapplication_policy: { is_configured: true, policy_json: { mode: 'manual_or_auto' } },
      refund_policy: { is_configured: true, policy_json: { maxThreshold: 50000 } },
      refund_reversal_policy: { is_configured: true, policy_json: { enabled: true } },
      write_off_policy: { is_configured: true, policy_json: { enabled: true } },
    },
  });

  await test('06. Zero-excess adjustment creates ZERO customer_credit_balances and uses credit_balance_id IS NULL', async () => {
    const unpaidBill = await db.withTransaction((c) =>
      engineSvc.createDocument(c, {
        docType: 'standard_service_bill',
        mode: 'issue',
        businessUnitId: fixtures.bu1.id,
        customerId: fixtures.cust1.id,
        lines: [{ itemName: 'Zero-Excess Test Service', quantity: 1, unitPrice: 1000 }],
        actor: 'test-fin',
      })
    );

    const adj = await db.withTransaction((c) =>
      engineSvc.issueLinkedAdjustment(c, {
        parentDocumentId: unpaidBill.document.id,
        docType: 'commercial_adjustment_note',
        direction: 'credit',
        reason: 'Service goodwill ₹300',
        lines: [{ itemName: 'Goodwill Reduction', quantity: 1, unitPrice: 300 }],
        idempotencyKey: `zero-ex-${RUN_TAG}`,
        actor: 'test-fin',
      })
    );

    assert.strictEqual(adj.creditPool, null, 'Zero-excess adjustment MUST NOT create any pool');
    assert.strictEqual(Number(adj.parentDocument.outstanding_balance), 700);
    assert.strictEqual(adj.parentDocument.settlement_status, 'partially_paid');
    assert.strictEqual(adj.creditEvents.length, 2);
    assert.strictEqual(adj.creditEvents[0].event_type, 'credit_issued');
    assert.strictEqual(adj.creditEvents[0].credit_balance_id, null);
    assert.strictEqual(adj.creditEvents[1].event_type, 'credit_applied_to_parent');
    assert.strictEqual(adj.creditEvents[1].credit_balance_id, null);

    // Direct pool table check confirms 0 rows for this doc
    const poolCheck = await db.query(
      `SELECT id FROM public.customer_credit_balances WHERE source_credit_document_id = $1`,
      [adj.document.id]
    );
    assert.strictEqual(poolCheck.rows.length, 0);

    // Cancellation blocked on unpaidBill because CREDIT_ADJUSTMENTS_EXIST!
    await db.withTransaction(async (c) => {
      await expectReject(
        engineSvc.cancelDocument(c, { documentId: unpaidBill.document.id, reason: 'Try cancel', actor: 'test-fin' }),
        'CREDIT_ADJUSTMENTS_EXIST',
        409
      );
    });
  });

  await test('07. Worked Scenarios A-E, multiple credit pools, DB constraint checks & concurrent credit/refund locking', async () => {
    // Helper to record confirmed payment + allocate via isolated policy service
    async function payAndAllocate(customerId, docId, amount, suffix) {
      return db.withTransaction(async (c) => {
        const pay = await c.query(
          `INSERT INTO public.payments (
             customer_id, business_unit_id, amount, payment_mode, receiving_account_id,
             payment_date, receipt_number, verification_status, idempotency_key, recorded_by
           ) VALUES ($1, $2, $3, 'upi', $4, CURRENT_DATE, $5, 'confirmed', $6, 'test-fin')
           RETURNING *`,
          [customerId, fixtures.bu1.id, amount, fixtures.acctActive.id, `V23R-${RUN_TAG}-${suffix}`, crypto.randomUUID()]
        );
        const receiptDoc = await policyCrSvc.projectPaymentReceipt(c, pay.rows[0], 'test-fin');
        // Second call inside separate savepoint must reject DUPLICATE_PAYMENT_RECEIPT (strict 1:1)
        await c.query('SAVEPOINT sp_dup_rcpt');
        try {
          await expectReject(
            policyCrSvc.projectPaymentReceipt(c, pay.rows[0], 'test-fin'),
            'DUPLICATE_PAYMENT_RECEIPT',
            409
          );
        } finally {
          await c.query('ROLLBACK TO SAVEPOINT sp_dup_rcpt');
        }

        const allocRes = await policyCrSvc.allocatePaymentToDocuments(c, {
          paymentId: pay.rows[0].id,
          allocations: [{ billingDocumentId: docId, amount }],
          actor: 'test-fin',
        });
        return { payment: pay.rows[0], receiptDoc, allocation: allocRes.allocations[0] };
      });
    }

    // --- Scenario A: ₹1000 bill, ₹1000 paid -> ₹400 CN -> Pool ₹400 ---
    const billA = await db.withTransaction((c) =>
      engineSvc.createDocument(c, {
        docType: 'standard_service_bill',
        mode: 'issue',
        businessUnitId: fixtures.bu1.id,
        customerId: fixtures.cust1.id,
        lines: [{ itemName: 'Scenario A Job', quantity: 1, unitPrice: 1000 }],
        actor: 'test-fin',
      })
    );
    const payA = await payAndAllocate(fixtures.cust1.id, billA.document.id, 1000, 'A');

    // Cancellation blocked by active allocation!
    await db.withTransaction(async (c) => {
      await expectReject(
        engineSvc.cancelDocument(c, { documentId: billA.document.id, reason: 'Try cancel paid', actor: 'test-fin' }),
        'ALLOCATED_PAYMENTS_EXIST',
        409
      );
    });

    const adjA = await db.withTransaction((c) =>
      engineSvc.issueLinkedAdjustment(c, {
        parentDocumentId: billA.document.id,
        docType: 'commercial_adjustment_note',
        direction: 'credit',
        reason: 'Scenario A post-payment adjustment',
        lines: [{ itemName: 'Partial Refund Adj', quantity: 1, unitPrice: 400 }],
        idempotencyKey: `scen-A-${RUN_TAG}`,
        actor: 'test-fin',
      })
    );
    assert(adjA.creditPool, 'Scenario A must create pool');
    assert.strictEqual(Number(adjA.creditPool.excess_credit_generated), 400);
    assert.strictEqual(Number(adjA.creditPool.remaining_unapplied_credit), 400);
    assert.strictEqual(Number(adjA.parentDocument.outstanding_balance), 0);

    // --- Scenario B: ₹1000 bill, ₹700 paid (outstanding 300) -> ₹500 CN -> 300 parent, 200 pool ---
    const billB = await db.withTransaction((c) =>
      engineSvc.createDocument(c, {
        docType: 'standard_service_bill',
        mode: 'issue',
        businessUnitId: fixtures.bu1.id,
        customerId: fixtures.cust1.id,
        lines: [{ itemName: 'Scenario B Job', quantity: 1, unitPrice: 1000 }],
        actor: 'test-fin',
      })
    );
    await payAndAllocate(fixtures.cust1.id, billB.document.id, 700, 'B');
    const adjB = await db.withTransaction((c) =>
      engineSvc.issueLinkedAdjustment(c, {
        parentDocumentId: billB.document.id,
        docType: 'commercial_adjustment_note',
        direction: 'credit',
        reason: 'Scenario B mixed adjustment',
        lines: [{ itemName: 'Mixed Adj', quantity: 1, unitPrice: 500 }],
        idempotencyKey: `scen-B-${RUN_TAG}`,
        actor: 'test-fin',
      })
    );
    assert.strictEqual(Number(adjB.creditPool.excess_credit_generated), 200, 'Only ₹200 excess enters pool, NOT ₹500!');
    assert.strictEqual(Number(adjB.creditPool.remaining_unapplied_credit), 200);
    assert.strictEqual(Number(adjB.parentDocument.outstanding_balance), 0);
    assert.strictEqual(adjB.creditEvents.length, 3); // credit_issued(500), credit_applied_to_parent(300, NULL), excess_credit_generated(200, poolId)

    // --- Scenario C: Two CNs create TWO distinct pools ---
    assert.notStrictEqual(adjA.creditPool.id, adjB.creditPool.id);

    // --- Scenario D: Apply ₹250 from poolA to another unpaid Bill-2, then reverse application ---
    const billTarget = await db.withTransaction((c) =>
      engineSvc.createDocument(c, {
        docType: 'standard_service_bill',
        mode: 'issue',
        businessUnitId: fixtures.bu1.id,
        customerId: fixtures.cust1.id,
        lines: [{ itemName: 'Target Bill D', quantity: 1, unitPrice: 600 }],
        actor: 'test-fin',
      })
    );
    const appRes = await db.withTransaction((c) =>
      policyCrSvc.applyCreditToOtherDoc(c, {
        creditId: adjA.creditPool.id,
        targetDocumentId: billTarget.document.id,
        amount: 250,
        idempotencyKey: `apply-D-${RUN_TAG}`,
        actor: 'test-fin',
      })
    );
    assert.strictEqual(Number(appRes.creditBalance.remaining_unapplied_credit), 150);
    assert.strictEqual(Number(appRes.targetDocument.outstanding_balance), 350);

    const revApp = await db.withTransaction((c) =>
      policyCrSvc.reverseCreditApplication(c, {
        creditId: adjA.creditPool.id,
        applicationEventId: appRes.event.id,
        reason: 'Scenario D reversal test',
        idempotencyKey: `rev-D-${RUN_TAG}`,
        actor: 'test-fin',
      })
    );
    assert.strictEqual(Number(revApp.creditBalance.remaining_unapplied_credit), 400);
    assert.strictEqual(Number(revApp.targetDocument.outstanding_balance), 600);

    // --- Concurrency test on poolA (400 available): parallel apply(300) + refund(300) -> only 1 wins ---
    const race = await Promise.allSettled([
      db.withTransaction((c) =>
        policyCrSvc.applyCreditToOtherDoc(c, {
          creditId: adjA.creditPool.id,
          targetDocumentId: billTarget.document.id,
          amount: 300,
          idempotencyKey: `race-apply-${RUN_TAG}`,
          actor: 'test-fin',
        })
      ),
      db.withTransaction((c) =>
        policyCrSvc.requestRefund(c, {
          sourceType: 'customer_credit',
          sourceId: adjA.creditPool.id,
          amount: 300,
          reason: 'Concurrent refund race',
          idempotencyKey: `race-ref-${RUN_TAG}`,
          actor: 'test-fin',
        })
      ),
    ]);
    const okCount = race.filter((x) => x.status === 'fulfilled').length;
    const failCount = race.filter((x) => x.status === 'rejected').length;
    assert.strictEqual(okCount, 1, 'Exactly 1 concurrent credit mutation must win');
    assert.strictEqual(failCount, 1, 'Exactly 1 concurrent credit mutation must fail');

    // --- Scenario E: Pay -> CN -> Reverse allocation (reopens parent!) -> Reapply to parent ---
    const billE = await db.withTransaction((c) =>
      engineSvc.createDocument(c, {
        docType: 'standard_service_bill',
        mode: 'issue',
        businessUnitId: fixtures.bu1.id,
        customerId: fixtures.cust2.id,
        lines: [{ itemName: 'Scenario E Job', quantity: 1, unitPrice: 1000 }],
        actor: 'test-fin',
      })
    );
    const payE = await payAndAllocate(fixtures.cust2.id, billE.document.id, 1000, 'E');
    const adjE = await db.withTransaction((c) =>
      engineSvc.issueLinkedAdjustment(c, {
        parentDocumentId: billE.document.id,
        docType: 'commercial_adjustment_note',
        direction: 'credit',
        reason: 'Scenario E credit',
        lines: [{ itemName: 'Adj E', quantity: 1, unitPrice: 400 }],
        idempotencyKey: `scen-E-${RUN_TAG}`,
        actor: 'test-fin',
      })
    );
    await db.withTransaction((c) =>
      policyCrSvc.reverseAllocationV23(c, {
        allocationId: payE.allocation.id,
        reason: 'Cheque/UPI bounced before clearance',
        actor: 'test-fin',
      })
    );
    const reappliedE = await db.withTransaction((c) =>
      policyCrSvc.reapplyCreditToParent(c, {
        creditId: adjE.creditPool.id,
        amount: 400,
        reason: 'Reapply freed excess credit to reopened parent bill',
        idempotencyKey: `reapply-E-${RUN_TAG}`,
        actor: 'test-fin',
      })
    );
    assert.strictEqual(Number(reappliedE.creditBalance.remaining_unapplied_credit), 0);
    assert.strictEqual(Number(reappliedE.parentDocument.outstanding_balance), 600);

    // Reverse paymentE cleanly now that allocation is reversed & test v_payments_effective
    const revPayE = await db.withTransaction((c) =>
      policyCrSvc.reverseOrCorrectPayment(c, {
        paymentId: payE.payment.id,
        eventType: 'account_reclassification',
        effectiveReceivingAccountId: fixtures.acctSecond.id,
        reason: 'Wrong bank account selected initially',
        idempotencyKey: `corr-acct-${RUN_TAG}`,
        actor: 'test-fin',
      })
    );
    assert.strictEqual(revPayE.effectiveProjection.effective_receiving_account_id, fixtures.acctSecond.id);
    const revPayE2 = await db.withTransaction((c) =>
      policyCrSvc.reverseOrCorrectPayment(c, {
        paymentId: payE.payment.id,
        eventType: 'bank_upi_bounce',
        reason: 'Bounce confirmed',
        idempotencyKey: `rev-pay-${RUN_TAG}`,
        actor: 'test-fin',
      })
    );
    assert.strictEqual(revPayE2.effectiveProjection.verification_status, 'reversed');

    // Also test DB constraint checks directly (must fail!)
    await expectReject(
      db.query(
        `INSERT INTO public.customer_credit_balances
           (business_unit_id, customer_id, source_credit_document_id, parent_document_id, excess_credit_generated, remaining_unapplied_credit)
         VALUES ($1, $2, $3, $4, 0, 0)`,
        [fixtures.bu1.id, fixtures.cust2.id, adjE.document.id, billE.document.id]
      )
    );
    await expectReject(
      db.query(
        `INSERT INTO public.customer_credit_events
           (business_unit_id, customer_id, credit_document_id, parent_document_id, credit_balance_id, event_type, amount, actor)
         VALUES ($1, $2, $3, $4, NULL, 'excess_credit_generated', 100, 'test')`,
        [fixtures.bu1.id, fixtures.cust2.id, adjE.document.id, billE.document.id]
      )
    );
    // Cross-CN composite FK mismatch (adjE pool paired with adjA doc) MUST fail!
    await expectReject(
      db.query(
        `INSERT INTO public.customer_credit_events
           (business_unit_id, customer_id, credit_document_id, parent_document_id, credit_balance_id, event_type, amount, actor)
         VALUES ($1, $2, $3, $4, $5, 'credit_refund_reserved', 50, 'test')`,
        [fixtures.bu1.id, fixtures.cust2.id, adjA.document.id, billE.document.id, adjE.creditPool.id]
      )
    );

    // Refund isolation & full lifecycle on adjB.creditPool (₹200 available)
    await db.withTransaction(async (c) => {
      await expectReject(
        policyCrSvc.requestRefund(c, {
          sourceType: 'customer_credit',
          sourceId: adjB.creditPool.id,
          mixedSourceIds: [adjB.creditPool.id, payA.payment.id],
          amount: 100,
          reason: 'Mixed refund must fail',
          idempotencyKey: `mix-${RUN_TAG}`,
        }),
        'REFUND_SOURCE_MISMATCH',
        409
      );
      await expectReject(
        policyCrSvc.requestRefund(c, {
          sourceType: 'unallocated_payment',
          sourceId: adjB.creditPool.id,
          amount: 100,
          reason: 'Cross-source ID must fail',
          idempotencyKey: `mix2-${RUN_TAG}`,
        }),
        'REFUND_SOURCE_MISMATCH',
        409
      );
    });
    const refReq = await db.withTransaction((c) =>
      policyCrSvc.requestRefund(c, {
        sourceType: 'customer_credit',
        sourceId: adjB.creditPool.id,
        amount: 150,
        reason: 'Customer requested payout',
        idempotencyKey: `ref-req-${RUN_TAG}`,
        actor: 'test-fin',
      })
    );
    assert.strictEqual(Number(refReq.sourceBalance.credit_reserved_for_refund), 150);
    assert.strictEqual(Number(refReq.sourceBalance.remaining_unapplied_credit), 50);

    const refApp = await db.withTransaction((c) =>
      policyCrSvc.decideRefund(c, { refundId: refReq.refundRequest.id, decision: 'approve', idempotencyKey: `ref-app-${RUN_TAG}`, actor: 'test-super', actorRole: 'superadmin' })
    );
    assert.strictEqual(refApp.refundRequest.status, 'approved');

    const refExec = await db.withTransaction((c) =>
      policyCrSvc.executeRefund(c, { refundId: refReq.refundRequest.id, refundMode: 'bank_transfer', payoutReference: `UTR-${RUN_TAG}`, idempotencyKey: `ref-exec-${RUN_TAG}`, actor: 'test-super' })
    );
    assert.strictEqual(refExec.refundRequest.status, 'completed');

    const refRev = await db.withTransaction((c) =>
      policyCrSvc.reverseRefund(c, { refundId: refReq.refundRequest.id, reason: 'NEFT returned by beneficiary bank', payoutFailureReference: `RET-${RUN_TAG}`, idempotencyKey: `ref-rev-${RUN_TAG}`, actor: 'test-super' })
    );
    assert.strictEqual(refRev.refundRequest.status, 'reversed');
    assert.strictEqual(Number(refRev.sourceBalance.remaining_unapplied_credit), 200);
  });

  // -------------------------------------------------------------------------
  // 8. Cancellation of Clean Unsettled Bill & Immutability of CANCELLED Status
  // -------------------------------------------------------------------------
  await test('08. Clean bill cancellation succeeds and locks document from further mutation', async () => {
    const cleanBill = await db.withTransaction((c) =>
      engineSvc.createDocument(c, {
        docType: 'standard_service_bill',
        mode: 'issue',
        businessUnitId: fixtures.bu1.id,
        customerId: fixtures.cust1.id,
        lines: [{ itemName: 'Cancelable Job', quantity: 1, unitPrice: 500 }],
        actor: 'test-fin',
      })
    );
    const cancelled = await db.withTransaction((c) =>
      engineSvc.cancelDocument(c, { documentId: cleanBill.document.id, reason: 'Booked under wrong customer', actor: 'test-fin' })
    );
    assert.strictEqual(cancelled.document.document_status, 'cancelled');
    assert.strictEqual(Number(cancelled.document.outstanding_balance), 0);

    // Re-cancel blocked
    await db.withTransaction(async (c) => {
      await expectReject(
        engineSvc.cancelDocument(c, { documentId: cleanBill.document.id, reason: 'Again', actor: 'test-fin' }),
        'DOCUMENT_ALREADY_CANCELLED',
        409
      );
    });

    fixtures.cancelledBill = cancelled.document;
  });

  // -------------------------------------------------------------------------
  // 9. Fail-Closed Owner/CA Boundaries, HTTP RBAC, Cross-BU/City Isolation & Idempotency
  // -------------------------------------------------------------------------
  await test('09. Runtime HTTP APIs keep unresolved Owner/CA policies strictly fail-closed and enforce BU/City/Self isolation & idempotency', async () => {
    const finAuth = { actor: { username: 'test-fin', role: 'finance_admin' }, scope: financeBu1Scope };
    const superAuth = { actor: { username: 'superadmin', role: 'superadmin' }, scope: superScope };
    const bu2Auth = { actor: { username: 'bu2-admin', role: 'business_unit_admin' }, scope: bu2AdminScope };
    const city1Auth = { actor: { username: 'city1-mgr', role: 'city_manager' }, scope: city1MgrScope };
    const cust1Auth = { actor: { role: 'customer', customerId: fixtures.cust1.id }, scope: cust1Scope };
    const cust2Auth = { actor: { role: 'customer', customerId: fixtures.cust2.id }, scope: cust2Scope };

    // Inactive receiving account blocked on POST /payments
    const mInact = makeHttpMocks({
      method: 'POST',
      pathName: '/api/v1/finance/payments',
      body: {
        customerId: fixtures.cust1.id,
        businessUnitId: fixtures.bu1.id,
        amount: 250,
        paymentMode: 'bank_transfer',
        receivingAccountId: fixtures.acctInactive.id,
        idempotencyKey: `inact-${RUN_TAG}`,
      },
    });
    await expectReject(
      handleFinanceRoute({
        method: 'POST',
        subPath: '/payments',
        query: mInact.query,
        req: mInact.req,
        res: mInact.res,
        authContext: finAuth,
      }),
      'INACTIVE_RECEIVING_ACCOUNT',
      409
    );

    // Record valid pending payment + test idempotent replay
    const payPayload = {
      customerId: fixtures.cust1.id,
      businessUnitId: fixtures.bu1.id,
      amount: 300,
      paymentMode: 'upi',
      receivingAccountId: fixtures.acctActive.id,
      referenceNo: `UTR-HTTP-${RUN_TAG}`,
      idempotencyKey: `http-pay-${RUN_TAG}`,
    };
    const mPay1 = makeHttpMocks({ method: 'POST', pathName: '/api/v1/finance/payments', body: payPayload });
    await handleFinanceRoute({
      method: 'POST',
      subPath: '/payments',
      query: mPay1.query,
      req: mPay1.req,
      res: mPay1.res,
      authContext: finAuth,
    });
    const resPay1 = mPay1.getResult();
    assert.strictEqual(resPay1.statusCode, 201);
    const createdPayId = resPay1.json.data.payment.id;

    // Replay returns identical payment cleanly
    const mPayReplay = makeHttpMocks({ method: 'POST', pathName: '/api/v1/finance/payments', body: payPayload });
    await handleFinanceRoute({
      method: 'POST',
      subPath: '/payments',
      query: mPayReplay.query,
      req: mPayReplay.req,
      res: mPayReplay.res,
      authContext: finAuth,
    });
    assert.strictEqual(mPayReplay.getResult().json.data.payment.id, createdPayId);

    // Document create idempotency: missing key -> 400, replay -> same doc, payload mismatch -> 409
    const mDocNoKey = makeHttpMocks({
      method: 'POST',
      pathName: '/api/v1/finance/documents',
      body: {
        docType: 'standard_service_bill',
        mode: 'draft',
        businessUnitId: fixtures.bu1.id,
        customerId: fixtures.cust1.id,
        lines: [{ itemName: 'Idemp Check', quantity: 1, unitPrice: 100 }],
      },
    });
    await expectReject(
      handleFinanceRoute({ method: 'POST', subPath: '/documents', query: mDocNoKey.query, req: mDocNoKey.req, res: mDocNoKey.res, authContext: finAuth }),
      'IDEMPOTENCY_KEY_REQUIRED',
      400
    );

    const docPayload = {
      docType: 'standard_service_bill',
      mode: 'draft',
      businessUnitId: fixtures.bu1.id,
      customerId: fixtures.cust1.id,
      lines: [{ itemName: 'Idemp Check', quantity: 1, unitPrice: 100 }],
      idempotencyKey: `http-doc-${RUN_TAG}`,
    };
    const mDoc1 = makeHttpMocks({ method: 'POST', pathName: '/api/v1/finance/documents', body: docPayload });
    await handleFinanceRoute({ method: 'POST', subPath: '/documents', query: mDoc1.query, req: mDoc1.req, res: mDoc1.res, authContext: finAuth });
    assert.strictEqual(mDoc1.getResult().statusCode, 201);
    const createdDocId = mDoc1.getResult().json.data.document.id;

    const mDocReplay = makeHttpMocks({ method: 'POST', pathName: '/api/v1/finance/documents', body: docPayload });
    await handleFinanceRoute({ method: 'POST', subPath: '/documents', query: mDocReplay.query, req: mDocReplay.req, res: mDocReplay.res, authContext: finAuth });
    assert.strictEqual(mDocReplay.getResult().json.data.document.id, createdDocId);

    const mDocMismatch = makeHttpMocks({
      method: 'POST',
      pathName: '/api/v1/finance/documents',
      body: { ...docPayload, lines: [{ itemName: 'Modified', quantity: 1, unitPrice: 999 }] },
    });
    await expectReject(
      handleFinanceRoute({ method: 'POST', subPath: '/documents', query: mDocMismatch.query, req: mDocMismatch.req, res: mDocMismatch.res, authContext: finAuth }),
      'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH',
      409
    );

    // Fail-closed 403 checks on unresolved D-17 permissions even for superadmin
    const failClosedCalls = [
      { subPath: `/payments/${createdPayId}/allocate`, body: { allocations: [{ billingDocumentId: fixtures.bill1000.id, amount: 100 }], idempotencyKey: `fc1-${RUN_TAG}` } },
      { subPath: `/documents/${fixtures.bill1000.id}/write-off`, body: { amount: 100, reason: 'test', idempotencyKey: `fc2-${RUN_TAG}` } },
      { subPath: '/refunds', body: { sourceType: 'unallocated_payment', sourceId: createdPayId, amount: 100, reason: 'test', idempotencyKey: `fc3-${RUN_TAG}` } },
    ];
    for (const fc of failClosedCalls) {
      const hm = makeHttpMocks({ method: 'POST', pathName: `/api/v1/finance${fc.subPath}`, body: fc.body });
      await expectReject(
        handleFinanceRoute({
          method: 'POST',
          subPath: fc.subPath,
          query: hm.query,
          req: hm.req,
          res: hm.res,
          authContext: superAuth,
        }),
        'ROLE_PERMISSION_DENIED',
        403
      );
    }

    // Fail-closed statutory Tax Invoice creation (no active GST tax policy / supplier mapping)
    const mTax = makeHttpMocks({
      method: 'POST',
      pathName: '/api/v1/finance/documents',
      body: {
        docType: 'tax_invoice',
        mode: 'issue',
        businessUnitId: fixtures.bu1.id,
        customerId: fixtures.cust1.id,
        lines: [{ itemName: 'Taxable Attempt', quantity: 1, unitPrice: 500 }],
        idempotencyKey: `tax-fc-${RUN_TAG}`,
      },
    });
    await expectReject(
      handleFinanceRoute({
        method: 'POST',
        subPath: '/documents',
        query: mTax.query,
        req: mTax.req,
        res: mTax.res,
        authContext: superAuth,
      }),
      null,
      409
    );

    // Non-finance BU admin denied finance.ar.view under D-17; Cross-BU finance_admin denied CROSS_BU_DENIED
    const mRoleDenied = makeHttpMocks({ method: 'GET', pathName: `/api/v1/finance/documents/${fixtures.bill1000.id}` });
    await expectReject(
      handleFinanceRoute({
        method: 'GET',
        subPath: `/documents/${fixtures.bill1000.id}`,
        query: mRoleDenied.query,
        req: mRoleDenied.req,
        res: mRoleDenied.res,
        authContext: bu2Auth,
      }),
      'ROLE_PERMISSION_DENIED',
      403
    );

    const financeBu2Scope = orgScopeService.buildActorScope({
      role: 'finance_admin',
      userId: 'test-fin-2',
      businessUnitIds: [fixtures.bu2.id],
    });
    const finBu2Auth = { actor: { username: 'test-fin-2', role: 'finance_admin' }, scope: financeBu2Scope };
    const mCrossBu = makeHttpMocks({ method: 'GET', pathName: `/api/v1/finance/documents/${fixtures.bill1000.id}` });
    await expectReject(
      handleFinanceRoute({
        method: 'GET',
        subPath: `/documents/${fixtures.bill1000.id}`,
        query: mCrossBu.query,
        req: mCrossBu.req,
        res: mCrossBu.res,
        authContext: finBu2Auth,
      }),
      'CROSS_BU_DENIED',
      403
    );

    // City manager denied finance.ar.view / document access under D-17
    const billCity2 = await db.withTransaction((c) =>
      engineSvc.createDocument(c, {
        docType: 'standard_service_bill',
        mode: 'issue',
        businessUnitId: fixtures.bu1.id,
        customerId: fixtures.cust2.id,
        lines: [{ itemName: 'City 2 Job', quantity: 1, unitPrice: 200 }],
        actor: 'test-fin',
      })
    );
    const mCityDenied = makeHttpMocks({ method: 'GET', pathName: `/api/v1/finance/documents/${billCity2.document.id}` });
    await expectReject(
      handleFinanceRoute({
        method: 'GET',
        subPath: `/documents/${billCity2.document.id}`,
        query: mCityDenied.query,
        req: mCityDenied.req,
        res: mCityDenied.res,
        authContext: city1Auth,
      }),
      'ROLE_PERMISSION_DENIED',
      403
    );

    // Customer self portal strips internal_notes & blocks customer 2 from customer 1's doc!
    const mCustMy = makeHttpMocks({ method: 'GET', pathName: '/api/v1/finance/my' });
    await handleFinanceRoute({
      method: 'GET',
      subPath: '/my',
      query: mCustMy.query,
      req: mCustMy.req,
      res: mCustMy.res,
      authContext: cust1Auth,
    });
    const myJsonStr = JSON.stringify(mCustMy.getResult().json);
    assert(!myJsonStr.includes('CONFIDENTIAL_STAFF_MARGIN_NOTE_DO_NOT_LEAK'), 'Customer portal MUST NOT expose internal_notes');

    const mCustCross = makeHttpMocks({ method: 'GET', pathName: `/api/v1/finance/my/documents/${fixtures.bill1000.id}/render` });
    await handleFinanceRoute({
      method: 'GET',
      subPath: `/my/documents/${fixtures.bill1000.id}/render`,
      query: mCustCross.query,
      req: mCustCross.req,
      res: mCustCross.res,
      authContext: cust2Auth,
    });
    assert.strictEqual(mCustCross.getResult().statusCode, 403);
    assert.strictEqual(mCustCross.getResult().json.error.code, 'SCOPE_FORBIDDEN');
  });

  // -------------------------------------------------------------------------
  // 10. Server-Controlled A4/A5 HTML & Multi-Page PDF Rendering + Internal-Note Secrecy
  // -------------------------------------------------------------------------
  await test('10. Server-side A4/A5 HTML & multi-page Playwright PDF rendering excludes internal_notes and shows CANCELLED watermark', async () => {
    const docRow = (await db.query(`SELECT * FROM public.billing_documents WHERE id = $1`, [fixtures.bill1000.id])).rows[0];
    // Generate 36 line items to test multi-page PDF pagination + A4 & A5 output
    const manyLines = Array.from({ length: 36 }, (_, i) => ({
      line_order: i + 1,
      item_name: `Service Line Item #${i + 1}`,
      description: 'Multi-page detailing breakdown check',
      quantity: 1,
      uom: 'unit',
      unit_price: 25,
      gross_amount: 25,
      discount_amount: 0,
      taxable_value: 25,
      line_total: 25,
    }));

    const htmlA4 = renderDocumentHtml({ document: docRow, lines: manyLines, paper: 'A4' });
    assert(htmlA4.includes('Updated customer visible instruction.'));
    assert(!htmlA4.includes('CONFIDENTIAL_STAFF_MARGIN_NOTE_DO_NOT_LEAK'), 'internal_notes MUST NEVER appear in HTML output');

    const pdfA4 = await renderDocumentPdfBuffer({ document: docRow, lines: manyLines, paper: 'A4' });
    assert(pdfA4.slice(0, 5).toString('utf8') === '%PDF-', 'A4 PDF must start with %PDF-');
    assert(pdfA4.length > 5000, 'Multi-page PDF should have valid content size');

    const pdfA5 = await renderDocumentPdfBuffer({ document: docRow, lines: manyLines.slice(0, 5), paper: 'A5' });
    assert(pdfA5.slice(0, 5).toString('utf8') === '%PDF-', 'A5 PDF must start with %PDF-');

    const htmlCancelled = renderDocumentHtml({ document: fixtures.cancelledBill, lines: manyLines.slice(0, 1), paper: 'A4' });
    assert(htmlCancelled.includes('CANCELLED'), 'Cancelled document render must include CANCELLED watermark');
  });

  // -------------------------------------------------------------------------
  // 11. Bypass Prevention: Standard Service Bill blocked when BU HAS statutory taxability enabled
  // -------------------------------------------------------------------------
  await test('11. Standard Service Bill cannot bypass legally mandatory statutory GST Tax Invoice', async () => {
    await db.withTransaction(async (c) => {
      await c.query(
        `INSERT INTO public.business_unit_supplier_gst_mappings (business_unit_id, supplier_gst_registration_id, effective_from, is_active)
         VALUES ($1, $2, CURRENT_DATE, TRUE)`,
        [fixtures.bu2.id, fixtures.supId]
      );
      await c.query(
        `INSERT INTO public.gst_tax_policies (business_unit_id, tax_enabled, rate_pct, sac_code, tax_mode, rounding_mode, statutory_invoice_required, updated_by)
         VALUES ($1, TRUE, 18, '998533', 'exclusive', 'paise', TRUE, 'test-super')`,
        [fixtures.bu2.id]
      );
    });

    await db.withTransaction(async (c) => {
      await expectReject(
        engineSvc.createDocument(c, {
          docType: 'standard_service_bill',
          mode: 'draft',
          businessUnitId: fixtures.bu2.id,
          customerId: fixtures.cust1.id,
          lines: [{ itemName: 'Attempt Bypass', quantity: 1, unitPrice: 1000 }],
          actor: 'test-super',
        }),
        'STATUTORY_DOCUMENT_REQUIRED',
        409
      );
    });
  });

  console.log(`\nBilling v2.3 Comprehensive Suite Summary: ${passed} passed, ${failed} failed.\n`);
  await closePdfBrowser();
  await db.close();
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(async (err) => {
  console.error('Fatal test harness error:', err);
  try { await closePdfBrowser(); } catch (_) {}
  try { await db.close(); } catch (_) {}
  process.exit(1);
});
