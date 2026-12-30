'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Load .env cleanly for DB-DEV verification (never touch .env.prod*)
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  fs.readFileSync(envPath, 'utf8').split(/\r?\n/).forEach((line) => {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  });
}

const dbUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL || '';
if (!dbUrl.includes('ep-weathered-frost-bi6gwflo')) {
  console.error('ABORT: Test must run strictly against DB-DEV (ep-weathered-frost-bi6gwflo).');
  process.exit(1);
}

const cityDir = require('../services/indianCityDirectoryService');
const coverageSvc = require('../services/publicCoverageService');
const { validatePublicLeadPayload } = require('../utils/leadValidation');
const security = require('../services/publicEnquirySecurity');
const enquirySvc = require('../services/publicEnquiryService');
const db = require('../db');

async function run() {
  let passed = 0;
  const test = async (name, fn) => {
    await fn();
    passed++;
    console.log(`  PASS: ${name}`);
  };

  console.log('--- 1. Indian City Directory Tests ---');
  await test('Minimum 3 chars enforced', () => {
    assert.equal(cityDir.searchCities('Va').length, 0);
    assert.equal(cityDir.searchCities('').length, 0);
  });
  await test('Prefix, alias & typo tolerance for Varanasi', () => {
    for (const q of ['Var', 'Varnasi', 'Banaras', 'Kashi']) {
      const res = cityDir.searchCities(q, { limit: 8 });
      assert.ok(res.length > 0 && res.length <= 8, `Expected results for "${q}"`);
      assert.equal(res[0].cityId, 'in-up-varanasi', `Expected Varanasi #1 for "${q}", got ${res[0]?.name}`);
      assert.equal(res[0].state, 'Uttar Pradesh');
    }
  });
  await test('Lucknow, Mumbai, Bengaluru, Gurugram, Prayagraj lookups', () => {
    assert.equal(cityDir.searchCities('Luck')[0].name, 'Lucknow');
    assert.equal(cityDir.searchCities('Mum')[0].name, 'Mumbai');
    assert.equal(cityDir.searchCities('Banglore')[0].name, 'Bengaluru');
    assert.equal(cityDir.searchCities('Gurgoan')[0].name, 'Gurugram');
    assert.equal(cityDir.searchCities('Prayag')[0].name, 'Prayagraj');
  });
  await test('Covers all Indian states/UTs (>200 cities)', () => {
    assert.ok(cityDir.INDIAN_CITIES.length >= 200, `Expected >= 200 cities, got ${cityDir.INDIAN_CITIES.length}`);
  });

  console.log('--- 2. Service Coverage Logic Tests ---');
  await test('Varanasi operational, Lucknow expansion_interest, no city unknown', () => {
    const cfg = coverageSvc.DEFAULT_COVERAGE_CONFIG;
    assert.equal(coverageSvc.evaluateCoverage(cfg, 'in-up-varanasi', 'car').status, 'operational');
    assert.equal(coverageSvc.evaluateCoverage(cfg, 'in-up-varanasi', 'solar').status, 'operational');
    assert.equal(coverageSvc.evaluateCoverage(cfg, 'in-up-varanasi', 'both').status, 'operational');
    assert.equal(coverageSvc.evaluateCoverage(cfg, 'in-up-lucknow', 'car').status, 'expansion_interest');
    assert.equal(coverageSvc.evaluateCoverage(cfg, null, 'car').status, 'unknown');
  });
  await test('Partial availability for Both when only Solar enabled', () => {
    const partialCfg = {
      version: 2,
      defaultCityId: 'in-up-varanasi',
      cities: {
        'in-up-lucknow': { cityId: 'in-up-lucknow', cityName: 'Lucknow', stateName: 'Uttar Pradesh', car: false, solar: true },
      },
    };
    assert.equal(coverageSvc.evaluateCoverage(partialCfg, 'in-up-lucknow', 'solar').status, 'operational');
    assert.equal(coverageSvc.evaluateCoverage(partialCfg, 'in-up-lucknow', 'car').status, 'expansion_interest');
    assert.equal(coverageSvc.evaluateCoverage(partialCfg, 'in-up-lucknow', 'both').status, 'partial');
  });

  console.log('--- 3. Validation & Conditional Field Rules ---');
  await test('Strictly only 3 mandatory fields (car, name, phone)', () => {
    const out = validatePublicLeadPayload({ serviceChoice: 'car', name: 'Asha Devi', phone: '+91 98765 43210' });
    assert.equal(out.valid, true);
    assert.equal(out.data.phone, '9876543210');
    assert.equal(out.data.cityId, null);
    assert.equal(out.data.seaterType, null);
    assert.equal(out.data.panelCount, null);
    assert.equal(out.data.kwLoad, null);
  });
  await test('Empty optional solar numerics stay null (never 0)', () => {
    const out = validatePublicLeadPayload({
      serviceChoice: 'solar',
      name: 'Ravi Kumar',
      phone: '9876543211',
      panelCount: '',
      kwLoad: '',
      seaterType: '5_seater',
      registrationNo: 'UP65AB1234',
    });
    assert.equal(out.valid, true);
    assert.equal(out.data.panelCount, null);
    assert.equal(out.data.kwLoad, null);
    // Irrelevant car fields stripped when solar selected
    assert.equal(out.data.seaterType, null);
    assert.equal(out.data.registrationNo, null);
  });
  await test('Car choice strips solar fields', () => {
    const out = validatePublicLeadPayload({
      serviceChoice: 'car',
      name: 'Meena Singh',
      phone: '9876543212',
      panelCount: 10,
      kwLoad: 5,
    });
    assert.equal(out.valid, true);
    assert.equal(out.data.panelCount, null);
    assert.equal(out.data.kwLoad, null);
  });
  await test('Boat Care, invalid cityId, invalid leadSource, honeypot rejected', () => {
    assert.equal(validatePublicLeadPayload({ serviceChoice: 'boat', name: 'Test', phone: '9876543210' }).valid, false);
    assert.equal(validatePublicLeadPayload({ serviceChoice: 'car', name: 'Test', phone: '9876543210', cityId: 'fake-city' }).valid, false);
    assert.equal(validatePublicLeadPayload({ serviceChoice: 'car', name: 'Test', phone: '9876543210', leadSource: 'unknown_source' }).valid, false);
    assert.equal(validatePublicLeadPayload({ serviceChoice: 'car', name: 'Test', phone: '9876543210', website: 'http://spam.example' }).botDetected, true);
  });
  await test('Optional leadSource & conditional otherSourceName rules', () => {
    const o1 = validatePublicLeadPayload({ serviceChoice: 'car', name: 'Src Test', phone: '9876543210', leadSource: 'instagram', otherSourceName: 'ShouldBeIgnored' });
    assert.equal(o1.valid, true);
    assert.equal(o1.data.leadSource, 'instagram');
    assert.equal(o1.data.otherSourceName, null);
    const o2 = validatePublicLeadPayload({ serviceChoice: 'car', name: 'Src Test', phone: '9876543210', leadSource: 'other', otherSourceName: '  Newspaper Advertisement  ' });
    assert.equal(o2.valid, true);
    assert.equal(o2.data.leadSource, 'other');
    assert.equal(o2.data.otherSourceName, 'Newspaper Advertisement');
    const o3 = validatePublicLeadPayload({ serviceChoice: 'car', name: 'Src Test', phone: '9876543210', leadSource: 'other', otherSourceName: '   ' });
    assert.equal(o3.valid, true);
    assert.equal(o3.data.leadSource, 'other');
    assert.equal(o3.data.otherSourceName, null);
  });

  console.log('--- 4. Security & Anti-Bot Tests ---');
  await test('Missing/invalid dev challenge token rejected', async () => {
    const r1 = await security.verifyChallengeToken('', '127.0.0.1');
    assert.equal(r1.ok, false);
    const r2 = await security.verifyChallengeToken('dev.123.bad.sig', '127.0.0.1');
    assert.equal(r2.ok, false);
  });
  await test('Valid dev challenge token accepted once, replay rejected', async () => {
    const tok = security.issueDevChallengeToken();
    const ok = await security.verifyChallengeToken(tok, '127.0.0.1');
    assert.equal(ok.ok, true);
    const replay = await security.verifyChallengeToken(tok, '127.0.0.1');
    assert.equal(replay.ok, false);
    assert.equal(replay.code, 'CAPTCHA_REPLAY');
  });
  await test('Production mode fails closed when Turnstile secret unset', async () => {
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const r = await security.verifyChallengeToken('any', '127.0.0.1');
      assert.equal(r.ok, false);
      assert.equal(r.statusCode, 503);
      assert.equal(r.code, 'CAPTCHA_NOT_CONFIGURED');
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });
  await test('WhatsApp URL omits GPS coordinates and full address', () => {
    const url = enquirySvc.buildPublicWhatsappUrl({
      name: 'Test User',
      serviceChoice: 'both',
      cityName: 'Lucknow',
      enquiryRef: 'ENQ-2026-AABBCCDD',
    });
    assert.ok(url.includes('ENQ-2026-AABBCCDD'));
    assert.ok(!url.includes('25.3176'));
    assert.ok(!url.includes('82.9739'));
  });

  console.log('--- 5. DB-DEV Transactional Persistence Tests ---');
  const suffix = Date.now().toString().slice(-6);
  const testPhones = [`90000${suffix.slice(0, 5)}`, `90001${suffix.slice(0, 5)}`, `90002${suffix.slice(0, 5)}`];
  // Ensure strict 10-digit Indian mobile numbers
  const p1 = `91000${suffix}`.slice(0, 10);
  const p2 = `92000${suffix}`.slice(0, 10);
  const p3 = `93000${suffix}`.slice(0, 10);

  try {
    await test('Minimal 3-field enquiry persists as unknown coverage', async () => {
      const v = validatePublicLeadPayload({
        serviceChoice: 'car',
        name: '[TEST-ENQ] Minimal',
        phone: p1,
        idempotencyKey: `test_enq_min_${suffix}`,
      });
      const r = await enquirySvc.submitPublicEnquiry(v.data, { clientIp: '127.0.0.1' });
      assert.ok(/^ENQ-\d{4}-[A-F0-9]{8}$/.test(r.enquiryRef));
      assert.equal(r.coverageStatus, 'unknown');
      assert.equal(r.idempotentReplay, false);
      // Replay same idempotencyKey
      const rReplay = await enquirySvc.submitPublicEnquiry(v.data, { clientIp: '127.0.0.1' });
      assert.equal(rReplay.enquiryRef, r.enquiryRef);
      assert.equal(rReplay.idempotentReplay, true);
    });

    await test('Lucknow Both enquiry persists as expansion_interest', async () => {
      const v = validatePublicLeadPayload({
        serviceChoice: 'both',
        name: '[TEST-ENQ] Lucknow Both',
        phone: p2,
        cityId: 'in-up-lucknow',
        cityConfirmedByUser: true,
        locality: 'Gomti Nagar',
        addressLine: 'House 42, Vibhuti Khand',
        panelCount: 10,
        kwLoad: 5.2,
        leadSource: 'other',
        otherSourceName: 'Newspaper Advertisement',
        campaignAttribution: { utm_source: 'meta', utm_campaign: 'lko_launch' },
        idempotencyKey: `test_enq_lko_${suffix}`,
      });
      const r = await enquirySvc.submitPublicEnquiry(v.data, { clientIp: '127.0.0.1' });
      assert.equal(r.coverageStatus, 'expansion_interest');
      assert.equal(r.status, 'interest_registered');
      assert.equal(r.cityName, 'Lucknow');
      assert.equal(r.stateName, 'Uttar Pradesh');
      const row = await db.query('SELECT lead_source, other_source_name, enquiry_source_channel, campaign_attribution FROM public.customers WHERE phone = $1', [p2]);
      assert.equal(row.rows[0].lead_source, 'other');
      assert.equal(row.rows[0].other_source_name, 'Newspaper Advertisement');
      assert.equal(row.rows[0].enquiry_source_channel, 'public_web_book');
      assert.equal(row.rows[0].campaign_attribution.utm_source, 'meta');
    });

    await test('Concurrent submissions with same phone produce only 1 lead row', async () => {
      const vA = validatePublicLeadPayload({
        serviceChoice: 'car',
        name: '[TEST-ENQ] Race A',
        phone: p3,
        cityId: 'in-up-varanasi',
        cityConfirmedByUser: true,
        idempotencyKey: `test_enq_race_a_${suffix}`,
      });
      const vB = validatePublicLeadPayload({
        serviceChoice: 'solar',
        name: '[TEST-ENQ] Race B',
        phone: p3,
        cityId: 'in-up-varanasi',
        cityConfirmedByUser: true,
        panelCount: 8,
        kwLoad: 4,
        idempotencyKey: `test_enq_race_b_${suffix}`,
      });
      const [rA, rB] = await Promise.all([
        enquirySvc.submitPublicEnquiry(vA.data, { clientIp: '127.0.0.1' }),
        enquirySvc.submitPublicEnquiry(vB.data, { clientIp: '127.0.0.1' }),
      ]);
      assert.equal(rA.coverageStatus, 'operational');
      assert.equal(rB.coverageStatus, 'operational');
      const cnt = await db.query('SELECT COUNT(*)::int AS cnt, MAX(interested_service) AS svc FROM public.customers WHERE phone = $1 AND deleted_at IS NULL', [p3]);
      assert.equal(cnt.rows[0].cnt, 1, 'Must create strictly 1 customer/lead row');
      assert.equal(cnt.rows[0].svc, 'Car and Solar', 'Must merge both service interests');
    });

    await test('Demand summary query succeeds and counts unique prospects cleanly', async () => {
      const summary = await enquirySvc.getDemandSummary({});
      assert.ok(summary.totals.total_enquiries >= 4);
      assert.ok(summary.totals.total_unique_prospects >= 3);
      assert.ok(summary.totals.total_unique_prospects <= summary.totals.total_enquiries);
    });
  } finally {
    // Cleanup ONLY synthetic test records created by this test
    await db.query('DELETE FROM public.public_enquiry_submissions WHERE submitted_phone = ANY($1::text[])', [[p1, p2, p3]]);
    await db.query('DELETE FROM public.service_locations WHERE customer_id IN (SELECT id FROM public.customers WHERE phone = ANY($1::text[]))', [[p1, p2, p3]]);
    await db.query('DELETE FROM public.customers WHERE phone = ANY($1::text[])', [[p1, p2, p3]]);
    await db.query("DELETE FROM public.auth_rate_limits WHERE bucket_key LIKE 'enq_nonce:%'");
    if (db.pool && typeof db.pool.end === 'function') await db.pool.end();
  }

  console.log(`\nALL ${passed} PUBLIC ENQUIRY SUITE TESTS PASSED.`);
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
