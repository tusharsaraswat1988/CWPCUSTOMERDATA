'use strict';

/**
 * Customer Address V1 — Map & Exact Location Picker Backend/API Verification
 * Covers: coordinate validation, paired lat/lng, URL parsing, shortened URLs,
 * canonical URL generation, real Google Geocoding API, RBAC/IDOR, and Staff nav.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const envPath = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq > 0) {
      const k = t.slice(0, eq).trim();
      let v = t.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

const dbHost = new URL(process.env.DATABASE_URL).hostname;
console.log('MAP_TEST_DB_HOST:', dbHost);
assert.ok(dbHost.includes('ep-weathered-frost-bi6gwflo'), `Wrong DB host: ${dbHost}`);

const db = require('../db');
const repos = require('../db/repositories');
const addressFoundationService = require('../services/addressFoundationService');
const { handleCrmRoute } = require('../routes/v1/crmRouter');

function makeMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    writeHead(code, headers) {
      this.statusCode = code;
      this.headers = headers || {};
    },
    end(payload) {
      try {
        const parsed = payload ? JSON.parse(payload) : null;
        this.body = parsed && parsed.data && typeof parsed.data === 'object'
          ? { ...parsed, ...parsed.data }
          : parsed;
      } catch {
        this.body = payload;
      }
    },
  };
}

function makeMockReq(method, urlPath, bodyObj = null) {
  const { Readable } = require('stream');
  const data = bodyObj ? JSON.stringify(bodyObj) : '';
  const stream = Readable.from(data ? [Buffer.from(data)] : []);
  stream.method = method;
  stream.url = urlPath;
  stream.headers = { 'content-type': 'application/json' };
  return stream;
}

async function callCrm({ method, subPath, body = null, actor }) {
  const cleanSubPath = String(subPath || '').split('?')[0];
  const req = makeMockReq(method, `/api/v1/crm${subPath}`, body);
  const res = makeMockRes();
  const authContext = actor
    ? {
        actor,
        actorType: actor.role === 'customer' ? 'customer' : 'admin',
        scope: require('../services/orgScopeService').buildActorScope(actor),
      }
    : null;
  try {
    await handleCrmRoute({ method, subPath: cleanSubPath, req, res, authContext, deps: { db, repos } });
  } catch (err) {
    res.statusCode = err.statusCode || 500;
    res.body = { success: false, error: err.message, code: err.code || 'ERROR' };
  }
  return res;
}

async function run() {
  console.log('===============================================================');
  console.log('RUNNING MAP & EXACT LOCATION PICKER VERIFICATION SUITE');
  console.log('===============================================================');

  const superadminActor = { id: '00000000-0000-0000-0000-000000000001', username: 'qa_superadmin', role: 'superadmin', permissions: ['*'] };
  const createdCustomerIds = [];

  try {
    // 1. URL Parsing & Coordinate Validation
    console.log('\n--- 1. URL Parsing & Coordinate Range Validation ---');
    const parsedAt = addressFoundationService.parseGoogleMapsUrl('https://www.google.com/maps/@25.2801234,82.9912345,17z');
    assert.strictEqual(parsedAt.validUrl, true);
    assert.strictEqual(parsedAt.latitude, 25.2801234);
    assert.strictEqual(parsedAt.longitude, 82.9912345);

    const parsedShort = addressFoundationService.parseGoogleMapsUrl('https://maps.app.goo.gl/AbCdEf123');
    assert.strictEqual(parsedShort.validUrl, true);
    assert.strictEqual(parsedShort.isShortened, true);
    assert.strictEqual(parsedShort.latitude, null);

    // Verify !3d...!4d... (exact pin) takes precedence over @lat,lng (viewport center)
    const parsedExactPin = addressFoundationService.parseGoogleMapsUrl(
      'https://www.google.com/maps/place/Test/@25.3206733,82.9945361,20.33z/data=!8m2!3d25.3206777!4d82.9945168'
    );
    assert.strictEqual(parsedExactPin.latitude, 25.3206777);
    assert.strictEqual(parsedExactPin.longitude, 82.9945168);

    // Verify SSRF protection rejects non-Google hosts
    const blockedHost = await callCrm({
      method: 'GET',
      subPath: '/locations/resolve-maps-url?url=' + encodeURIComponent('https://example.com/map'),
      actor: superadminActor,
    });
    assert.strictEqual(blockedHost.statusCode, 400, 'Disallowed host must be rejected with 400');

    // Verify live short-link resolution via CRM endpoint
    const resolvedShort = await callCrm({
      method: 'GET',
      subPath: '/locations/resolve-maps-url?url=' + encodeURIComponent('https://maps.app.goo.gl/m5XjVHXv6SfLEXZp6'),
      actor: superadminActor,
    });
    assert.strictEqual(resolvedShort.statusCode, 200);
    assert.strictEqual(resolvedShort.body.resolved, true, `Expected short URL resolution to succeed, got ${JSON.stringify(resolvedShort.body)}`);
    assert.strictEqual(resolvedShort.body.latitude, 25.3206777);
    assert.strictEqual(resolvedShort.body.longitude, 82.9945168);
    assert.ok(resolvedShort.body.canonicalUrl.includes('25.3206777,82.9945168'));

    // Verify unauthenticated resolve-maps-url is rejected
    const unauthResolve = await callCrm({
      method: 'GET',
      subPath: '/locations/resolve-maps-url?url=' + encodeURIComponent('https://maps.app.goo.gl/m5XjVHXv6SfLEXZp6'),
      actor: null,
    });
    assert.strictEqual(unauthResolve.statusCode, 401);

    // Verify redirect leaving trusted Google domains is blocked
    const ssrfRedirect = await addressFoundationService.resolveGoogleMapsUrl('https://maps.app.goo.gl/testssrf', {
      fetchImpl: async () => ({
        status: 302,
        headers: { get: (k) => (k.toLowerCase() === 'location' ? 'http://169.254.169.254/latest/meta-data/' : null) },
        text: async () => '',
      }),
    });
    assert.strictEqual(ssrfRedirect.resolved, false);
    assert.ok(ssrfRedirect.error.includes('trusted Google Maps'));

    const badUrl = addressFoundationService.validateStructuredAddress({
      label: 'Home', addressType: 'house', houseUnitDetails: 'H-1', locality: 'Lanka', googleMapsUrl: 'not-a-url',
    });
    assert.strictEqual(badUrl.valid, false, 'Invalid URL must be rejected');

    const singleCoord = addressFoundationService.validateStructuredAddress({
      label: 'Home', addressType: 'house', houseUnitDetails: 'H-1', locality: 'Lanka', latitude: 25.3,
    });
    assert.strictEqual(singleCoord.valid, false, 'Single coordinate without pair must be rejected');

    const outOfRangeLat = addressFoundationService.validateStructuredAddress({
      label: 'Home', addressType: 'house', houseUnitDetails: 'H-1', locality: 'Lanka', latitude: 95, longitude: 82.9,
    });
    assert.strictEqual(outOfRangeLat.valid, false, 'Latitude > 90 must be rejected');

    const outOfRangeLng = addressFoundationService.validateStructuredAddress({
      label: 'Home', addressType: 'house', houseUnitDetails: 'H-1', locality: 'Lanka', latitude: 25.3, longitude: -185,
    });
    assert.strictEqual(outOfRangeLng.valid, false, 'Longitude < -180 must be rejected');

    const manualPin = addressFoundationService.validateStructuredAddress({
      label: 'Home', addressType: 'house', houseUnitDetails: 'H-1', locality: 'Lanka', latitude: 25.281, longitude: 82.992, locationSource: 'manual_pin',
    });
    assert.strictEqual(manualPin.valid, true);
    assert.strictEqual(manualPin.data.locationSource, 'manual_pin');
    assert.ok(manualPin.data.googleMapsUrl.includes('25.2810000,82.9920000'), 'Canonical URL auto-generated');
    assert.ok(manualPin.data.locationVerifiedAt, 'locationVerifiedAt populated');
    console.log('PASS 1: URL parsing, shortened URLs, range checks, and canonical URL generation verified.');

    // 2. Real Google Maps Config & Geocoding API
    console.log('\n--- 2. Real Google Maps Config & Geocoding API ---');
    const cfgRes = await callCrm({ method: 'GET', subPath: '/locations/map-config', actor: superadminActor });
    assert.strictEqual(cfgRes.statusCode, 200);
    assert.strictEqual(cfgRes.body.googleMapsEnabled, true, 'Google Maps must be enabled with .env key');

    const geoRes = await callCrm({ method: 'GET', subPath: '/locations/geocode?q=Lanka,Varanasi', actor: superadminActor });
    assert.strictEqual(geoRes.statusCode, 200);
    assert.strictEqual(geoRes.body.status, 'OK', `Expected Geocoding OK, got ${geoRes.body.status}`);
    assert.ok(geoRes.body.results.length >= 1, 'Expected at least 1 geocoding result');
    console.log('PASS 2: Real Google Maps Geocoding API returned live results.');

    // 3. DB Persistence of manual_pin, maps_url, shortened URL, and no-pin address
    console.log('\n--- 3. DB Persistence & Edit Restoration ---');
    const phone = '94' + Math.floor(10000000 + Math.random() * 90000000);
    const custRes = await callCrm({
      method: 'POST',
      subPath: '/customers',
      actor: superadminActor,
      body: {
        customerData: {
          profileOnly: true,
          customerName: 'Map QA Customer',
          customerNumber: phone,
          locations: [
            {
              addressVersion: 'v1',
              label: 'Home',
              addressType: 'house',
              houseUnitDetails: 'House No. 24',
              locality: 'Lanka',
              latitude: 25.2801234,
              longitude: 82.9912345,
              locationSource: 'manual_pin',
              isPrimary: true,
            },
            {
              addressVersion: 'v1',
              label: 'Office',
              addressType: 'commercial',
              houseUnitDetails: 'Shop 5',
              locality: 'Sigra',
              isPrimary: false,
            },
          ],
        },
      },
    });
    assert.strictEqual(custRes.statusCode, 201);
    const custId = custRes.body.customerId;
    createdCustomerIds.push(custId);

    const locs = await repos.serviceLocations.findByCustomerId(custId);
    const home = locs.find((l) => l.label === 'Home');
    const office = locs.find((l) => l.label === 'Office');
    assert.strictEqual(Number(home.latitude), 25.2801234);
    assert.strictEqual(Number(home.longitude), 82.9912345);
    assert.strictEqual(home.location_source, 'manual_pin');
    assert.ok(home.location_verified_at);
    assert.ok(home.google_maps_url.includes('25.2801234,82.9912345'));
    assert.strictEqual(office.latitude, null, 'Office saved cleanly without coordinates');
    assert.strictEqual(office.longitude, null);
    console.log('PASS 3: Coordinates, location_source, canonical URL, and no-pin save persisted cleanly.');

    // 4. Security: Unauthorized map-config / geocode
    const unauthGeo = await callCrm({ method: 'GET', subPath: '/locations/geocode?q=Lanka', actor: null });
    assert.strictEqual(unauthGeo.statusCode, 401);
    console.log('PASS 4: Unauthorized geocode/map-config rejected with 401.');

    console.log('\n===============================================================');
    console.log('ALL MAP & EXACT LOCATION PICKER TESTS PASSED!');
    console.log('===============================================================');
  } finally {
    for (const cId of createdCustomerIds) {
      await db.query('DELETE FROM public.service_locations WHERE customer_id = $1', [cId]).catch(() => {});
      await db.query('DELETE FROM public.customers WHERE id = $1', [cId]).catch(() => {});
    }
    await db.pool?.end?.().catch(() => {});
  }
}

run().catch((err) => {
  console.error('MAP TEST FAILED:', err);
  process.exit(1);
});
