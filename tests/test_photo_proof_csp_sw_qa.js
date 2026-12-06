'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');

function httpGet(port, reqPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: reqPath }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        statusCode: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8')
      }));
    });
    req.on('error', reject);
  });
}

async function run() {
  console.log('\n=== Photo Proof CSP, Service Worker & Modal Regression Tests ===\n');

  const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(ROOT, 'public', 'admin-v2', 'index.html'), 'utf8');
  const uiHelpersSrc = fs.readFileSync(path.join(ROOT, 'public', 'admin-v2', 'js', 'v2-ui-helpers.js'), 'utf8');
  const cleanReportsSrc = fs.readFileSync(path.join(ROOT, 'public', 'admin-v2', 'js', 'v2-clean-reports.js'), 'utf8');
  const customersSrc = fs.readFileSync(path.join(ROOT, 'public', 'admin-v2', 'js', 'v2-customers.js'), 'utf8');

  // 1. Cache-busters in public/admin-v2/index.html
  assert(indexHtml.includes('v2-ui-helpers.js?v=2.1.3'), 'index.html must bump v2-ui-helpers.js?v=2.1.3');
  assert(indexHtml.includes('v2-customers.js?v=2.5.23'), 'index.html must bump v2-customers.js?v=2.5.23');
  assert(indexHtml.includes('v2-clean-reports.js?v=2.2.2'), 'index.html must bump v2-clean-reports.js?v=2.2.2');
  console.log('✅ PASS 1: Admin V2 cache-busters bumped');

  // 2. Service Worker skips cross-origin requests (e.g. res.cloudinary.com)
  const swEvents = {};
  const swSelf = {
    location: { origin: 'https://cwpdetailers.in' },
    addEventListener(name, fn) { swEvents[name] = fn; },
    skipWaiting: () => Promise.resolve(),
    clients: { claim: () => Promise.resolve(), matchAll: () => Promise.resolve([]) }
  };
  vm.runInNewContext(swSrc, {
    self: swSelf,
    URL,
    caches: { open: () => Promise.resolve({ add: () => Promise.resolve(), put: () => Promise.resolve() }), keys: () => Promise.resolve([]), match: () => Promise.resolve(undefined) },
    fetch: () => Promise.reject(new Error('Should not intercept cross-origin fetch')),
    Response: { error: () => ({ status: 0, type: 'error' }) },
    Promise,
    console
  });
  assert(typeof swEvents.fetch === 'function', 'sw.js must register a fetch listener');

  let cloudinaryIntercepted = false;
  swEvents.fetch({
    request: { method: 'GET', url: 'https://res.cloudinary.com/dhfphz6nv/image/upload/v1796527277/cwp_customer_photos/qaqd00dqqenttx7gsnpb.jpg', headers: new Map() },
    respondWith() { cloudinaryIntercepted = true; }
  });
  assert.strictEqual(cloudinaryIntercepted, false, 'sw.js must NOT call respondWith for cross-origin Cloudinary URLs');

  let adminNavIntercepted = false;
  swEvents.fetch({
    request: { method: 'GET', url: 'https://cwpdetailers.in/admin?tab=cleanReports', headers: new Map() },
    respondWith() { adminNavIntercepted = true; }
  });
  assert.strictEqual(adminNavIntercepted, false, 'sw.js must NOT intercept /admin requests');
  console.log('✅ PASS 2: sw.js bypasses cross-origin Cloudinary requests and /admin routes');

  // 3. Server CSP header includes https://res.cloudinary.com in both img-src and connect-src
  process.env.NODE_ENV = 'test';
  const serverModule = require('../server.js');
  const server = serverModule.server || serverModule;
  const port = 5912;
  await new Promise((resolve) => server.listen(port, resolve));

  try {
    for (const p of ['/admin', '/sw.js']) {
      const res = await httpGet(port, p);
      assert.strictEqual(res.statusCode, 200, `${p} must return 200`);
      const csp = res.headers['content-security-policy'] || '';
      const imgSrcMatch = csp.match(/img-src\s+([^;]+)/);
      const connectSrcMatch = csp.match(/connect-src\s+([^;]+)/);
      assert(imgSrcMatch && imgSrcMatch[1].includes('https://res.cloudinary.com'), `${p} CSP img-src must allow https://res.cloudinary.com`);
      assert(connectSrcMatch && connectSrcMatch[1].includes('https://res.cloudinary.com'), `${p} CSP connect-src must allow https://res.cloudinary.com`);
    }
    console.log('✅ PASS 3: /admin and /sw.js CSP headers allow https://res.cloudinary.com in img-src and connect-src');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  // 4. Shared lightbox helper resets modal state & wraps long URLs
  const elements = {};
  const makeEl = (id) => ({
    id,
    textContent: '',
    src: '',
    href: '',
    style: { cssText: '', display: '' },
    children: [],
    parentElement: null,
    appendChild(child) {
      this.children.push(child);
      if (child.id) elements[child.id] = child;
    },
    onerror: null
  });
  elements.v2CrPhotoModalTitle = makeEl('v2CrPhotoModalTitle');
  elements.v2CrPhotoMeta = makeEl('v2CrPhotoMeta');
  elements.v2CrPhotoImg = makeEl('v2CrPhotoImg');
  elements.v2CrPhotoOpenLink = makeEl('v2CrPhotoOpenLink');
  const modalBody = makeEl('modalBody');
  elements.v2CrPhotoImg.parentElement = modalBody;

  let openedId = null;
  const win = {
    CWP_ADMIN_V2: {
      overlay: { open: (id) => { openedId = id; } }
    }
  };
  const doc = {
    getElementById: (id) => elements[id] || null,
    createElement: () => makeEl('')
  };
  vm.runInNewContext(uiHelpersSrc, { window: win, document: doc });

  const testUrl = 'http://res.cloudinary.com/dhfphz6nv/image/upload/v1796527277/cwp_customer_photos/qaqd00dqqenttx7gsnpb.jpg';
  win.CWP_ADMIN_V2.ui.openPhotoLightbox({
    title: 'Cleaning Photo Proof',
    meta: 'UP65EQ0725 • Dr. Amber',
    photoUrl: testUrl
  });

  assert.strictEqual(openedId, 'v2ModalCleanReportPhoto');
  assert.strictEqual(elements.v2CrPhotoImg.src, testUrl.replace('http://', 'https://'), 'http Cloudinary URL must upgrade to https');
  assert.strictEqual(elements.v2CrPhotoOpenLink.href, testUrl.replace('http://', 'https://'));

  // Trigger image error and verify error box wraps long URLs
  elements.v2CrPhotoImg.onerror();
  const errBox = elements.v2CrPhotoErrorBox;
  assert(errBox, 'Error box must be created');
  assert.strictEqual(elements.v2CrPhotoImg.style.display, 'none');
  assert.strictEqual(errBox.style.display, 'block');
  assert(errBox.style.cssText.includes('overflow-wrap:anywhere') || errBox.style.cssText.includes('word-break:break-word'), 'Error box must wrap long URLs without horizontal overflow');

  // Reopen with a vehicle photo and confirm previous error state is cleared
  win.CWP_ADMIN_V2.ui.openPhotoLightbox({
    title: 'UP65EQ0725',
    meta: 'Registered Vehicle Photo',
    photoUrl: 'uploads/veh_1.jpg'
  });
  assert.strictEqual(elements.v2CrPhotoModalTitle.textContent, 'UP65EQ0725');
  assert.strictEqual(elements.v2CrPhotoImg.style.display, 'block', 'Image display must be restored after prior error');
  assert.strictEqual(errBox.style.display, 'none', 'Prior error box must be hidden when opening a new photo');
  assert.strictEqual(elements.v2CrPhotoImg.src, '/uploads/veh_1.jpg');

  // Verify both modules delegate to shared helper
  assert(cleanReportsSrc.includes('CWP_ADMIN_V2.ui.openPhotoLightbox'), 'v2-clean-reports.js must use shared openPhotoLightbox');
  assert(customersSrc.includes('CWP_ADMIN_V2.ui.openPhotoLightbox'), 'v2-customers.js must use shared openPhotoLightbox');
  console.log('✅ PASS 4: Shared photo lightbox normalizes URLs, wraps errors, and resets state across callers');

  console.log('\n🎉 ALL PHOTO PROOF CSP / SW / LIGHTBOX TESTS PASSED!\n');
}

run().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});
